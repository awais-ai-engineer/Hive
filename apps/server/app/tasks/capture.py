"""Conservative, evidence-linked task capture. Never sends conversation text to an LLM."""

import logging
import re
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from hashlib import sha256
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert

from app.db.models import (
    Channel,
    HuddleMember,
    HuddleSegment,
    Message,
    MessageMention,
    Task,
    User,
    new_id,
)
from app.docs.service import check_write
from app.messages.composer import TOKEN, member_query
from app.tasks.service import _check_assignee

log = logging.getLogger(__name__)
# Intentionally narrow. Questions, conditionals, negation, quotations and
# speculation do not become assignments merely because someone was named.
VERBS = r"(?:add|audit|book|build|call|check|complete|create|deploy|design|document|draft|email|finish|fix|implement|investigate|merge|prepare|publish|read|record|reply|review|run|schedule|send|share|ship|submit|test|update|upload|verify|write)"
ACTION = re.compile(rf"^(?:please\s+)?{VERBS}\b\s+\S", re.IGNORECASE)
URDU_ACTION = re.compile(r"\b(?:kar(?:o|na|dena| dein)|bhej(?:o| do| dena)|de(?: do| dena)|check kar(?:o|na))\b[.!]?$", re.IGNORECASE)
UNCERTAIN = re.compile(r"\b(?:not|never|don't|doesn't|won't|wouldn't|shouldn't|maybe|might|could be|if|unless|instead|cancel|cancelled|no longer|nahin|nahi|mat|quoted|example)\b", re.IGNORECASE)
DUE = re.compile(r"\b(?:by|before|due(?: on)?)\s+((?:next\s+)?(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow)|\d{4}-\d{2}-\d{2})\b|\b((?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|tomorrow|\d{4}-\d{2}-\d{2}))\s+tak\b", re.IGNORECASE)
SELF = re.compile(r"^I(?:['’]ll|\s+will|\s+shall|\s+am going to)\s+(.+)$", re.IGNORECASE)
NAMED = re.compile(r"^(.{1,65}?)\s+(?:will|shall|is going to)\s+(.+)$", re.IGNORECASE)
UNOWNED = re.compile(rf"^(?:(?:can|could|would)\s+someone|someone\s+(?:needs to|should|will)|we\s+need\s+to)\s+({VERBS}\b\s+.+)$", re.IGNORECASE)


@dataclass(frozen=True)
class Candidate:
    title: str
    owner_id: str | None
    due_hint: str | None


def _clean(text: str) -> str:
    return " ".join(text.strip().split())


def _unsafe(text: str) -> bool:
    return bool(not text or len(text) > 500 or "\n" in text or re.search(r'[>`"“”]', text)
                or UNCERTAIN.search(text) or re.search(r"[.!?]\s+\S", text))


def _candidate(action: str, owner_id: str | None) -> Candidate | None:
    action = _clean(action).strip(" .!?")
    if not action or not (ACTION.match(action) or URDU_ACTION.search(action)):
        return None
    due_match = DUE.search(action)
    hint = (due_match.group(1) or due_match.group(2)) if due_match else None
    # Keep the original wording in the title even if no known timezone exists.
    return Candidate(action[:200], owner_id, hint)


def chat_candidate(body: str, mentions: set[str]) -> Candidate | None:
    if _unsafe(body):
        return None
    prefix = re.match(r"^(?:hey\s+)?@\[user:([0-9A-Za-z]{26})\][,:]?\s+(.+)$", body.strip(), re.IGNORECASE)
    if prefix:
        owner, action = prefix.groups()
        tokens = TOKEN.findall(body)
        # A direct, single validated structured mention is the automatic assignment signal.
        if len(tokens) == 1 and owner in mentions:
            if body.rstrip().endswith("?"):
                request = re.sub(r"^(?:can|could|would)\s+you\s+", "", action, flags=re.IGNORECASE)
                return _candidate(request, None)
            return _candidate(action, owner)
        return None
    unknown = UNOWNED.match(body.strip())
    if unknown:
        return _candidate(unknown.group(1), None)
    # Plain-text names cannot authenticate who was meant; review only.
    named = NAMED.match(body.strip())
    return _candidate(named.group(2), None) if named else None


def huddle_candidate(text: str, speaker: str, aliases: dict[str, set[str]]) -> Candidate | None:
    if _unsafe(text) or text.rstrip().endswith("?"):
        unknown = UNOWNED.match(text.strip())
        return _candidate(unknown.group(1), None) if unknown and not UNCERTAIN.search(text) else None
    own = SELF.match(text.strip())
    if own:
        return _candidate(own.group(1), speaker)
    named = NAMED.match(text.strip())
    if named:
        owner, action = named.groups()
        matches = aliases.get(owner.strip().casefold(), set())
        return _candidate(action, next(iter(matches)) if len(matches) == 1 else None)
    unknown = UNOWNED.match(text.strip())
    return _candidate(unknown.group(1), None) if unknown else None


def resolve_due(hint: str | None, tz: str | None, reference: datetime) -> datetime | None:
    # quiet_tz is an existing user-configured timezone; do not guess if absent.
    if not hint or not tz:
        return None
    try:
        zone = ZoneInfo(tz)
        day = reference.astimezone(zone).date()
        phrase = hint.casefold()
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", phrase):
            day = datetime.strptime(phrase, "%Y-%m-%d").date()
        elif phrase in {"today", "tomorrow"}:
            day += timedelta(days=phrase == "tomorrow")
        else:
            days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
            advance = (days.index(phrase.removeprefix("next ")) - day.weekday()) % 7
            if phrase.startswith("next "):
                advance = advance or 7
            day += timedelta(days=advance)
        return datetime.combine(day, time(23, 59, 59), zone).astimezone(UTC)
    except (ValueError, ZoneInfoNotFoundError):
        return None


async def _record(session, source: Message, actor: User, candidate: Candidate, kind: str):
    if not actor or actor.is_system or actor.is_bot or source.deleted_at or source.expires_at:
        return None
    channel = await session.get(Channel, source.channel_id)
    if channel is None or channel.encrypted:
        return None
    try:
        await check_write(session, source.channel_id, actor)
    except HTTPException:
        return None
    owner = candidate.owner_id
    if owner:
        # The same live membership/block check used for mentions and normal tasks.
        eligible = await session.scalar(member_query(channel, actor.id).where(User.id == owner, User.is_bot.is_(False), User.is_system.is_(False)))
        try:
            if eligible is None:
                return None
            await _check_assignee(session, source.channel_id, actor, owner)
        except HTTPException:
            return None
    key = sha256(f"{source.id}|{kind}|{candidate.title.casefold()}|{owner or 'review'}".encode()).hexdigest()
    # This constraint also handles simultaneous workers and duplicate spoken utterances.
    due = resolve_due(candidate.due_hint, actor.quiet_tz, source.created_at)
    return await session.scalar(insert(Task).values(
        id=new_id(), title=candidate.title, created_by=actor.id, assignee_id=owner,
        channel_id=source.channel_id, source_message_id=source.id, capture_key=key,
        capture_kind=kind, needs_review=owner is None, due_hint=candidate.due_hint, due_at=due,
        status="open", updated_at=datetime.now(UTC),
    ).on_conflict_do_nothing(index_elements=["capture_key"]).returning(Task))


async def capture_chat(session, source: Message, actor: User):
    if source.kind != "text" or source.ciphertext or actor.is_system or actor.is_bot:
        return
    # Avoid doing additional database work for ordinary conversation.
    if not TOKEN.search(source.body) and not (NAMED.match(source.body) or UNOWNED.match(source.body)):
        return
    mentions = set(await session.scalars(select(MessageMention.user_id).where(MessageMention.message_id == source.id)))
    if not mentions and (named := NAMED.match(source.body.strip())):
        channel = await session.get(Channel, source.channel_id)
        name = named.group(1).strip().casefold()
        if channel is None or not await session.scalar(member_query(channel, actor.id).where(or_(
            func.lower(User.username) == name, func.lower(User.display_name) == name
        )).limit(1)):
            return
    candidate = chat_candidate(source.body, mentions)
    if candidate:
        await _record(session, source, actor, candidate, "chat")


async def capture_huddle(session, meeting, source: Message, evidence=()):
    members = list(await session.scalars(select(HuddleMember).where(HuddleMember.session_id == meeting.id)))
    contributors = {m.user_id for m in members if m.consented and m.share_notes}
    if not contributors:
        return
    users = {u.id: u for u in await session.scalars(select(User).where(User.id.in_([m.user_id for m in members])))}
    aliases: dict[str, set[str]] = {}
    for uid, user in users.items():
        for name in (user.username, user.display_name):
            if name:
                aliases.setdefault(name.casefold().strip(), set()).add(uid)
    rows = list(await session.scalars(select(HuddleSegment).where(
        HuddleSegment.session_id == meeting.id, HuddleSegment.channel_id == meeting.channel_id,
        HuddleSegment.user_id.in_(contributors),
    ).order_by(HuddleSegment.created_at, HuddleSegment.user_id, HuddleSegment.sequence, HuddleSegment.segment_id)))
    seen: set[tuple[str, str | None]] = set()
    row_id = lambda row: (row.user_id, row.segment_id, row.revision)
    captured_rows = set()
    for row in rows:
        if not (candidate := huddle_candidate(row.text, row.user_id, aliases)):
            continue
        captured_rows.add(row_id(row))
        # Corrections/negations concerning the same owner require human review.
        owner = candidate.owner_id
        owner_names = {name for name, ids in aliases.items() if owner in ids}
        if owner and any(UNCERTAIN.search(other.text) and (
            (other.user_id == owner and re.match(r"^I\b", other.text, re.IGNORECASE))
            or any(re.search(rf"\b{re.escape(name)}\b", other.text, re.IGNORECASE) for name in owner_names)
        ) for other in rows if other is not row):
            candidate = Candidate(candidate.title, None, candidate.due_hint)
        identity = (candidate.title.casefold(), candidate.owner_id)
        if identity in seen:
            continue
        seen.add(identity)
        await _record(session, source, users.get(row.user_id), candidate, "huddle")

    # The existing AI recap can contribute additional suggestions, not assignments.
    # Source IDs are validated by the recap adapter; never interpret speaker labels
    # as owners. Each suggestion goes only to an eligible original speaker for review.
    row_by_id = {row_id(row): row for row in rows}
    for item in evidence:
        ids = item.get("sources", [])
        if not ids or any(i in captured_rows or i not in row_by_id for i in ids):
            continue
        title = _clean(item.get("text", ""))[:200]
        if not title or UNCERTAIN.search(title):
            continue
        evidence_rows = [row_by_id[i] for i in ids]
        if any(UNCERTAIN.search(row.text) for row in evidence_rows):
            continue
        key = (title.casefold(), None)
        if key in seen:
            continue
        seen.add(key)
        hint = next((m.group(1) or m.group(2) for row in evidence_rows if (m := DUE.search(row.text))), None)
        await _record(session, source, users.get(evidence_rows[0].user_id), Candidate(title, None, hint), "huddle")

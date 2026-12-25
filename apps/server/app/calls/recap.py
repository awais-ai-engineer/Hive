"""Durable channel recaps. Only speakers who opted into channel sharing are model inputs."""
import logging
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select

from app.access import message_live
from app.ai import service as ai
from app.ai.context import Snippet
from app.ai.prompt import parse_sections
from app.core.config import settings
from app.db.models import HuddleMember, HuddleSegment, HuddleSession, Message, User
from app.db.session import SessionLocal
from app.messages import service as messages

log = logging.getLogger(__name__)


async def _generate(session, meeting):
    members = list(await session.scalars(select(HuddleMember).where(HuddleMember.session_id == meeting.id)))
    speakers = [m.user_id for m in members if m.consented and m.share_notes]
    rows = list(await session.scalars(select(HuddleSegment).where(
        HuddleSegment.session_id == meeting.id, HuddleSegment.channel_id == meeting.channel_id,
        HuddleSegment.user_id.in_(speakers)).order_by(
            HuddleSegment.created_at, HuddleSegment.user_id, HuddleSegment.sequence, HuddleSegment.segment_id)))
    if not rows:
        return {"state": "empty"}
    author = await session.get(User, rows[0].user_id)
    if not author:
        return {"state": "failed"}
    await messages.readable(session, meeting.channel_id, author.id)
    space_id = await ai.space_of(session, meeting.channel_id)
    sections = {key: [] for key in ai.EMPTY}
    partial = any(not m.share_notes or m.incomplete_reason for m in members)
    # Split on utterances instead of silently discarding the end of longer meetings.
    batches = []
    batch = []
    size = 0
    for row in rows:
        if batch and size + len(row.text) > settings.ai_max_input_chars:
            batches.append(batch)
            batch, size = [], 0
        batch.append(Snippet(len(batch) + 1, meeting.summary_message_id, meeting.channel_id,
                             None, row.speaker, row.created_at, row.text))
        size += len(row.text)
    batches.append(batch)
    for batch in batches:
        result = await ai.call_model(session, author, "huddle",
            ai.HUDDLE_TASK + " Summarize in the language of the conversation. Keep the specified English headings. "
            "The transcript may be incomplete. Do not infer missing speech or include verbatim transcripts.",
            ai.lines(batch), space_id=space_id)
        parsed = parse_sections(result.text, {item.n for item in batch})
        for key, items in parsed.items():
            for item in items:
                text = item["text"][:600]
                if text not in sections[key]:
                    sections[key].append(text)
    if not any(sections.values()):
        return {"state": "empty"}
    return {"state": "ready", "partial": partial, **sections}


async def publish_next() -> bool:
    """Lease one ended session. Restarts retry expired leases without duplicating a chat message."""
    from app.realtime.socket import public_message, sio

    now = datetime.now(UTC)
    async with SessionLocal() as session:
        meeting = await session.scalar(select(HuddleSession).where(
            HuddleSession.notes_due_at <= now, HuddleSession.ended_at.is_not(None),
            HuddleSession.summary_message_id.is_not(None)
        ).order_by(HuddleSession.notes_due_at).limit(1).with_for_update(skip_locked=True))
        if not meeting:
            return False
        attempt = (meeting.shared_notes or {}).get("attempt", 0) + 1
        lease = now + timedelta(minutes=5)
        meeting.notes_due_at = lease
        meeting.shared_notes = {"state": "pending", "attempt": attempt}
        meeting_id, channel_id = meeting.id, meeting.channel_id
        await session.commit()

        async def source():
            return await session.scalar(select(Message).where(
                Message.id == meeting.summary_message_id, Message.kind == "huddle", Message.deleted_at.is_(None),
                Message.huddle_session_id == meeting_id, Message.channel_id == channel_id, message_live()))

        if not await source():
            meeting.notes_due_at = None
            await session.commit()
            return True
        try:
            recap = await _generate(session, meeting)
        except Exception as exc:  # noqa: BLE001 - isolate failed provider jobs and retry with a bound
            await session.rollback()
            log.warning("Huddle recap %s failed (%s)", meeting_id, type(exc).__name__)
            retry = attempt < 3 and (not isinstance(exc, HTTPException) or exc.status_code >= 500)
            recap = {"state": "pending", "attempt": attempt} if retry else {"state": "failed"}

        meeting = await session.get(HuddleSession, meeting_id, with_for_update=True, populate_existing=True)
        if not meeting or meeting.notes_due_at != lease:
            return True
        message = await source()
        meeting.notes_due_at = datetime.now(UTC) + timedelta(seconds=30 * attempt) if message and recap["state"] == "pending" else None
        meeting.shared_notes = recap if message else None
        await session.commit()
        if message and meeting.notes_due_at is None:
            payload = await messages.message_out(session, message, message.author_id)
            await sio.emit("message:updated", public_message(payload), room=f"channel:{channel_id}")
        return True

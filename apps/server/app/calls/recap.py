"""Durable channel recaps. Only speakers who opted into channel sharing are model inputs."""

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from fastapi import HTTPException
from sqlalchemy import select

from app.access import message_live
from app.ai.free_huddle_notes import summarize_free, summarize_groq
from app.ai.local_notes import summarize
from app.core.config import settings
from app.db.models import HuddleMember, HuddleSegment, HuddleSession, Message
from app.db.session import SessionLocal
from app.messages import service as messages

log = logging.getLogger(__name__)


async def _generate(session, meeting):
    members = list(
        await session.scalars(select(HuddleMember).where(HuddleMember.session_id == meeting.id))
    )
    speakers = [m.user_id for m in members if m.consented and m.share_notes]
    rows = list(
        await session.scalars(
            select(HuddleSegment)
            .where(
                HuddleSegment.session_id == meeting.id,
                HuddleSegment.channel_id == meeting.channel_id,
                HuddleSegment.user_id.in_(speakers),
            )
            .order_by(
                HuddleSegment.created_at,
                HuddleSegment.user_id,
                HuddleSegment.sequence,
                HuddleSegment.segment_id,
            )
        )
    )
    if not rows:
        return {"state": "empty"}
    partial = any(not m.share_notes or m.incomplete_reason for m in members)
    # Provider consent is per Huddle, per contributing speaker. Never infer new
    # Groq consent from prior OpenRouter or local-only choices.
    groq = {m.user_id for m in members if m.consented and m.share_notes and m.groq_notes}
    external = {m.user_id for m in members if m.consented and m.share_notes and m.openrouter_notes}
    utterances = [(row.speaker, row.text) for row in rows]
    action_evidence: list = []

    def bound_actions():
        # Preserve stable segment identity instead of trusting array positions
        # after the provider returns; a late final caption may reorder rows.
        return [{"text": item["text"], "sources": [
            (rows[i - 1].user_id, rows[i - 1].segment_id, rows[i - 1].revision)
            for i in item["sources"]
        ]} for item in action_evidence]
    if all(row.user_id in groq for row in rows):
        if settings.groq_free_plan_confirmed and settings.groq_api_key:
            generated_groq = await summarize_groq(utterances, settings.groq_api_key, action_evidence=action_evidence)
            if generated_groq:
                sections, model = generated_groq
                return {"state": "ready", "partial": partial, "engine": "groq",
                        "model": model, "_action_evidence": bound_actions(), **sections}
        # If Groq fails or is disabled, fall back locally, never to another provider.
    elif settings.openrouter_api_key and all(row.user_id in external for row in rows):
        generated = await summarize_free(utterances, settings.openrouter_api_key, action_evidence=action_evidence)
        if generated:
            return {"state": "ready", "partial": partial, "engine": "openrouter", "_action_evidence": bound_actions(), **generated}
    ranked = await asyncio.to_thread(summarize, [row.text for row in rows])
    if not any(ranked.values()):
        return {"state": "empty"}
    sections = {
        key: [f"{rows[index].speaker} · {text}" for index, text in items]
        for key, items in ranked.items()
    }
    return {"state": "ready", "partial": partial, "engine": "local", **sections}


async def publish_next() -> bool:
    """Lease one ended session. Restarts retry expired leases without duplicating a chat message."""
    from app.realtime.socket import public_message, sio

    now = datetime.now(UTC)
    async with SessionLocal() as session:
        meeting = await session.scalar(
            select(HuddleSession)
            .where(
                HuddleSession.notes_due_at <= now,
                HuddleSession.ended_at.is_not(None),
                HuddleSession.summary_message_id.is_not(None),
            )
            .order_by(HuddleSession.notes_due_at)
            .limit(1)
            .with_for_update(skip_locked=True)
        )
        if not meeting:
            return False
        attempt = (meeting.shared_notes or {}).get("attempt", 0) + 1
        lease = now + timedelta(minutes=5)
        meeting.notes_due_at = lease
        meeting.shared_notes = {"state": "pending", "attempt": attempt}
        meeting_id, channel_id = meeting.id, meeting.channel_id
        await session.commit()

        async def source():
            return await session.scalar(
                select(Message).where(
                    Message.id == meeting.summary_message_id,
                    Message.kind == "huddle",
                    Message.deleted_at.is_(None),
                    Message.huddle_session_id == meeting_id,
                    Message.channel_id == channel_id,
                    message_live(),
                )
            )

        if not await source():
            meeting.notes_due_at = None
            await session.commit()
            return True
        try:
            recap = await _generate(session, meeting)
        except Exception as exc:  # noqa: BLE001 - isolate failed recap jobs and retry with a bound
            await session.rollback()
            log.warning("Huddle recap %s failed (%s)", meeting_id, type(exc).__name__)
            retry = attempt < 3 and (not isinstance(exc, HTTPException) or exc.status_code >= 500)
            recap = {"state": "pending", "attempt": attempt} if retry else {"state": "failed"}

        meeting = await session.get(
            HuddleSession, meeting_id, with_for_update=True, populate_existing=True
        )
        if not meeting or meeting.notes_due_at != lease:
            return True
        message = await source()
        meeting.notes_due_at = (
            datetime.now(UTC) + timedelta(seconds=30 * attempt)
            if message and recap["state"] == "pending"
            else None
        )
        evidence = recap.pop("_action_evidence", [])
        meeting.shared_notes = recap if message else None
        if message and recap["state"] == "ready":
            from app.tasks.capture import capture_huddle

            try:
                async with session.begin_nested():
                    await capture_huddle(session, meeting, message, evidence)
            except Exception as exc:  # noqa: BLE001 - preserve recap if capture fails
                log.warning("Huddle task capture failed (%s)", type(exc).__name__)
        await session.commit()
        if message and meeting.notes_due_at is None:
            payload = await messages.message_out(session, message, message.author_id)
            await sio.emit("message:updated", public_message(payload), room=f"channel:{channel_id}")
            from app.tasks.router import announce_captured

            await announce_captured(session, message.id)
        return True

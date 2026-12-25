"""Socket.IO server. Event names mirror packages/shared/src/events.ts.

Rooms: `user:{id}` (all of a user's sockets), `channel:{id}` (live messages of an open channel),
`space:{id}` (presence and unread activity for spaces with an open channel). Direct-message
activity and presence go to each participant's `user:{id}` room instead.
"""

import json
import logging
import time
from datetime import UTC, datetime, timedelta
from functools import wraps

import jwt
import socketio
from fastapi import HTTPException
from pydantic import ValidationError
from socketio.exceptions import ConnectionRefusedError
from sqlalchemy import or_, select

from app.auth.security import decode_access_token
from app.calls import invitations
from app.calls import service as calls
from app.calls import sessions as meetings
from app.calls.schemas import (
    CallIn,
    CaptionIn,
    CaptureIn,
    InvitationIn,
    MediaReadyIn,
    ReactIn,
    SignalIn,
    StateIn,
)
from app.core.config import settings
from app.db.models import (
    Channel,
    ChannelMember,
    ChannelType,
    Doc,
    DocVersion,
    HuddleMember,
    HuddleSession,
    Message,
    Post,
    Space,
    SpaceMember,
    SpaceType,
    User,
    new_id,
)
from app.db.session import SessionLocal, redis
from app.dms.service import participant_ids, partner_ids
from app.messages import service
from app.messages.schemas import (
    ChannelIn,
    EditIn,
    MessageIn,
    PinIn,
    PollVoteIn,
    ReactionIn,
    ReadIn,
    SendIn,
    SpaceIn,
    SyncIn,
    ThreadReadIn,
)
from app.messages.threads import mark_thread_read, thread_participants
from app.notifications import service as notifications
from app.realtime import presence
from app.spaces.service import member_for
from app.users.blocks import blocked_among

log = logging.getLogger("hive.realtime")

sio = socketio.AsyncServer(
    async_mode="asgi", cors_allowed_origins=[settings.web_origin],
    client_manager=socketio.AsyncRedisManager(
        settings.redis_url, channel=settings.socketio_channel
    ),
)
typing_times: dict[str, dict[str, float]] = {}
TYPING_TTL = 5.0


def typing_key(channel_id: str) -> str:
    return f"{settings.socketio_channel}:typing:{channel_id}"


def typing_member(user_id: str, sid: str) -> str:
    return f"{user_id}:{sid}"


async def forget_typing(channel_id: str, user_id: str, sid: str) -> bool:
    """Remove this device only; return True if no other device is typing as this user."""
    key = typing_key(channel_id)
    now = time.time()
    async with redis.pipeline(transaction=True) as pipe:
        _, _, remaining = await pipe.zrem(key, typing_member(user_id, sid)).zremrangebyscore(key, "-inf", now).zrangebyscore(key, now, "+inf").execute()
    return not any(entry.startswith(f"{user_id}:") for entry in remaining)


async def replay_typing(session, channel_id: str, viewer_id: str, sid: str) -> None:
    """A late joiner receives a bounded snapshot of still-authorized active typers."""
    key = typing_key(channel_id)
    now = time.time()
    entries = await redis.zrevrangebyscore(key, "+inf", now, start=0, num=12, withscores=True)
    seen = {viewer_id}
    for entry, _ in entries:
        user_id, _ = entry.split(":", 1)
        if user_id in seen:
            continue
        seen.add(user_id)
        actor = await session.get(User, user_id)
        if actor is None:
            continue
        try:
            # A user removed from a private channel must never be replayed from ephemeral state.
            await service.writable(session, channel_id, user_id)
        except HTTPException:
            continue
        score = await redis.zscore(key, entry)
        remaining = int((score - time.time()) * 1000) if score is not None else 0
        if remaining <= 0:
            continue
        await sio.emit("typing", {"channelId": channel_id, "user": {"id": actor.id, "username": actor.username, "avatar_url": actor.avatar_url}, "typing": True, "expiresInMs": remaining}, to=sid)



async def broadcast_presence(user_id: str, online: bool) -> None:
    async with SessionLocal() as session:
        spaces = list(await session.scalars(
            select(SpaceMember.space_id).where(SpaceMember.user_id == user_id)
        ))
        partners = await partner_ids(session, user_id)
    event = {"userId": user_id, "online": online}
    for space_id in spaces:
        await sio.emit("presence", event, room=f"space:{space_id}")
    for partner in partners:
        await sio.emit("presence", event, room=f"user:{partner}")


@sio.event
async def connect(sid: str, environ: dict, auth: dict | None = None) -> None:
    if isinstance(auth, dict) and "token" in auth:
        try:
            payload = decode_access_token(auth["token"])
        except (jwt.InvalidTokenError, TypeError):
            raise ConnectionRefusedError("unauthorized") from None
        async with SessionLocal() as session:
            user = await session.get(User, payload["sub"])
            if user is None:
                raise ConnectionRefusedError("unauthorized")
            hidden = user.appear_offline
            await sio.save_session(sid, {"user_id": user.id, "username": user.username})
        await sio.enter_room(sid, f"user:{user.id}")
        # People who appear offline connect silently.
        if await presence.add_socket(user.id, sid) and not hidden:
            await broadcast_presence(user.id, True)
    log.info("socket connected %s", sid)


@sio.event
async def disconnect(sid: str, *args: object) -> None:
    identity = await sio.get_session(sid)
    user_id = identity.get("user_id")
    if user_id and await presence.remove_socket(user_id, sid):
        async with SessionLocal() as session:
            user = await session.get(User, user_id)
        if user is not None and not user.appear_offline:
            await broadcast_presence(user_id, False)
    await leave_call(sid, disconnected=True)
    signal_counts.pop(sid, None)
    typing_channels = typing_times.pop(sid, {})
    if user_id:
        for channel_id in typing_channels:
            await forget_typing(channel_id, user_id, sid)
    log.info("socket disconnected %s", sid)


@sio.on("rtt:ping")
async def ping(sid: str, data: object = None) -> dict:
    return {"serverTime": int(time.time() * 1000)}


ERROR_CODES = {401: "unauthorized", 403: "forbidden", 404: "not_found", 409: "full",
               429: "rate_limited"}


def chat_event(name, schema):
    """Register a handler that gets a validated payload, a DB session and the user, and whose
    result (or error) is sent back as the ack: {"ok": true, ...} / {"ok": false, "error": ...}."""
    def decorate(handler):
        @wraps(handler)
        async def wrapped(sid, data=None):
            try:
                identity = await sio.get_session(sid)
                if not identity.get("user_id"):
                    raise HTTPException(401, "Log in to chat")
                payload = schema.model_validate(data)
                async with SessionLocal() as session:
                    user = await session.get(User, identity["user_id"])
                    if user is None:
                        raise HTTPException(401, "Log in to chat")
                    return {"ok": True, **(await handler(sid, payload, session, user) or {})}
            except ValidationError:
                return {"ok": False, "error": {"code": "invalid", "message": "Invalid input"}}
            except HTTPException as error:
                code = ERROR_CODES.get(error.status_code, "invalid")
                return {"ok": False, "error": {"code": code, "message": error.detail.get("message", "Request rejected") if isinstance(error.detail, dict) else error.detail}}
        sio.on(name)(wrapped)
        return wrapped
    return decorate


@chat_event("channel:join", ChannelIn)
async def join(sid, data, session, user):
    channel, member = await service.readable(session, data.channelId, user.id)
    if channel.space_id is not None and member is None:
        # Serialize a public visitor join with the admin's public-chat privacy transition.
        space = await session.get(Space, channel.space_id, with_for_update=True, populate_existing=True)
        if space is None or not space.public_chat:
            raise HTTPException(403, "Join this community to read its chat")
    await sio.enter_room(sid, f"channel:{channel.id}")
    if channel.space_id is not None:
        await sio.enter_room(sid, f"space:{channel.space_id}")
        if member is not None:
            await sio.enter_room(sid, f"member-space:{channel.space_id}")
    await replay_typing(session, channel.id, user.id, sid)
    return {"channelId": channel.id}


@chat_event("channel:leave", ChannelIn)
async def leave(sid, data, session, user):
    await sio.leave_room(sid, f"channel:{data.channelId}")
    times = typing_times.get(sid, {})
    if times.pop(data.channelId, None) is not None and await forget_typing(data.channelId, user.id, sid):
        await sio.emit("typing", {"channelId": data.channelId, "user": {"id": user.id, "username": user.username, "avatar_url": user.avatar_url}, "typing": False}, room=f"channel:{data.channelId}", skip_sid=sid)


@chat_event("message:send", SendIn)
async def send(sid, data, session, user):
    message, inserted, parent = await service.send(session, user, data)
    if inserted:
        await broadcast_message(session, user, message, parent)
    return {"message": message}


def public_message(message):
    """Viewer-specific channel names and votes never travel in a shared room payload."""
    return {**message, "channelLinks": [], "poll": {**message["poll"], "myVote": None} if message.get("poll") else None}


async def broadcast_message(session, user, message, parent=None, source=None):
    """`source` marks messages written by apps ("app") or workflows ("workflow"); the latter never
    start workflows."""
    from app.apps.events import after_message
    from app.messages.composer import notify_mentions
    await notify_mentions(session, message)
    await notifications.notify_message(session, message, user, parent)
    room = f"channel:{message['channel_id']}"
    await sio.emit("message:new", public_message(message), room=room)
    if parent is not None:
        await sio.emit("message:updated", public_message(parent), room=room)
        # Everyone in the thread hears about it, even without the channel open.
        activity = {"parentId": parent["id"], "channelId": message["channel_id"],
                    "messageId": message["id"], "authorId": user.id}
        parent_row = await session.get(Message, parent["id"])
        for participant in await thread_participants(session, parent_row):
            await sio.emit("thread:activity", activity, room=f"user:{participant}")
        channel = await session.get(Channel, message["channel_id"])
        if channel.type != ChannelType.dm:
            await emit_space_activity(session, channel)
    else:
        channel = await session.get(Channel, message["channel_id"])
        activity = {"channelId": channel.id, "messageId": message["id"], "authorId": user.id}
        if channel.type == ChannelType.dm:
            for participant in await participant_ids(session, channel.id):
                await sio.emit("dm:activity", activity, room=f"user:{participant}")
        else:
            await emit_channel_activity(session, channel, activity)
    # The message and any notifications are already durable. Release the
    # transaction opened by serialization/recipient reads before app/workflow
    # hooks acquire their own sessions. Otherwise every concurrent sender can
    # hold one connection while waiting for a second from the bounded pool.
    await session.commit()
    await after_message(message, source)
    if source is None and not user.is_system and not user.is_bot:
        from app.tasks.router import announce_captured

        await announce_captured(session, message["id"])


async def emit_space_activity(session, channel: Channel) -> None:
    """Refresh personal totals without requiring an open space or thread."""
    from datetime import UTC, datetime

    from sqlalchemy import or_

    recipients = select(SpaceMember.user_id).where(SpaceMember.space_id == channel.space_id,
        or_(SpaceMember.banned_until.is_(None), SpaceMember.banned_until <= datetime.now(UTC)))
    if channel.is_private:
        recipients = recipients.where(SpaceMember.user_id.in_(select(ChannelMember.user_id).where(ChannelMember.channel_id == channel.id)))
    rooms = [f"user:{user_id}" for user_id in await session.scalars(recipients)]
    if rooms:
        await sio.emit("space:activity", {"spaceId": channel.space_id}, room=rooms)


async def emit_channel_activity(session, channel: Channel, activity: dict) -> None:
    """Public channels tell the whole space; private ones only tell their own members."""
    await emit_space_activity(session, channel)
    if not channel.is_private:
        space = await session.get(Space, channel.space_id, populate_existing=True)
        room = f"space:{channel.space_id}" if space and space.public_chat else f"member-space:{channel.space_id}"
        await sio.emit("channel:activity", activity, room=room)
        return
    member_ids = await session.scalars(
        select(ChannelMember.user_id).where(ChannelMember.channel_id == channel.id)
    )
    for member_id in member_ids:
        await sio.emit("channel:activity", activity, room=f"user:{member_id}")


@chat_event("message:edit", EditIn)
async def edit(sid, data, session, user):
    message = await service.change(session, user, data.messageId, data.body)
    await sio.emit("message:updated", public_message(message), room=f"channel:{message['channel_id']}")
    from app.messages.composer import notify_mentions
    await notify_mentions(session, message)
    return {"message": message}


@chat_event("message:delete", MessageIn)
async def delete(sid, data, session, user):
    message = await service.change(session, user, data.messageId, None)
    await sio.emit("message:deleted", {
        "id": message["id"], "channelId": message["channel_id"], "parentId": message["parent_id"],
    }, room=f"channel:{message['channel_id']}")


@chat_event("message:hide", MessageIn)
async def hide_message(sid, data, session, user):
    hidden = await service.hide_for_user(session, user, data.messageId)
    await sio.emit("message:hidden", hidden, room=f"user:{user.id}")
    return hidden

@chat_event("message:pin", PinIn)
async def pin_message(sid, data, session, user):
    result = await service.pin_message(
        session,
        user,
        data.messageId,
        data.scope,
    )

    room = (
        f"user:{user.id}"
        if data.scope == "personal"
        else f"channel:{result['channelId']}"
    )

    await sio.emit(
        "message:pins_updated",
        {"channelId": result["channelId"]},
        room=room,
    )

    return result


@chat_event("message:unpin", PinIn)
async def unpin_message(sid, data, session, user):
    result = await service.unpin_message(
        session,
        user,
        data.messageId,
        data.scope,
    )

    room = (
        f"user:{user.id}"
        if data.scope == "personal"
        else f"channel:{result['channelId']}"
    )

    await sio.emit(
        "message:pins_updated",
        {"channelId": result["channelId"]},
        room=room,
    )

    return result


@chat_event("message:pins", ChannelIn)
async def list_message_pins(sid, data, session, user):
    return await service.list_pins(
        session,
        user,
        data.channelId,
    )
@chat_event("reaction:toggle", ReactionIn)
async def react(sid, data, session, user):
    update = await service.toggle_reaction(session, user, data.messageId, data.emoji)
    await sio.emit("reaction:updated", update, room=f"channel:{update['channelId']}")
    mine = next((r for r in update["reactions"] if r["emoji"] == data.emoji), None)
    await notifications.notify_reaction(
        session, user, data.messageId, mine is not None and user.id in mine["user_ids"]
    )
    if mine is not None and user.id in mine["user_ids"]:
        from app.workflows import engine

        await engine.on_reaction(update["channelId"], data.messageId, user.id, data.emoji)
    return update


@chat_event("read:update", ReadIn)
async def read(sid, data, session, user):
    marker = await service.mark_read(session, user, data.channelId, data.messageId)
    # Other tabs and devices of the same user clear their badge too.
    await sio.emit("read:updated", {"channelId": data.channelId, "lastReadId": marker},
                   room=f"user:{user.id}", skip_sid=sid)
    return {"lastReadId": marker}


@chat_event("thread:read", ThreadReadIn)
async def thread_read(sid, data, session, user):
    marker = await mark_thread_read(session, user, data.parentId, data.messageId)
    await sio.emit("thread:read", {"parentId": data.parentId, "lastReadId": marker},
                   room=f"user:{user.id}", skip_sid=sid)
    parent = await session.get(Message, data.parentId)
    channel = await session.get(Channel, parent.channel_id)
    if channel.space_id is not None:
        await sio.emit("space:activity", {"spaceId": channel.space_id}, room=f"user:{user.id}")
    return {"lastReadId": marker}


@chat_event("space:watch", SpaceIn)
async def watch_space(sid, data, session, user):
    """Follow a space's channel activity and presence without opening one of its channels."""
    space = await session.get(Space, data.spaceId)
    member = await member_for(session, space.id, user.id) if space else None
    if space is None or (space.type == SpaceType.workspace and member is None):
        raise HTTPException(404, "Space not found")
    await sio.enter_room(sid, f"space:{space.id}")
    if member is not None:
        await sio.enter_room(sid, f"member-space:{space.id}")


@chat_event("space:unwatch", SpaceIn)
async def unwatch_space(sid, data, session, user):
    await sio.leave_room(sid, f"space:{data.spaceId}")
    await sio.leave_room(sid, f"member-space:{data.spaceId}")


@sio.on("post:watch")
async def watch_post(sid: str, data: object = None) -> dict:
    if not isinstance(data, dict) or "postId" not in data:
        return {"ok": False, "error": {"code": "invalid", "message": "Invalid input"}}
    post_id = data["postId"]
    identity = await sio.get_session(sid) or {}
    user_id = identity.get("user_id")
    async with SessionLocal() as session:
        post = await session.get(Post, post_id)
        if post is None:
            return {"ok": False, "error": {"code": "not_found", "message": "Post not found"}}
        if post.channel_id or not user_id:
            from app.posts.service import visible_post

            try:
                await visible_post(session, post, user_id)
            except HTTPException:
                return {"ok": False, "error": {"code": "not_found", "message": "Post not found"}}
        else:
            space = await session.get(Space, post.space_id)
            if space is None or (
                space.type == SpaceType.workspace
                and await member_for(session, space.id, user_id) is None
            ):
                return {"ok": False, "error": {"code": "not_found", "message": "Post not found"}}
        # Channel-scoped posts mirror channel privacy; serialize visitor subscription
        # with the public-chat policy change, including anonymous public readers.
        if post.channel_id:
            channel = await session.get(Channel, post.channel_id)
            if channel and channel.space_id and not await member_for(session, channel.space_id, user_id):
                space = await session.get(Space, channel.space_id, with_for_update=True, populate_existing=True)
                if space is None or not space.public_chat or channel.is_private:
                    return {"ok": False, "error": {"code": "not_found", "message": "Post not found"}}
        await sio.enter_room(sid, f"post:{post_id}")
    return {"ok": True}


@sio.on("post:unwatch")
async def unwatch_post(sid: str, data: object = None) -> dict:
    if isinstance(data, dict) and "postId" in data:
        await sio.leave_room(sid, f"post:{data['postId']}")
    return {"ok": True}


@chat_event("sync", SyncIn)
async def sync(sid, data, session, user):
    return {"channels": await service.sync(session, user.id, data.channels)}


async def typing(sid, data, session, user, active):
    await service.writable(session, data.channelId, user.id)
    times = typing_times.setdefault(sid, {})
    if active:
        now = time.monotonic()
        if now - times.get(data.channelId, -3) < 3:
            return
        times[data.channelId] = now
        key = typing_key(data.channelId)
        wall_time = time.time()
        async with redis.pipeline(transaction=True) as pipe:
            await pipe.zremrangebyscore(key, "-inf", wall_time).zadd(key, {
                typing_member(user.id, sid): wall_time + TYPING_TTL,
            }).expire(key, int(TYPING_TTL) + 1).execute()
    else:
        times.pop(data.channelId, None)
        if not await forget_typing(data.channelId, user.id, sid):
            return
    payload = {
        "channelId": data.channelId, "user": {"id": user.id, "username": user.username, "avatar_url": user.avatar_url},
        "typing": active,
    }
    await session.commit()  # release the database connection before realtime fan-out
    await sio.emit("typing", payload, room=f"channel:{data.channelId}", skip_sid=sid)


@chat_event("typing:start", ChannelIn)
async def typing_start(sid, data, session, user):
    await typing(sid, data, session, user, True)


@chat_event("typing:stop", ChannelIn)
async def typing_stop(sid, data, session, user):
    await typing(sid, data, session, user, False)


async def user_sockets(user_id: str) -> set[str]:
    """All socket ids of a user. The user room supplies local sockets; Redis also tracks
    sockets on other instances."""
    sockets = {sid for sid, _ in sio.manager.get_participants("/", f"user:{user_id}")}
    sockets.update(await presence.socket_ids(user_id))
    return sockets


async def evict_from_channel(user_id: str, channel_id: str) -> None:
    """Stop live messages of one channel for a user who lost access to it."""
    await leave_calls_in(user_id, [channel_id])
    async with SessionLocal() as session:
        post_ids = list(await session.scalars(select(Post.id).where(Post.channel_id == channel_id)))
    for sid in await user_sockets(user_id):
        await sio.leave_room(sid, f"channel:{channel_id}")
        for post_id in post_ids:
            await sio.leave_room(sid, f"post:{post_id}")


# Calls (WebRTC signalling) ----------------------------------------------------------------

signal_counts: dict[str, tuple[float, int]] = {}
SIGNALS_PER_WINDOW = 200
SIGNAL_WINDOW = 10.0


async def call_audience(session, channel: Channel) -> list[str]:
    """Rooms that may see who is in a call: exactly the people who can read the channel."""
    from datetime import UTC, datetime

    from sqlalchemy import or_

    if channel.type == ChannelType.dm:
        return [f"user:{person}" for person in await participant_ids(session, channel.id)]
    space = await session.get(Space, channel.space_id)
    if space is None:
        return []
    if not channel.is_private and (space.type == SpaceType.workspace or space.public_chat):
        return [f"space:{channel.space_id}"]
    people = select(SpaceMember.user_id).where(
        SpaceMember.space_id == channel.space_id,
        or_(SpaceMember.banned_until.is_(None), SpaceMember.banned_until <= datetime.now(UTC)),
    )
    if channel.is_private:
        people = people.where(
            SpaceMember.user_id.in_(select(ChannelMember.user_id).where(ChannelMember.channel_id == channel.id))
        )
    return [f"user:{person}" for person in await session.scalars(people)]


async def call_invitation_recipients(session, channel: Channel) -> list[str]:
    """Return active people who may receive an invitation for this exact huddle.

    A workspace channel is not a direct-contact request: it notifies only its
    authorized members, including the explicit member list for private channels.
    This deliberately excludes community visitors who can merely read public chat.
    """
    if channel.type == ChannelType.dm:
        return await participant_ids(session, channel.id)
    people = select(SpaceMember.user_id).where(
        SpaceMember.space_id == channel.space_id,
        or_(SpaceMember.banned_until.is_(None), SpaceMember.banned_until <= datetime.now(UTC)),
    )
    if channel.is_private:
        people = people.where(
            SpaceMember.user_id.in_(select(ChannelMember.user_id).where(ChannelMember.channel_id == channel.id))
        )
    return list(await session.scalars(people))


async def announce_participants(channel_id: str) -> None:
    """Tell sidebars who is in a call, but only people who can read that channel."""
    summary = await calls.summary(channel_id)
    async with SessionLocal() as session:
        channel = await session.get(Channel, channel_id)
        if channel is None:
            return
        for room in await call_audience(session, channel):
            await sio.emit("call:participants", summary, room=room)


async def post_huddle_summary(channel_id: str, author_id: str, huddle: dict) -> None:
    """Posts "A huddle happened..." into a text channel or conversation once it has ended."""
    names = huddle["names"]
    if len(names) < 2:
        return  # nobody joined, so there was no conversation worth a line in the chat
    async with SessionLocal() as session:
        channel = await session.get(Channel, channel_id)
        if channel is None or channel.type == ChannelType.voice:
            return
        started = datetime.fromisoformat(huddle["startedAt"]) if huddle.get("startedAt") else datetime.now(UTC) - timedelta(seconds=huddle["seconds"])
        body = calls.huddle_text(names, huddle["seconds"])
        meeting = None
        shared = False
        if huddle.get('sessionId'):
            meeting = await session.get(HuddleSession, huddle['sessionId'], with_for_update=True)
            if not meeting or meeting.channel_id != channel_id or meeting.summary_message_id:
                return
            shared = bool(await session.scalar(select(HuddleMember.user_id).where(
                HuddleMember.session_id == meeting.id, HuddleMember.share_notes.is_(True)).limit(1)))
            if shared:
                meeting.shared_notes = {"state": "pending"}
                meeting.notes_due_at = datetime.now(UTC)
        # Shared AI recaps never publish a raw transcript document.
        doc = None if shared else await save_huddle_notes(session, channel, author_id, names, huddle, started)
        if doc is not None:
            body += f" [Open the meeting notes]({settings.web_origin}/home?c={channel_id}&doc={doc.id})"
        message = Message(channel_id=channel_id, author_id=author_id, kind="huddle",
                          body=body, huddle_started_at=started, huddle_session_id=huddle.get("sessionId"))
        session.add(message)
        await session.flush()
        if meeting:
            meeting.summary_message_id = message.id
        await session.commit()
        out = await service.message_out(session, message, author_id)
        if doc is not None:
            event = {"action": "created", "docId": doc.id, "channelId": channel_id, "version": doc.version,
                     "updatedBy": {"id": author_id, "username": names[-1]}}
            for room in await call_audience(session, channel):
                await sio.emit("doc:updated", event, room=room)
    await sio.emit("message:new", out, room=f"channel:{channel_id}")


async def save_huddle_notes(session, channel: Channel, author_id: str, names: list[str], huddle: dict,
                            started: datetime) -> Doc | None:
    """Turns the huddle's captions into a Doc in the same channel, so everyone there can read them."""
    lines = huddle.get("notes") or []
    if not lines:
        return None
    when = started.strftime("%d %b %Y, %H:%M UTC")
    blocks = [
        {"id": "b0", "type": "callout", "emoji": "🎧",
         "text": "Raw transcript from consenting participants, not AI-generated notes. Browser recognition may omit or misrecognize speech. " +
                 ("Capture interruptions were reported; this transcript is incomplete. " if any(item.get('incompleteReason') for item in huddle.get('coverage', [])) else "") +
                 ("Not all participants consented to transcription. " if any(not item.get('consented') for item in huddle.get('coverage', [])) else "")},
        {"id": "b1", "type": "paragraph", "text": f"When: {when} · Length: {calls.format_duration(huddle['seconds'])}"},
        {"id": "b2", "type": "paragraph", "text": f"People: {', '.join(names)}"},
        {"id": "b3", "type": "heading", "level": 2, "text": "Transcript"},
    ] + [{"id": f"t{index}", "type": "paragraph", "text": f"{line['who']}: {line['text']}"[:4000]}
         for index, line in enumerate(lines)]
    now = datetime.now(UTC)
    doc = Doc(id=new_id(), channel_id=channel.id, huddle_session_id=huddle.get("sessionId"), title=f"Huddle notes · {started.strftime('%d %b %Y')}",
              emoji="🎧", body=blocks, version=1, created_by=author_id, updated_by=author_id, updated_at=now)
    session.add(doc)
    session.add(DocVersion(id=new_id(), doc_id=doc.id, version=1, title=doc.title, emoji=doc.emoji,
                           body=blocks, saved_by=author_id))
    return doc


async def announce_transcription(channel_id):
    state = await calls.transcription_state(channel_id)
    if state["changed"]:
        await sio.emit("call:disclosure", {"channelId": channel_id, "id": f"transcription:{channel_id}:{state['meetingId']}:{state['version']}",
                       "event": state["event"], "active": state["active"], "notesActive": state["notesActive"]}, room=f"call:{channel_id}")
    return state


async def leave_call(sid: str, disconnected=False) -> None:
    if not disconnected:
        await invitations.expire_or_cancel(sid=sid)
    left = await calls.remove(sid, disconnected=disconnected)
    if left is None:
        return
    channel_id, entry, huddle = left
    if not disconnected and entry.get("userId"):
        await invitations.ended(channel_id, entry["userId"])
    await sio.leave_room(sid, f"call:{channel_id}")
    await sio.emit("call:peer-left", {"channelId": channel_id, "sid": sid}, room=f"call:{channel_id}")
    if huddle is None:
        await announce_transcription(channel_id)
    await announce_participants(channel_id)
    if huddle is not None and entry.get("userId"):
        await post_huddle_summary(channel_id, entry["userId"], huddle)


async def leave_calls_in(user_id: str, channel_ids: list[str]) -> None:
    """Drops every socket of a user out of the calls of channels they lost access to."""
    for sid in await user_sockets(user_id):
        current = await calls.current_call(sid)
        if current in channel_ids:
            await leave_call(sid)
            await sio.emit("call:removed", {"channelId": current}, to=sid)


@chat_event("call:join", CallIn)
async def call_join(sid, data, session, user):
    accepted = None
    if data.invitationId:
        accepted = await invitations.get(data.invitationId)
        if accepted['channelId'] != data.channelId or accepted['acceptedBy'] != user.id or accepted['acceptedSid'] != sid or accepted['status'] not in ('accepted', 'connecting'):
            raise HTTPException(403, 'This invitation is not reserved for this device')
    channel = await calls.check_access(session, data.channelId, user, direct_contact=accepted is None)
    # Access checks are read-only. The following room/session operations acquire
    # independent DB sessions; don't hold a pool slot while waiting for those.
    await session.commit()
    current = await calls.current_call(sid)
    if current and current != channel.id:
        await leave_call(sid)  # one call per socket: joining another leaves the first
    peers = [{"sid": peer_sid, **entry}
             for peer_sid, entry in (await calls.participants(channel.id)).items() if peer_sid != sid]
    entry = await calls.add(channel.id, sid, user)
    await invitations.accept_for(channel.id, user.id, sid)
    await sio.enter_room(sid, f"call:{channel.id}")
    await sio.emit("call:peer-joined", {"channelId": channel.id, "sid": sid, **entry},
                   room=f"call:{channel.id}", skip_sid=sid)
    await announce_participants(channel.id)
    state = await announce_transcription(channel.id)
    return {"channelId": channel.id, "iceServers": calls.ice_servers(user.id), "peers": peers, "transcription": state,
            "sessionId": entry["sessionId"], "startedAt": entry["startedAt"],
            "coverage": await meetings.coverage(session, entry["sessionId"]),
            "transcript": await meetings.transcript(session, await session.get(HuddleSession, entry["sessionId"]))}


@chat_event("call:leave", CallIn)
async def call_leave(sid, data, session, user):
    if await calls.current_call(sid) == data.channelId:
        # The authenticated user lookup only opened a read transaction; leave
        # and summary helpers create their own database sessions.
        await session.commit()
        await leave_call(sid)


@chat_event("call:signal", SignalIn)
async def call_signal(sid, data, session, user):
    """Relays an SDP offer/answer or ICE candidate to one peer, only inside the same call."""
    if len(json.dumps(data.data)) > calls.MAX_SIGNAL_BYTES:
        raise HTTPException(422, "Signal too large")
    started, count = signal_counts.get(sid, (time.monotonic(), 0))
    if time.monotonic() - started > SIGNAL_WINDOW:
        started, count = time.monotonic(), 0
    if count >= SIGNALS_PER_WINDOW:
        raise HTTPException(429, "Too many signalling messages")
    signal_counts[sid] = (started, count + 1)
    room = await calls.participants(data.channelId)
    if sid not in room or data.to not in room:
        raise HTTPException(403, "Both sides must be in this call")
    await sio.emit("call:signal", {"channelId": data.channelId, "from": sid, "userId": user.id,
                                   "data": data.data}, to=data.to)


@chat_event("call:state", StateIn)
async def call_state(sid, data, session, user):
    participant = (await calls.participants(data.channelId)).get(sid)
    if not participant:
        raise HTTPException(403, "You are not in this call")
    if (data.openRouterNotes or data.groqNotes) and not data.shareNotes:
        raise HTTPException(409, "Confirm sharing before enabling external AI notes")
    if data.openRouterNotes and data.groqNotes:
        raise HTTPException(409, "Choose one external AI notes provider")
    if data.shareNotes and (not data.captions or not data.notesSessionId or
                            data.notesSessionId != participant.get("sessionId")):
        raise HTTPException(409, "Confirm sharing in the current Huddle")
    if data.captions is not None:
        await calls.caption_consent(data.channelId, sid, user.id, data.captions)
    changes = data.model_dump(exclude_none=True, exclude={
        "channelId", "shareNotes", "openRouterNotes", "groqNotes", "notesSessionId"})
    if data.captions is not None:
        member = await session.get(HuddleMember, (participant['sessionId'], user.id))
        if member:
            member.consented = member.consented or data.captions
            if data.captions and data.shareNotes and participant['sessionId'] == data.notesSessionId:
                member.share_notes = True
                member.openrouter_notes = data.openRouterNotes
                member.groq_notes = data.groqNotes
            if not data.captions and member.capture_state not in ('stopped', 'inactive'):
                member.capture_state = 'stopped'
            await session.commit()
        changes["notes"] = bool(data.captions and member and member.share_notes)
    entry = await calls.update_state(data.channelId, sid, changes)
    if entry is None:
        raise HTTPException(403, "You are not in this call")
    await sio.emit("call:state", {"channelId": data.channelId, "sid": sid, **entry},
                   room=f"call:{data.channelId}")
    await announce_transcription(data.channelId)


@chat_event('call:capture-state', CaptureIn)
async def call_capture_state(sid, data, session, user):
    room = await calls.participants(data.channelId)
    if sid not in room or room[sid].get('sessionId') != data.sessionId:
        raise HTTPException(403, 'Join this Huddle before reporting capture state')
    if data.state in ('paused', 'draining', 'stopped'):
        await redis.set(f'{settings.socketio_channel}:caption-drain:{data.sessionId}:{user.id}', sid, ex=15)
    await meetings.status(session, data.sessionId, user.id, data.state, data.reason)
    await sio.emit('call:capture-state', {'sessionId': data.sessionId, 'channelId': data.channelId,
        'userId': user.id, 'state': data.state}, room=f'call:{data.channelId}')


@chat_event('call:transcript-sync', CallIn)
async def call_transcript_sync(sid, data, session, user):
    room = await calls.participants(data.channelId)
    if sid not in room:
        raise HTTPException(403, 'You are not in this Huddle')
    meeting, _ = await meetings.authorized(session, room[sid]['sessionId'], data.channelId, user.id)
    return {**meetings.meeting_out(meeting), 'segments': await meetings.transcript(session, meeting),
            'coverage': await meetings.coverage(session, meeting.id)}


@chat_event('call:media-ready', MediaReadyIn)
async def call_media_ready(sid, data, session, user):
    if await calls.current_call(sid) != data.channelId:
        raise HTTPException(403, 'Join the Huddle first')
    await invitations.media_ready(data.channelId, user.id, data.peerUserId)


def _call_limited(sid: str, kind: str, per_window: int) -> bool:
    """True when this socket sent too many `kind` events in the signalling window."""
    key = f"{sid}:{kind}"
    started, count = signal_counts.get(key, (time.monotonic(), 0))
    if time.monotonic() - started > SIGNAL_WINDOW:
        started, count = time.monotonic(), 0
    signal_counts[key] = (started, count + 1)
    return count >= per_window


@chat_event("call:react", ReactIn)
async def call_react(sid, data, session, user):
    """A quick emoji reaction shown over the sender's tile to everyone in the call."""
    if sid not in await calls.participants(data.channelId):
        raise HTTPException(403, "You are not in this call")
    if _call_limited(sid, "react", 20):
        raise HTTPException(429, "Too many reactions")
    await sio.emit("call:react", {"channelId": data.channelId, "sid": sid, "userId": user.id,
                                  "username": user.username, "emoji": data.emoji}, room=f"call:{data.channelId}")


@chat_event("call:caption", CaptionIn)
async def call_caption(sid, data, session, user):
    from app.calls.transcripts import publish_caption
    return await publish_caption(sid, data, session, user)



@chat_event("call:ring", CallIn)
async def call_ring(sid, data, session, user):
    """Ring authorized members of a direct conversation or text-channel Huddle."""
    channel = await calls.check_access(session, data.channelId, user)
    if channel.type == ChannelType.voice:
        raise HTTPException(422, "Voice channels cannot send a Huddle invitation")
    from app.availability.service import enforce

    if not await redis.set(f"{settings.socketio_channel}:ring:{channel.id}:{user.id}", 1, nx=True, ex=5):
        raise HTTPException(429, "Hold on a moment before ringing again")
    recipients = [person for person in await call_invitation_recipients(session, channel) if person != user.id]
    # Availability restrictions and user blocks apply to direct contact only;
    # a shared channel Huddle remains a workspace activity.
    if channel.type == ChannelType.dm:
        await enforce(session, channel.id, user.id, "huddles")
        recipients = [person for person in recipients if not await blocked_among(session, user.id, [person])]
    if not recipients:
        raise HTTPException(422, "There is nobody else eligible to invite to this Huddle")
    row = await invitations.create(channel.id, user.id, recipients, sid)
    await invitations.emit(row)
    return row


@chat_event("call:respond", InvitationIn)
async def call_respond(sid, data, session, user):
    return await invitations.resolve(data.invitationId, user.id, data.action, sid=sid)




async def evict_from_space(user_id: str, space_id: str) -> None:
    """Stop live updates for a user who lost access to a space (left, kicked)."""
    async with SessionLocal() as session:
        channels = list(await session.scalars(select(Channel.id).where(Channel.space_id == space_id)))
        post_ids = list(await session.scalars(select(Post.id).where(Post.space_id == space_id)))
    await leave_calls_in(user_id, channels)
    for sid in await user_sockets(user_id):
        await sio.leave_room(sid, f"space:{space_id}")
        await sio.leave_room(sid, f"member-space:{space_id}")
        for channel_id in channels:
            await sio.leave_room(sid, f"channel:{channel_id}")
        for post_id in post_ids:
            await sio.leave_room(sid, f"post:{post_id}")


async def evict_public_chat_visitors(session, space_id: str) -> None:
    """Called while the space policy row is locked and before closing public chat."""
    active = set(await session.scalars(select(SpaceMember.user_id).where(
        SpaceMember.space_id == space_id,
        or_(SpaceMember.banned_until.is_(None), SpaceMember.banned_until <= datetime.now(UTC)),
    )))
    channels = list(await session.scalars(select(Channel.id).where(Channel.space_id == space_id)))
    # Presence is shared through Redis, not the local socket manager alone.
    prefix = f"{settings.socketio_channel}:user-sockets:"
    async for key in redis.scan_iter(match=f"{prefix}*"):
        user_id = key[len(prefix):]
        if user_id in active:
            continue
        for sid in await user_sockets(user_id):
            for channel_id in channels:
                await sio.leave_room(sid, f"channel:{channel_id}")
    # Anonymous public visitors can also subscribe to channel posts. Closing only
    # channel-post rooms prevents subsequent private comments reaching those visitors.
    # Members can re-open the post; public community-wide posts remain untouched.
    for post_id in await session.scalars(select(Post.id).where(Post.channel_id.in_(channels))):
        await sio.close_room(f"post:{post_id}")


@chat_event("poll:vote", PollVoteIn)
async def poll_vote(sid, data, session, user):
    return await update_poll(session, user, data.messageId, data.optionId, data.optionIds)


@chat_event("poll:close", MessageIn)
async def poll_close(sid, data, session, user):
    return await update_poll(session, user, data.messageId, close=True)


async def update_poll(session, user, message_id, option_id=None, option_ids=None, close=False):
    from app.messages.composer import vote
    channel_id, poll = await vote(session, user, message_id, option_id, option_ids, close)
    await sio.emit("poll:updated", {"messageId": message_id, "counts": poll["counts"], "total": poll["total"], "closedAt": poll["closedAt"]}, room=f"channel:{channel_id}")
    return {"messageId": message_id, "poll": poll}

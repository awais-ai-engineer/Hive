import asyncio
import base64
import hashlib
import hmac
import time

import pytest

from app.calls.service import format_duration, huddle_text, ice_servers, meta_key, room_key, sid_key
from app.core.config import settings
from app.db.models import Channel, ChannelType, MemberRole, SpaceMember
from app.db.session import SessionLocal, redis
from tests.helpers import call, connected, create_account, event, quiet


def test_dynamic_turn_credentials_are_per_user_and_time_limited(monkeypatch):
    monkeypatch.setattr(settings, "ice_servers", '[{"urls":"stun:stun.example.test:3478"}]')
    monkeypatch.setattr(settings, "turn_urls", "turn:turn.example.test:3478,turns:turn.example.test:5349")
    monkeypatch.setattr(settings, "turn_shared_secret", "test-only-shared-secret")
    monkeypatch.setattr(settings, "turn_credential_ttl_seconds", 600)
    result = ice_servers("user-123")
    assert result[0]["urls"] == "stun:stun.example.test:3478"
    turn = result[1]
    expiry, subject = turn["username"].split(":", 1)
    assert subject == "user-123" and int(expiry) > int(time.time())
    assert turn["urls"] == ["turn:turn.example.test:3478", "turns:turn.example.test:5349"]
    expected = base64.b64encode(hmac.new(b"test-only-shared-secret", turn["username"].encode(), hashlib.sha1).digest()).decode()
    assert hmac.compare_digest(turn["credential"], expected)
    assert turn["credentialType"] == "password"
    assert ice_servers("another-user")[1]["username"] != turn["username"]


def test_unauthenticated_turn_entries_are_never_returned(monkeypatch):
    monkeypatch.setattr(settings, "ice_servers", '[{"urls":"turn:relay.example.test:3478"}]')
    monkeypatch.setattr(settings, "turn_urls", "")
    monkeypatch.setattr(settings, "turn_shared_secret", "")
    assert ice_servers("user-123") == [{"urls": "stun:stun.l.google.com:19302"}]


def test_long_lived_turn_credentials_are_not_forwarded(monkeypatch):
    monkeypatch.setattr(settings, "ice_servers", '[{"urls":"turn:relay.example.test:3478","username":"static-user","credential":"long-lived-secret"}]')
    monkeypatch.setattr(settings, "turn_urls", "")
    assert ice_servers("user-123") == [{"urls": "stun:stun.l.google.com:19302"}]


async def voice_channel(space_id: str) -> str:
    async with SessionLocal() as session:
        channel = Channel(space_id=space_id, name="lounge", type=ChannelType.voice)
        session.add(channel)
        await session.commit()
        return channel.id


async def test_join_and_peers(client, setup_chat, live_server):
    alice, bob, _, _, _, _, space, _ = setup_chat
    lounge = await voice_channel(space["id"])
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, _):
        first = await call(a, "call:join", {"channelId": lounge})
        assert first["ok"] and first["peers"] == []
        assert first["iceServers"][0]["urls"].startswith("stun:")
        second = await call(b, "call:join", {"channelId": lounge})
        assert [peer["username"] for peer in second["peers"]] == ["alice"]
        joined = await event(aq["call:peer-joined"])
        assert joined["username"] == "bob" and joined["muted"] is False
        summary = (await client.get(f"/api/calls/{lounge}", headers={
            "Authorization": f"Bearer {alice['access_token']}"})).json()
        assert summary["count"] == 2 and {u["username"] for u in summary["users"]} == {"alice", "bob"}


async def test_permissions_and_limits(client, setup_chat, live_server):
    alice, bob, carol, ah, _, _, space, channel = setup_chat
    lounge = await voice_channel(space["id"])
    private = (await client.post("/api/spaces", headers=ah, json={
        "type": "workspace", "name": "Private", "slug": "private"})).json()
    private_lounge = await voice_channel(private["id"])
    dm = (await client.post("/api/dms", headers=ah, json={"usernames": ["bob"]})).json()["id"]
    async with connected(live_server, carol) as (c, _):
        # Carol hasn't joined the community: she can read it but not join its voice room.
        assert (await call(c, "call:join", {"channelId": lounge}))["error"]["code"] == "forbidden"
        assert (await call(c, "call:join", {"channelId": private_lounge}))["error"]["code"] == "not_found"
        assert (await call(c, "call:join", {"channelId": dm}))["error"]["code"] == "not_found"
    async with SessionLocal() as session:
        member = await session.get(SpaceMember, (space["id"], bob["user"]["id"]))
        member.role = MemberRole.guest
        await session.commit()
    async with connected(live_server, bob) as (b, _), connected(live_server, alice) as (a, _):
        assert (await call(b, "call:join", {"channelId": lounge}))["error"]["code"] == "forbidden"
        assert (await call(a, "call:join", {"channelId": channel}))["ok"]  # text channels get huddles
    async with connected(live_server) as (anonymous, _):
        assert (await call(anonymous, "call:join", {"channelId": lounge}))["error"]["code"] == "unauthorized"
    # Seventh participant: six of alice's tabs fill the room.
    sockets = []
    for _ in range(6):
        context = connected(live_server, alice)
        sockets.append(context)
        peer, _ = await context.__aenter__()
        assert (await call(peer, "call:join", {"channelId": lounge}))["ok"]
    try:
        async with connected(live_server, alice) as (extra, _):
            assert (await call(extra, "call:join", {"channelId": lounge}))["error"]["code"] == "full"
    finally:
        for context in sockets:
            await context.__aexit__(None, None, None)


async def test_signal_relay(client, setup_chat, live_server):
    alice, bob, carol, _, _, ch, space, _ = setup_chat
    await client.post("/api/spaces/chat/join", headers=ch)
    lounge = await voice_channel(space["id"])
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, bq), \
            connected(live_server, carol) as (c, cq):
        await call(a, "call:join", {"channelId": lounge})
        await call(b, "call:join", {"channelId": lounge})
        bob_sid = (await event(aq["call:peer-joined"]))["sid"]
        offer = {"type": "offer", "sdp": "v=0..."}
        assert (await call(a, "call:signal", {"channelId": lounge, "to": bob_sid, "data": offer}))["ok"]
        relayed = await event(bq["call:signal"])
        assert relayed["data"] == offer and relayed["userId"] == alice["user"]["id"]
        # Carol is not in the call: she can't send into it, and nobody can target her.
        assert (await call(c, "call:signal", {"channelId": lounge, "to": bob_sid, "data": offer}))["error"]["code"] == "forbidden"
        assert (await call(a, "call:signal", {"channelId": lounge, "to": c.get_sid(), "data": offer}))["error"]["code"] == "forbidden"
        await quiet(cq["call:signal"])
        huge = {"type": "offer", "sdp": "x" * (65 * 1024)}
        assert (await call(a, "call:signal", {"channelId": lounge, "to": bob_sid, "data": huge}))["error"]["code"] == "invalid"


async def test_leave_disconnect_and_switch(client, setup_chat, live_server):
    alice, bob, _, ah, _, _, space, _ = setup_chat
    lounge = await voice_channel(space["id"])
    dm = (await client.post("/api/dms", headers=ah, json={"usernames": ["bob"]})).json()["id"]
    async with connected(live_server, alice) as (a, aq):
        await call(a, "call:join", {"channelId": lounge})
        async with connected(live_server, bob) as (b, _):
            await call(b, "call:join", {"channelId": lounge})
            bob_sid = (await event(aq["call:peer-joined"]))["sid"]
        left = await event(aq["call:peer-left"])
        assert left == {"channelId": lounge, "sid": bob_sid}
        assert not await redis.hexists(room_key(lounge), bob_sid)
        assert await redis.get(sid_key(bob_sid)) is None
        # Joining another call leaves the first one.
        await call(a, "call:join", {"channelId": dm})
        assert await redis.hlen(room_key(lounge)) == 0
        assert (await call(a, "call:leave", {"channelId": dm}))["ok"]
        assert await redis.hlen(room_key(dm)) == 0


async def test_state_and_ring(client, setup_chat, live_server):
    alice, bob, carol, ah, _, ch, space, _ = setup_chat
    await client.post("/api/spaces/chat/join", headers=ch)
    lounge = await voice_channel(space["id"])
    dm = (await client.post("/api/dms", headers=ah, json={"usernames": ["bob"]})).json()["id"]
    async with connected(live_server, alice) as (a, _), connected(live_server, bob) as (b, bq), \
            connected(live_server, carol) as (_, cq):
        await call(a, "call:join", {"channelId": lounge})
        await call(b, "call:join", {"channelId": lounge})
        assert (await call(a, "call:state", {"channelId": lounge, "muted": True, "camera": True}))["ok"]
        state = await event(bq["call:state"])
        assert state["muted"] is True and state["camera"] is True and state["username"] == "alice"
        assert (await call(a, "call:ring", {"channelId": dm}))["ok"]
        incoming = await event(bq["call:incoming"])
        assert len(incoming["invitationId"]) == 26
        assert incoming['channelId'] == dm and incoming['sound'] is True
        assert incoming['from']['id'] == alice['user']['id']
        assert incoming['from']['username'] == 'alice' and incoming['status'] == 'ringing'
        await quiet(cq["call:incoming"])
        assert (await call(a, "call:ring", {"channelId": lounge}))["error"]["code"] == "invalid"


async def test_text_channel_huddle_rings_authorized_space_members(client, setup_chat, live_server):
    alice, bob, carol, _, _, ch, _, channel = setup_chat
    await client.post("/api/spaces/chat/join", headers=ch)
    async with connected(live_server, alice) as (a, _), connected(live_server, bob) as (_, bq), \
            connected(live_server, carol) as (_, cq):
        row = await call(a, "call:ring", {"channelId": channel})
        bob_invitation = await event(bq["call:incoming"])
        carol_invitation = await event(cq["call:incoming"])
        assert row["channelId"] == channel
        assert bob_invitation["invitationId"] == row["invitationId"] == carol_invitation["invitationId"]
        assert {person["id"] for person in row["people"]} == {bob["user"]["id"], carol["user"]["id"]}


async def test_participants_broadcast_and_kick(client, setup_chat, live_server):
    alice, bob, _, ah, _, _, space, _ = setup_chat
    lounge = await voice_channel(space["id"])
    _, dh = await create_account(client, "dave", "dave@example.com")
    await client.post("/api/spaces/chat/join", headers=dh)
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, _):
        await call(a, "space:watch", {"spaceId": space["id"]})
        await call(b, "call:join", {"channelId": lounge})
        update = await event(aq["call:participants"])
        assert update["channelId"] == lounge and update["users"] == [
            {"id": bob["user"]["id"], "username": "bob", "avatarUrl": None}]
        # Kicking bob from the space also drops him from its voice room.
        await client.delete(f"/api/spaces/chat/members/{bob['user']['id']}", headers=ah)
        assert (await event(aq["call:participants"]))["count"] == 0
        assert await redis.hlen(room_key(lounge)) == 0


async def private_channel(client, ah, members=()):
    secret = (await client.post("/api/spaces/chat/channels", headers=ah, json={
        "name": "secret", "type": "text", "is_private": True})).json()["id"]
    for username in members:
        await client.post(f"/api/spaces/chat/channels/{secret}/members", headers=ah,
                          json={"username": username})
    return secret


async def test_private_channel_huddle_is_members_only(client, setup_chat, live_server):
    alice, bob, carol, ah, bh, ch, space, _ = setup_chat
    await client.post("/api/spaces/chat/join", headers=ch)
    secret = await private_channel(client, ah, ["bob"])
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, _), \
            connected(live_server, carol) as (c, cq):
        await call(a, "space:watch", {"spaceId": space["id"]})
        await call(c, "space:watch", {"spaceId": space["id"]})
        assert (await call(a, "call:join", {"channelId": secret}))["ok"]
        assert (await call(b, "call:join", {"channelId": secret}))["ok"]
        # Carol is in the community but not in the channel: no join, no ring, no signalling.
        assert (await call(c, "call:join", {"channelId": secret}))["error"]["code"] == "not_found"
        assert (await call(c, "call:ring", {"channelId": secret}))["error"]["code"] == "not_found"
        bob_sid = (await event(aq["call:peer-joined"]))["sid"]
        offer = {"type": "offer"}
        assert (await call(c, "call:signal", {"channelId": secret, "to": bob_sid,
                                              "data": offer}))["error"]["code"] == "forbidden"
        assert (await client.get(f"/api/calls/{secret}", headers=ch)).status_code == 404
        # Participant lists of a private channel reach its members only.
        await quiet(cq["call:participants"])
        assert (await client.get("/api/calls", headers=ch)).json() == []
        listed = (await client.get("/api/calls", headers=bh)).json()
        assert [item["channelId"] for item in listed] == [secret] and listed[0]["count"] == 2


async def test_members_only_community_chat_requires_membership(client, setup_chat, live_server):
    _, _, carol, ah, _, _, _, channel = setup_chat
    await client.patch("/api/spaces/chat", headers=ah, json={"public_chat": False})
    async with connected(live_server, carol) as (c, _):
        reply = await call(c, "call:join", {"channelId": channel})
        assert reply["error"]["code"] in ("forbidden", "not_found")


async def test_removed_from_private_channel_leaves_the_huddle(client, setup_chat, live_server):
    alice, bob, _, ah, _, _, _, _ = setup_chat
    secret = await private_channel(client, ah, ["bob"])
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, bq):
        await call(a, "call:join", {"channelId": secret})
        await call(b, "call:join", {"channelId": secret})
        bob_sid = (await event(aq["call:peer-joined"]))["sid"]
        await client.delete(f"/api/spaces/chat/channels/{secret}/members/{bob['user']['id']}", headers=ah)
        assert (await event(aq["call:peer-left"])) == {"channelId": secret, "sid": bob_sid}
        assert (await event(bq["call:removed"])) == {"channelId": secret}
        assert await redis.hlen(room_key(secret)) == 1
        assert (await call(b, "call:join", {"channelId": secret}))["error"]["code"] == "not_found"


async def test_dm_calls_are_for_participants_and_respect_blocks(client, setup_chat, live_server):
    alice, bob, carol, ah, bh, _, _, _ = setup_chat
    dm = (await client.post("/api/dms", headers=ah, json={"usernames": ["bob"]})).json()["id"]
    async with connected(live_server, alice) as (a, _), connected(live_server, bob) as (b, bq), \
            connected(live_server, carol) as (c, cq):
        assert (await call(c, "call:join", {"channelId": dm}))["error"]["code"] == "not_found"
        assert (await call(c, "call:ring", {"channelId": dm}))["error"]["code"] == "not_found"
        await client.post("/api/me/blocks", headers=bh, json={"user_id": alice["user"]["id"]})
        assert (await call(a, "call:ring", {"channelId": dm}))["error"]["code"] == "forbidden"
        assert (await call(a, "call:join", {"channelId": dm}))["error"]["code"] == "forbidden"
        assert (await call(b, "call:join", {"channelId": dm}))["error"]["code"] == "forbidden"
        await quiet(bq["call:incoming"])
        await quiet(cq["call:incoming"])
        await client.delete(f"/api/me/blocks/{alice['user']['id']}", headers=bh)
        assert (await call(a, "call:ring", {"channelId": dm}))["ok"]
        await event(bq["call:incoming"])
        # Ringing again right away is throttled.
        assert (await call(a, "call:ring", {"channelId": dm}))["error"]["code"] == "rate_limited"


async def test_huddle_summary_message(client, setup_chat, live_server):
    alice, bob, carol, ah, _, ch, _, channel = setup_chat
    await client.post("/api/spaces/chat/join", headers=ch)
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, _), \
            connected(live_server, carol) as (c, _):
        await call(a, "channel:join", {"channelId": channel})
        for peer in (a, b, c):
            assert (await call(peer, "call:join", {"channelId": channel}))["ok"]
        from datetime import UTC, datetime, timedelta

        from sqlalchemy import select

        from app.db.models import HuddleSession
        async with SessionLocal() as session:
            meeting = await session.scalar(select(HuddleSession).where(HuddleSession.channel_id == channel, HuddleSession.ended_at.is_(None)))
            meeting.started_at = datetime.now(UTC) - timedelta(minutes=6, milliseconds=500)
            await session.commit()
        await call(c, "call:leave", {"channelId": channel})
        await call(b, "call:leave", {"channelId": channel})
        await quiet(aq["message:new"])
        await call(a, "call:leave", {"channelId": channel})
        posted = await event(aq["message:new"])
        assert posted["kind"] == "huddle"
        assert posted["body"] == "A huddle happened. alice, bob and carol were in the huddle for 6m."
        assert await redis.exists(meta_key(channel)) == 0
    history = (await client.get(f"/api/channels/{channel}/messages", headers=ah)).json()["items"]
    assert history[-1]["kind"] == "huddle"


async def test_system_line_is_not_unread(client, setup_chat, live_server):
    alice, bob, _, ah, _, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, _), connected(live_server, bob) as (b, _):
        await call(a, "call:join", {"channelId": channel})
        await call(b, "call:join", {"channelId": channel})
        await redis.hset(meta_key(channel), "start", int(time.time() * 1000) - 120_000)
        await call(a, "call:leave", {"channelId": channel})
        await call(b, "call:leave", {"channelId": channel})  # bob is last out: he is the author
        await asyncio.sleep(0.3)
    channels = (await client.get("/api/spaces/chat/channels", headers=ah)).json()
    assert [item["unread"] for item in channels if item["id"] == channel] == [0]


async def test_short_solo_huddle_leaves_no_message_and_voice_never_posts(client, setup_chat, live_server):
    alice, _, _, _, _, _, space, channel = setup_chat
    lounge = await voice_channel(space["id"])
    async with connected(live_server, alice) as (a, aq):
        await call(a, "channel:join", {"channelId": channel})
        await call(a, "call:join", {"channelId": channel})
        await call(a, "call:leave", {"channelId": channel})
        await quiet(aq["message:new"])
        await call(a, "call:join", {"channelId": lounge})
        await redis.hset(meta_key(lounge), "start", int(time.time() * 1000) - 600_000)
        await call(a, "call:leave", {"channelId": lounge})
        await quiet(aq["message:new"])


async def test_system_message_cannot_be_changed(client, setup_chat, live_server):
    alice, bob, _, _, _, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, _):
        await call(a, "channel:join", {"channelId": channel})
        await call(a, "call:join", {"channelId": channel})
        await call(b, "call:join", {"channelId": channel})
        await redis.hset(meta_key(channel), "start", int(time.time() * 1000) - 120_000)
        await call(b, "call:leave", {"channelId": channel})
        await call(a, "call:leave", {"channelId": channel})
        posted = await event(aq["message:new"])
        edit = await call(a, "message:edit", {"messageId": posted["id"], "body": "x"})
        assert edit["error"]["code"] == "invalid"
        remove = await call(a, "message:delete", {"messageId": posted["id"]})
        assert remove["error"]["code"] == "invalid"
        react = await call(a, "reaction:toggle", {"messageId": posted["id"], "emoji": "\U0001F44D"})
        assert react["error"]["code"] == "invalid"


def test_huddle_text_and_duration():
    assert format_duration(20) == "20s" and format_duration(360) == "6m"
    assert format_duration(3900) == "1h 5m"
    assert huddle_text(["alice"], 90) == "A huddle happened. alice was in the huddle for 1m."
    assert huddle_text(["alice", "bob"], 60) == "A huddle happened. alice and bob were in the huddle for 1m."


async def test_hand_reactions_and_captions_stay_in_the_call(client, setup_chat, live_server):
    alice, bob, carol, _, _, ch, space, _ = setup_chat
    await client.post("/api/spaces/chat/join", headers=ch)
    lounge = await voice_channel(space["id"])
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, bq),             connected(live_server, carol) as (c, cq):
        await call(a, "call:join", {"channelId": lounge})
        await call(b, "call:join", {"channelId": lounge})
        assert (await call(a, "call:state", {"channelId": lounge, "hand": True}))["ok"]
        assert (await event(bq["call:state"]))["hand"] is True
        reaction_ack = await call(a, "call:react", {"channelId": lounge, "emoji": "\U0001f389"})
        assert reaction_ack["ok"], reaction_ack
        reaction = await event(bq["call:react"])
        assert reaction["emoji"] == "\U0001f389" and reaction["username"] == "alice"
        assert (await call(a, "call:react", {"channelId": lounge, "emoji": "\U0001f4a9"}))["error"]["code"] == "invalid"
        await call(a, "call:state", {"channelId": lounge, "captions": True})
        assert (await call(a, "call:caption", {"segmentId": "test_segment_1", "channelId": lounge, "text": " Launch on Tuesday ", "final": True}))["ok"]
        caption = await event(bq["call:caption"])
        assert caption["text"] == "Launch on Tuesday" and caption["final"] is True
        assert (await event(aq["call:caption"]))["userId"] == alice["user"]["id"]  # canonical authenticated acknowledgement
        # Someone outside the call can neither send nor receive any of it.
        assert (await call(c, "call:react", {"channelId": lounge, "emoji": "\U0001f44d"}))["error"]["code"] == "forbidden"
        assert (await call(c, "call:caption", {"segmentId": "test_segment_2", "channelId": lounge, "text": "hi"}))["error"]["code"] == "forbidden"
        await quiet(cq["call:react"])
        await quiet(cq["call:caption"])


async def test_stale_calls_are_cleared_on_startup(client, setup_chat):
    from app.calls import service as calls
    from app.db.session import redis
    await redis.hset(calls.room_key("ghost-channel"), "old-sid", '{"userId": "u", "username": "ghost"}')
    await redis.set(calls.sid_key("old-sid"), "ghost-channel")
    assert await calls.clear_stale_calls() >= 1
    assert await redis.hgetall(calls.room_key("ghost-channel")) == {}


async def test_huddle_notes_become_a_doc_for_the_channel(client, setup_chat, live_server):
    alice, bob, _, _ah, bh, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, _):
        await call(a, "channel:join", {"channelId": channel})
        for peer in (a, b):
            assert (await call(peer, "call:join", {"channelId": channel}))["ok"]
        await call(a, "call:state", {"channelId": channel, "captions": True})
        await call(b, "call:state", {"channelId": channel, "captions": True})
        await call(a, "call:caption", {"segmentId": "test_segment_3", "channelId": channel, "text": "Launch moves to Tuesday", "final": False})
        await call(a, "call:caption", {"segmentId": "test_segment_4", "channelId": channel, "text": "Launch moves to Tuesday", "final": True})
        await call(b, "call:caption", {"segmentId": "test_segment_5", "channelId": channel, "text": "I will update the release notes", "final": True})
        await call(b, "call:leave", {"channelId": channel})
        await call(a, "call:leave", {"channelId": channel})
        posted = await event(aq["message:new"])
        assert posted["kind"] == "huddle" and "Open the meeting notes" in posted["body"] and "&doc=" in posted["body"]
    docs = (await client.get(f"/api/channels/{channel}/docs", headers=bh)).json()
    notes = [doc for doc in docs if doc["title"].startswith("Huddle notes")]
    assert len(notes) == 1
    full = (await client.get(f"/api/docs/{notes[0]['id']}", headers=bh)).json()
    texts = [block["text"] for block in full["body"]]
    assert "alice: Launch moves to Tuesday" in texts and "bob: I will update the release notes" in texts
    assert sum("Launch moves" in text for text in texts) == 1  # interim captions are not saved


async def test_shared_ai_recap_live_delivery(client, setup_chat, live_server, monkeypatch):
    from app.ai import factory
    from app.ai.fake import FakeProvider
    from app.calls.recap import publish_next

    ai = FakeProvider(["## Key points\n- Launch is Tuesday [1]"])
    monkeypatch.setattr(factory, "get_provider", lambda: ai)
    alice, bob, _, _, _, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, _):
        await call(a, "channel:join", {"channelId": channel})
        joined = await call(a, "call:join", {"channelId": channel})
        assert (await call(b, "call:join", {"channelId": channel}))["ok"]
        opt_in = {"channelId": channel, "captions": True, "shareNotes": True}
        assert not (await call(a, "call:state", {**opt_in, "notesSessionId": "stale"}))["ok"]
        assert (await call(a, "call:state", {**opt_in, "notesSessionId": joined["sessionId"]}))["ok"]
        assert (await call(a, "call:caption", {"channelId": channel, "segmentId": "ai-segment",
                                              "text": "Launch on Tuesday", "final": True}))["ok"]
        await call(a, "call:leave", {"channelId": channel})
        assert not await publish_next()
        await call(b, "call:leave", {"channelId": channel})
        posted = await event(aq["message:new"])
        assert posted["huddle"]["sharedNotes"]["state"] == "pending"
        assert await publish_next()
        updated = await event(aq["message:updated"])
        assert updated["id"] == posted["id"]
        assert updated["huddle"]["sharedNotes"]["decisions"] == ["alice · Launch on Tuesday"]
        assert not ai.calls


@pytest.mark.parametrize("mode", ["old_consent", "remote", "private_speech", "provider_failure"])
async def test_openrouter_huddle_requires_fresh_consent_for_each_speaker(
    client, setup_chat, live_server, monkeypatch, mode
):
    from app.calls import recap

    requests = []

    async def fake_remote(utterances, api_key, **kwargs):
        requests.append((utterances, api_key))
        if mode == "provider_failure":
            return None
        return {"points": ["Supported plan"], "decisions": [],
                "actions": [], "questions": []}

    monkeypatch.setattr(settings, "openrouter_api_key", "synthetic-only")
    monkeypatch.setattr(recap, "summarize_free", fake_remote)
    alice, bob, _, _, _, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, _):
        await call(a, "channel:join", {"channelId": channel})
        joined = await call(a, "call:join", {"channelId": channel})
        assert (await call(b, "call:join", {"channelId": channel}))["ok"]
        opt = {"channelId": channel, "captions": True, "shareNotes": True,
               "notesSessionId": joined["sessionId"]}
        assert not (await call(a, "call:state", {**opt, "shareNotes": False,
                                                "openRouterNotes": True}))["ok"]
        assert not (await call(a, "call:state", {**opt, "notesSessionId": "stale",
                                                "openRouterNotes": True}))["ok"]
        assert (await call(a, "call:state", {**opt, "openRouterNotes": True}))["ok"]
        b_opt = ({"channelId": channel, "captions": True} if mode == "private_speech"
                 else opt if mode == "old_consent" else {**opt, "openRouterNotes": True})
        assert (await call(b, "call:state", b_opt))["ok"]
        assert (await call(a, "call:caption", {"channelId": channel, "segmentId": "a",
                                              "text": "Launch on Tuesday", "final": True}))["ok"]
        assert (await call(b, "call:caption", {"channelId": channel, "segmentId": "b",
                                              "text": "I will send it", "final": True}))["ok"]
        await call(a, "call:leave", {"channelId": channel})
        await call(b, "call:leave", {"channelId": channel})
        posted = await event(aq["message:new"])
        assert await recap.publish_next()
        updated = await event(aq["message:updated"])
        assert updated["id"] == posted["id"]
        notes = updated["huddle"]["sharedNotes"]
        if mode == "old_consent":
            assert not requests
        else:
            assert len(requests) == 1 and requests[0][1] == "synthetic-only"
            expected = {("alice", "Launch on Tuesday")}
            if mode != "private_speech":
                expected.add(("bob", "I will send it"))
            assert set(requests[0][0]) == expected
        if mode in ("remote", "private_speech"):
            assert notes["engine"] == "openrouter" and notes["points"] == ["Supported plan"]
        else:
            assert notes["engine"] == "local"
            assert notes["decisions"] == ["alice · Launch on Tuesday"]


@pytest.mark.parametrize("mode", [
    "groq", "mixed", "old_openrouter", "old_local", "private_speech", "failure", "unconfirmed"
])
async def test_groq_huddle_requires_distinct_fresh_speaker_consent(
    client, setup_chat, live_server, monkeypatch, mode
):
    from app.calls import recap

    groq_requests = []
    old_requests = []

    async def fake_groq(utterances, api_key, **kwargs):
        groq_requests.append((utterances, api_key))
        if mode == "failure":
            return None
        return {"points": ["Groq plan"], "decisions": [], "actions": [], "questions": []}, (
            "openai/gpt-oss-20b"
        )

    async def fake_old(utterances, api_key, **kwargs):
        old_requests.append((utterances, api_key))
        return {"points": ["Legacy plan"], "decisions": [], "actions": [], "questions": []}

    monkeypatch.setattr(settings, "groq_api_key", "synthetic-groq")
    monkeypatch.setattr(settings, "groq_free_plan_confirmed", mode != "unconfirmed")
    monkeypatch.setattr(settings, "openrouter_api_key", "synthetic-old")
    monkeypatch.setattr(recap, "summarize_groq", fake_groq)
    monkeypatch.setattr(recap, "summarize_free", fake_old)
    alice, bob, _, _, _, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, _):
        await call(a, "channel:join", {"channelId": channel})
        joined = await call(a, "call:join", {"channelId": channel})
        assert (await call(b, "call:join", {"channelId": channel}))["ok"]
        opt = {"channelId": channel, "captions": True, "shareNotes": True,
               "notesSessionId": joined["sessionId"]}
        assert not (await call(a, "call:state", {**opt, "shareNotes": False, "groqNotes": True}))["ok"]
        assert not (await call(a, "call:state", {**opt, "notesSessionId": "stale", "groqNotes": True}))["ok"]
        assert not (await call(a, "call:state", {**opt, "openRouterNotes": True, "groqNotes": True}))["ok"]
        a_opt = ({**opt, "openRouterNotes": True} if mode == "old_openrouter"
                 else opt if mode == "old_local" else {**opt, "groqNotes": True})
        b_opt = ({"channelId": channel, "captions": True} if mode == "private_speech"
                 else {**opt, "openRouterNotes": True} if mode in ("mixed", "old_openrouter")
                 else opt if mode == "old_local" else {**opt, "groqNotes": True})
        assert (await call(a, "call:state", a_opt))["ok"]
        assert (await call(b, "call:state", b_opt))["ok"]
        assert (await call(a, "call:caption", {"channelId": channel, "segmentId": "ga",
                                              "text": "Launch on Tuesday", "final": True}))["ok"]
        assert (await call(b, "call:caption", {"channelId": channel, "segmentId": "gb",
                                              "text": "I will send it", "final": True}))["ok"]
        await call(a, "call:leave", {"channelId": channel})
        await call(b, "call:leave", {"channelId": channel})
        posted = await event(aq["message:new"])
        assert await recap.publish_next()
        updated = await event(aq["message:updated"])
        assert updated["id"] == posted["id"]
        notes = updated["huddle"]["sharedNotes"]
        if mode in ("groq", "private_speech", "failure"):
            assert len(groq_requests) == 1 and groq_requests[0][1] == "synthetic-groq"
            expected = {("alice", "Launch on Tuesday")}
            if mode != "private_speech":
                expected.add(("bob", "I will send it"))
            assert set(groq_requests[0][0]) == expected
        else:
            assert not groq_requests
        if mode == "old_openrouter":
            assert len(old_requests) == 1 and notes["engine"] == "openrouter"
        else:
            assert not old_requests  # No cross-provider fallback, even for a Groq failure.
            if mode in ("groq", "private_speech"):
                assert notes["engine"] == "groq" and notes["model"] == "openai/gpt-oss-20b"
                assert notes["points"] == ["Groq plan"]
            else:
                assert notes["engine"] == "local"
                assert notes["decisions"] == ["alice · Launch on Tuesday"]


async def test_concurrent_huddle_join_and_leave_full_room_bounded_pool(client, setup_chat, live_server):
    from contextlib import AsyncExitStack

    alice, _, _, _, _, _, space, _ = setup_chat
    lounge = await voice_channel(space["id"])
    async with AsyncExitStack() as stack:
        peers = [(await stack.enter_async_context(connected(live_server, alice)))[0] for _ in range(6)]
        joined = await asyncio.gather(*(call(peer, "call:join", {"channelId": lounge}) for peer in peers))
        assert all(result["ok"] for result in joined)
        assert len({result["sessionId"] for result in joined}) == 1
        assert await redis.hlen(room_key(lounge)) == 6
        left = await asyncio.gather(*(call(peer, "call:leave", {"channelId": lounge}) for peer in peers))
        assert all(result["ok"] for result in left)
        assert not await redis.hlen(room_key(lounge))

import asyncio
from uuid import uuid4

from sqlalchemy import func, select

from app.db.models import Channel, ChannelType, MemberRole, Message, SpaceMember
from app.db.session import SessionLocal, redis
from tests.helpers import call, connected, event, quiet, send


async def test_history_and_pagination(client, setup_chat):
    alice, _, _, ah, _, _, _, channel = setup_chat
    async with SessionLocal() as session:
        for i in range(120):
            session.add(Message(channel_id=channel, author_id=alice["user"]["id"],
                                body=str(i), client_msg_id=str(uuid4())))
        await session.commit()
    path = f"/api/channels/{channel}/messages"
    first = (await client.get(path, headers=ah)).json()
    second = (await client.get(path, params={"before": first["items"][0]["id"]}, headers=ah)).json()
    third = (await client.get(path, params={"before": second["items"][0]["id"]}, headers=ah)).json()
    assert [len(page["items"]) for page in (first, second, third)] == [50, 50, 20]
    assert [page["has_more"] for page in (first, second, third)] == [True, True, False]
    ids = [item["id"] for page in (third, second, first) for item in page["items"]]
    assert ids == sorted(set(ids)) and len(ids) == 120
    newer = (await client.get(path, params={"after": ids[99]}, headers=ah)).json()
    assert [item["id"] for item in newer["items"]] == ids[100:]
    assert not newer["has_more"]
    assert (await client.get(path, params={"before": ids[0], "after": ids[1]}, headers=ah)).status_code == 422
    for limit in (0, 101):
        assert (await client.get(path, params={"limit": limit}, headers=ah)).status_code == 422
    assert (await client.get("/api/channels/missing/messages")).status_code == 404
    await client.post("/api/spaces", headers=ah, json={
        "type": "workspace", "name": "Private", "slug": "private"
    })
    private = (await client.get("/api/spaces/private/channels", headers=ah)).json()[0]["id"]
    assert (await client.get(f"/api/channels/{private}/messages")).status_code == 404
    assert (await client.get(f"/api/channels/{private}/messages", headers=ah)).status_code == 200


async def test_send_idempotency_edit_delete_sync(client, setup_chat, live_server):
    alice, bob, _, ah, bh, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, bq):
        for peer in (a, b):
            assert (await call(peer, "channel:join", {"channelId": channel}))["ok"]
        client_id = str(uuid4())
        first = await send(a, channel, "  Hello Bob  ", client_id)
        assert first["ok"] and first["message"]["body"] == "Hello Bob"
        mid = first["message"]["id"]
        assert (await event(bq["message:new"]))["id"] == mid
        assert (await event(aq["message:new"]))["id"] == mid
        assert (await send(a, channel, "Hello Bob", client_id))["message"]["id"] == mid
        await quiet(bq["message:new"])
        async with SessionLocal() as session:
            assert await session.scalar(select(func.count()).select_from(Message)) == 1
        other = (await client.post("/api/spaces/chat/channels", headers=ah, json={
            "name": "other", "type": "text"
        })).json()["id"]
        assert (await send(a, other, client_id=client_id))["error"]["code"] == "invalid"
        assert (await call(b, "message:edit", {"messageId": mid, "body": "No"}))["error"]["code"] == "forbidden"
        assert (await call(a, "message:edit", {"messageId": mid, "body": "Updated"}))["ok"]
        updated = await event(bq["message:updated"])
        assert updated["body"] == "Updated" and updated["edited_at"]
        await b.disconnect()
        missed = [(await send(a, channel, f"Missed {i}"))["message"]["id"] for i in range(3)]
        async with connected(live_server, bob) as (b2, _):
            result = await call(b2, "sync", {"channels": {channel: mid, "missing": None}})
            assert list(result["channels"]) == [channel]
            assert [m["id"] for m in result["channels"][channel]["items"]] == missed
        await client.patch(f"/api/spaces/chat/members/{bob['user']['id']}", headers=ah,
                           json={"role": "moderator"})
        async with connected(live_server, bob) as (b3, b3q):
            await call(b3, "channel:join", {"channelId": channel})
            assert (await call(b3, "message:delete", {"messageId": mid}))["ok"]
            assert (await event(b3q["message:deleted"])) == {"id": mid, "channelId": channel, "parentId": None}
        history = (await client.get(f"/api/channels/{channel}/messages", headers=bh)).json()
        assert history["items"][0]["deleted"] and history["items"][0]["body"] is None


async def test_permissions_validation_rate_limit(client, setup_chat, live_server):
    alice, bob, carol, ah, _, _, space, channel = setup_chat
    async with connected(live_server) as (anonymous, _):
        assert (await call(anonymous, "channel:join", {"channelId": channel}))["error"]["code"] == "unauthorized"
    async with SessionLocal() as session:
        member = await session.get(SpaceMember, (space["id"], bob["user"]["id"]))
        member.role = MemberRole.guest
        voice = Channel(space_id=space["id"], name="voice", type=ChannelType.voice)
        session.add(voice)
        await session.commit()
        voice_id = voice.id
    await client.post("/api/spaces", headers=ah, json={
        "type": "workspace", "name": "Private", "slug": "private"
    })
    private = (await client.get("/api/spaces/private/channels", headers=ah)).json()[0]["id"]
    for account in (bob, carol):
        async with connected(live_server, account) as (peer, _):
            # Community chat is members-only: the guest may read it, the outsider may not.
            joined = await call(peer, "channel:join", {"channelId": channel})
            assert joined["ok"] == (account is bob)
            assert (await send(peer, channel))["error"]["code"] == "forbidden"
            assert (await call(peer, "channel:join", {"channelId": private}))["error"]["code"] == "not_found"
    async with connected(live_server, alice) as (a, _):
        assert (await send(a, voice_id))["error"]["code"] == "invalid"
        for body in ("", "   ", "a" * 4001):
            assert (await send(a, channel, body))["error"]["code"] == "invalid"
        for payload in ({"channelId": channel, "body": "Hi"},
                        {"channelId": channel, "body": "Hi", "clientMsgId": "no"}):
            assert (await call(a, "message:send", payload))["error"]["code"] == "invalid"
        for _ in range(10):
            assert (await send(a, channel))["ok"]
        assert (await send(a, channel))["error"]["code"] == "rate_limited"


async def test_typing_and_eviction(client, setup_chat, live_server):
    alice, bob, _, ah, _, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, bq):
        for peer in (a, b):
            await call(peer, "channel:join", {"channelId": channel})
        await call(a, "typing:start", {"channelId": channel})
        typing = await event(bq["typing"])
        assert typing == {"channelId": channel, "user": {"id": alice["user"]["id"], "username": "alice", "avatar_url": alice["user"]["avatar_url"]}, "typing": True}
        await quiet(aq["typing"])
        await call(a, "typing:start", {"channelId": channel})
        await quiet(bq["typing"])
        await call(a, "typing:stop", {"channelId": channel})
        assert (await event(bq["typing"]))["typing"] is False
        async with SessionLocal() as session:
            assert await session.scalar(select(func.count()).select_from(Message)) == 0
        response = await client.delete(f"/api/spaces/chat/members/{bob['user']['id']}", headers=ah)
        assert response.status_code == 204
        assert (await send(a, channel))["ok"]
        await quiet(bq["message:new"])
        assert (await send(b, channel))["error"]["code"] == "forbidden"


async def test_typing_replayed_only_to_authorized_late_joiners(client, setup_chat, live_server):
    alice, bob, carol, ah, _, _, _, channel = setup_chat
    response = await client.post("/api/dms", headers=ah, json={"usernames": ["bob"]})
    assert response.status_code == 200
    dm = response.json()["id"]
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, bq), connected(live_server, carol) as (c, cq):
        for target in (channel, dm):
            assert (await call(a, "channel:join", {"channelId": target}))["ok"]
            assert (await call(a, "typing:start", {"channelId": target}))["ok"]
            await quiet(bq["typing"])
            await quiet(aq["typing"])
            if target == dm:
                assert not (await call(c, "channel:join", {"channelId": target}))["ok"]
                await quiet(cq["typing"])
            assert (await call(b, "channel:join", {"channelId": target}))["ok"]
            replay = await event(bq["typing"])
            assert replay["typing"] is True and replay["channelId"] == target
            assert replay["user"]["id"] == alice["user"]["id"]
            assert 0 < replay["expiresInMs"] <= 5000
            assert (await call(a, "typing:stop", {"channelId": target}))["ok"]
            assert (await event(bq["typing"]))["typing"] is False
            assert (await call(b, "channel:leave", {"channelId": target}))["ok"]
            assert (await call(b, "channel:join", {"channelId": target}))["ok"]
            await quiet(bq["typing"])
            await call(b, "channel:leave", {"channelId": target})
            await call(a, "channel:leave", {"channelId": target})


async def test_sync_over_one_page(setup_chat, live_server):
    alice, bob, _, _, _, _, _, channel = setup_chat
    async with SessionLocal() as session:
        for i in range(120):
            session.add(Message(channel_id=channel, author_id=alice["user"]["id"],
                                body=str(i), client_msg_id=str(uuid4())))
        await session.commit()
    async with connected(live_server, bob) as (b, _):
        first = (await call(b, "sync", {"channels": {channel: None}}))["channels"][channel]
        assert len(first["items"]) == 100 and first["has_more"]
        second = (await call(b, "sync", {"channels": {channel: first["items"][-1]["id"]}}))["channels"][channel]
        assert len(second["items"]) == 20 and not second["has_more"]


async def test_concurrent_idempotency(setup_chat, live_server):
    alice, _, _, _, _, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, _), connected(live_server, alice) as (a2, _):
        client_id = str(uuid4())
        results = await asyncio.gather(send(a, channel, client_id=client_id), send(a2, channel, client_id=client_id))
        assert all(result["ok"] for result in results)
        assert results[0]["message"]["id"] == results[1]["message"]["id"]
        await redis.delete(f"rl:msg:{alice['user']['id']}")


async def test_concurrent_sends_exceed_bounded_pool_without_starvation(setup_chat, live_server):
    """All concurrent sends must ack even when there are more senders than pool slots."""
    from contextlib import AsyncExitStack

    alice, bob, _, _, _, _, _, channel = setup_chat
    async with AsyncExitStack() as stack:
        receiver, queue = await stack.enter_async_context(connected(live_server, bob))
        assert (await call(receiver, "channel:join", {"channelId": channel}))["ok"]
        peers = [(await stack.enter_async_context(connected(live_server, alice)))[0] for _ in range(8)]
        ids = [str(uuid4()) for _ in peers]
        outputs = await asyncio.gather(*(send(peer, channel, "pool test", client_id)
                                         for peer, client_id in zip(peers, ids, strict=True)))
        assert all(output["ok"] for output in outputs)
        mids = {output["message"]["id"] for output in outputs}
        assert len(mids) == 8
        received = { (await event(queue["message:new"]))["id"] for _ in peers }
        assert received == mids
        retry = await send(peers[0], channel, "pool test", ids[0])
        assert retry["message"]["id"] == outputs[0]["message"]["id"]
        await quiet(queue["message:new"])
        async with SessionLocal() as session:
            assert await session.scalar(select(func.count()).select_from(Message)) == 8


async def test_channel_attachment_claim_cannot_be_double_used_or_discarded(client, setup_chat, live_server):
    alice, _, _, ah, _, _, _, channel = setup_chat
    upload_path = f"/api/channels/{channel}/uploads"
    async def upload_file():
        response = await client.post(upload_path, headers=ah, files={"file": ("proof.png", b"\x89PNG\r\n\x1a\ncontent", "image/png")})
        assert response.status_code == 201, response.text
        return response.json()["id"]
    mid = await upload_file()
    async with connected(live_server, alice) as (peer,_):
        assert (await call(peer,"channel:join",{"channelId":channel}))["ok"]
        sent=await call(peer,"message:send",{"channelId":channel,"body":"media","clientMsgId":str(uuid4()),"attachmentIds":[mid]})
        assert sent["ok"], sent
        assert (await client.delete(f"{upload_path}/{mid}",headers=ah)).status_code == 404
        post_path=f"/api/channels/{channel}/posts"
        assert (await client.post(post_path,headers=ah,json={"title":"re-use","mediaIds":[mid]})).status_code==422
        pid=await upload_file()
        assert (await client.post(post_path,headers=ah,json={"title":"post","mediaIds":[pid]})).status_code==201
        second=await call(peer,"message:send",{"channelId":channel,"body":"media","clientMsgId":str(uuid4()),"attachmentIds":[pid]})
        assert not second["ok"]
        assert (await client.delete(f"{upload_path}/{pid}",headers=ah)).status_code == 404
        draft=await upload_file()
        assert (await client.delete(f"{upload_path}/{draft}",headers=ah)).status_code == 204
        history=(await client.get(f"/api/channels/{channel}/messages",headers=ah)).json()["items"]
        assert any(a["id"]==mid for item in history for a in item["attachments"])

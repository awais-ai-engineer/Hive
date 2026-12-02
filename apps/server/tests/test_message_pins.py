import asyncio
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select, update

from app.db.models import Attachment, MemberRole, Message, MessagePin, SpaceMember
from app.db.session import SessionLocal
from app.messages.service import _pinnable_message
from tests.helpers import add_file, add_message, call, connected, quiet, send


async def test_personal_pins_are_private_shared_pins_sync_and_insert_is_idempotent(
    client, setup_chat, live_server
):
    alice, bob, _, _, _, _, _, channel = setup_chat
    message_id = (await send_dummy(live_server, alice, channel))
    async with SessionLocal() as session:
        row = await session.get(Message, message_id)
        assert row is not None, message_id
        visible = await session.scalar(select(Message.id).where(Message.id == message_id, _pinnable_message(alice["user"]["id"])))
        assert visible == message_id, (row.channel_id, row.author_id, row.kind, row.deleted_at, row.expires_at, row.ciphertext)

    async with connected(live_server, alice) as (alice_one, _), \
         connected(live_server, alice) as (alice_two, _), \
         connected(live_server, bob) as (bob_socket, bob_events):
        for peer in (alice_one, alice_two, bob_socket):
            assert (await call(peer, "channel:join", {"channelId": channel}))["ok"]

        outcomes = await asyncio.gather(
            call(alice_one, "message:pin", {"messageId": message_id, "scope": "personal"}),
            call(alice_two, "message:pin", {"messageId": message_id, "scope": "personal"}),
        )
        assert all(item["ok"] for item in outcomes), outcomes
        await quiet(bob_events["message:pins_updated"])
        assert (await call(bob_socket, "message:pins", {"channelId": channel}))[
            "pins"
        ] == []

        shared = await call(
            alice_one, "message:pin", {"messageId": message_id, "scope": "shared"}
        )
        assert shared["ok"] and shared["scope"] == "shared"
        update_event = await asyncio.wait_for(bob_events["message:pins_updated"].get(), 3)
        assert update_event["channelId"] == channel

        alice_pins = (await call(alice_one, "message:pins", {"channelId": channel}))["pins"]
        bob_pins = (await call(bob_socket, "message:pins", {"channelId": channel}))["pins"]
        assert {pin["scope"] for pin in alice_pins} == {"personal", "shared"}
        assert len(bob_pins) == 1 and bob_pins[0]["scope"] == "shared"

    async with SessionLocal() as session:
        assert await session.scalar(
            select(func.count()).select_from(MessagePin).where(
                MessagePin.message_id == message_id, MessagePin.scope == "personal"
            )
        ) == 1


async def send_dummy(server, account, channel):
    async with connected(server, account) as (peer, _):
        result = await send(peer, channel, "pin target")
        assert result["ok"]
        return result["message"]["id"]


async def test_hide_removes_only_personal_pin_and_global_delete_clears_all(
    client, setup_chat, live_server
):
    alice, bob, _, _, _, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, _), connected(live_server, bob) as (b, _):
        for peer in (a, b):
            assert (await call(peer, "channel:join", {"channelId": channel}))["ok"]
        sent = await send(a, channel, "will be hidden")
        message_id = sent["message"]["id"]
        assert (result := await call(a, "message:pin", {"messageId": message_id, "scope": "personal"}))["ok"], result
        assert (await call(a, "message:pin", {"messageId": message_id, "scope": "shared"}))["ok"]

        assert (await call(a, "message:hide", {"messageId": message_id}))["ok"]
        hidden_ids = await client.get(
            f"/api/channels/{channel}/messages/visibility",
            params={"ids": [message_id]}, headers={"Authorization": f"Bearer {alice['access_token']}"},
        )
        assert hidden_ids.status_code == 200 and hidden_ids.json()["hiddenIds"] == [message_id]
        other_user_hidden = await client.get(
            f"/api/channels/{channel}/messages/visibility",
            params={"ids": [message_id]}, headers={"Authorization": f"Bearer {bob['access_token']}"},
        )
        assert other_user_hidden.status_code == 200 and other_user_hidden.json()["hiddenIds"] == []
        alice_pins = (await call(a, "message:pins", {"channelId": channel}))["pins"]
        bob_pins = (await call(b, "message:pins", {"channelId": channel}))["pins"]
        assert alice_pins == []
        assert len(bob_pins) == 1 and bob_pins[0]["scope"] == "shared"

        # The message author may globally delete it; all scopes must disappear atomically.
        deleted = await call(a, "message:delete", {"messageId": message_id})
        assert deleted["ok"]
        assert (await call(b, "message:pins", {"channelId": channel}))["pins"] == []


async def test_pin_authorization_and_unsupported_targets(client, setup_chat, live_server):
    alice, bob, carol, _, _, _, space, channel = setup_chat
    async with SessionLocal() as session:
        member = await session.get(SpaceMember, (space["id"], bob["user"]["id"]))
        member.role = MemberRole.guest
        await session.commit()

    message_id = await add_message(channel, alice["user"]["id"], "read only guest can save personally")
    thread_id = await add_message(channel, alice["user"]["id"], "reply", parent_id=message_id)
    secret_id = await add_message(channel, alice["user"]["id"], "")
    expired_id = await add_message(channel, alice["user"]["id"], "expired")
    once_id = await add_message(channel, alice["user"]["id"], "view once")
    async with SessionLocal() as session:
        await session.execute(update(Message).where(Message.id == secret_id).values(ciphertext={"v": 1}))
        await session.execute(update(Message).where(Message.id == expired_id).values(expires_at=datetime.now(UTC) - timedelta(seconds=1)))
        await session.commit()
    attachment_id = await add_file(alice["user"]["id"], channel_id=channel, message_id=once_id, kind="image")
    async with SessionLocal() as session:
        await session.execute(update(Attachment).where(Attachment.id == attachment_id).values(view_once=True))
        await session.commit()

    async with connected(live_server, bob) as (guest, _), \
         connected(live_server, carol) as (outsider, _):
        assert (await call(guest, "message:pin", {"messageId": message_id, "scope": "personal"}))["ok"]
        assert (await call(guest, "message:pin", {"messageId": message_id, "scope": "shared"}))["error"]["code"] == "forbidden"
        assert (await call(outsider, "message:pins", {"channelId": channel}))["error"]["code"] in {"not_found", "forbidden"}
        for unsupported in (thread_id, secret_id, expired_id, once_id):
            result = await call(guest, "message:pin", {"messageId": unsupported, "scope": "personal"})
            assert not result["ok"]


async def test_target_history_is_bounded_and_respects_personal_visibility(client, setup_chat, live_server):
    alice, _, _, ah, _, _, _, channel = setup_chat
    ids = [await add_message(channel, alice["user"]["id"], f"row {i}") for i in range(8)]
    async with connected(live_server, alice) as (peer, _):
        assert (await call(peer, "message:pin", {"messageId": ids[4], "scope": "personal"}))["ok"]
        assert (await call(peer, "message:hide", {"messageId": ids[3]}))["ok"]

    response = await client.get(
        f"/api/channels/{channel}/messages", params={"around": ids[4], "limit": 5}, headers=ah
    )
    assert response.status_code == 200, response.text
    page = response.json()
    page_ids = [item["id"] for item in page["items"]]
    assert ids[4] in page_ids
    assert ids[3] not in page_ids
    assert page_ids == sorted(page_ids)

    hidden_target = await client.get(
        f"/api/channels/{channel}/messages", params={"around": ids[3]}, headers=ah
    )
    assert hidden_target.status_code == 404
    ambiguous = await client.get(
        f"/api/channels/{channel}/messages", params={"around": ids[4], "before": ids[3]}, headers=ah
    )
    assert ambiguous.status_code == 422

from datetime import UTC, datetime
from uuid import uuid4

from app.tasks.capture import chat_candidate, huddle_candidate, resolve_due
from tests.helpers import call, connected, event, send


async def tasks(client, headers, scope="mine", **params):
    response = await client.get("/api/tasks", headers=headers, params={"scope": scope, **params})
    assert response.status_code == 200, response.text
    return response.json()


def test_capture_evidence_and_deadline():
    uid = "01M73HKQZ6MXVDWGX1GYE3NFME"
    other = "01M73HKQZ6MXVDWGX1GYE3NFMF"
    c = chat_candidate(f"@site @[user:{uid}], please send the report by Friday", {uid})
    assert c is None  # extra context changes the explicit grammar
    c = chat_candidate(f"@[user:{uid}], upload the report by Friday", {uid})
    assert c.owner_id == uid and c.due_hint == "Friday"
    assert not chat_candidate(f"@[user:{uid}], don't send the report", {uid})
    assert not chat_candidate(f"@[user:{uid}], upload report", set())
    assert not chat_candidate(f'“@[user:{uid}], upload report”', {uid})
    assert not chat_candidate(f"@[user:{uid}] @[user:{other}], upload report", {uid, other})
    c = chat_candidate("Could someone review the report?", set())
    assert c and c.owner_id is None
    c = huddle_candidate("Sara will test the dashboard", uid, {"sara": {other}})
    assert c.owner_id == other
    c = huddle_candidate("Sara will test the dashboard", uid, {"sara": {uid, other}})
    assert c.owner_id is None
    assert huddle_candidate("I'll send the QA checklist", uid, {}).owner_id == uid
    assert not huddle_candidate("Sara won't test the dashboard", uid, {"sara": {other}})
    when = datetime(2026, 12, 23, 8, tzinfo=UTC)
    assert resolve_due("Friday", None, when) is None
    assert resolve_due("Friday", "Asia/Karachi", when) == datetime(2026, 12, 25, 18, 59, 59, tzinfo=UTC)


async def test_message_entrypoint_creates_task_once(client, setup_chat, live_server):
    alice, bob, carol, ah, bh, ch, _, channel = setup_chat
    bob_id = bob["user"]["id"]
    async with connected(live_server, alice) as (a, _), connected(live_server, bob) as (b, bq):
        await call(a, "channel:join", {"channelId": channel})
        await call(b, "channel:join", {"channelId": channel})
        content = f"@[user:{bob_id}], please upload the QA report by Friday"
        cid = str(uuid4())
        posted = await send(a, channel, content, cid)
        assert posted["ok"]
        source_id = posted["message"]["id"]
        assert (await send(a, channel, content, cid))["message"]["id"] == source_id
        task = (await tasks(client, bh))[0]
        assert task["source_message_id"] == source_id
        assert task["assignee"]["id"] == bob_id
        assert task["capture_kind"] == "chat" and not task["needs_review"]
        assert task["due_hint"] == "Friday" and task["due_at"] is None
        assert len(await tasks(client, bh)) == 1
        assert (await tasks(client, ah, "assigned_by_me"))[0]["id"] == task["id"]
        assert (await event(bq["task:updated"]))["taskId"] == task["id"]
        # Unverified outside member and negated requests don't assign anything.
        assert (await send(a, channel, f"@[user:{carol['user']['id']}], upload the report"))["ok"]
        assert (await send(a, channel, f"@[user:{bob_id}], don't upload the report"))["ok"]
        assert len(await tasks(client, bh)) == 1
        assert not await tasks(client, ch)


async def test_unclear_owner_private_review_then_confirm(client, setup_chat, live_server):
    alice, bob, _, ah, bh, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, _):
        assert (await send(a, channel, "Could someone review the release checklist?"))["ok"]
        review, = await tasks(client, ah)
        assert review["needs_review"] and not review["assignee"]
        assert not await tasks(client, bh, "channel", channel_id=channel)
        path = f"/api/tasks/{review['id']}"
        assert (await client.patch(path, headers=bh, json={"status": "done"})).status_code == 404
        assert (await client.patch(path, headers=ah, json={"assignee_id": bob["user"]["id"]})).status_code == 422
        result = await client.patch(path, headers=ah, json={
            "confirm_capture": True, "assignee_id": bob["user"]["id"],
        })
        assert result.status_code == 200, result.text
        assert result.json()["needs_review"] is False
        task, = await tasks(client, bh)
        assert task["id"] == review["id"]
        assert (await client.patch(path, headers=ah, json={
            "confirm_capture": True, "assignee_id": bob["user"]["id"],
        })).status_code == 409


async def test_huddle_assigns_named_person_not_speaker(client, setup_chat, live_server):
    from app.calls.recap import publish_next

    alice, bob, _, ah, bh, _, _, channel = setup_chat
    async with connected(live_server, alice) as (a, aq), connected(live_server, bob) as (b, _):
        await call(a, "channel:join", {"channelId": channel})
        joined = await call(a, "call:join", {"channelId": channel})
        assert (await call(b, "call:join", {"channelId": channel}))["ok"]
        opt = {"channelId": channel, "captions": True, "shareNotes": True, "notesSessionId": joined["sessionId"]}
        assert (await call(a, "call:state", opt))["ok"]
        assert (await call(b, "call:state", {"channelId": channel, "captions": True}))["ok"]
        assert (await call(a, "call:caption", {
            "channelId": channel, "segmentId": "cap1", "text": "Bob will test the dashboard by Friday", "final": True,
        }))["ok"]
        assert (await call(b, "call:caption", {
            "channelId": channel, "segmentId": "private", "text": "I'll upload the private file", "final": True,
        }))["ok"]
        await call(a, "call:leave", {"channelId": channel})
        await call(b, "call:leave", {"channelId": channel})
        posted = await event(aq["message:new"])
        assert await publish_next()
        actual, = await tasks(client, bh)
        assert actual["capture_kind"] == "huddle" and actual["source_message_id"] == posted["id"]
        assert actual["created_by"]["username"] == "alice"
        assert actual["assignee"]["username"] == "bob"
        assert not await publish_next()
        assert len(await tasks(client, bh)) == 1
        assert len(await tasks(client, ah, "assigned_by_me")) == 1

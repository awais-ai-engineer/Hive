import asyncio
import base64
import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import select

from app.db.models import (
    AppBot,
    Attachment,
    Channel,
    McpConnectionKey,
    MemberRole,
    Message,
    MessageVisibility,
    SpaceMember,
    Task,
)
from app.db.session import SessionLocal
from tests.helpers import add_file, add_message, make_workspace
from tests.test_integrations import SPACE, make_bot

pytestmark = pytest.mark.asyncio


class Client:
    def __init__(self, http, key):
        self.http = http
        self.headers = {"Authorization": "Bearer " + key}

    async def raw(self, method="tools/list", **params):
        return await self.http.post("/api/mcp", headers=self.headers,
                                    json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params})

    async def list(self):
        response = await self.raw()
        return {tool["name"] for tool in response.json()["result"]["tools"]}

    async def call(self, name, args, denied=False, invalid=False):
        response = await self.raw("tools/call", name=name, arguments=args)
        assert response.status_code == 200, response.text
        body = response.json()
        if invalid:
            assert body["error"]["code"] == -32602
            return None
        result = body["result"]
        assert result["isError"] == denied, result
        return json.loads(result["content"][0]["text"])


async def mint(client, headers, bot, grants=None):
    args = {"json": grants} if grants is not None else {}
    response = await client.post(f"{SPACE}/mcp/{bot['id']}", headers=headers, **args)
    assert response.status_code == 201, response.text
    assert response.headers["cache-control"] == "no-store"
    return Client(client, response.json()["token"])


async def test_read_scopes_list_and_enforcement_are_independent(client, setup_chat):
    alice, _, _, ah, _, _, space, cid = setup_chat
    uid = alice["user"]["id"]
    _, other = await make_workspace(client, ah, "outside-mcp-reads")
    bot = await make_bot(client, ah, channels=[cid])
    legacy = await mint(client, ah, bot)
    assert await legacy.list() == {"list_channels", "list_channel_tasks", "read_messages"}
    root = await add_message(cid, uid, "regular root")
    child = await add_message(cid, uid, "thread text", root)
    hidden_parent = await add_message(cid, uid, "hidden parent")
    hidden = await add_message(cid, uid, "redacted child", hidden_parent)
    excluded = await add_message(cid, uid, "view once content")
    visible_file = await add_file(uid, channel_id=cid, message_id=root, filename="visible.pdf")
    private_file = await add_file(uid, channel_id=cid, message_id=excluded, filename="view-once.pdf")
    await add_file(uid, channel_id=cid, message_id=hidden, filename="hidden.pdf")
    other_mid = await add_message(other, uid, "outside channel")
    expires = await add_message(cid, uid, "expired")
    secret = await add_message(cid, uid, "ciphertext row")
    async with SessionLocal() as session:
        session.add(MessageVisibility(user_id=uid, message_id=hidden_parent))
        (await session.get(Attachment, private_file)).view_once = True
        (await session.get(Message, expires)).expires_at = datetime.now(UTC) - timedelta(minutes=1)
        (await session.get(Message, secret)).ciphertext = {"synthetic": True}
        await session.commit()
    docs = await client.post(f"/api/channels/{cid}/docs", headers=ah, json={
        "title": "Synthetic channel document", "body": [{"id": "one", "type": "paragraph", "text": "Allowed text"}],
    })
    assert docs.status_code == 201, docs.text
    did = docs.json()["id"]
    access = await mint(client, ah, bot, {"readThreads": True, "readDocs": True, "readFiles": True, "readTasks": False})
    assert (await legacy.raw()).status_code == 401
    avail = await access.list()
    assert avail == {"list_channels", "read_messages", "read_thread", "list_channel_docs", "read_channel_doc", "list_channel_files"}
    assert [row["id"] for row in await access.call("read_messages", {"channelId": cid})] == [root]
    thread = await access.call("read_thread", {"channelId": cid, "messageId": root})
    assert [row["id"] for row in thread["replies"]] == [child]
    for target in (hidden_parent, excluded, expires, secret, other_mid):
        await access.call("read_thread", {"channelId": cid, "messageId": target}, denied=True)
    assert [f["id"] for f in await access.call("list_channel_files", {"channelId": cid})] == [visible_file]
    file = (await access.call("list_channel_files", {"channelId": cid}))[0]
    assert set(file) == {"id", "name", "size", "mimeType"}
    assert [x["id"] for x in await access.call("list_channel_docs", {"channelId": cid})] == [did]
    doc = await access.call("read_channel_doc", {"channelId": cid, "docId": did})
    assert doc["text"] == "Allowed text"
    await access.call("read_channel_doc", {"channelId": other, "docId": did}, denied=True)
    await access.call("list_channel_tasks", {"channelId": cid}, denied=True)
    await access.call("send_reply", {"channelId": cid, "messageId": root, "requestId": str(uuid4()), "text": "disabled"}, denied=True)
    status = await client.get(SPACE + "/mcp", headers=ah)
    assert status.json()[0]["permissions"]["readFiles"] is True
    assert status.json()[0]["permissions"]["sendFiles"] is False
    assert "token" not in status.json()[0]
    async with SessionLocal() as session:
        (await session.get(Channel, cid)).encrypted = True
        await session.commit()
    assert await access.call("list_channels", {}) == []
    await access.call("read_channel_doc", {"channelId": cid, "docId": did}, denied=True)
    await access.call("read_messages", {"channelId": cid}, denied=True)
    async with SessionLocal() as session:
        (await session.get(SpaceMember, (space["id"], uid))).role = MemberRole.member
        await session.commit()
    assert (await access.raw()).status_code == 401


async def test_replies_and_text_attachments_are_separate_and_idempotent(client, setup_chat):
    alice, _, _, ah, _, _, _, cid = setup_chat
    uid = alice["user"]["id"]
    mid = await add_message(cid, uid, "reply here")
    other_mid = await add_message(cid, uid, "other root")
    hidden = await add_message(cid, uid, "hidden root")
    async with SessionLocal() as session:
        session.add(MessageVisibility(user_id=uid, message_id=hidden))
        await session.commit()
    bot = await make_bot(client, ah, channels=[cid])
    mcp = await mint(client, ah, bot, {"readMessages": False, "readTasks": False, "sendReplies": True, "sendFiles": True})
    assert await mcp.list() == {"list_channels", "send_reply", "send_file"}
    reply = {"channelId": cid, "messageId": mid, "text": "bot reply", "requestId": str(uuid4())}
    await mcp.call("send_message", {"channelId": cid, "text": "blocked", "requestId": str(uuid4())}, denied=True)
    await mcp.call("send_reply", {**reply, "messageId": hidden}, denied=True)
    sent = await mcp.call("send_reply", reply)
    assert await mcp.call("send_reply", reply) == {**sent, "duplicate": True}
    await mcp.call("send_reply", {**reply, "messageId": other_mid}, denied=True)
    file = {"channelId": cid, "filename": "notes.txt", "fileBase64": base64.b64encode(b"sample notes").decode(),
            "requestId": str(uuid4())}
    await mcp.call("send_file", {**file, "filename": "notes.html"}, invalid=True)
    await mcp.call("send_file", {**file, "fileBase64": "aGVsbG8A"}, invalid=True)
    dumped = await mcp.call("send_file", file)
    assert await mcp.call("send_file", file) == {**dumped, "duplicate": True}
    async with SessionLocal() as session:
        posted = await session.get(Message, sent["messageId"])
        attachment = await session.scalar(select(Attachment).where(Attachment.message_id == dumped["messageId"]))
        public_bot = await session.get(AppBot, bot["id"])
        assert posted.parent_id == mid and posted.author_id == public_bot.bot_user_id
        assert attachment.filename == "notes.txt" and attachment.size == 12


async def test_manage_tasks_atomic_retries_and_only_bot_owned(client, setup_chat):
    _, _, _, ah, _, _, _, cid = setup_chat
    bot = await make_bot(client, ah, channels=[cid])
    assert (await client.post(f"{SPACE}/mcp/{bot['id']}", headers=ah, json={"manageTasks": "yes"})).status_code == 422
    mcp = await mint(client, ah, bot, {"readMessages": False, "readTasks": False, "manageTasks": True})
    assert await mcp.list() == {"list_channels", "create_channel_task", "update_bot_task"}
    payload = {"channelId": cid, "title": "Synthetic task", "notes": "Test only", "requestId": str(uuid4())}
    first, second = await asyncio.gather(mcp.call("create_channel_task", payload), mcp.call("create_channel_task", payload))
    assert first["taskId"] == second["taskId"]
    assert sorted([first["duplicate"], second["duplicate"]]) == [False, True]
    tid = first["taskId"]
    await mcp.call("create_channel_task", {**payload, "title": "Different title"}, denied=True)
    update = {"channelId": cid, "taskId": tid, "status": "doing", "requestId": str(uuid4())}
    assert (await mcp.call("update_bot_task", update))["status"] == "doing"
    assert (await mcp.call("update_bot_task", {**update, "status": "done", "requestId": str(uuid4())}))["status"] == "done"
    assert (await mcp.call("update_bot_task", update))["duplicate"]
    existing = await client.post("/api/tasks", headers=ah, json={"channel_id": cid, "title": "Human-owned"})
    assert existing.status_code == 201, existing.text
    await mcp.call("update_bot_task", {**update, "taskId": existing.json()["id"], "requestId": str(uuid4())}, denied=True)
    async with SessionLocal() as session:
        actor = await session.get(AppBot, bot["id"])
        rows = list(await session.scalars(select(Task).where(Task.created_by == actor.bot_user_id)))
        assert len(rows) == 1 and rows[0].status == "done" and rows[0].completed_at
        (await session.get(McpConnectionKey, bot["id"])).expires_at = datetime.now(UTC) - timedelta(minutes=1)
        await session.commit()
    assert (await mcp.raw()).status_code == 401


async def test_attachment_reauthorizes_after_storing_and_cleans_revoked_staging(client, setup_chat, monkeypatch):
    from app.integrations import mcp

    _, _, _, ah, _, _, _, cid = setup_chat
    bot = await make_bot(client, ah, channels=[cid])
    conn = await mint(client, ah, bot, {"sendFiles": True})
    native_store = mcp.store_upload
    staged = []

    async def revoke_after_store(*args, **kwargs):
        loaded = await native_store(*args, **kwargs)
        staged.append(loaded.id)
        async with SessionLocal() as session:
            await session.delete(await session.get(McpConnectionKey, bot["id"]))
            await session.commit()
        return loaded

    monkeypatch.setattr(mcp, "store_upload", revoke_after_store)
    await conn.call("send_file", {"channelId": cid, "filename": "revoked.md", "fileBase64": "dGVzdA==",
                                  "requestId": str(uuid4())}, denied=True)
    assert staged
    async with SessionLocal() as session:
        assert await session.get(Attachment, staged[0]) is None
    assert (await conn.raw()).status_code == 401

from tests.helpers import make_workspace

BASE = "/api/spaces/chat/integrations/assistant"


async def test_assistant_channel_consent_rotation_policy_and_isolation(client, setup_chat):
    _, _, _, admin, member, _, _, channel = setup_chat
    _, outside = await make_workspace(client, admin, "elsewhere")
    data = {"channel_id": channel, "confirm_read": True}
    for actor, code in [(member, 403), (admin, 200)]:
        res = await client.put(BASE+"/policy", headers=actor, json={"enabled": True})
        assert res.status_code == code
    res = await client.post(BASE, headers=member, json={**data, "confirm_read": False})
    assert res.status_code == 403
    assert (await client.post(BASE, headers=admin, json={**data, "channel_id": outside})).status_code == 403

    async def issue():
        r = await client.post(BASE, headers=member, json=data)
        assert r.status_code == 201, r.text
        assert r.headers["cache-control"] == "no-store"
        return {"Authorization": "Bearer " + r.json()["token"]}

    async def rpc(auth, method, **params):
        return await client.post("/api/mcp", headers=auth, json={
            "id": 1, "jsonrpc": "2.0", "method": method, "params": params})

    key = await issue()
    assert (await rpc(key, "initialize")).status_code == 200
    assert (await client.get(BASE, headers=admin)).json()["link"] is None
    assert (await client.get(BASE, headers=member)).json()["link"]["last_used"]
    tools = (await rpc(key, "tools/list")).json()["result"]["tools"]
    assert {t["name"] for t in tools} == {"list_channels", "read_messages", "list_channel_tasks"}
    for tool, cid, denied in [("send_message", channel, True), ("read_messages", outside, True),
                              ("list_channel_tasks", channel, False), ("read_messages", channel, False)]:
        r = await rpc(key, "tools/call", name=tool, arguments={"channelId": cid})
        assert r.json()["result"]["isError"] is denied
    key2 = await issue()
    assert (await rpc(key, "ping")).status_code == 401
    assert (await client.delete(BASE, headers=member)).status_code == 204
    assert (await rpc(key2, "ping")).status_code == 401
    key3 = await issue()
    for enabled in [False, True]:
        assert (await client.put(BASE+"/policy", headers=admin, json={"enabled": enabled})).status_code == 200
    assert (await rpc(key3, "ping")).status_code == 401

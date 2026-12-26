import json
from urllib.parse import parse_qs, urlsplit

from cryptography.fernet import Fernet

from app.core.config import settings
from app.db.models import IntegrationConnection, McpConnectionKey
from app.db.session import SessionLocal
from app.integrations import providers
from app.integrations import router as integration
from tests.helpers import add_message, make_workspace
from tests.test_apps import make_bot

SPACE="/api/spaces/chat/integrations"
START="/api/auth/integrations/chat/calendar/start"


def configured(monkeypatch):
    monkeypatch.setattr(settings,"integration_token_key",Fernet.generate_key().decode())
    monkeypatch.setattr(settings,"integration_oauth_clients",json.dumps({"google":{"client_id":"synthetic-client","client_secret":"synthetic-secret"}}))
    monkeypatch.setattr(settings,"integration_public_providers",["calendar","drive","gmail","sheets"])


async def grant(client, ah):
    r=await client.put(SPACE+"/calendar/approval",headers=ah,json={"enabled":True})
    assert r.status_code==200, r.text


async def begin(client, bh):
    r=await client.post(START,headers=bh)
    assert r.status_code==200,r.text
    link=urlsplit(r.json()["authorization_url"])
    params=parse_qs(link.query)
    assert link.hostname=="accounts.google.com"
    assert params["scope"]==["https://www.googleapis.com/auth/calendar.events.readonly"]
    assert params["code_challenge_method"]==["S256"]
    assert "client_secret" not in params
    return params["state"][0]


async def state(client, headers):
    r=await client.get(SPACE,headers=headers)
    assert r.status_code==200,r.text
    return next(a for a in r.json()["items"] if a["id"]=="calendar")


async def test_approval_real_status_encrypted_connection_and_isolation(client,setup_chat,monkeypatch):
    _,bob,_,ah,bh,ch,space,_=setup_chat
    assert (await state(client,ah))["status"]=="setup_required"
    configured(monkeypatch)
    assert (await state(client,bh))["status"]=="approval_required"
    assert (await client.put(SPACE+"/calendar/approval",headers=bh,json={"enabled":True})).status_code==403
    assert (await client.post(START,headers=bh)).status_code==403
    await grant(client,ah)
    assert (await state(client,bh))["status"]=="ready"
    state_value=await begin(client,bh)
    called=[]
    async def exchange(provider, data, pair):
        called.append((provider,data))
        return {"access_token":"synthetic-access","refresh_token":"synthetic-refresh","expires_in":3600,
                "scope":"https://www.googleapis.com/auth/calendar.events.readonly"}
    monkeypatch.setattr(integration,"token_request",exchange)
    cookie=client.cookies.get(integration.STATE_COOKIE)
    r=await client.get("/api/auth/integrations/callback",params={"state":state_value,"code":"fixture"},
                       headers={"cookie":"hive_integration_state=bad-value"},follow_redirects=False)
    assert "invalid" in r.headers["location"]
    assert not called
    client.cookies.set(integration.STATE_COOKIE,cookie,path=integration.COOKIE_PATH)
    r=await client.get("/api/auth/integrations/callback",params={"state":state_value,"code":"fixture"},follow_redirects=False)
    assert "integrationResult=connected" in r.headers["location"],r.headers["location"]
    assert len(called)==1 and called[0][1]["code_verifier"]
    r=await client.get("/api/auth/integrations/callback",params={"state":state_value,"code":"fixture"},follow_redirects=False)
    assert len(called)==1
    assert (await state(client,bh))["status"]=="connected"
    assert (await state(client,ah))["status"]=="ready"
    assert (await client.get(SPACE,headers=ch)).status_code==403
    async with SessionLocal() as db:
        row=await db.get(IntegrationConnection,(space["id"],bob["user"]["id"],"calendar"))
        assert row and "synthetic-access" not in row.token_ciphertext and "synthetic-refresh" not in row.token_ciphertext
    async def list_items(provider,token):
        assert token=="synthetic-access" and provider=="calendar"
        return [{"title":"Synthetic event","detail":"Tomorrow"}]
    monkeypatch.setattr(providers,"fetch_items",list_items)
    r=await client.get(SPACE+"/calendar/items",headers=bh)
    assert r.status_code==200,r.text
    assert r.json()["items"][0]["title"]=="Synthetic event"
    assert (await state(client,bh))["last_checked_at"]
    assert (await client.get(SPACE+"/calendar/items",headers=ah)).status_code==409
    assert (await client.put(SPACE+"/calendar/approval",headers=ah,json={"enabled":False})).status_code==200
    assert (await client.get(SPACE+"/calendar/items",headers=bh)).status_code==403
    assert (await client.delete(SPACE+"/calendar/connection",headers=bh)).status_code==204
    async with SessionLocal() as db:
        assert await db.get(IntegrationConnection,(space["id"],bob["user"]["id"],"calendar")) is None


async def test_token_refresh_and_replay_rejected(client,setup_chat,monkeypatch):
    _,bob,_,ah,bh,_,space,_=setup_chat
    configured(monkeypatch)
    await grant(client,ah)
    state_value=await begin(client,bh)
    async def exchange(provider,data,pair):
        if data["grant_type"]=="refresh_token":
            assert data["refresh_token"]=="synthetic-refresh"
            return {"access_token":"new-token","refresh_token":"rotated","expires_in":3600}
        return {"access_token":"old-token","refresh_token":"synthetic-refresh","expires_in":1}
    monkeypatch.setattr(integration,"token_request",exchange)
    result=await client.get("/api/auth/integrations/callback",params={"state":state_value,"code":"fixture"},follow_redirects=False)
    assert "connected" in result.headers["location"]
    async def get(provider,token):
        assert token=="new-token"
        return []
    monkeypatch.setattr(providers,"fetch_items",get)
    assert (await client.get(SPACE+"/calendar/items",headers=bh)).status_code==200
    async with SessionLocal() as db:
        row=await db.get(IntegrationConnection,(space["id"],bob["user"]["id"],"calendar"))
        assert integration.unpack_tokens(row)["refresh"]=="rotated"


async def test_callback_after_admin_withdraws_approval_does_not_exchange(client,setup_chat,monkeypatch):
    _,_,_,ah,bh,_,_,_=setup_chat
    configured(monkeypatch)
    await grant(client,ah)
    state_value=await begin(client,bh)
    async def no_exchange(*args):
        raise AssertionError("revoked approval must stop callback before token exchange")
    monkeypatch.setattr(integration,"token_request",no_exchange)
    await client.put(SPACE+"/calendar/approval",headers=ah,json={"enabled":False})
    r=await client.get("/api/auth/integrations/callback",params={"state":state_value,"code":"fixture"},follow_redirects=False)
    assert "not_approved" in r.headers["location"]


async def test_mcp_separate_key_protocol_read_only_and_revocation(client,setup_chat):
    alice,_,_,ah,bh,_,_space,channel=setup_chat
    _,other_channel=await make_workspace(client,ah,"separate")
    bot=await make_bot(client,ah,channels=[channel])
    path=SPACE+"/mcp/"+bot["id"]
    assert (await client.post(path,headers=bh)).status_code==403
    r=await client.post(path,headers=ah)
    assert r.status_code==201,r.text
    token=r.json()["token"]
    assert token.startswith("hive_mcp_")
    async with SessionLocal() as db:
        row=await db.get(McpConnectionKey,bot["id"])
        assert row and row.token_hash!=token
    headers={"Authorization":"Bearer "+token}
    async def rpc(method,params=None,**extra):
        h={**headers,**extra}
        r=await client.post("/api/mcp",headers=h,json={"jsonrpc":"2.0","id":1,"method":method,"params":params or {}})
        assert r.status_code==200,r.text
        return r.json()
    info=await rpc("initialize",{"protocolVersion":"2025-11-25","clientInfo":{"name":"test","version":"1"},"capabilities":{}})
    assert info["result"]["serverInfo"]["name"]=="hive"
    listing=await rpc("tools/list")
    assert all(t["annotations"]["readOnlyHint"] for t in listing["result"]["tools"])
    await add_message(channel,alice["user"]["id"],"Visible synthetic message")
    await add_message(other_channel,alice["user"]["id"],"Never expose this")
    result=await rpc("tools/call",{"name":"read_messages","arguments":{"channelId":channel}})
    assert "Visible synthetic message" in result["result"]["content"][0]["text"]
    denied=await rpc("tools/call",{"name":"read_messages","arguments":{"channelId":other_channel}})
    assert denied["result"]["isError"]
    assert "Never expose this" not in str(denied)
    assert (await client.post("/api/bot/messages",headers=headers,json={"channelId":channel,"text":"bad"})).status_code==401
    assert (await client.post("/api/mcp",headers={**headers,"Origin":"https://untrusted.test"},json={"jsonrpc":"2.0","id":1,"method":"tools/list"})).status_code==403
    assert (await client.delete(path,headers=ah)).status_code==204
    assert (await client.post("/api/mcp",headers=headers,json={"jsonrpc":"2.0","id":1,"method":"tools/list"})).status_code==401


async def test_workspace_registration_admin_only_and_encrypted(client,setup_chat,monkeypatch):
    _,_,_,ah,bh,_,space,_=setup_chat
    monkeypatch.setattr(settings,"integration_token_key",Fernet.generate_key().decode())
    monkeypatch.setattr(settings,"integration_oauth_clients","{}")
    config={"client_id":"workspace-client","client_secret":"workspace-secret"}
    assert (await client.put(SPACE+"/calendar/registration",headers=bh,json=config)).status_code==403
    assert (await client.put(SPACE+"/calendar/registration",headers=ah,json=config)).status_code==403
    monkeypatch.setattr(settings,"integration_workspace_registrations_enabled",True)
    r=await client.put(SPACE+"/calendar/registration",headers=ah,json=config)
    assert r.status_code==200,r.text
    monkeypatch.setattr(settings,"integration_workspace_registrations_enabled",False)
    assert (await state(client,ah))["distribution"]=="workspace_legacy"
    assert r.json()=={"configured":True}
    assert "workspace-secret" not in (await client.get(SPACE,headers=ah)).text
    async with SessionLocal() as db:
        from app.db.models import IntegrationRegistration
        row=await db.get(IntegrationRegistration,(space["id"],"calendar"))
        assert row and "workspace-secret" not in row.credentials_ciphertext
    await grant(client,ah)
    res=await client.post(START,headers=bh)
    assert "workspace-client" in res.json()["authorization_url"]


async def test_api_key_provider_validates_before_storage(client,setup_chat,monkeypatch):
    _,bob,_,ah,bh,_,space,_=setup_chat
    configured(monkeypatch)
    assert (await client.put(SPACE+"/sentry/approval",headers=ah,json={"enabled":True})).status_code==200
    seen=[]
    async def fake(provider,token):
        seen.append((provider,token))
        return [{"title":"test organization","detail":"synthetic"}]
    monkeypatch.setattr(providers,"fetch_items",fake)
    r=await client.put(SPACE+"/sentry/key",headers=bh,json={"api_key":"synthetic-sentry-token"})
    assert r.status_code==200,r.text
    assert seen==[("sentry","synthetic-sentry-token")]
    async with SessionLocal() as db:
        row=await db.get(IntegrationConnection,(space["id"],bob["user"]["id"],"sentry"))
        assert row and "synthetic-sentry-token" not in row.token_ciphertext
    r=await client.get(SPACE+"/sentry/items",headers=bh)
    assert r.status_code==200,r.text
    assert r.json()["items"][0]["title"]=="test organization"
    assert (await client.get(SPACE+"/sentry/items",headers=ah)).status_code==409


async def test_agent_explicit_consent_and_personal_connection(client,setup_chat,monkeypatch):
    _,_,_,ah,bh,ch,_,_=setup_chat
    configured(monkeypatch)
    async def list_models(provider,token):
        assert provider=="openai" and token=="synthetic-key"
        return [{"title":"synthetic-model","detail":""}]
    monkeypatch.setattr(providers,"fetch_items",list_models)
    calls=[]
    async def answer(provider,token,model,prompt):
        calls.append((provider,token,model,prompt))
        return "Synthetic response"
    monkeypatch.setattr(providers,"agent_prompt",answer)
    assert (await client.put(SPACE+"/openai/approval",headers=ah,json={"enabled":True})).status_code==200
    assert (await client.put(SPACE+"/openai/key",headers=bh,json={"api_key":"synthetic-key"})).status_code==200
    data={"model":"synthetic-model","prompt":"Only this text"}
    assert (await client.post(SPACE+"/openai/prompt",headers=bh,json=data)).status_code==422
    assert not calls
    data["accept_cost"]=True
    assert (await client.post(SPACE+"/openai/prompt",headers=ah,json=data)).status_code==409
    assert (await client.post(SPACE+"/openai/prompt",headers=ch,json=data)).status_code==403
    r=await client.post(SPACE+"/openai/prompt",headers=bh,json=data)
    assert r.status_code==200,r.text
    assert r.json()=={"answer":"Synthetic response"}
    assert calls==[("openai","synthetic-key","synthetic-model","Only this text")]
    assert (await client.put(SPACE+"/openai/approval",headers=ah,json={"enabled":False})).status_code==200
    assert (await client.post(SPACE+"/openai/prompt",headers=bh,json=data)).status_code==403
    assert len(calls)==1


async def test_mcp_send_text_photo_and_retry_scopes(client,setup_chat):
    from uuid import uuid4

    from app.db.models import Attachment, Message
    _,_,_,ah,_,_,_,channel=setup_chat
    _,other_channel=await make_workspace(client,ah,"other-mcp")
    bot=await make_bot(client,ah,channels=[channel])
    path=SPACE+"/mcp/"+bot["id"]
    token=(await client.post(path,headers=ah,json={"sendMessages":True,"sendPhotos":True})).json()["token"]
    headers={"Authorization":"Bearer "+token}
    async def call(name,args):
        r=await client.post("/api/mcp",headers=headers,json={"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":name,"arguments":args}})
        assert r.status_code==200,r.text
        return r.json()["result"]
    payload={"channelId":channel,"requestId":str(uuid4()),"text":"Synthetic MCP message"}
    first=await call("send_message",payload)
    assert not first["isError"],first
    retry=await call("send_message",payload)
    assert json.loads(retry["content"][0]["text"])["duplicate"]
    assert (await call("send_message",{**payload,"channelId":other_channel}))["isError"]
    photo={"channelId":channel,"requestId":str(uuid4()),"filename":"pixel.png","imageBase64":"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW1QAAAAASUVORK5CYII="}
    result=await call("send_photo",photo)
    assert not result["isError"],result
    mid=json.loads(result["content"][0]["text"])["messageId"]
    async with SessionLocal() as db:
        msg=await db.get(Message,mid)
        assert msg.channel_id==channel
        from sqlalchemy import select
        attachment=await db.scalar(select(Attachment).where(Attachment.message_id==mid))
        assert attachment and attachment.kind=="image"
    retry=await call("send_photo",photo)
    assert json.loads(retry["content"][0]["text"])["duplicate"]
    assert (await call("send_photo",{**photo,"channelId":other_channel}))["isError"]
    assert (await client.delete(path,headers=ah)).status_code==204


async def test_public_registry_is_shared_but_connections_and_approval_are_not(client,setup_chat,monkeypatch):
    _,_,_,ah,bh,ch,_,_=setup_chat
    configured(monkeypatch)
    monkeypatch.setattr(settings,"integration_public_providers",["calendar"])
    await make_workspace(client,ch,"independent")
    other="/api/spaces/independent/integrations"
    first=await state(client,ah)
    second=(await client.get(other,headers=ch)).json()["items"]
    assert first["distribution"]=="public"
    assert next(i for i in second if i["id"]=="calendar")["distribution"]=="public"
    assert next(i for i in second if i["id"]=="drive")["status"]=="setup_required"
    assert "synthetic-secret" not in (await client.get(other,headers=ch)).text
    await grant(client,ah)
    assert (await client.post("/api/auth/integrations/independent/calendar/start",headers=ch)).status_code==403
    assert (await client.put(other+"/calendar/approval",headers=ch,json={"enabled":True})).status_code==200
    state_a=await begin(client,bh)
    async def exchange(provider, data, pair):
        assert pair==("synthetic-client","synthetic-secret")
        return {"access_token":"workspace-one-token" if data["code"]=="one" else "workspace-two-token","expires_in":3600}
    monkeypatch.setattr(integration,"token_request",exchange)
    r=await client.get("/api/auth/integrations/callback",params={"state":state_a,"code":"one"},follow_redirects=False)
    assert "integrationResult=connected" in r.headers["location"]
    start=await client.post("/api/auth/integrations/independent/calendar/start",headers=ch)
    assert start.status_code==200
    state_b=parse_qs(urlsplit(start.json()["authorization_url"]).query)["state"][0]
    assert state_a!=state_b
    r=await client.get("/api/auth/integrations/callback",params={"state":state_b,"code":"two"},follow_redirects=False)
    assert "integrationResult=connected" in r.headers["location"]
    async def fetch(provider,token):
        return [{"title":token,"detail":"synthetic"}]
    monkeypatch.setattr(providers,"fetch_items",fetch)
    assert (await client.get(SPACE+"/calendar/items",headers=bh)).json()["items"][0]["title"]=="workspace-one-token"
    assert (await client.get(other+"/calendar/items",headers=ch)).json()["items"][0]["title"]=="workspace-two-token"
    assert (await client.get(other+"/calendar/items",headers=bh)).status_code==404
    assert (await client.get(SPACE+"/calendar/items",headers=ch)).status_code==403
    assert (await client.put(other+"/calendar/registration",headers=ch,json={"client_id":"untrusted","client_secret":"untrusted"})).status_code==403

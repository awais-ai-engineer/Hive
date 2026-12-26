import json
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest

from app.core.config import settings
from app.integrations import providers
from app.integrations import router as integration
from tests.test_integrations import SPACE, configured


@pytest.mark.parametrize("name", list(providers.PROVIDERS))
async def test_catalog_lifecycle(name, client, setup_chat, monkeypatch):
    _, _, _, admin, member, outsider, _, _ = setup_chat
    configured(monkeypatch)
    provider = providers.PROVIDERS[name]
    monkeypatch.setattr(settings, "integration_public_providers", [name])
    path = SPACE + "/" + name
    monkeypatch.setattr(settings, "integration_oauth_clients", json.dumps({
        provider.family: {"client_id": "fixture-id", "client_secret": "fixture-secret"}
    }))
    assert (await client.put(path + "/approval", headers=admin, json={"enabled": True})).status_code == 200
    calls = []

    async def exchange(key, data, pair):
        assert key == name
        calls.append(data["grant_type"])
        return {"access_token": "synthetic-access", "refresh_token": "synthetic-refresh",
                "expires_in": 1 if len(calls) == 1 else 3600}

    async def fetch(key, token, *args):
        assert key == name and token == "synthetic-access"
        return [{"title": "Test item", "detail": ""}]

    monkeypatch.setattr(integration, "token_request", exchange)
    monkeypatch.setattr(providers, "fetch_items", fetch)
    if provider.mode == "oauth":
        start = await client.post(f"/api/auth/integrations/chat/{name}/start", headers=admin)
        params = parse_qs(urlsplit(start.json()["authorization_url"]).query)
        assert "client_secret" not in params
        result = await client.get("/api/auth/integrations/callback",
                                  params={"state": params["state"][0], "code": "fixture"},
                                  follow_redirects=False)
        assert "integrationResult=connected" in result.headers["location"]
    else:
        key = {"n8n": "https://demo.app.n8n.cloud/webhook/demo",
               "zapier": "https://hooks.zapier.com/hooks/catch/123/demo/"}.get(name, "synthetic-access")
        if provider.mode == "webhook":
            bad = await client.put(path + "/key", headers=admin, json={"api_key": key.replace("https://", "http://")})
            assert bad.status_code == 422
        saved = await client.put(path + "/key", headers=admin, json={"api_key": key})
        assert saved.status_code == 200 and key not in saved.text

    if provider.mode == "webhook":
        async def deliver(url, secret, event, body):
            assert url == key and body["text"] == "test"
            calls.append(event)
            return 202, ""

        monkeypatch.setattr(integration.delivery, "post_signed", deliver)
        payload = {"request_id": str(uuid4()), "text": "test"}
        assert (await client.post(path + "/deliver", headers=admin, json=payload)).status_code == 422
        payload["confirmed"] = True
        for headers, code in [(member, 409), (outsider, 403), (admin, 200), (admin, 409)]:
            assert (await client.post(path + "/deliver", headers=headers, json=payload)).status_code == code
        assert calls == ["hive.manual"]
    else:
        params = {"resource": "1234567890abcdef"} if provider.resource_label else {}
        for headers, code in [(outsider, 403), (admin, 200)]:
            result = await client.get(path + "/items", headers=headers, params=params)
            assert result.status_code == code, result.text
        if provider.mode == "oauth":
            assert calls == ["authorization_code", "refresh_token"]
    assert (await client.delete(path + "/connection", headers=admin)).status_code == 204

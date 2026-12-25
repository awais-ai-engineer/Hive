import httpx

from app.main import api


async def test_health_returns_service_states() -> None:
    transport = httpx.ASGITransport(app=api)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        res = await client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] in ("ok", "degraded")
    assert set(body["services"]) == {"postgres", "redis", "moderation"}


async def test_health_only_required_dependency_failure_returns_unavailable(monkeypatch):
    from app.api import health

    async def down():
        raise RuntimeError("synthetic unavailable")

    async def up():
        return None

    monkeypatch.setattr(health, "_postgres", up)
    monkeypatch.setattr(health.redis, "ping", up)
    monkeypatch.setattr(health, "_moderation", down)
    transport = httpx.ASGITransport(app=api)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        optional = await client.get("/api/health")
        assert optional.status_code == 200
        assert optional.json()["status"] == "degraded"
        assert optional.json()["services"]["moderation"] == "down"
        monkeypatch.setattr(health, "_postgres", down)
        required = await client.get("/api/health")
        assert required.status_code == 503
        assert required.json()["services"]["postgres"] == "down"

async def test_api_response_security_headers(client):
    # Both successful and rejected requests must prevent shared caching.
    for path in ("/api/health", "/api/me"):
        response = await client.get(path)
        assert response.status_code in (200, 401, 403)
        assert response.headers["cache-control"] == "no-store"
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["x-frame-options"] == "DENY"
        assert response.headers["referrer-policy"] == "no-referrer"

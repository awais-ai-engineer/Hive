import json

import httpx
import pytest

from app.ai.free_huddle_notes import (
    GROQ_MAX_COMPLETION,
    GROQ_MAX_INPUT_BYTES,
    GROQ_MODELS,
    GROQ_URL,
    summarize_groq,
)

SPEECH = [("alice", "We agreed to ship Tuesday."), ("bob", "میں رپورٹ پیر کو بھیجوں گا۔")]
RESULT = {"points": [], "decisions": [{"text": "Ship Tuesday", "sources": [1]}],
          "actions": [{"text": "Send the report Monday", "sources": [2]}], "questions": []}


def answer(value, finish="stop"):
    return {"choices": [{"finish_reason": finish, "message": {"content": json.dumps(value)}}]}


async def test_groq_strict_multilingual_recap_has_fixed_models_pseudonyms_and_bounds():
    calls = []

    def send(request):
        calls.append(request)
        assert str(request.url) == GROQ_URL
        assert request.headers["authorization"] == "Bearer synthetic-key"
        data = json.loads(request.content)
        assert data["model"] == GROQ_MODELS[0] == "openai/gpt-oss-20b"
        assert "provider" not in data and "tools" not in data
        assert data["reasoning_effort"] == "low" and data["include_reasoning"] is False
        assert data["max_completion_tokens"] == GROQ_MAX_COMPLETION == 1200
        assert data["stream"] is False
        fmt = data["response_format"]
        assert fmt["type"] == "json_schema" and fmt["json_schema"]["strict"] is True
        schema = fmt["json_schema"]["schema"]
        assert set(schema["required"]) == {"points", "decisions", "actions", "questions"}
        assert schema["additionalProperties"] is False
        speech = json.loads(data["messages"][1]["content"])
        assert speech[0] == {"id": 1, "speaker": "Speaker 1", "speech": SPEECH[0][1]}
        assert speech[1] == {"id": 2, "speaker": "Speaker 2", "speech": SPEECH[1][1]}
        assert len(data["messages"][1]["content"].encode()) <= GROQ_MAX_INPUT_BYTES
        assert b"alice" not in request.content and b"bob" not in request.content
        return httpx.Response(200, json=answer(RESULT))

    evidence = []
    response = await summarize_groq(SPEECH, "synthetic-key", transport=httpx.MockTransport(send), action_evidence=evidence)
    assert evidence == [{"text": "Send the report Monday", "sources": [2]}]
    assert response == ({"points": [], "decisions": ["alice · Ship Tuesday"],
                         "actions": ["bob · Send the report Monday"], "questions": []},
                        GROQ_MODELS[0])
    assert len(calls) == 1


@pytest.mark.parametrize("failed", [400, 404, 408, 429, 500, "invalid", "length"])
async def test_only_one_same_provider_model_fallback(failed):
    models = []

    def send(request):
        models.append(json.loads(request.content)["model"])
        if len(models) == 1:
            if failed == "invalid":
                return httpx.Response(200, json=answer({"bad": []}))
            if failed == "length":
                return httpx.Response(200, json=answer(RESULT, "length"))
            return httpx.Response(failed)
        return httpx.Response(200, json=answer(RESULT))

    result = await summarize_groq(SPEECH, "test", transport=httpx.MockTransport(send))
    assert result and result[1] == "openai/gpt-oss-120b"
    assert models == list(GROQ_MODELS)


@pytest.mark.parametrize("status", [401, 402, 403])
async def test_invalid_auth_or_payment_or_access_never_falls_back(status):
    requests = []

    def send(request):
        requests.append(request)
        return httpx.Response(status)

    assert await summarize_groq(SPEECH, "test", transport=httpx.MockTransport(send)) is None
    assert len(requests) == 1


async def test_both_groq_models_unavailable_return_local_fallback_signal():
    models = []

    def send(request):
        models.append(json.loads(request.content)["model"])
        return httpx.Response(429)

    assert await summarize_groq(SPEECH, "test", transport=httpx.MockTransport(send)) is None
    assert models == list(GROQ_MODELS)


async def test_groq_missing_key_and_oversized_utf8_transcript_never_leave_hive():
    def send(request):
        pytest.fail("No external requests expected")

    wire = httpx.MockTransport(send)
    assert await summarize_groq(SPEECH, "", transport=wire) is None
    assert await summarize_groq([("a", "ی" * 2500)], "test", transport=wire) is None


async def test_groq_malformed_response_sources_rejected_for_both_models():
    invalid = {**RESULT, "decisions": [{"text": "Unverified", "sources": [99]}]}
    wire = httpx.MockTransport(lambda request: httpx.Response(200, json=answer(invalid)))
    assert await summarize_groq(SPEECH, "test", transport=wire) is None

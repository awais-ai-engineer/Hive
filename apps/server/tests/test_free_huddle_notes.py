import json

import httpx
import pytest

from app.ai.free_huddle_notes import MODEL, URL, summarize_free

SPEECH = [("alice", "We agreed to ship Tuesday."), ("bob", "I will send the report Monday.")]
RESULT = {"points": [], "decisions": [{"text": "Ship Tuesday", "sources": [1]}],
          "actions": [{"text": "Send the report Monday", "sources": [2]}], "questions": []}


def answer(value):
    return {"choices": [{"finish_reason": "stop", "message": {"content": json.dumps(value)}}]}


async def test_free_only_notes_use_pseudonyms_zero_cost_and_verified_sources():
    def send(request):
        assert str(request.url) == URL
        assert request.headers["authorization"] == "Bearer synthetic-key"
        data = json.loads(request.content)
        assert data["model"] == MODEL == "openrouter/free"
        assert "models" not in data
        assert data["provider"] == {
            "allow_fallbacks": False,
            "require_parameters": True,
            "data_collection": "deny",
            "zdr": True,
            "max_price": {"prompt": 0, "completion": 0, "request": 0, "image": 0},
        }
        assert data["response_format"] == {"type": "json_object"}
        speech = json.loads(data["messages"][1]["content"])
        assert speech[0] == {"id": 1, "speaker": "Speaker 1", "speech": SPEECH[0][1]}
        assert speech[1]["speaker"] == "Speaker 2"
        assert b"alice" not in request.content and b"bob" not in request.content
        return httpx.Response(200, json=answer(RESULT))

    out = await summarize_free(SPEECH, "synthetic-key", transport=httpx.MockTransport(send))
    assert out == {"points": [], "decisions": ["alice · Ship Tuesday"],
                   "actions": ["bob · Send the report Monday"], "questions": []}


@pytest.mark.parametrize("status", [401, 402, 404, 429, 500])
async def test_failure_has_no_retry_or_paid_fallback(status):
    requests = []

    def send(request):
        requests.append(request)
        return httpx.Response(status, json={"error": "not available"})

    assert await summarize_free(SPEECH, "test", transport=httpx.MockTransport(send)) is None
    assert len(requests) == 1


@pytest.mark.parametrize("bad_source", [0, 3, True, "1", None])
async def test_no_unverifiable_citations(bad_source):
    invalid = {**RESULT, "decisions": [{"text": "Ship Tuesday", "sources": [bad_source]}]}
    wire = httpx.MockTransport(lambda request: httpx.Response(200, json=answer(invalid)))
    assert await summarize_free(SPEECH, "test", transport=wire) is None


async def test_empty_key_and_oversize_input_do_not_leave_hive():
    def send(request):
        pytest.fail("Must not make provider calls")

    wire = httpx.MockTransport(send)
    assert await summarize_free(SPEECH, "", transport=wire) is None
    assert await summarize_free([("alice", "x" * 24_001)], "test", transport=wire) is None

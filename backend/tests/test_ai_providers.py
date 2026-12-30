"""Provider chain tests. httpx.post is faked: no network, no real keys."""
from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app import ai  # noqa: E402

KEYS = ["GEMINI_API_KEY", "ANTHROPIC_API_KEY", "OPENAI_API_KEY"]


class Resp:
    def __init__(self, status, body):
        self.status_code, self._body = status, body

    def json(self):
        return self._body


@pytest.fixture()
def env(monkeypatch):
    for k in KEYS + ["AI_PROVIDERS", "AI_MODE", "ANTHROPIC_MODEL", "OPENAI_MODEL"]:
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setattr(ai, "MIN_INTERVAL_SECONDS", 0.0)
    monkeypatch.setattr(ai, "RETRY_DELAYS", (0.0, 0.0))
    monkeypatch.setattr(ai, "_last_call_ts", 0.0)
    return monkeypatch


def test_no_keys_is_stub(env):
    assert ai.active_providers() == [] and ai.mode() == "stub"


def test_groq_provider_is_not_supported(env):
    env.setenv("GROQ_API_KEY", "k-groq")
    env.setenv("AI_PROVIDERS", "groq")
    assert ai.active_providers() == []
    assert ai.mode() == "stub"


def test_order_and_filter(env):
    env.setenv("ANTHROPIC_API_KEY", "k1")
    env.setenv("OPENAI_API_KEY", "k2")
    assert ai.active_providers() == ["anthropic", "openai"]
    env.setenv("AI_PROVIDERS", "openai, anthropic, bogus")
    assert ai.active_providers() == ["openai", "anthropic"]
    env.setenv("AI_PROVIDERS", "gemini")  # listed but no key -> nothing active
    assert ai.mode() == "stub"


def test_anthropic_request_shape(env):
    env.setenv("ANTHROPIC_API_KEY", "k1")
    env.setenv("AI_PROVIDERS", "anthropic")
    seen = {}

    def fake_post(url, headers, json, timeout):
        seen.update(url=url, headers=headers, json=json)
        return Resp(200, {"content": [{"type": "text", "text": "Hello Avery"}]})
    env.setattr(ai.httpx, "post", fake_post)

    assert ai.complete("SYS", "PROMPT") == ("Hello Avery", "anthropic")
    assert seen["url"] == "https://api.anthropic.com/v1/messages"
    assert seen["headers"]["x-api-key"] == "k1" and seen["headers"]["anthropic-version"]
    assert seen["json"]["model"] == "claude-haiku-5-5"
    assert seen["json"]["system"] == "SYS" and seen["json"]["max_tokens"] > 0
    assert seen["json"]["messages"] == [{"role": "user", "content": "PROMPT"}]
    # Thinking tokens count toward max_tokens and cut replies off, so it is disabled.
    assert seen["json"]["thinking"] == {"type": "disabled"}


def test_anthropic_reply_cut_off_at_max_tokens_is_a_failure(env):
    env.setenv("ANTHROPIC_API_KEY", "k1")
    env.setenv("AI_PROVIDERS", "anthropic")

    def fake_post(url, headers, json, timeout):
        return Resp(200, {"stop_reason": "max_tokens", "content": [{"type": "text", "text": '{"proposed_body": "Dear Om'}]})
    env.setattr(ai.httpx, "post", fake_post)

    with pytest.raises(ai.AIUnavailable) as e:
        ai.complete("SYS", "PROMPT")
    assert "max_tokens" in str(e.value)


def test_openai_request_shape(env):
    env.setenv("OPENAI_API_KEY", "k2")
    env.setenv("AI_PROVIDERS", "openai")
    seen = {}

    def fake_post(url, headers, json, timeout):
        seen.update(url=url, headers=headers, json=json)
        return Resp(200, {"choices": [{"message": {"content": "Hi Tara"}}]})
    env.setattr(ai.httpx, "post", fake_post)

    assert ai.complete("SYS", "PROMPT") == ("Hi Tara", "openai")
    assert seen["url"] == "https://api.openai.com/v1/chat/completions"
    assert seen["headers"]["Authorization"] == "Bearer k2"
    assert seen["json"]["messages"][0] == {"role": "system", "content": "SYS"}


def test_falls_through_to_next_provider_and_hides_keys(env):
    env.setenv("ANTHROPIC_API_KEY", "secret-a")
    env.setenv("OPENAI_API_KEY", "secret-o")
    env.setenv("AI_PROVIDERS", "anthropic,openai")

    def fake_post(url, headers, json, timeout):
        if "anthropic" in url:
            return Resp(529, {})
        return Resp(200, {"choices": [{"message": {"content": "from openai"}}]})
    env.setattr(ai.httpx, "post", fake_post)
    assert ai.complete("s", "p") == ("from openai", "openai")

    env.setattr(ai.httpx, "post", lambda url, **kw: Resp(500, {}))
    with pytest.raises(ai.AIUnavailable) as e:
        ai.complete("s", "p")
    assert "anthropic HTTP 500" in str(e.value) and "openai HTTP 500" in str(e.value)
    assert "secret" not in str(e.value)


def test_retries_transient_429_and_503_then_succeeds(env):
    env.setenv("GEMINI_API_KEY", "k-gem")
    env.setenv("AI_PROVIDERS", "gemini")
    statuses = iter([429, 503, 200])
    calls = 0

    def fake_post(url, headers, json, timeout):
        nonlocal calls
        calls += 1
        code = next(statuses)
        if code != 200:
            return Resp(code, {})
        return Resp(200, {"candidates": [{"content": {"parts": [{"text": "Recovered draft"}]}}]})

    env.setattr(ai.httpx, "post", fake_post)
    assert ai.complete("s", "p") == ("Recovered draft", "gemini")
    assert calls == 3


def test_queue_paces_back_to_back_requests(env):
    env.setenv("GEMINI_API_KEY", "k-gem")
    env.setenv("AI_PROVIDERS", "gemini")
    env.setattr(ai, "MIN_INTERVAL_SECONDS", 0.35)

    sleeps: list[float] = []
    now = [100.0]
    env.setattr(ai.time, "monotonic", lambda: now[0])
    env.setattr(ai.time, "sleep", lambda sec: (sleeps.append(sec), now.__setitem__(0, now[0] + sec)))
    env.setattr(
        ai.httpx,
        "post",
        lambda url, **kw: Resp(200, {"candidates": [{"content": {"parts": [{"text": "OK"}]}}]}),
    )

    assert ai.complete("s", "p1") == ("OK", "gemini")
    assert ai.complete("s", "p2") == ("OK", "gemini")
    assert len(sleeps) == 1 and sleeps[0] == pytest.approx(0.35)

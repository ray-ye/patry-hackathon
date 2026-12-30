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

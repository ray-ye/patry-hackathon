"""AI provider chain with in-process request queueing and transient 429/503 retry.

Default order: Gemini, Anthropic, OpenAI.
Each provider is tried only if its key is set. AI_PROVIDERS picks the providers and their
order, e.g. AI_PROVIDERS=anthropic or AI_PROVIDERS=openai,gemini.
Stub mode when no configured provider has a key, or AI_MODE=stub.

Keys come only from environment (backend/.env). They are never logged or returned.
"""
from __future__ import annotations

import os
import threading
import time
from typing import Callable

import httpx

TIMEOUT = 30.0
DEFAULT_ORDER = "gemini,anthropic,openai"
MIN_INTERVAL_SECONDS = float(os.getenv("AI_MIN_INTERVAL_SECONDS", "0.35"))
RETRYABLE_STATUSES = {429, 503}
RETRY_DELAYS = (1.0, 2.0)

_queue_lock = threading.Lock()
_last_call_ts = 0.0


class AIUnavailable(Exception):
    """Every provider failed or none is configured."""


class _RetryableStatus(AIUnavailable):
    """Transient 429/503 response eligible for queued backoff retry."""


def _raise_for_status(provider: str, status_code: int) -> None:
    if status_code in RETRYABLE_STATUSES:
        raise _RetryableStatus(f"{provider} HTTP {status_code}")
    raise AIUnavailable(f"{provider} HTTP {status_code}")


def _wait_turn() -> None:
    global _last_call_ts
    if MIN_INTERVAL_SECONDS > 0 and _last_call_ts > 0:
        wait = MIN_INTERVAL_SECONDS - (time.monotonic() - _last_call_ts)
        if wait > 0:
            time.sleep(wait)
    _last_call_ts = time.monotonic()


def _gemini(system: str, prompt: str) -> str:
    model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    r = httpx.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        headers={"x-goog-api-key": os.environ["GEMINI_API_KEY"]},  # header, not URL: key never in error text
        json={
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.3},
        },
        timeout=TIMEOUT,
    )
    if r.status_code != 200:
        _raise_for_status("gemini", r.status_code)
    parts = r.json()["candidates"][0]["content"]["parts"]
    return "".join(p.get("text", "") for p in parts)


def _anthropic(system: str, prompt: str) -> str:
    """Anthropic Messages API. System prompt is a top-level field; max_tokens is required.
    No temperature: current Claude models reject it with HTTP 400.
    Thinking is disabled because its tokens count toward max_tokens and can cut replies off.
    Claude Haiku 5.5 (the default) accepts that; some models, such as Opus 5.6 and
    Sonnet 5.6, reject it with HTTP 400, so check before changing ANTHROPIC_MODEL."""
    r = httpx.post(
        "https://api.anthropic.com/v1/messages",
        headers={"x-api-key": os.environ["ANTHROPIC_API_KEY"], "anthropic-version": "2023-06-01"},
        json={
            "model": os.getenv("ANTHROPIC_MODEL", "claude-haiku-5-5"),
            "max_tokens": 2048,
            "thinking": {"type": "disabled"},
            "system": system,
            "messages": [{"role": "user", "content": prompt}],
        },
        timeout=TIMEOUT,
    )
    if r.status_code != 200:
        _raise_for_status("anthropic", r.status_code)
    data = r.json()
    if data.get("stop_reason") == "max_tokens":
        raise AIUnavailable("anthropic: reply cut off at max_tokens")
    return "".join(b.get("text", "") for b in data["content"] if b.get("type") == "text")


def _openai_compatible(name: str, url: str, key_env: str, model: str) -> Callable[[str, str], str]:
    """OpenAI Chat Completions request/response shape."""
    def call(system: str, prompt: str) -> str:
        r = httpx.post(
            url,
            headers={"Authorization": f"Bearer {os.environ[key_env]}"},
            json={"model": model, "temperature": 0.3,
                  "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]},
            timeout=TIMEOUT,
        )
        if r.status_code != 200:
            _raise_for_status(name, r.status_code)
        return r.json()["choices"][0]["message"]["content"]
    return call


def _providers() -> dict[str, tuple[str, Callable[[str, str], str]]]:
    """name -> (key env var, call). Built per call so model env changes apply on restart/tests."""
    return {
        "gemini": ("GEMINI_API_KEY", _gemini),
        "anthropic": ("ANTHROPIC_API_KEY", _anthropic),
        "openai": ("OPENAI_API_KEY", _openai_compatible(
            "openai", "https://api.openai.com/v1/chat/completions", "OPENAI_API_KEY",
            os.getenv("OPENAI_MODEL", "gpt-4.1-mini"))),
    }


def active_providers() -> list[str]:
    """Providers that will be tried, in order: listed in AI_PROVIDERS and with a key set."""
    known = _providers()
    order = [p.strip().lower() for p in os.getenv("AI_PROVIDERS", DEFAULT_ORDER).split(",") if p.strip()]
    return [p for p in order if p in known and os.getenv(known[p][0])]


def mode() -> str:
    """'live' if any active provider exists and AI_MODE is not 'stub', else 'stub'."""
    if os.getenv("AI_MODE", "auto").strip().lower() == "stub":
        return "stub"
    return "live" if active_providers() else "stub"


def _call_with_retry(name: str, fn: Callable[[str, str], str], system: str, prompt: str) -> str:
    """Execute one provider call inside the serial queue with backoff retries on 429/503."""
    delays = (0.0,) + tuple(RETRY_DELAYS)
    last_err: Exception = AIUnavailable(f"{name}: failed")
    with _queue_lock:
        for attempt, backoff in enumerate(delays):
            if backoff > 0:
                time.sleep(backoff)
            _wait_turn()
            try:
                text = fn(system, prompt).strip()
                if text.startswith("```"):
                    text = text.strip("`").removeprefix("text").strip()
                if text:
                    return text
                raise AIUnavailable(f"{name}: empty response")
            except _RetryableStatus as e:
                last_err = e
                if attempt + 1 >= len(delays):
                    raise
    raise last_err


def complete(system: str, prompt: str) -> tuple[str, str]:
    """Return (text, provider_name). Serializes calls via an in-process queue."""
    known, errors = _providers(), []
    for name in active_providers():
        try:
            text = _call_with_retry(name, known[name][1], system, prompt)
            return text, name
        except AIUnavailable as e:
            errors.append(str(e))
        except Exception as e:  # network errors, bad JSON
            errors.append(f"{name}: {type(e).__name__}")
    raise AIUnavailable("; ".join(errors) or "no AI provider configured")

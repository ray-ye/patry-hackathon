"""AI provider chain. Default order: Gemini, Groq, Anthropic (Claude Haiku), OpenAI.

Each provider is tried only if its key is set. AI_PROVIDERS picks the providers and their
order, e.g. AI_PROVIDERS=anthropic (Claude only) or AI_PROVIDERS=openai,gemini.
Stub mode when no configured provider has a key, or AI_MODE=stub.

Keys come only from environment (backend/.env). They are never logged or returned.
"""
from __future__ import annotations

import os
from typing import Callable

import httpx

TIMEOUT = 30.0
DEFAULT_ORDER = "gemini,groq,anthropic,openai"


class AIUnavailable(Exception):
    """Every provider failed or none is configured."""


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
        raise AIUnavailable(f"gemini HTTP {r.status_code}")
    parts = r.json()["candidates"][0]["content"]["parts"]
    return "".join(p.get("text", "") for p in parts)


def _anthropic(system: str, prompt: str) -> str:
    """Anthropic Messages API. System prompt is a top-level field; max_tokens is required."""
    r = httpx.post(
        "https://api.anthropic.com/v1/messages",
        headers={"x-api-key": os.environ["ANTHROPIC_API_KEY"], "anthropic-version": "2023-06-01"},
        json={
            "model": os.getenv("ANTHROPIC_MODEL", "claude-haiku-5-5"),
            "max_tokens": 1024,
            # No temperature: current Claude models reject it with HTTP 400.
            "system": system,
            "messages": [{"role": "user", "content": prompt}],
        },
        timeout=TIMEOUT,
    )
    if r.status_code != 200:
        raise AIUnavailable(f"anthropic HTTP {r.status_code}")
    return "".join(b.get("text", "") for b in r.json()["content"] if b.get("type") == "text")


def _openai_compatible(name: str, url: str, key_env: str, model: str) -> Callable[[str, str], str]:
    """Groq and OpenAI share the Chat Completions request/response shape."""
    def call(system: str, prompt: str) -> str:
        r = httpx.post(
            url,
            headers={"Authorization": f"Bearer {os.environ[key_env]}"},
            json={"model": model, "temperature": 0.3,
                  "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]},
            timeout=TIMEOUT,
        )
        if r.status_code != 200:
            raise AIUnavailable(f"{name} HTTP {r.status_code}")
        return r.json()["choices"][0]["message"]["content"]
    return call


def _providers() -> dict[str, tuple[str, Callable[[str, str], str]]]:
    """name -> (key env var, call). Built per call so model env changes apply on restart/tests."""
    return {
        "gemini": ("GEMINI_API_KEY", _gemini),
        "groq": ("GROQ_API_KEY", _openai_compatible(
            "groq", "https://api.groq.com/openai/v1/chat/completions", "GROQ_API_KEY",
            os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile"))),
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


def complete(system: str, prompt: str) -> tuple[str, str]:
    """Return (text, provider_name). Raises AIUnavailable if all providers fail."""
    known, errors = _providers(), []
    for name in active_providers():
        try:
            text = known[name][1](system, prompt).strip()
            if text.startswith("```"):
                text = text.strip("`").removeprefix("text").strip()
            if text:
                return text, name
            errors.append(f"{name}: empty response")
        except AIUnavailable as e:
            errors.append(str(e))
        except Exception as e:  # network errors, bad JSON
            errors.append(f"{name}: {type(e).__name__}")
    raise AIUnavailable("; ".join(errors) or "no AI provider configured")

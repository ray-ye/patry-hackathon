"""AI provider chain: Gemini first, Groq fallback. Stub mode when no keys or AI_MODE=stub.

Keys come only from environment (backend/.env). They are never logged or returned.
"""
from __future__ import annotations

import os

import httpx

TIMEOUT = 30.0


class AIUnavailable(Exception):
    """Every provider failed or none is configured."""


def mode() -> str:
    """'live' if a key exists and AI_MODE is not 'stub', else 'stub'."""
    if os.getenv("AI_MODE", "auto").strip().lower() == "stub":
        return "stub"
    return "live" if (os.getenv("GEMINI_API_KEY") or os.getenv("GROQ_API_KEY")) else "stub"


def _gemini(system: str, prompt: str) -> str:
    key = os.environ["GEMINI_API_KEY"]
    model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    r = httpx.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        headers={"x-goog-api-key": key},  # header, not URL, so the key never shows in error text
        json={
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.3},
        },
        timeout=TIMEOUT,
    )
    if r.status_code != 200:
        raise AIUnavailable(f"Gemini HTTP {r.status_code}")
    parts = r.json()["candidates"][0]["content"]["parts"]
    return "".join(p.get("text", "") for p in parts)


def _groq(system: str, prompt: str) -> str:
    key = os.environ["GROQ_API_KEY"]
    model = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile")
    r = httpx.post(
        "https://api.groq.com/openai/v1/chat/completions",
        headers={"Authorization": f"Bearer {key}"},
        json={"model": model, "temperature": 0.3,
              "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}]},
        timeout=TIMEOUT,
    )
    if r.status_code != 200:
        raise AIUnavailable(f"Groq HTTP {r.status_code}")
    return r.json()["choices"][0]["message"]["content"]


def complete(system: str, prompt: str) -> tuple[str, str]:
    """Return (text, provider_name). Raises AIUnavailable if all providers fail."""
    errors = []
    for name, env, fn in (("gemini", "GEMINI_API_KEY", _gemini), ("groq", "GROQ_API_KEY", _groq)):
        if not os.getenv(env):
            continue
        try:
            text = fn(system, prompt).strip()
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

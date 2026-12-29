"""Section 9: Safety, no-send, secret non-leakage, and AI failure resilience tests."""

from __future__ import annotations

import copy
import smtplib
import urllib.request

import httpx
import pytest

from tests.helpers import (
    BACKEND_DIR,
    DRAFT_SOURCE_ENUM,
    EXPECTED_SAMPLE_SUMMARY,
    assert_error_shape,
    upload_sample_workbook,
    upload_workbook,
)


def _collect_secret_sentinels(sentinel_key: str) -> list[str]:
    """Collect test sentinel plus any non-empty secret values in backend/.env without printing them."""
    secrets = [sentinel_key]
    env_file = BACKEND_DIR / ".env"
    if env_file.is_file():
        for raw_line in env_file.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            _, value = line.split("=", 1)
            cleaned = value.strip().strip('"').strip("'")
            if len(cleaned) >= 8:
                secrets.append(cleaned)
    return secrets


def test_no_draft_sends_email_and_approve_only_changes_status(
    imported_sample, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, _ = imported_sample

    smtp_calls: list[tuple] = []

    def _forbid_smtp(*args, **kwargs):
        smtp_calls.append((args, kwargs))
        raise AssertionError("Real email sending is forbidden; drafts only")

    monkeypatch.setattr(smtplib, "SMTP", _forbid_smtp)
    monkeypatch.setattr(smtplib, "SMTP_SSL", _forbid_smtp)

    drafts_resp = client.post("/api/drafts")
    assert drafts_resp.status_code == 200, drafts_resp.text
    drafts = drafts_resp.json()["drafts"]
    assert len(drafts) == 13
    assert all(d["status"] == "draft" for d in drafts)

    target = copy.deepcopy(drafts[0])
    approve_resp = client.post(f"/api/drafts/{target['id']}/approve")
    assert approve_resp.status_code == 200, approve_resp.text
    approved = approve_resp.json()

    assert smtp_calls == []
    assert approved["status"] == "approved"
    for unchanged_key in ("id", "person", "to", "cc", "from_name", "stage", "subject", "body", "item_ids"):
        assert approved[unchanged_key] == target[unchanged_key], (
            f"Approve unexpectedly modified '{unchanged_key}'"
        )


def test_api_responses_never_leak_api_keys_or_env_secrets(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    sentinel = "sk-test-never-leak-sentinel-987654321"
    monkeypatch.setenv("AI_API_KEY", sentinel)
    monkeypatch.setenv("OPENAI_API_KEY", sentinel)
    monkeypatch.setenv("ANTHROPIC_API_KEY", sentinel)
    monkeypatch.setenv("GEMINI_API_KEY", sentinel)

    secrets = _collect_secret_sentinels(sentinel)

    responses = [
        upload_workbook(client, b"not-valid-xlsx", filename="bad.xlsx"),
    ]
    upload_sample_workbook(client)
    responses.extend(
        [
            client.get("/api/summary"),
            client.get("/api/items"),
            client.get("/api/people"),
            client.post("/api/drafts"),
            client.post("/api/items/OI-999/received"),
            client.post("/api/drafts/missing-draft-id/approve"),
        ]
    )

    for resp in responses:
        body_text = resp.text
        headers_text = str(dict(resp.headers))
        for secret in secrets:
            assert secret not in body_text, (
                f"API response from {resp.request.method} {resp.request.url} leaked a secret value!"
            )
            assert secret not in headers_text, (
                f"API headers from {resp.request.method} {resp.request.url} leaked a secret value!"
            )


def test_draft_source_is_strictly_valid_enum(imported_sample) -> None:
    client, _ = imported_sample
    resp = client.post("/api/drafts")
    assert resp.status_code == 200, resp.text
    drafts = resp.json()["drafts"]
    assert len(drafts) >= 1
    for draft in drafts:
        assert draft["source"] in DRAFT_SOURCE_ENUM, (
            f"Draft for {draft['person']} has invalid source {draft['source']!r}"
        )


def test_ai_failure_falls_back_or_returns_contract_error_and_never_crashes_board(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Simulated AI provider outage must not break import/board and must degrade gracefully."""
    monkeypatch.setenv("AI_MODE", "ai")
    monkeypatch.setenv("USE_STUB_AI", "0")
    monkeypatch.setenv("DISABLE_REAL_AI", "0")
    monkeypatch.setenv("AI_API_KEY", "sk-invalid-key-for-failure-test")
    monkeypatch.setenv("GEMINI_API_KEY", "sk-invalid-key-for-failure-test")

    orig_sync_send = httpx.Client.send
    orig_async_send = httpx.AsyncClient.send

    def _block_external_sync(self, request: httpx.Request, *args, **kwargs):
        if request.url.host not in {"testserver", "localhost", "127.0.0.1"}:
            raise httpx.ConnectError("Simulated outbound AI provider outage")
        return orig_sync_send(self, request, *args, **kwargs)

    async def _block_external_async(self, request: httpx.Request, *args, **kwargs):
        if request.url.host not in {"testserver", "localhost", "127.0.0.1"}:
            raise httpx.ConnectError("Simulated outbound AI provider outage")
        return await orig_async_send(self, request, *args, **kwargs)

    def _block_urllib(*args, **kwargs):
        raise ConnectionError("Simulated outbound AI provider outage")

    monkeypatch.setattr(httpx.Client, "send", _block_external_sync)
    monkeypatch.setattr(httpx.AsyncClient, "send", _block_external_async)
    monkeypatch.setattr(urllib.request, "urlopen", _block_urllib)

    # Core import and board endpoints must never crash when AI fails
    import_payload = upload_sample_workbook(client)
    assert import_payload["summary"] == EXPECTED_SAMPLE_SUMMARY
    assert client.get("/api/summary").status_code == 200
    assert client.get("/api/items").status_code == 200
    assert client.get("/api/people").status_code == 200

    # POST /api/drafts must either fall back cleanly to template/stub OR return contract error JSON
    drafts_resp = client.post("/api/drafts")
    if drafts_resp.status_code == 200:
        drafts = drafts_resp.json()["drafts"]
        assert len(drafts) == 13
        for draft in drafts:
            assert draft["source"] in {"template", "stub"}, (
                f"Fallback draft must declare template/stub source, got {draft['source']!r}"
            )
    else:
        assert drafts_resp.status_code < 500 or "error" in drafts_resp.json()
        assert_error_shape(drafts_resp)

"""Section 7: State change API contract tests and error handling tests."""

from __future__ import annotations

import io
import smtplib

import openpyxl
import pytest

from tests.helpers import (
    EXPECTED_SAMPLE_SUMMARY,
    EXPECTED_SAMPLE_TODAY,
    assert_draft_shape,
    assert_error_shape,
    assert_summary_shape,
    upload_workbook,
)


def _generate_drafts_map(client) -> dict[str, dict]:
    resp = client.post("/api/drafts")
    assert resp.status_code == 200, resp.text
    return {d["person"]: d for d in resp.json()["drafts"]}


def test_core_read_endpoints_match_contract_shapes(imported_sample) -> None:
    client, import_payload = imported_sample

    # POST /api/import shape
    assert import_payload["today"] == EXPECTED_SAMPLE_TODAY
    assert_summary_shape(import_payload["summary"])
    assert import_payload["summary"] == EXPECTED_SAMPLE_SUMMARY
    assert isinstance(import_payload["flags"], list)

    # GET /api/summary shape
    summary_resp = client.get("/api/summary")
    assert summary_resp.status_code == 200, summary_resp.text
    summary_data = summary_resp.json()
    assert summary_data["today"] == EXPECTED_SAMPLE_TODAY
    assert_summary_shape(summary_data["summary"])
    assert summary_data["summary"] == EXPECTED_SAMPLE_SUMMARY

    # GET /api/items shape (default excludes 8 imported Received/Cancelled archived items)
    items_resp = client.get("/api/items")
    assert items_resp.status_code == 200, items_resp.text
    items_data = items_resp.json()
    assert isinstance(items_data.get("items"), list) and len(items_data["items"]) == 34

    all_items_resp = client.get("/api/items", params={"include_archived": "true"})
    assert all_items_resp.status_code == 200, all_items_resp.text
    assert len(all_items_resp.json()["items"]) == 42

    # GET /api/people shape
    people_resp = client.get("/api/people")
    assert people_resp.status_code == 200, people_resp.text
    people_data = people_resp.json()
    assert isinstance(people_data.get("people"), list) and len(people_data["people"]) == 14


def test_patch_draft_updates_subject_body_and_validation(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    tara = drafts["Tara Nguyen"]

    new_subject = "Quick check-in: Cost-to-complete for Project Dogwood"
    new_body = tara["body"]
    resp = client.patch(
        f"/api/drafts/{tara['id']}",
        json={"subject": new_subject, "body": new_body},
    )
    assert resp.status_code == 200, resp.text
    updated = resp.json()
    assert_draft_shape(updated, require_deterministic_source=True)
    assert updated["id"] == tara["id"]
    assert updated["subject"] == new_subject
    assert updated["body"] == new_body
    assert updated["validation"]["ok"] is True


def test_approve_draft_sets_status_approved_without_sending_email(
    imported_sample, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    tara = drafts["Tara Nguyen"]

    def _forbid_smtp(*args, **kwargs):
        raise AssertionError("Approving a draft must never send real email via SMTP")

    monkeypatch.setattr(smtplib, "SMTP", _forbid_smtp)
    monkeypatch.setattr(smtplib, "SMTP_SSL", _forbid_smtp)

    resp = client.post(f"/api/drafts/{tara['id']}/approve")
    assert resp.status_code == 200, resp.text
    approved = resp.json()
    assert_draft_shape(approved, require_deterministic_source=True)
    assert approved["id"] == tara["id"]
    assert approved["status"] == "approved"
    assert approved["subject"] == tara["subject"]
    assert approved["body"] == tara["body"]
    assert approved["to"] == tara["to"]
    assert approved["cc"] == tara["cc"]


def test_skip_draft_sets_status_skipped(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    daniel = drafts["Daniel Cho"]

    resp = client.post(f"/api/drafts/{daniel['id']}/skip")
    assert resp.status_code == 200, resp.text
    skipped = resp.json()
    assert_draft_shape(skipped, require_deterministic_source=True)
    assert skipped["id"] == daniel["id"]
    assert skipped["status"] == "skipped"


def test_mark_avery_oi002_received_updates_summary_people_and_drafts(imported_sample) -> None:
    client, _ = imported_sample
    initial_drafts = _generate_drafts_map(client)
    assert "OI-002" in initial_drafts["Avery Stone"]["item_ids"]

    resp = client.post("/api/items/OI-002/received")
    assert resp.status_code == 200, resp.text
    data = resp.json()

    assert data["item"]["id"] == "OI-002"
    assert data["item"]["status"] == "Received"
    assert data["item"]["stage"] == "received"
    assert data["item"]["archived"] is True
    assert data["item"]["archive_reason"] == "received"
    assert data["item"]["date_received"] == EXPECTED_SAMPLE_TODAY
    assert data["item"]["archived_at"] == f"{EXPECTED_SAMPLE_TODAY}T00:00:00Z"

    # OI-002 was reminder_2 (1 reminder sent on 2026-12-17, 12 days ago).
    expected_summary = dict(EXPECTED_SAMPLE_SUMMARY)
    expected_summary["reminder_2"] -= 1  # 7 -> 6
    expected_summary["received"] += 1  # 7 -> 8
    expected_summary["archived"] += 1  # 8 -> 9
    assert_summary_shape(data["summary"])
    assert data["summary"] == expected_summary

    # GET /api/summary reflects updated counts
    summary_after = client.get("/api/summary").json()["summary"]
    assert summary_after == expected_summary

    # Default GET /api/items excludes archived OI-002; include_archived=true shows it archived
    active_ids = {i["id"] for i in client.get("/api/items").json()["items"]}
    assert "OI-002" not in active_ids
    assert len(active_ids) == 33

    items_by_id = {
        i["id"]: i for i in client.get("/api/items", params={"include_archived": "true"}).json()["items"]
    }
    assert items_by_id["OI-002"]["status"] == "Received"
    assert items_by_id["OI-002"]["stage"] == "received"
    assert items_by_id["OI-002"]["days_overdue"] is None
    assert items_by_id["OI-002"]["archived"] is True
    assert items_by_id["OI-002"]["archive_reason"] == "received"

    # GET /api/people shows Avery without OI-002, still escalate due to OI-001
    people_by_name = {p["name"]: p for p in client.get("/api/people").json()["people"]}
    avery_person = people_by_name["Avery Stone"]
    assert avery_person["stage"] == "escalate"
    assert set(avery_person["item_ids"]) == {"OI-001", "OI-003", "OI-004"}
    assert "OI-002" not in avery_person["item_ids"]

    # Existing drafts (if GET /api/drafts exists) and regenerated drafts must exclude OI-002
    get_drafts_resp = client.get("/api/drafts")
    if get_drafts_resp.status_code == 200:
        existing_by_person = {d["person"]: d for d in get_drafts_resp.json()["drafts"]}
        assert "OI-002" not in existing_by_person["Avery Stone"]["item_ids"]

    updated_drafts = _generate_drafts_map(client)
    avery_draft = updated_drafts["Avery Stone"]
    assert set(avery_draft["item_ids"]) == {"OI-001", "OI-003", "OI-004"}
    assert "OI-002" not in avery_draft["item_ids"]
    assert "oi-002" not in avery_draft["body"].lower()


def test_mark_last_actionable_item_received_removes_person_and_draft(imported_sample) -> None:
    client, _ = imported_sample
    initial_drafts = _generate_drafts_map(client)
    tara_draft_id = initial_drafts["Tara Nguyen"]["id"]

    resp = client.post("/api/items/OI-035/received")
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["item"]["id"] == "OI-035"
    assert data["item"]["status"] == "Received"
    assert data["item"]["stage"] == "received"
    assert data["summary"]["reminder_1"] == EXPECTED_SAMPLE_SUMMARY["reminder_1"] - 1
    assert data["summary"]["received"] == EXPECTED_SAMPLE_SUMMARY["received"] + 1

    people_names = {p["name"] for p in client.get("/api/people").json()["people"]}
    assert "Tara Nguyen" not in people_names

    get_drafts_resp = client.get("/api/drafts")
    if get_drafts_resp.status_code == 200:
        existing_people = {d["person"] for d in get_drafts_resp.json()["drafts"]}
        assert "Tara Nguyen" not in existing_people

    # Stale draft ID for a person with no actionable items left should be removed
    stale_resp = client.post(f"/api/drafts/{tara_draft_id}/approve")
    assert stale_resp.status_code == 404, (
        "Tara Nguyen's draft should be removed once her last actionable item is received"
    )
    assert_error_shape(stale_resp, expected_status=404)

    regenerated_drafts = _generate_drafts_map(client)
    assert "Tara Nguyen" not in regenerated_drafts


@pytest.mark.parametrize(
    ("method", "path", "payload"),
    [
        ("PATCH", "/api/drafts/draft-nonexistent-999", {"subject": "Test", "body": "Body"}),
        ("POST", "/api/drafts/draft-nonexistent-999/approve", None),
        ("POST", "/api/drafts/draft-nonexistent-999/skip", None),
        ("POST", "/api/items/OI-999/received", None),
    ],
)
def test_unknown_ids_return_404_contract_error_shape(
    imported_sample, method: str, path: str, payload: dict | None
) -> None:
    client, _ = imported_sample
    if payload is not None:
        resp = client.request(method, path, json=payload)
    else:
        resp = client.request(method, path)
    assert_error_shape(resp, expected_status=404)


def test_invalid_excel_corrupt_bytes_returns_contract_error(client) -> None:
    resp = upload_workbook(client, b"this is definitely not an xlsx zip archive", filename="bad.xlsx")
    assert_error_shape(resp, expected_status={400, 422})


def test_invalid_excel_empty_file_returns_contract_error(client) -> None:
    resp = upload_workbook(client, b"", filename="empty.xlsx")
    assert_error_shape(resp, expected_status={400, 422})


def test_invalid_excel_missing_required_sheets_returns_contract_error(client) -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "WrongSheet"
    ws.append(["Hello", "World"])
    buf = io.BytesIO()
    wb.save(buf)

    resp = upload_workbook(client, buf.getvalue(), filename="missing_sheets.xlsx")
    assert_error_shape(resp, expected_status={400, 422})

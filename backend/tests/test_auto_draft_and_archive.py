"""Contract tests for Auto draft all (POST /api/drafts) and Mark received archiving."""

from __future__ import annotations

from tests.helpers import (
    ARCHIVE_REASON_ENUM,
    DRAFT_SKIP_REASON_ENUM,
    EXPECTED_SAMPLE_ARCHIVED_AT,
    EXPECTED_SAMPLE_SUMMARY,
    EXPECTED_SAMPLE_TODAY,
    assert_error_shape,
    assert_summary_shape,
    build_workbook_bytes,
    make_register_row,
    upload_workbook,
)


def _skipped_by_person(payload: dict) -> dict[str, dict]:
    skipped = payload["skipped_people"]
    assert payload["skipped_count"] == len(skipped)
    for entry in skipped:
        assert set(entry.keys()) >= {"person", "reason", "message"}
        assert entry["reason"] in DRAFT_SKIP_REASON_ENUM
        assert isinstance(entry["message"], str) and entry["message"].strip()
    return {s["person"]: s for s in skipped}


# ---------- Auto draft all ----------

def test_auto_draft_all_first_call_counts_and_skipped_people(imported_sample) -> None:
    client, _ = imported_sample
    resp = client.post("/api/drafts")
    assert resp.status_code == 200, resp.text
    data = resp.json()

    assert data["generated_count"] == 13
    assert len(data["drafts"]) == 13
    assert all(d["status"] == "draft" for d in data["drafts"])

    skipped = _skipped_by_person(data)
    assert data["skipped_count"] == 4
    assert skipped["Felix Arsenault"]["reason"] == "missing_email"
    assert skipped["Priya Nair"]["reason"] == "wait_stage"
    assert skipped["Ingrid Solberg"]["reason"] == "wait_stage"
    assert skipped["Owen Fitzgerald"]["reason"] == "wait_stage"


def test_auto_draft_all_repeat_call_is_idempotent_with_no_duplicates(imported_sample) -> None:
    client, _ = imported_sample
    first = client.post("/api/drafts").json()
    assert first["generated_count"] == 13

    # Edit Tara's draft to ensure repeat Auto draft all preserves existing draft without duplicating.
    tara = next(d for d in first["drafts"] if d["person"] == "Tara Nguyen")
    edited_subject = "Custom PM Subject for Tara"
    patch_resp = client.patch(
        f"/api/drafts/{tara['id']}",
        json={"subject": edited_subject, "body": tara["body"]},
    )
    assert patch_resp.status_code == 200

    second_resp = client.post("/api/drafts")
    assert second_resp.status_code == 200, second_resp.text
    second = second_resp.json()

    assert second["generated_count"] == 0
    assert len(second["drafts"]) == 13
    draft_people = [d["person"] for d in second["drafts"]]
    assert len(draft_people) == len(set(draft_people))

    tara_after = next(d for d in second["drafts"] if d["person"] == "Tara Nguyen")
    assert tara_after["subject"] == edited_subject

    skipped = _skipped_by_person(second)
    assert second["skipped_count"] == 17
    for person_name in draft_people:
        assert skipped[person_name]["reason"] == "already_drafted"
    assert skipped["Felix Arsenault"]["reason"] == "missing_email"
    assert skipped["Priya Nair"]["reason"] == "wait_stage"


def test_auto_draft_all_respects_already_approved_and_already_skipped(imported_sample) -> None:
    client, _ = imported_sample
    first = client.post("/api/drafts").json()
    by_name = {d["person"]: d for d in first["drafts"]}

    assert client.post(f"/api/drafts/{by_name['Avery Stone']['id']}/approve").status_code == 200
    assert client.post(f"/api/drafts/{by_name['Tara Nguyen']['id']}/skip").status_code == 200

    again = client.post("/api/drafts").json()
    assert again["generated_count"] == 0
    assert len(again["drafts"]) == 13

    skipped = _skipped_by_person(again)
    assert skipped["Avery Stone"]["reason"] == "already_approved"
    assert skipped["Tara Nguyen"]["reason"] == "already_skipped"
    assert skipped["Sofia Marchetti"]["reason"] == "already_drafted"

    drafts_after = {d["person"]: d for d in again["drafts"]}
    assert drafts_after["Avery Stone"]["status"] == "approved"
    assert drafts_after["Tara Nguyen"]["status"] == "skipped"


def test_auto_draft_all_reports_no_due_date_skip_reason(client) -> None:
    rows = [
        make_register_row(
            **{
                "Item ID": "OI-501",
                "Owed by": "Casey Brooks",
                "Email": "casey.brooks@example.example",
                "Date due": None,
                "Status": "Open",
                "Reminders sent": 0,
            }
        )
    ]
    xlsx = build_workbook_bytes(rows)
    assert upload_workbook(client, xlsx, filename="no_due.xlsx").status_code == 200

    resp = client.post("/api/drafts")
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["generated_count"] == 0
    assert data["drafts"] == []
    skipped = _skipped_by_person(data)
    assert skipped["Casey Brooks"]["reason"] == "no_due_date"


def test_auto_draft_all_before_import_returns_409_error(client) -> None:
    resp = client.post("/api/drafts")
    assert_error_shape(resp, expected_status=409)


# ---------- Archiving on Import & Mark received ----------

def test_imported_received_and_cancelled_rows_start_archived(imported_sample) -> None:
    client, import_payload = imported_sample
    assert import_payload["summary"] == EXPECTED_SAMPLE_SUMMARY
    assert import_payload["summary"]["archived"] == 8

    default_items = client.get("/api/items").json()["items"]
    explicit_false = client.get("/api/items", params={"include_archived": "false"}).json()["items"]
    all_items = client.get("/api/items", params={"include_archived": "true"}).json()["items"]

    assert len(default_items) == 34
    assert len(explicit_false) == 34
    assert len(all_items) == 42
    assert all(i["archived"] is False for i in default_items)

    archived_items = [i for i in all_items if i["archived"]]
    assert len(archived_items) == 8
    by_id = {i["id"]: i for i in archived_items}

    # 7 Received rows keep date_received from Excel and anchor archived_at to Settings today.
    received_ids = {"OI-010", "OI-013", "OI-018", "OI-028", "OI-036", "OI-040", "OI-042"}
    assert received_ids.issubset(by_id.keys())
    for item_id in received_ids:
        item = by_id[item_id]
        assert item["archive_reason"] == "received"
        assert item["archived_at"] == EXPECTED_SAMPLE_ARCHIVED_AT
        assert item["days_overdue"] is None
    assert by_id["OI-010"]["date_received"] == "2026-12-16"
    assert by_id["OI-042"]["date_received"] == "2026-12-03"

    # 1 Cancelled row (OI-023) starts archived with archive_reason='cancelled'.
    assert by_id["OI-023"]["archive_reason"] == "cancelled"
    assert by_id["OI-023"]["archived_at"] == EXPECTED_SAMPLE_ARCHIVED_AT
    assert by_id["OI-023"]["stage"] == "cancelled"


def test_archive_view_fields_and_settings_today_clock_determinism(client) -> None:
    custom_today = "2027-02-10"
    rows = [
        make_register_row(
            **{
                "Item ID": "OI-601",
                "Project": "Project Cedar",
                "Item": "Structural review sign-off",
                "Owed by": "Jordan Vale",
                "Date requested": "2027-01-05",
                "Date due": "2027-01-20",
                "Status": "Open",
                "Reminders sent": 0,
            }
        )
    ]
    xlsx = build_workbook_bytes(rows, today=custom_today)
    assert upload_workbook(client, xlsx, filename="custom_today.xlsx").status_code == 200

    resp = client.post("/api/items/OI-601/received")
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    assert payload["item"] == {
        "id": "OI-601",
        "status": "Received",
        "stage": "received",
        "date_received": custom_today,
        "archived": True,
        "archived_at": f"{custom_today}T00:00:00Z",
        "archive_reason": "received",
    }
    assert_summary_shape(payload["summary"])
    assert payload["summary"]["archived"] == 1
    assert payload["summary"]["received"] == 1

    assert client.get("/api/items").json()["items"] == []
    archived = client.get("/api/items", params={"include_archived": "true"}).json()["items"]
    assert len(archived) == 1
    row = archived[0]
    for field in ("id", "project", "item", "owed_by", "due_date", "date_received", "archived_at", "archive_reason"):
        assert field in row
    assert row["archive_reason"] in ARCHIVE_REASON_ENUM
    assert row["archived_at"] == f"{custom_today}T00:00:00Z"


def test_archiving_escalate_item_downgrades_stage_and_clears_cc_in_draft(imported_sample) -> None:
    client, _ = imported_sample
    client.post("/api/drafts")

    # Archive OI-001 (Avery Stone's only escalate item) -> remaining items max out at reminder_2.
    resp = client.post("/api/items/OI-001/received")
    assert resp.status_code == 200, resp.text
    assert resp.json()["summary"]["escalate"] == 3
    assert resp.json()["summary"]["received"] == 8
    assert resp.json()["summary"]["archived"] == 9

    people = {p["name"]: p for p in client.get("/api/people").json()["people"]}
    avery_person = people["Avery Stone"]
    assert avery_person["stage"] == "reminder_2"
    assert avery_person["cc"] == []
    assert set(avery_person["item_ids"]) == {"OI-002", "OI-003", "OI-004"}

    drafts = {d["person"]: d for d in client.get("/api/drafts").json()["drafts"]}
    avery_draft = drafts["Avery Stone"]
    assert avery_draft["stage"] == "reminder_2"
    assert avery_draft["cc"] == []
    assert set(avery_draft["item_ids"]) == {"OI-002", "OI-003", "OI-004"}
    assert "OI-001" not in avery_draft["body"]
    assert avery_draft["validation"]["ok"] is True


def test_approved_and_skipped_drafts_untouched_when_item_archived(imported_sample) -> None:
    client, _ = imported_sample
    initial = {d["person"]: d for d in client.post("/api/drafts").json()["drafts"]}
    avery_orig = initial["Avery Stone"]
    tara_orig = initial["Tara Nguyen"]

    assert client.post(f"/api/drafts/{avery_orig['id']}/approve").status_code == 200
    assert client.post(f"/api/drafts/{tara_orig['id']}/skip").status_code == 200

    assert client.post("/api/items/OI-002/received").status_code == 200
    assert client.post("/api/items/OI-035/received").status_code == 200

    drafts_after = {d["person"]: d for d in client.get("/api/drafts").json()["drafts"]}
    assert drafts_after["Avery Stone"]["status"] == "approved"
    assert drafts_after["Avery Stone"]["item_ids"] == avery_orig["item_ids"]
    assert drafts_after["Avery Stone"]["body"] == avery_orig["body"]
    assert drafts_after["Tara Nguyen"]["status"] == "skipped"
    assert drafts_after["Tara Nguyen"]["body"] == tara_orig["body"]


def test_mark_received_without_existing_draft_does_not_create_draft(imported_sample) -> None:
    client, _ = imported_sample
    resp = client.post("/api/items/OI-002/received")
    assert resp.status_code == 200, resp.text
    assert client.get("/api/drafts").json()["drafts"] == []


def test_archive_error_shapes_404_and_409(client) -> None:
    # No register loaded -> 409
    assert_error_shape(client.post("/api/items/OI-001/received"), expected_status=409)

    from tests.helpers import upload_sample_workbook

    upload_sample_workbook(client)

    # Unknown item -> 404
    assert_error_shape(client.post("/api/items/OI-999/received"), expected_status=404)

    # Already archived imported Received (OI-010) and Cancelled (OI-023) -> 409
    assert_error_shape(client.post("/api/items/OI-010/received"), expected_status=409)
    assert_error_shape(client.post("/api/items/OI-023/received"), expected_status=409)

    # Mark OI-002 received once -> 200; second time -> 409 without double-counting summary
    first = client.post("/api/items/OI-002/received")
    assert first.status_code == 200
    summary_after_first = first.json()["summary"]

    second = client.post("/api/items/OI-002/received")
    assert_error_shape(second, expected_status=409)
    assert client.get("/api/summary").json()["summary"] == summary_after_first
    assert summary_after_first["received"] == 8
    assert summary_after_first["archived"] == 9
    assert EXPECTED_SAMPLE_TODAY == client.get("/api/summary").json()["today"]

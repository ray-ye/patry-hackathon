"""Sections 2 & 3: Sample Excel import tests and exact tricky item stage assertions."""

from __future__ import annotations

import datetime as dt

import openpyxl
import pytest

from tests.helpers import (
    EXPECTED_SAMPLE_SUMMARY,
    EXPECTED_SAMPLE_TODAY,
    STAGE_ENUM,
    assert_flag_shape,
    assert_iso_date,
    assert_summary_shape,
    find_flags,
)


def test_sample_workbook_fixture_integrity(sample_xlsx_path) -> None:
    """Verify the sample workbook contains expected sheets, 42 register rows, contacts, and settings."""
    wb = openpyxl.load_workbook(sample_xlsx_path, data_only=True)
    assert wb.sheetnames == ["Read first", "Register", "Contacts", "Settings"]

    reg_rows = list(wb["Register"].iter_rows(min_row=2, values_only=True))
    non_empty_reg = [r for r in reg_rows if any(cell is not None for cell in r)]
    assert len(non_empty_reg) == 42

    contact_rows = list(wb["Contacts"].iter_rows(min_row=2, values_only=True))
    non_empty_contacts = [r for r in contact_rows if any(cell is not None for cell in r)]
    assert len(non_empty_contacts) == 18
    contacts_by_name = {r[0]: r for r in non_empty_contacts}
    assert contacts_by_name["Avery Stone"][5] == "renee.okafor@corvane.example"
    assert contacts_by_name["Tomas Lindqvist"][5] == "hannah.weiss@greywick.example"
    assert contacts_by_name["Omar Haddad"][5] in (None, "")
    assert contacts_by_name["Wesley Tan"][5] in (None, "")

    settings = {
        row[0]: row[1]
        for row in wb["Settings"].iter_rows(min_row=2, values_only=True)
        if row[0] is not None
    }
    today_val = settings["Today"]
    if isinstance(today_val, dt.datetime):
        today_str = today_val.date().isoformat()
    elif isinstance(today_val, dt.date):
        today_str = today_val.isoformat()
    else:
        today_str = str(today_val)
    assert today_str == EXPECTED_SAMPLE_TODAY
    assert int(settings["Days between reminders"]) == 7
    assert int(settings["Reminders before escalation"]) == 2
    assert int(settings["Heads-up window (days)"]) == 3


def test_import_sample_summary_and_today(imported_sample) -> None:
    client, import_payload = imported_sample

    assert import_payload["today"] == EXPECTED_SAMPLE_TODAY
    assert_summary_shape(import_payload["summary"])
    assert import_payload["summary"] == EXPECTED_SAMPLE_SUMMARY

    assert isinstance(import_payload["flags"], list)
    for flag in import_payload["flags"]:
        assert_flag_shape(flag)

    summary_resp = client.get("/api/summary")
    assert summary_resp.status_code == 200, summary_resp.text
    summary_payload = summary_resp.json()
    assert summary_payload["today"] == EXPECTED_SAMPLE_TODAY
    assert summary_payload["summary"] == EXPECTED_SAMPLE_SUMMARY


def test_import_sample_required_flags(imported_sample) -> None:
    _, import_payload = imported_sample
    flags = import_payload["flags"]

    assert find_flags(flags, flag_type="missing_email", item_id="OI-019", person="Felix Arsenault"), (
        f"Missing required flag: Felix Arsenault OI-019 missing_email. Got: {flags}"
    )
    assert find_flags(flags, flag_type="missing_due_date", item_id="OI-020", person="Felix Arsenault"), (
        f"Missing required flag: Felix Arsenault OI-020 missing_due_date. Got: {flags}"
    )
    assert find_flags(flags, flag_type="missing_escalation", person="Omar Haddad"), (
        f"Missing required flag: Omar Haddad missing_escalation. Got: {flags}"
    )
    assert find_flags(flags, flag_type="missing_escalation", person="Wesley Tan"), (
        f"Missing required flag: Wesley Tan (OI-029 escalate, no escalation contact) missing_escalation. Got: {flags}"
    )
    assert find_flags(flags, flag_type="inconsistent_dates", item_id="OI-032", person="Bianca Rossi"), (
        f"Missing required flag: Bianca Rossi OI-032 inconsistent_dates. Got: {flags}"
    )


def test_import_sample_parses_all_42_items_and_settings_effects(imported_sample) -> None:
    client, _ = imported_sample
    active_resp = client.get("/api/items")
    assert active_resp.status_code == 200, active_resp.text
    active_items = active_resp.json()["items"]
    assert len(active_items) == 34
    assert all(i["archived"] is False for i in active_items)

    items_resp = client.get("/api/items", params={"include_archived": "true"})
    assert items_resp.status_code == 200, items_resp.text
    items = items_resp.json()["items"]
    assert len(items) == 42

    expected_ids = {f"OI-{i:03d}" for i in range(1, 43)}
    actual_ids = {item["id"] for item in items}
    assert actual_ids == expected_ids

    required_fields = {
        "id",
        "project",
        "item",
        "type",
        "owed_by",
        "organisation",
        "party_type",
        "email",
        "requested_by",
        "date_requested",
        "due_date",
        "date_received",
        "status",
        "reminders_sent",
        "last_reminder",
        "priority",
        "blocking",
        "notes",
        "stage",
        "days_overdue",
        "archived",
        "archived_at",
        "archive_reason",
        "flags",
    }
    for item in items:
        assert required_fields.issubset(item.keys()), f"Item {item.get('id')} missing keys"
        assert item["stage"] in STAGE_ENUM
        assert_iso_date(item["date_requested"], allow_none=False)
        assert_iso_date(item["due_date"], allow_none=True)
        assert_iso_date(item["last_reminder"], allow_none=True)
        assert isinstance(item["reminders_sent"], int)
        assert isinstance(item["flags"], list)
        for flag in item["flags"]:
            assert_flag_shape(flag)

    # Verify Settings rules on sample boundary rows:
    # 7-day reminder spacing: OI-021 (last reminder 2026-12-22, 7d) -> reminder_2;
    # OI-027 (last reminder 2026-12-23, 6d) -> wait.
    by_id = {i["id"]: i for i in items}
    assert by_id["OI-021"]["stage"] == "reminder_2"
    assert by_id["OI-027"]["stage"] == "wait"
    # 2 reminders before escalation: OI-001 (2 reminders, 11d) -> escalate; OI-002 (1 reminder, 12d) -> reminder_2.
    assert by_id["OI-001"]["stage"] == "escalate"
    assert by_id["OI-002"]["stage"] == "reminder_2"


@pytest.mark.parametrize(
    ("item_id", "owed_by", "expected_stage", "expected_days_overdue", "expected_party_type", "expected_flag"),
    [
        ("OI-001", "Avery Stone", "escalate", 22, "Consultant", None),
        ("OI-002", "Avery Stone", "reminder_2", 14, "Consultant", None),
        ("OI-003", "Avery Stone", "reminder_1", 7, "Consultant", None),
        ("OI-004", "Avery Stone", "reminder_1", 5, "Consultant", None),
        ("OI-005", "Tomas Lindqvist", "escalate", 25, "Consultant", None),
        ("OI-006", "Tomas Lindqvist", "wait", 8, "Consultant", None),
        ("OI-008", "Sofia Marchetti", "not_overdue", None, "Consultant", None),
        ("OI-010", "Daniel Cho", "received", None, "Consultant", None),
        ("OI-011", "Omar Haddad", "escalate", 28, "Consultant", None),
        ("OI-012", "Omar Haddad", "reminder_1", 6, "Consultant", None),
        ("OI-019", "Felix Arsenault", "reminder_1", 14, "Consultant", "missing_email"),
        ("OI-020", "Felix Arsenault", "no_due_date", None, "Consultant", "missing_due_date"),
        ("OI-023", "Yusuf Demir", "cancelled", None, "Consultant", None),
        ("OI-032", "Bianca Rossi", "reminder_1", 28, "Agency", "inconsistent_dates"),
        ("OI-035", "Tara Nguyen", "reminder_1", 8, "Internal", None),
        ("OI-029", "Wesley Tan", "escalate", 20, "Agency", None),
        ("OI-037", "Owen Fitzgerald", "wait", 11, "Internal", None),
        ("OI-042", "Avery Stone", "received", None, "Consultant", None),
    ],
)
def test_sample_tricky_item_stages(
    imported_sample,
    item_id: str,
    owed_by: str,
    expected_stage: str,
    expected_days_overdue: int | None,
    expected_party_type: str,
    expected_flag: str | None,
) -> None:
    client, import_payload = imported_sample
    items_resp = client.get("/api/items", params={"include_archived": "true"})
    assert items_resp.status_code == 200
    items_by_id = {i["id"]: i for i in items_resp.json()["items"]}

    assert item_id in items_by_id
    item = items_by_id[item_id]
    assert item["owed_by"] == owed_by
    assert item["party_type"] == expected_party_type
    assert item["stage"] == expected_stage
    assert item["days_overdue"] == expected_days_overdue

    if expected_flag is not None:
        combined_flags = list(item["flags"]) + list(import_payload["flags"])
        assert find_flags(combined_flags, flag_type=expected_flag, item_id=item_id), (
            f"Expected flag {expected_flag!r} for {item_id}; item.flags={item['flags']}, "
            f"import.flags={import_payload['flags']}"
        )

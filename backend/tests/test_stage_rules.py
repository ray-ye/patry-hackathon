"""Section 1: Stage boundary unit tests and Settings-driven rule tests."""

from __future__ import annotations

import pytest

from tests.helpers import (
    build_workbook_bytes,
    find_flags,
    make_contact_row,
    make_register_row,
    upload_workbook,
)


def _import_single_item(
    client,
    row_overrides: dict,
    *,
    contacts_rows: list[dict] | None = None,
    today: str = "2026-12-29",
    days_between_reminders: int = 7,
    reminders_before_escalation: int = 2,
):
    row = make_register_row(**row_overrides)
    xlsx = build_workbook_bytes(
        [row],
        contacts_rows=contacts_rows,
        today=today,
        days_between_reminders=days_between_reminders,
        reminders_before_escalation=reminders_before_escalation,
    )
    import_resp = upload_workbook(client, xlsx, filename="boundary.xlsx")
    assert import_resp.status_code == 200, (
        f"POST /api/import failed ({import_resp.status_code}): {import_resp.text}"
    )
    items_resp = client.get("/api/items", params={"include_archived": "true"})
    assert items_resp.status_code == 200, items_resp.text
    items = items_resp.json()["items"]
    assert len(items) == 1
    return import_resp.json(), items[0]


@pytest.mark.parametrize(
    ("case_id", "overrides", "expected_stage", "expected_days_overdue", "expected_actionable"),
    [
        (
            "open_due_yesterday_0_reminders",
            {"Date due": "2026-12-28", "Status": "Open", "Reminders sent": 0, "Last reminder": None},
            "reminder_1",
            1,
            True,
        ),
        (
            "open_due_today_0_reminders",
            {"Date due": "2026-12-29", "Status": "Open", "Reminders sent": 0, "Last reminder": None},
            "not_overdue",
            None,
            False,
        ),
        (
            "open_due_tomorrow_0_reminders",
            {"Date due": "2026-12-30", "Status": "Open", "Reminders sent": 0, "Last reminder": None},
            "not_overdue",
            None,
            False,
        ),
        (
            "received_overdue",
            {
                "Date due": "2026-12-10",
                "Status": "Received",
                "Date received": "2026-12-15",
                "Reminders sent": 1,
                "Last reminder": "2026-12-12",
            },
            "received",
            None,
            False,
        ),
        (
            "cancelled_overdue",
            {
                "Date due": "2026-12-10",
                "Status": "Cancelled",
                "Reminders sent": 1,
                "Last reminder": "2026-12-12",
            },
            "cancelled",
            None,
            False,
        ),
        (
            "open_overdue_1_reminder_exactly_7_days",
            {
                "Date due": "2026-12-15",
                "Status": "Open",
                "Reminders sent": 1,
                "Last reminder": "2026-12-22",
            },
            "reminder_2",
            14,
            True,
        ),
        (
            "open_overdue_1_reminder_6_days_wait",
            {
                "Date due": "2026-12-15",
                "Status": "Open",
                "Reminders sent": 1,
                "Last reminder": "2026-12-23",
            },
            "wait",
            14,
            False,
        ),
        (
            "open_overdue_2_reminders_exactly_7_days_escalate",
            {
                "Date due": "2026-12-10",
                "Status": "Open",
                "Reminders sent": 2,
                "Last reminder": "2026-12-22",
            },
            "escalate",
            19,
            True,
        ),
        (
            "open_overdue_3_reminders_1_day_wait",
            {
                "Date due": "2026-12-10",
                "Status": "Open",
                "Reminders sent": 3,
                "Last reminder": "2026-12-28",
            },
            "wait",
            19,
            False,
        ),
        (
            "open_missing_due_date",
            {
                "Date due": None,
                "Status": "Open",
                "Reminders sent": 0,
                "Last reminder": None,
            },
            "no_due_date",
            None,
            False,
        ),
    ],
)
def test_stage_boundary_cases(
    client,
    case_id: str,
    overrides: dict,
    expected_stage: str,
    expected_days_overdue: int | None,
    expected_actionable: bool,
) -> None:
    import_payload, item = _import_single_item(client, overrides)

    assert item["stage"] == expected_stage, f"{case_id}: wrong stage {item['stage']!r}"
    assert item["days_overdue"] == expected_days_overdue, (
        f"{case_id}: expected days_overdue={expected_days_overdue!r}, got {item['days_overdue']!r}"
    )
    assert import_payload["summary"]["total"] == 1
    assert import_payload["summary"][expected_stage] == 1

    # Default GET /api/items excludes archived (received/cancelled) items.
    default_items = client.get("/api/items").json()["items"]
    if expected_stage in {"received", "cancelled"}:
        assert item["archived"] is True
        assert item["archive_reason"] == expected_stage
        assert default_items == []
    else:
        assert item["archived"] is False
        assert len(default_items) == 1

    people_resp = client.get("/api/people")
    assert people_resp.status_code == 200, people_resp.text
    people = people_resp.json()["people"]

    drafts_resp = client.post("/api/drafts")
    assert drafts_resp.status_code == 200, drafts_resp.text
    drafts = drafts_resp.json()["drafts"]

    if expected_actionable:
        assert len(people) == 1, f"{case_id}: expected 1 actionable person, got {people}"
        assert people[0]["stage"] == expected_stage
        assert people[0]["item_ids"] == [item["id"]]
        assert len(drafts) == 1, f"{case_id}: expected 1 draft, got {drafts}"
    else:
        assert people == [], f"{case_id}: non-actionable item must not appear in /api/people"
        assert drafts == [], f"{case_id}: non-actionable item must not generate drafts"


def test_missing_due_date_produces_flag(client) -> None:
    import_payload, item = _import_single_item(
        client,
        {"Item ID": "OI-201", "Date due": None, "Status": "Open", "Reminders sent": 0},
    )
    assert item["stage"] == "no_due_date"
    assert item["days_overdue"] is None

    import_flags = find_flags(import_payload["flags"], flag_type="missing_due_date", item_id="OI-201")
    item_flags = find_flags(item["flags"], flag_type="missing_due_date", item_id="OI-201")
    assert import_flags or item_flags, (
        f"Expected missing_due_date flag for OI-201; import_flags={import_payload['flags']}, "
        f"item_flags={item['flags']}"
    )


def test_overdue_missing_email_computes_stage_flags_and_skips_draft(client) -> None:
    contact = make_contact_row(
        Name="No Email Person",
        Email=None,
        **{"Escalation contact": None, "Escalation email": None},
    )
    import_payload, item = _import_single_item(
        client,
        {
            "Item ID": "OI-202",
            "Owed by": "No Email Person",
            "Email": None,
            "Date due": "2026-12-20",
            "Status": "Open",
            "Reminders sent": 0,
        },
        contacts_rows=[contact],
    )

    assert item["stage"] == "reminder_1"
    assert item["days_overdue"] == 9
    assert item["email"] is None

    import_flags = find_flags(import_payload["flags"], flag_type="missing_email", item_id="OI-202")
    assert import_flags, f"Expected missing_email flag in import flags: {import_payload['flags']}"

    people_resp = client.get("/api/people")
    assert people_resp.status_code == 200
    people = people_resp.json()["people"]
    assert len(people) == 1
    assert people[0]["name"] == "No Email Person"
    assert people[0]["email"] is None
    assert people[0]["stage"] == "reminder_1"
    assert find_flags(people[0]["flags"], flag_type="missing_email"), (
        f"Expected missing_email flag on person: {people[0]}"
    )

    drafts_resp = client.post("/api/drafts")
    assert drafts_resp.status_code == 200
    assert drafts_resp.json()["drafts"] == [], "Missing email person must never receive a draft"


def test_due_date_before_requested_date_produces_inconsistent_dates_flag(client) -> None:
    import_payload, item = _import_single_item(
        client,
        {
            "Item ID": "OI-203",
            "Date requested": "2026-12-11",
            "Date due": "2026-12-01",
            "Status": "Open",
            "Reminders sent": 0,
        },
    )

    assert item["stage"] == "reminder_1"
    assert item["days_overdue"] == 28

    import_flags = find_flags(
        import_payload["flags"], flag_type="inconsistent_dates", item_id="OI-203"
    )
    item_flags = find_flags(item["flags"], flag_type="inconsistent_dates", item_id="OI-203")
    assert import_flags or item_flags, (
        f"Expected inconsistent_dates flag for OI-203; import_flags={import_payload['flags']}, "
        f"item_flags={item['flags']}"
    )


def test_settings_days_between_reminders_is_respected(client) -> None:
    """Changing Settings 'Days between reminders' to 10 changes wait vs reminder_2 boundary."""
    rows = [
        make_register_row(
            **{
                "Item ID": "OI-301",
                "Date due": "2026-12-10",
                "Reminders sent": 1,
                "Last reminder": "2026-12-20",  # 9 days before 2026-12-29 -> wait when interval=10
            }
        ),
        make_register_row(
            **{
                "Item ID": "OI-302",
                "Date due": "2026-12-10",
                "Reminders sent": 1,
                "Last reminder": "2026-12-19",  # 10 days before 2026-12-29 -> reminder_2 when interval=10
            }
        ),
    ]
    xlsx = build_workbook_bytes(rows, days_between_reminders=10, reminders_before_escalation=2)
    resp = upload_workbook(client, xlsx, filename="custom_settings_10d.xlsx")
    assert resp.status_code == 200, resp.text

    items_by_id = {i["id"]: i for i in client.get("/api/items").json()["items"]}
    assert items_by_id["OI-301"]["stage"] == "wait"
    assert items_by_id["OI-302"]["stage"] == "reminder_2"


def test_settings_reminders_before_escalation_is_respected(client) -> None:
    """Changing Settings 'Reminders before escalation' to 3 keeps 2-reminder items at reminder_2."""
    rows = [
        make_register_row(
            **{
                "Item ID": "OI-303",
                "Date due": "2026-12-05",
                "Reminders sent": 2,
                "Last reminder": "2026-12-15",
            }
        ),
        make_register_row(
            **{
                "Item ID": "OI-304",
                "Date due": "2026-12-05",
                "Reminders sent": 3,
                "Last reminder": "2026-12-15",
            }
        ),
    ]
    xlsx = build_workbook_bytes(rows, days_between_reminders=7, reminders_before_escalation=3)
    resp = upload_workbook(client, xlsx, filename="custom_settings_esc3.xlsx")
    assert resp.status_code == 200, resp.text

    items_by_id = {i["id"]: i for i in client.get("/api/items").json()["items"]}
    assert items_by_id["OI-303"]["stage"] == "reminder_2"
    assert items_by_id["OI-304"]["stage"] == "escalate"

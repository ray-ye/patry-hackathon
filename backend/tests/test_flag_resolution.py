"""Contract tests for POST /api/flags/{flag_id}/resolve and stable flag metadata."""

from __future__ import annotations

from tests.helpers import (
    EXPECTED_SAMPLE_ARCHIVED_AT,
    assert_error_shape,
    find_flags,
    resolve_sample_xlsx_path,
    upload_workbook,
)


def test_flags_include_stable_ids_resolvable_and_allowed_actions(imported_sample) -> None:
    client, import_payload = imported_sample
    flags_resp = client.get("/api/flags")
    assert flags_resp.status_code == 200
    flags = flags_resp.json()["flags"]
    assert len(flags) == len(import_payload["flags"])

    by_id = {f["id"]: f for f in flags}
    assert set(by_id.keys()) == {
        "flag-missing_email-oi-019",
        "flag-missing_due_date-oi-020",
        "flag-inconsistent_dates-oi-032",
        "flag-missing_escalation-omar-haddad",
        "flag-missing_escalation-wesley-tan",
    }
    assert by_id["flag-missing_email-oi-019"]["resolvable"] is True
    assert by_id["flag-missing_email-oi-019"]["allowed_actions"] == ["set_recipient_email"]
    assert by_id["flag-missing_escalation-omar-haddad"]["allowed_actions"] == ["set_escalation_contact"]
    assert by_id["flag-missing_due_date-oi-020"]["allowed_actions"] == ["set_due_date"]
    assert by_id["flag-inconsistent_dates-oi-032"]["allowed_actions"] == ["correct_dates", "confirm_dates"]


def test_resolve_missing_email_removes_flag_persists_and_enables_drafting(imported_sample) -> None:
    client, _ = imported_sample

    resp = client.post(
        "/api/flags/flag-missing_email-oi-019/resolve",
        json={"action": "set_recipient_email", "email": "felix.arsenault@merrowby.example"},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()

    assert data["resolved"] is True
    assert data["flag_id"] == "flag-missing_email-oi-019"
    assert data["updated_contact"]["email"] == "felix.arsenault@merrowby.example"
    assert data["updated_contact"]["source"] == "manual"
    assert data["updated_item"]["id"] == "OI-019"
    assert data["updated_item"]["email"] == "felix.arsenault@merrowby.example"
    assert data["drafts_stale"] is True
    assert data["stale_approved_draft_ids"] == []
    assert data["warning"] is None
    assert not find_flags(data["remaining_flags"], flag_type="missing_email", person="Felix Arsenault")
    assert data["audit_entry"]["action"] == "set_recipient_email"
    assert data["audit_entry"]["old_value"] == {"email": None}
    assert data["audit_entry"]["new_value"] == {"email": "felix.arsenault@merrowby.example"}
    assert data["audit_entry"]["resolved_at"] == EXPECTED_SAMPLE_ARCHIVED_AT

    # Item OI-019 is now eligible for selected-item batch drafting and Auto draft all.
    batch = client.post("/api/drafts/batch", json={"item_ids": ["OI-019"]})
    assert batch.status_code == 200, batch.text
    assert batch.json()["generated_count"] == 1
    assert batch.json()["drafts"][0]["person"] == "Felix Arsenault"
    assert batch.json()["drafts"][0]["to"] == "felix.arsenault@merrowby.example"


def test_resolve_missing_escalation_adds_cc_on_regenerated_draft(imported_sample) -> None:
    client, _ = imported_sample
    client.post("/api/drafts")

    before = {d["person"]: d for d in client.get("/api/drafts").json()["drafts"]}["Omar Haddad"]
    assert before["cc"] == []

    resp = client.post(
        "/api/flags/flag-missing_escalation-omar-haddad/resolve",
        json={
            "action": "set_escalation_contact",
            "name": "Nadia Farouk",
            "email": "nadia.farouk@velloway.example",
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["resolved"] is True
    assert data["drafts_stale"] is True
    assert data["updated_contact"]["escalation_contact_name"] == "Nadia Farouk"
    assert data["updated_contact"]["escalation_contact_email"] == "nadia.farouk@velloway.example"
    assert data["updated_contact"]["source"] == "manual"
    assert not find_flags(data["remaining_flags"], flag_type="missing_escalation", person="Omar Haddad")

    # Regenerating via Auto draft all updates Omar's escalation draft with the new CC.
    regen = client.post("/api/drafts")
    assert regen.status_code == 200
    assert regen.json()["generated_count"] == 1
    omar_after = {d["person"]: d for d in regen.json()["drafts"]}["Omar Haddad"]
    assert omar_after["cc"] == ["nadia.farouk@velloway.example"]
    assert "Nadia Farouk" in omar_after["body"]
    assert omar_after["validation"]["ok"] is True


def test_resolve_missing_due_date_recomputes_stage_overdue_and_not_overdue(client) -> None:
    sample_bytes = resolve_sample_xlsx_path().read_bytes()

    # Case 1: Due date in the past -> moves from no_due_date to reminder_1.
    assert upload_workbook(client, sample_bytes, filename="sample.xlsx").status_code == 200
    r1 = client.post(
        "/api/flags/flag-missing_due_date-oi-020/resolve",
        json={"action": "set_due_date", "due_date": "2026-12-20"},
    )
    assert r1.status_code == 200, r1.text
    d1 = r1.json()
    assert d1["updated_item"]["due_date"] == "2026-12-20"
    assert d1["updated_item"]["stage"] == "reminder_1"
    assert d1["updated_item"]["days_overdue"] == 9
    assert d1["summary"]["no_due_date"] == 0
    assert d1["summary"]["reminder_1"] == 10
    assert not find_flags(d1["remaining_flags"], flag_type="missing_due_date", item_id="OI-020")

    # Case 2: Due date in the future -> moves from no_due_date to not_overdue.
    assert upload_workbook(client, sample_bytes, filename="sample.xlsx").status_code == 200
    r2 = client.post(
        "/api/flags/flag-missing_due_date-oi-020/resolve",
        json={"action": "set_due_date", "due_date": "2027-01-15"},
    )
    assert r2.status_code == 200, r2.text
    d2 = r2.json()
    assert d2["updated_item"]["stage"] == "not_overdue"
    assert d2["updated_item"]["days_overdue"] is None
    assert d2["summary"]["no_due_date"] == 0
    assert d2["summary"]["not_overdue"] == 10
    assert d2["drafts_stale"] is False


def test_resolve_inconsistent_dates_correct_and_confirm(client) -> None:
    sample_bytes = resolve_sample_xlsx_path().read_bytes()

    # Case 1: Correct dates -> updates dates, removes flag, marks draft stale and regenerates with new date.
    assert upload_workbook(client, sample_bytes, filename="sample.xlsx").status_code == 200
    client.post("/api/drafts")

    r_corr = client.post(
        "/api/flags/flag-inconsistent_dates-oi-032/resolve",
        json={
            "action": "correct_dates",
            "requested_date": "2026-12-01",
            "due_date": "2026-12-15",
        },
    )
    assert r_corr.status_code == 200, r_corr.text
    dc = r_corr.json()
    assert dc["updated_item"]["date_requested"] == "2026-12-01"
    assert dc["updated_item"]["due_date"] == "2026-12-15"
    assert dc["updated_item"]["days_overdue"] == 14
    assert dc["drafts_stale"] is True
    assert not find_flags(dc["remaining_flags"], flag_type="inconsistent_dates", item_id="OI-032")

    # Auto draft all detects Bianca's stale draft (old due date December 1) and regenerates with December 15.
    regen = client.post("/api/drafts").json()
    assert regen["generated_count"] == 1
    bianca = {d["person"]: d for d in regen["drafts"]}["Bianca Rossi"]
    assert "December 15, 2026" in bianca["body"]
    assert bianca["validation"]["ok"] is True

    # Case 2: Confirm dates -> removes flag WITHOUT changing dates, saves note in audit entry.
    assert upload_workbook(client, sample_bytes, filename="sample.xlsx").status_code == 200
    r_conf = client.post(
        "/api/flags/flag-inconsistent_dates-oi-032/resolve",
        json={"action": "confirm_dates", "note": "Dates verified by Human 1."},
    )
    assert r_conf.status_code == 200, r_conf.text
    df = r_conf.json()
    assert df["updated_item"]["date_requested"] == "2026-12-11"
    assert df["updated_item"]["due_date"] == "2026-12-01"
    assert df["updated_item"]["stage"] == "reminder_1"
    assert df["audit_entry"]["note"] == "Dates verified by Human 1."
    assert not find_flags(df["remaining_flags"], flag_type="inconsistent_dates", item_id="OI-032")


def test_resolve_validation_errors_return_400_and_keep_flag_active(imported_sample) -> None:
    client, _ = imported_sample

    # Invalid email and empty email
    assert_error_shape(
        client.post(
            "/api/flags/flag-missing_email-oi-019/resolve",
            json={"action": "set_recipient_email", "email": "not-an-email"},
        ),
        expected_status=400,
    )
    assert_error_shape(
        client.post(
            "/api/flags/flag-missing_email-oi-019/resolve",
            json={"action": "set_recipient_email", "email": "   "},
        ),
        expected_status=400,
    )
    # Escalation name provided without email
    assert_error_shape(
        client.post(
            "/api/flags/flag-missing_escalation-omar-haddad/resolve",
            json={"action": "set_escalation_contact", "name": "Escalation Contact"},
        ),
        expected_status=400,
    )
    # Invalid due date format and due date before date_requested (OI-020 requested 2026-12-14)
    assert_error_shape(
        client.post(
            "/api/flags/flag-missing_due_date-oi-020/resolve",
            json={"action": "set_due_date", "due_date": "12/20/2026"},
        ),
        expected_status=400,
    )
    assert_error_shape(
        client.post(
            "/api/flags/flag-missing_due_date-oi-020/resolve",
            json={"action": "set_due_date", "due_date": "2026-12-01"},
        ),
        expected_status=400,
    )
    # correct_dates still has due < requested or empty payload
    assert_error_shape(
        client.post(
            "/api/flags/flag-inconsistent_dates-oi-032/resolve",
            json={"action": "correct_dates", "requested_date": "2026-12-20", "due_date": "2026-12-10"},
        ),
        expected_status=400,
    )
    assert_error_shape(
        client.post(
            "/api/flags/flag-inconsistent_dates-oi-032/resolve",
            json={"action": "correct_dates"},
        ),
        expected_status=400,
    )
    # Mismatched action for flag type and empty note string
    assert_error_shape(
        client.post(
            "/api/flags/flag-missing_email-oi-019/resolve",
            json={"action": "set_due_date", "due_date": "2026-12-20"},
        ),
        expected_status=400,
    )
    assert_error_shape(
        client.post(
            "/api/flags/flag-inconsistent_dates-oi-032/resolve",
            json={"action": "confirm_dates", "note": "   "},
        ),
        expected_status=400,
    )

    # All 5 original flags remain intact after rejected attempts.
    assert len(client.get("/api/flags").json()["flags"]) == 5


def test_resolve_unknown_404_already_resolved_409_and_no_register_409(client) -> None:
    # No register loaded -> 409
    assert_error_shape(
        client.post(
            "/api/flags/flag-missing_email-oi-019/resolve",
            json={"action": "set_recipient_email", "email": "x@example.example"},
        ),
        expected_status=409,
    )

    sample_bytes = resolve_sample_xlsx_path().read_bytes()
    assert upload_workbook(client, sample_bytes, filename="sample.xlsx").status_code == 200

    # Unknown flag -> 404 without stray KeyError quotes
    not_found = client.post(
        "/api/flags/nope/resolve",
        json={"action": "set_recipient_email", "email": "x@example.example"},
    )
    assert_error_shape(not_found, expected_status=404)
    assert not_found.json()["error"] == "Flag nope not found."

    # Unknown contact PATCH -> 404 without stray KeyError quotes
    contact_not_found = client.patch("/api/contacts/contact-nope", json={"email": "x@example.example"})
    assert_error_shape(contact_not_found, expected_status=404)
    assert contact_not_found.json()["error"] == "Contact contact-nope not found."

    # Duplicate recipient email -> 409
    assert_error_shape(
        client.post(
            "/api/flags/flag-missing_email-oi-019/resolve",
            json={"action": "set_recipient_email", "email": "avery.stone@corvane.example"},
        ),
        expected_status=409,
    )

    # Resolve once -> 200; resolve same flag again -> 409
    first = client.post(
        "/api/flags/flag-missing_email-oi-019/resolve",
        json={"action": "set_recipient_email", "email": "felix@merrowby.example"},
    )
    assert first.status_code == 200
    assert_error_shape(
        client.post(
            "/api/flags/flag-missing_email-oi-019/resolve",
            json={"action": "set_recipient_email", "email": "felix2@merrowby.example"},
        ),
        expected_status=409,
    )

    # Resolving via legacy confirm-dates marks flag stale -> subsequent /resolve returns 409.
    assert client.post("/api/items/OI-032/confirm-dates").status_code == 200
    assert_error_shape(
        client.post(
            "/api/flags/flag-inconsistent_dates-oi-032/resolve",
            json={"action": "confirm_dates"},
        ),
        expected_status=409,
    )


def test_resolve_leaves_approved_draft_untouched_and_returns_stale_warning(imported_sample) -> None:
    client, _ = imported_sample
    client.post("/api/drafts")
    assert client.post("/api/drafts/draft-omar-haddad/approve").status_code == 200

    resp = client.post(
        "/api/flags/flag-missing_escalation-omar-haddad/resolve",
        json={
            "action": "set_escalation_contact",
            "name": "Nadia Farouk",
            "email": "nadia.farouk@velloway.example",
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["drafts_stale"] is True
    assert data["stale_approved_draft_ids"] == ["draft-omar-haddad"]
    assert isinstance(data["warning"], str)
    assert "Omar Haddad" in data["warning"]
    assert "approved" in data["warning"].lower()
    assert "stale" in data["warning"].lower()
    assert "draft-omar-haddad" not in data["warning"]

    # Approved draft must remain untouched.
    omar_draft = {d["id"]: d for d in client.get("/api/drafts").json()["drafts"]}["draft-omar-haddad"]
    assert omar_draft["status"] == "approved"
    assert omar_draft["cc"] == []


def test_resolve_persistence_across_reload_and_reimport_replace_contacts(imported_sample) -> None:
    client, _ = imported_sample
    sample_bytes = resolve_sample_xlsx_path().read_bytes()

    assert client.post(
        "/api/flags/flag-missing_email-oi-019/resolve",
        json={"action": "set_recipient_email", "email": "felix.saved@merrowby.example"},
    ).status_code == 200
    assert client.post(
        "/api/flags/flag-missing_due_date-oi-020/resolve",
        json={"action": "set_due_date", "due_date": "2026-12-20"},
    ).status_code == 200

    # Survives SQLite reload.
    from app import store

    store.load()
    items = {i["id"]: i for i in client.get("/api/items").json()["items"]}
    assert items["OI-019"]["email"] == "felix.saved@merrowby.example"
    assert items["OI-020"]["due_date"] == "2026-12-20"
    assert not find_flags(client.get("/api/flags").json()["flags"], person="Felix Arsenault")

    # Resolve Omar's missing escalation flag as well.
    assert client.post(
        "/api/flags/flag-missing_escalation-omar-haddad/resolve",
        json={
            "action": "set_escalation_contact",
            "name": "Nadia Farouk",
            "email": "nadia.farouk@velloway.example",
        },
    ).status_code == 200
    assert not find_flags(client.get("/api/flags").json()["flags"], flag_type="missing_escalation", person="Omar Haddad")

    # Re-import with default replace_contacts=false preserves manual contact resolutions.
    assert upload_workbook(client, sample_bytes, filename="sample.xlsx").status_code == 200
    flags_after_reimport = client.get("/api/flags").json()["flags"]
    assert not find_flags(flags_after_reimport, flag_type="missing_email", person="Felix Arsenault")
    assert not find_flags(flags_after_reimport, flag_type="missing_escalation", person="Omar Haddad")
    # Register item OI-020 reloaded from Excel so missing_due_date reappears on fresh workbook.
    assert find_flags(flags_after_reimport, flag_type="missing_due_date", item_id="OI-020")

    # Re-import with replace_contacts=true as query param resets contacts (including Omar's escalation).
    reset_query = client.post(
        "/api/import",
        params={"replace_contacts": "true"},
        files={
            "file": (
                "sample.xlsx",
                sample_bytes,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert reset_query.status_code == 200
    assert find_flags(reset_query.json()["flags"], flag_type="missing_email", person="Felix Arsenault")
    assert find_flags(reset_query.json()["flags"], flag_type="missing_escalation", person="Omar Haddad")
    omar_after_query = {c["name"]: c for c in client.get("/api/contacts").json()["contacts"]}["Omar Haddad"]
    assert omar_after_query["escalation_contact_email"] is None
    assert omar_after_query["source"] == "excel"

    # Resolve Omar again, then re-import with replace_contacts=true as multipart form field.
    assert client.post(
        "/api/flags/flag-missing_escalation-omar-haddad/resolve",
        json={
            "action": "set_escalation_contact",
            "name": "Nadia Farouk",
            "email": "nadia.farouk@velloway.example",
        },
    ).status_code == 200
    assert not find_flags(client.get("/api/flags").json()["flags"], flag_type="missing_escalation", person="Omar Haddad")

    reset_form = client.post(
        "/api/import",
        data={"replace_contacts": "true"},
        files={
            "file": (
                "sample.xlsx",
                sample_bytes,
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        },
    )
    assert reset_form.status_code == 200
    assert find_flags(reset_form.json()["flags"], flag_type="missing_escalation", person="Omar Haddad")
    omar_after_form = {c["name"]: c for c in client.get("/api/contacts").json()["contacts"]}["Omar Haddad"]
    assert omar_after_form["escalation_contact_email"] is None
    assert omar_after_form["source"] == "excel"

"""Contract tests for Contacts SQLite DB, Recover archived items, and Archive sorting."""

from __future__ import annotations

from tests.helpers import (
    EXPECTED_SAMPLE_ARCHIVED_AT,
    EXPECTED_SAMPLE_SUMMARY,
    assert_error_shape,
    build_workbook_bytes,
    find_flags,
    make_register_row,
    resolve_sample_xlsx_path,
    upload_workbook,
)


# ---------- Contacts Database (SQLite) ----------

def test_contacts_crud_works_before_import_and_persists_in_sqlite(client) -> None:
    assert client.get("/api/contacts").json() == {"contacts": []}

    created_resp = client.post(
        "/api/contacts",
        json={
            "name": "Jordan Vale",
            "email": "jordan.vale@northwind.example",
            "organisation": "Northwind Civil",
            "party_type": "Consultant",
            "escalation_contact_name": "Morgan Reed",
            "escalation_contact_email": "morgan.reed@northwind.example",
        },
    )
    assert created_resp.status_code == 201, created_resp.text
    contact = created_resp.json()["contact"]
    assert contact["id"] == "contact-jordan-vale"
    assert contact["source"] == "manual"
    assert contact["email"] == "jordan.vale@northwind.example"
    assert contact["escalation_contact_email"] == "morgan.reed@northwind.example"

    # Persists in SQLite across reload.
    from app import store

    store.load()
    listed = client.get("/api/contacts").json()["contacts"]
    assert len(listed) == 1 and listed[0]["id"] == "contact-jordan-vale"


def test_contacts_imported_from_excel_and_sorted(imported_sample) -> None:
    client, _ = imported_sample
    resp = client.get("/api/contacts")
    assert resp.status_code == 200, resp.text
    contacts = resp.json()["contacts"]
    assert len(contacts) == 18

    names = [c["name"] for c in contacts]
    assert names == sorted(names, key=str.lower)

    by_name = {c["name"]: c for c in contacts}
    avery = by_name["Avery Stone"]
    assert avery["id"] == "contact-avery-stone"
    assert avery["email"] == "avery.stone@corvane.example"
    assert avery["escalation_contact_name"] == "Renee Okafor"
    assert avery["escalation_contact_email"] == "renee.okafor@corvane.example"
    assert avery["source"] == "excel"
    assert avery["created_at"] == EXPECTED_SAMPLE_ARCHIVED_AT

    felix = by_name["Felix Arsenault"]
    assert felix["email"] is None
    assert felix["source"] == "excel"


def test_patch_contact_updates_flags_people_drafts_and_switches_source_to_manual(imported_sample) -> None:
    client, _ = imported_sample
    client.post("/api/drafts")

    # 1. Add email for Felix Arsenault -> clears missing_email, switches source to manual, allows drafting.
    patch_felix = client.patch(
        "/api/contacts/contact-felix-arsenault",
        json={"email": "felix.arsenault@merrowby.example"},
    )
    assert patch_felix.status_code == 200, patch_felix.text
    felix_payload = patch_felix.json()
    assert felix_payload["contact"]["source"] == "manual"
    assert felix_payload["contact"]["email"] == "felix.arsenault@merrowby.example"
    assert not find_flags(felix_payload["flags"], flag_type="missing_email", person="Felix Arsenault")

    people = {p["name"]: p for p in client.get("/api/people").json()["people"]}
    assert people["Felix Arsenault"]["email"] == "felix.arsenault@merrowby.example"

    draft_resp = client.post("/api/drafts").json()
    assert draft_resp["generated_count"] == 1
    assert any(d["person"] == "Felix Arsenault" for d in draft_resp["drafts"])

    # 2. Add Escalation Contact for Omar Haddad -> clears missing_escalation and updates unapproved draft CC.
    patch_omar = client.patch(
        "/api/contacts/contact-omar-haddad",
        json={
            "escalation_contact_name": "Nadia Farouk",
            "escalation_contact_email": "nadia.farouk@velloway.example",
        },
    )
    assert patch_omar.status_code == 200, patch_omar.text
    assert patch_omar.json()["contact"]["source"] == "manual"
    assert not find_flags(patch_omar.json()["flags"], flag_type="missing_escalation", person="Omar Haddad")

    drafts_by_name = {d["person"]: d for d in client.get("/api/drafts").json()["drafts"]}
    assert drafts_by_name["Omar Haddad"]["cc"] == ["nadia.farouk@velloway.example"]
    assert drafts_by_name["Omar Haddad"]["validation"]["ok"] is True

    # 3. Clear email on Tara Nguyen -> re-adds missing_email flag and removes her unapproved draft.
    clear_tara = client.patch("/api/contacts/contact-tara-nguyen", json={"email": None})
    assert clear_tara.status_code == 200, clear_tara.text
    assert find_flags(clear_tara.json()["flags"], flag_type="missing_email", person="Tara Nguyen")
    drafts_after_clear = {d["person"]: d for d in client.get("/api/drafts").json()["drafts"]}
    assert "Tara Nguyen" not in drafts_after_clear


def test_import_preserves_manual_contacts_by_default_and_resets_with_replace_contacts(imported_sample) -> None:
    client, _ = imported_sample
    sample_bytes = resolve_sample_xlsx_path().read_bytes()

    # Edit Felix and add a brand-new manual contact.
    assert client.patch(
        "/api/contacts/contact-felix-arsenault",
        json={"email": "felix.manual@merrowby.example"},
    ).status_code == 200
    assert client.post(
        "/api/contacts",
        json={"name": "Jordan Vale", "email": "jordan.vale@northwind.example"},
    ).status_code == 201

    # Re-import with default replace_contacts=false -> manual edits & manual contacts preserved.
    reimport = upload_workbook(client, sample_bytes, filename="sample.xlsx")
    assert reimport.status_code == 200
    by_name = {c["name"]: c for c in client.get("/api/contacts").json()["contacts"]}
    assert by_name["Felix Arsenault"]["email"] == "felix.manual@merrowby.example"
    assert by_name["Felix Arsenault"]["source"] == "manual"
    assert "Jordan Vale" in by_name
    assert len(by_name) == 19

    # Re-import with replace_contacts=true -> resets deterministically to Excel Contacts sheet.
    reset = client.post(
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
    assert reset.status_code == 200
    by_name_reset = {c["name"]: c for c in client.get("/api/contacts").json()["contacts"]}
    assert len(by_name_reset) == 18
    assert "Jordan Vale" not in by_name_reset
    assert by_name_reset["Felix Arsenault"]["email"] is None
    assert by_name_reset["Felix Arsenault"]["source"] == "excel"


def test_contacts_validation_duplicate_email_and_404(imported_sample) -> None:
    client, _ = imported_sample

    # Blank name -> 422
    assert_error_shape(client.post("/api/contacts", json={"name": "   "}), expected_status={400, 422})
    # Invalid email -> 422
    assert_error_shape(
        client.post("/api/contacts", json={"name": "Bad Email", "email": "not-an-email"}),
        expected_status={400, 422},
    )
    # Invalid escalation email on PATCH -> 422
    assert_error_shape(
        client.patch("/api/contacts/contact-omar-haddad", json={"escalation_contact_email": "bad"}),
        expected_status={400, 422},
    )
    # Duplicate email (case-insensitive) -> 409
    assert_error_shape(
        client.post("/api/contacts", json={"name": "Dup Person", "email": "AVERY.STONE@corvane.example"}),
        expected_status=409,
    )
    assert_error_shape(
        client.patch(
            "/api/contacts/contact-felix-arsenault",
            json={"email": "avery.stone@corvane.example"},
        ),
        expected_status=409,
    )
    # Unknown contact -> 404
    assert_error_shape(
        client.patch("/api/contacts/contact-does-not-exist", json={"email": "ok@example.example"}),
        expected_status=404,
    )


# ---------- Recover Archived Entries (POST /api/items/{item_id}/recover) ----------

def test_recover_archived_received_item_recomputes_stage_and_allows_auto_draft(imported_sample) -> None:
    client, _ = imported_sample

    # Archive OI-002 then recover it.
    assert client.post("/api/items/OI-002/received").status_code == 200
    assert client.get("/api/summary").json()["summary"]["archived"] == 9

    rec_resp = client.post("/api/items/OI-002/recover")
    assert rec_resp.status_code == 200, rec_resp.text
    rec = rec_resp.json()

    assert rec["item"] == {
        "id": "OI-002",
        "status": "Open",
        "stage": "reminder_2",
        "days_overdue": 14,
        "date_received": None,
        "archived": False,
        "archived_at": None,
        "archive_reason": None,
    }
    assert rec["summary"] == EXPECTED_SAMPLE_SUMMARY

    # Reappears in default GET /api/items and GET /api/people; does NOT auto-create drafts.
    active_ids = {i["id"] for i in client.get("/api/items").json()["items"]}
    assert "OI-002" in active_ids and len(active_ids) == 34
    people = {p["name"]: p for p in client.get("/api/people").json()["people"]}
    assert "OI-002" in people["Avery Stone"]["item_ids"]
    assert client.get("/api/drafts").json()["drafts"] == []

    # Recovering an imported Received row (OI-010 Daniel Cho) recomputes stage and lets Auto draft all include it.
    rec_010 = client.post("/api/items/OI-010/recover")
    assert rec_010.status_code == 200, rec_010.text
    assert rec_010.json()["item"]["stage"] == "reminder_2"
    assert rec_010.json()["item"]["date_received"] is None
    assert rec_010.json()["summary"]["archived"] == 7
    assert rec_010.json()["summary"]["received"] == 6
    assert rec_010.json()["summary"]["reminder_2"] == 8

    drafts = {d["person"]: d for d in client.post("/api/drafts").json()["drafts"]}
    assert set(drafts["Daniel Cho"]["item_ids"]) == {"OI-009", "OI-010"}
    assert drafts["Daniel Cho"]["stage"] == "reminder_2"


def test_recover_error_shapes_cancelled_active_unknown_and_no_register(client) -> None:
    # No register -> 409
    assert_error_shape(client.post("/api/items/OI-010/recover"), expected_status=409)

    sample_bytes = resolve_sample_xlsx_path().read_bytes()
    assert upload_workbook(client, sample_bytes, filename="sample.xlsx").status_code == 200

    # Unknown item -> 404
    assert_error_shape(client.post("/api/items/OI-999/recover"), expected_status=404)
    # Not archived (OI-001) -> 409
    assert_error_shape(client.post("/api/items/OI-001/recover"), expected_status=409)
    # Cancelled item (OI-023) -> 409, remains archived
    assert_error_shape(client.post("/api/items/OI-023/recover"), expected_status=409)
    all_items = {
        i["id"]: i for i in client.get("/api/items", params={"include_archived": "true"}).json()["items"]
    }
    assert all_items["OI-023"]["archived"] is True
    assert all_items["OI-023"]["archive_reason"] == "cancelled"


# ---------- Backend-Driven Archive Sorting (GET /api/items) ----------

def test_archive_sorting_default_all_fields_nulls_last_and_tiebreaker(imported_sample) -> None:
    client, _ = imported_sample

    # Default include_archived=true sorts archived_at desc, nulls last, id asc tie-breaker.
    default_items = client.get("/api/items", params={"include_archived": "true"}).json()["items"]
    assert len(default_items) == 42
    # First 8 items have archived_at == 2026-12-29T00:00:00Z, tied -> sorted id asc.
    first_eight = default_items[:8]
    assert all(i["archived"] is True for i in first_eight)
    assert [i["id"] for i in first_eight] == sorted(i["id"] for i in first_eight)
    # Remaining 34 active items have archived_at=None -> sorted last by id asc.
    rest = default_items[8:]
    assert all(i["archived_at"] is None for i in rest)
    assert [i["id"] for i in rest] == sorted(i["id"] for i in rest)

    # Sort by due_date asc and desc: OI-020 (due_date=None) MUST always be last!
    for direction in ("asc", "desc"):
        resp = client.get(
            "/api/items",
            params={"include_archived": "true", "sort_by": "due_date", "sort_dir": direction},
        )
        assert resp.status_code == 200, resp.text
        rows = resp.json()["items"]
        assert rows[-1]["id"] == "OI-020" and rows[-1]["due_date"] is None
        dates = [r["due_date"] for r in rows[:-1]]
        assert dates == sorted(dates, reverse=(direction == "desc"))

    # Verify all remaining sort_by fields work cleanly in both directions.
    for field in ("project", "owed_by", "item", "archive_reason"):
        for direction in ("asc", "desc"):
            resp = client.get(
                "/api/items",
                params={"include_archived": "true", "sort_by": field, "sort_dir": direction},
            )
            assert resp.status_code == 200, resp.text
            rows = resp.json()["items"]
            non_null = [r[field].lower() for r in rows if r[field] is not None]
            assert non_null == sorted(non_null, reverse=(direction == "desc"))
            # All null values appear strictly after all non-null values.
            seen_null = False
            for r in rows:
                if r[field] is None:
                    seen_null = True
                else:
                    assert not seen_null, f"Non-null {field} appeared after null in {direction} sort"


def test_archive_sorting_distinct_archived_at_timestamps_and_invalid_params(client) -> None:
    rows = [
        make_register_row(**{"Item ID": "OI-701", "Status": "Received", "Date due": "2026-12-01"}),
        make_register_row(**{"Item ID": "OI-702", "Status": "Cancelled", "Date due": "2026-12-02"}),
    ]
    assert upload_workbook(client, build_workbook_bytes(rows, today="2026-12-29")).status_code == 200

    # Set distinct archived_at timestamps to verify chronological asc vs desc sorting.
    from app import store

    items = store.get().items
    items[0].archived_at = "2026-12-20T00:00:00Z"
    items[1].archived_at = "2026-12-29T00:00:00Z"

    desc_ids = [
        i["id"]
        for i in client.get(
            "/api/items",
            params={"include_archived": "true", "sort_by": "archived_at", "sort_dir": "desc"},
        ).json()["items"]
    ]
    asc_ids = [
        i["id"]
        for i in client.get(
            "/api/items",
            params={"include_archived": "true", "sort_by": "archived_at", "sort_dir": "asc"},
        ).json()["items"]
    ]
    assert desc_ids == ["OI-702", "OI-701"]
    assert asc_ids == ["OI-701", "OI-702"]

    # Invalid sort_by and sort_dir return 400/422 contract error shape.
    assert_error_shape(
        client.get("/api/items", params={"include_archived": "true", "sort_by": "bogus"}),
        expected_status={400, 422},
    )
    assert_error_shape(
        client.get("/api/items", params={"include_archived": "true", "sort_dir": "sideways"}),
        expected_status={400, 422},
    )

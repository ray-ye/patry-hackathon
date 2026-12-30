"""Contract tests for POST /api/drafts/batch and POST /api/drafts/batch-delete."""

from __future__ import annotations

import pytest

from tests.helpers import assert_draft_shape, assert_error_shape


# ---------- POST /api/drafts/batch (Selected-Item Batch Drafting) ----------

def test_batch_draft_same_contact_across_projects_creates_one_draft(imported_sample) -> None:
    client, _ = imported_sample
    # Avery Stone: OI-001 (Project Alder, escalate) + OI-003 (Project Birch, reminder_1)
    # + OI-004 (Project Cedar, reminder_1). OI-002 intentionally unselected.
    resp = client.post("/api/drafts/batch", json={"item_ids": ["OI-001", "OI-003", "OI-004"]})
    assert resp.status_code == 200, resp.text
    data = resp.json()

    assert data["generated_count"] == 1
    assert data["skipped_count"] == 0
    assert data["skipped_items"] == []
    assert len(data["drafts"]) == 1

    draft = data["drafts"][0]
    assert_draft_shape(draft, require_deterministic_source=True)
    assert draft["person"] == "Avery Stone"
    assert draft["stage"] == "escalate"
    assert draft["cc"] == ["renee.okafor@corvane.example"]
    assert set(draft["item_ids"]) == {"OI-001", "OI-003", "OI-004"}
    assert "OI-002" not in draft["item_ids"]
    assert "OI-002" not in draft["body"]
    # Draft mentions every selected item's project explicitly.
    for project in ("Project Alder", "Project Birch", "Project Cedar"):
        assert project in draft["body"], f"Missing project {project} in batch draft body"
    assert draft["validation"]["ok"] is True


def test_batch_draft_validator_requires_each_selected_project_name(imported_sample) -> None:
    client, _ = imported_sample
    resp = client.post("/api/drafts/batch", json={"item_ids": ["OI-001", "OI-003"]})
    assert resp.status_code == 200
    draft = resp.json()["drafts"][0]
    assert "Project Alder" in draft["body"] and "Project Birch" in draft["body"]

    # Removing Project Birch from the body must fail validation on PATCH.
    broken_body = draft["body"].replace("Project Birch", "Another Site")
    patched = client.patch(
        f"/api/drafts/{draft['id']}",
        json={"subject": draft["subject"], "body": broken_body},
    )
    assert patched.status_code == 200
    validation = patched.json()["validation"]
    assert validation["ok"] is False
    assert any("Project Birch" in err for err in validation["errors"])


def test_batch_draft_highest_selected_stage_wins_and_multi_contact(imported_sample) -> None:
    client, _ = imported_sample
    # Selecting ONLY Avery's reminder_1 items (OI-003 + OI-004) -> reminder_1 with empty CC,
    # plus Sofia Marchetti's OI-007 (reminder_2) -> 2 drafts total.
    resp = client.post("/api/drafts/batch", json={"item_ids": ["OI-003", "OI-004", "OI-007"]})
    assert resp.status_code == 200, resp.text
    data = resp.json()

    assert data["generated_count"] == 2
    assert data["skipped_count"] == 0
    by_person = {d["person"]: d for d in data["drafts"]}

    avery = by_person["Avery Stone"]
    assert avery["stage"] == "reminder_1"
    assert avery["cc"] == []
    assert set(avery["item_ids"]) == {"OI-003", "OI-004"}
    assert "Project Birch" in avery["body"] and "Project Cedar" in avery["body"]
    assert avery["validation"]["ok"] is True

    sofia = by_person["Sofia Marchetti"]
    assert sofia["stage"] == "reminder_2"
    assert sofia["item_ids"] == ["OI-007"]
    assert "Project Alder" in sofia["body"]
    assert sofia["validation"]["ok"] is True


def test_batch_draft_skips_missing_email_non_actionable_unknown_and_dedupes(imported_sample) -> None:
    client, _ = imported_sample
    # Mark OI-002 received so we have both an in-app archived Received item and imported ones.
    assert client.post("/api/items/OI-002/received").status_code == 200

    # Also test a manually archived non-received/non-cancelled item.
    from app import store

    tara_item = next(i for i in store.get().items if i.id == "OI-035")
    tara_item.archived = True
    tara_item.archive_reason = "manual"

    resp = client.post(
        "/api/drafts/batch",
        json={
            "item_ids": [
                "OI-001",  # Avery Stone (valid escalate)
                "OI-001",  # duplicate -> deduped
                "OI-019",  # Felix Arsenault -> missing_email
                "OI-006",  # Tomas Lindqvist -> wait
                "OI-020",  # Felix Arsenault -> no_due_date
                "OI-002",  # received
                "OI-023",  # cancelled
                "OI-035",  # archived (manual)
                "OI-008",  # not_overdue (due today)
                "OI-999",  # unknown_item
                "OI-999",  # duplicate unknown -> deduped
            ]
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()

    assert data["generated_count"] == 1
    assert len(data["drafts"]) == 1
    assert data["drafts"][0]["person"] == "Avery Stone"
    assert data["drafts"][0]["item_ids"] == ["OI-001"]

    skipped_by_id = {s["item_id"]: s["reason"] for s in data["skipped_items"]}
    assert data["skipped_count"] == 8
    assert skipped_by_id == {
        "OI-019": "missing_email",
        "OI-006": "wait",
        "OI-020": "no_due_date",
        "OI-002": "received",
        "OI-023": "cancelled",
        "OI-035": "archived",
        "OI-008": "not_overdue",
        "OI-999": "unknown_item",
    }
    # Felix must not receive an undeliverable draft.
    stored_people = {d["person"] for d in client.get("/api/drafts").json()["drafts"]}
    assert "Felix Arsenault" not in stored_people


def test_batch_draft_replaces_existing_unapproved_draft_with_selected_only(imported_sample) -> None:
    client, _ = imported_sample
    # Auto draft all creates Avery's draft with all 4 items.
    first = client.post("/api/drafts").json()
    avery_before = next(d for d in first["drafts"] if d["person"] == "Avery Stone")
    assert set(avery_before["item_ids"]) == {"OI-001", "OI-002", "OI-003", "OI-004"}

    # Batch draft replaces Avery's unapproved draft with ONLY OI-002 + OI-003 (highest stage reminder_2).
    batch = client.post("/api/drafts/batch", json={"item_ids": ["OI-002", "OI-003"]})
    assert batch.status_code == 200, batch.text
    avery_batch = batch.json()["drafts"][0]
    assert avery_batch["id"] == avery_before["id"]
    assert avery_batch["stage"] == "reminder_2"
    assert avery_batch["cc"] == []
    assert set(avery_batch["item_ids"]) == {"OI-002", "OI-003"}

    # Only one draft exists for Avery in GET /api/drafts (replaced in place, no duplicate).
    avery_drafts = [d for d in client.get("/api/drafts").json()["drafts"] if d["person"] == "Avery Stone"]
    assert len(avery_drafts) == 1
    assert set(avery_drafts[0]["item_ids"]) == {"OI-002", "OI-003"}


def test_batch_draft_leaves_approved_draft_untouched_and_creates_new_with_note(imported_sample) -> None:
    client, _ = imported_sample
    first = client.post("/api/drafts").json()
    avery_orig = next(d for d in first["drafts"] if d["person"] == "Avery Stone")
    assert client.post(f"/api/drafts/{avery_orig['id']}/approve").status_code == 200

    # Batch draft overlapping Avery's approved draft -> approved untouched, new unapproved draft created.
    batch = client.post("/api/drafts/batch", json={"item_ids": ["OI-001", "OI-003"]})
    assert batch.status_code == 200, batch.text
    data = batch.json()
    assert data["generated_count"] == 1
    new_draft = data["drafts"][0]
    assert new_draft["id"] != avery_orig["id"]
    assert new_draft["status"] == "draft"
    assert set(new_draft["item_ids"]) == {"OI-001", "OI-003"}
    assert any("approved draft already exists" in n.lower() for n in new_draft["generation_notes"])

    # Both approved original and new unapproved draft exist in GET /api/drafts.
    avery_drafts = {
        d["id"]: d for d in client.get("/api/drafts").json()["drafts"] if d["person"] == "Avery Stone"
    }
    assert len(avery_drafts) == 2
    assert avery_drafts[avery_orig["id"]]["status"] == "approved"
    assert set(avery_drafts[avery_orig["id"]]["item_ids"]) == {"OI-001", "OI-002", "OI-003", "OI-004"}
    assert avery_drafts[new_draft["id"]]["status"] == "draft"

    # Subsequent Auto draft all still preserves the approved draft untouched.
    auto = client.post("/api/drafts").json()
    avery_after_auto = {d["id"]: d for d in auto["drafts"] if d["person"] == "Avery Stone"}
    assert avery_after_auto[avery_orig["id"]]["status"] == "approved"


def test_batch_draft_empty_selection_returns_400_and_before_import_409(client) -> None:
    # Empty selection -> 400
    assert_error_shape(client.post("/api/drafts/batch", json={"item_ids": []}), expected_status=400)
    assert_error_shape(client.post("/api/drafts/batch", json={"item_ids": ["   "]}), expected_status=400)
    # Non-empty before import -> 409
    assert_error_shape(client.post("/api/drafts/batch", json={"item_ids": ["OI-001"]}), expected_status=409)


def test_batch_draft_missing_escalation_contact_keeps_empty_cc(imported_sample) -> None:
    client, _ = imported_sample
    resp = client.post("/api/drafts/batch", json={"item_ids": ["OI-011", "OI-012"]})
    assert resp.status_code == 200, resp.text
    omar = resp.json()["drafts"][0]
    assert omar["person"] == "Omar Haddad"
    assert omar["stage"] == "escalate"
    assert omar["cc"] == []
    assert omar["validation"]["ok"] is True


# ---------- POST /api/drafts/batch-delete (Batch Delete Drafts) ----------

def test_batch_delete_multiple_unapproved_drafts(imported_sample) -> None:
    client, _ = imported_sample
    client.post("/api/drafts")

    resp = client.post(
        "/api/drafts/batch-delete",
        json={"draft_ids": ["draft-daniel-cho", "draft-tara-nguyen"]},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data == {
        "deleted_ids": ["draft-daniel-cho", "draft-tara-nguyen"],
        "deleted_count": 2,
        "skipped_count": 0,
        "skipped_drafts": [],
    }

    remaining_ids = {d["id"] for d in client.get("/api/drafts").json()["drafts"]}
    assert "draft-daniel-cho" not in remaining_ids
    assert "draft-tara-nguyen" not in remaining_ids
    assert len(remaining_ids) == 11


def test_batch_delete_skips_approved_and_unknown_and_dedupes_preserving_order(imported_sample) -> None:
    client, _ = imported_sample
    client.post("/api/drafts")
    assert client.post("/api/drafts/draft-avery-stone/approve").status_code == 200

    resp = client.post(
        "/api/drafts/batch-delete",
        json={
            "draft_ids": [
                "draft-daniel-cho",
                "draft-daniel-cho",     # duplicate -> deduped
                "draft-avery-stone",    # approved -> skipped
                "draft-unknown-999",    # unknown -> skipped
                "draft-tara-nguyen",    # unapproved -> deleted
                "draft-avery-stone",    # duplicate approved -> deduped
            ]
        },
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()

    assert data["deleted_ids"] == ["draft-daniel-cho", "draft-tara-nguyen"]
    assert data["deleted_count"] == 2
    assert data["skipped_count"] == 2
    assert data["skipped_drafts"] == [
        {
            "draft_id": "draft-avery-stone",
            "reason": "approved",
            "message": "Approved drafts cannot be deleted.",
        },
        {
            "draft_id": "draft-unknown-999",
            "reason": "unknown_draft",
            "message": "Draft draft-unknown-999 not found.",
        },
    ]

    # Approved Avery draft still exists; deleted ones are gone.
    remaining = {d["id"]: d for d in client.get("/api/drafts").json()["drafts"]}
    assert "draft-avery-stone" in remaining and remaining["draft-avery-stone"]["status"] == "approved"
    assert "draft-daniel-cho" not in remaining
    assert "draft-tara-nguyen" not in remaining


def test_batch_delete_deleted_drafts_can_be_regenerated_later(imported_sample) -> None:
    client, _ = imported_sample
    client.post("/api/drafts")

    del_resp = client.post(
        "/api/drafts/batch-delete",
        json={"draft_ids": ["draft-daniel-cho", "draft-tara-nguyen"]},
    )
    assert del_resp.status_code == 200 and del_resp.json()["deleted_count"] == 2

    # Regenerate Tara via selected-item batch drafting.
    batch_resp = client.post("/api/drafts/batch", json={"item_ids": ["OI-035"]})
    assert batch_resp.status_code == 200
    assert batch_resp.json()["generated_count"] == 1
    assert batch_resp.json()["drafts"][0]["person"] == "Tara Nguyen"

    # Regenerate Daniel via Auto draft all (Tara is now already_drafted, only Daniel regenerated).
    auto_resp = client.post("/api/drafts")
    assert auto_resp.status_code == 200
    assert auto_resp.json()["generated_count"] == 1
    assert len(auto_resp.json()["drafts"]) == 13
    assert any(d["person"] == "Daniel Cho" for d in auto_resp.json()["drafts"])


def test_batch_delete_empty_returns_400_and_before_import_409(client) -> None:
    assert_error_shape(client.post("/api/drafts/batch-delete", json={"draft_ids": []}), expected_status=400)
    assert_error_shape(client.post("/api/drafts/batch-delete", json={"draft_ids": ["  "]}), expected_status=400)
    assert_error_shape(
        client.post("/api/drafts/batch-delete", json={"draft_ids": ["draft-daniel-cho"]}),
        expected_status=409,
    )

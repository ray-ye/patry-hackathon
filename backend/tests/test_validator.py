"""Section 6: Draft validator tests."""

from __future__ import annotations

import copy

import pytest

from tests.helpers import find_validator_callable, invoke_validator_best_effort


def _generate_drafts_map(client) -> dict[str, dict]:
    resp = client.post("/api/drafts")
    assert resp.status_code == 200, resp.text
    return {d["person"]: d for d in resp.json()["drafts"]}


def _patch_draft(client, draft_id: str, payload: dict) -> dict:
    resp = client.patch(f"/api/drafts/{draft_id}", json=payload)
    assert resp.status_code == 200, f"PATCH /api/drafts/{draft_id} failed ({resp.status_code}): {resp.text}"
    return resp.json()


def test_valid_generated_drafts_pass_validation(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)

    for person_name in ("Avery Stone", "Tomas Lindqvist", "Sofia Marchetti", "Tara Nguyen"):
        draft = drafts[person_name]
        assert draft["validation"]["ok"] is True, (
            f"Valid draft for {person_name} unexpectedly failed validation: {draft['validation']}"
        )
        assert draft["validation"]["errors"] == []


def test_draft_missing_actionable_item_fails_validation(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    avery = drafts["Avery Stone"]

    # Include OI-001, OI-003, OI-004 but intentionally omit OI-002 ("Revised grading plan, sheet C-201")
    missing_oi002_body = (
        "Hi Avery Stone,\n\n"
        "Following up on your overdue items:\n"
        "- OI-001 (Project Alder): Response to Town engineering comments, 2nd submission (stormwater), "
        "due 2026-12-07. This is blocking Site plan resubmission.\n"
        "- OI-003 (Project Birch): Servicing brief update, due 2026-12-22.\n"
        "- OI-004 (Project Cedar): Fee proposal for detailed design, due 2026-12-24.\n\n"
        "Please provide an update.\n\n"
        "Dana Kessler"
    )
    updated = _patch_draft(
        client,
        avery["id"],
        {"subject": avery["subject"], "body": missing_oi002_body},
    )
    assert updated["validation"]["ok"] is False, (
        "Draft missing actionable item OI-002 must fail validation"
    )
    assert len(updated["validation"]["errors"]) >= 1
    assert any("OI-002" in err or "missing" in err.lower() for err in updated["validation"]["errors"])


def test_draft_with_wrong_due_date_fails_validation(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    tara = drafts["Tara Nguyen"]

    # OI-035 real due date is 2026-12-21; substitute wrong due date 2026-12-19.
    wrong_date_body = (
        "Hi Tara Nguyen,\n\n"
        "Quick reminder on OI-035 (Project Dogwood): Cost-to-complete for lender draw, "
        "which was due 2026-12-19.\n\n"
        "Thanks,\nReid Calloway"
    )
    updated = _patch_draft(
        client,
        tara["id"],
        {"subject": tara["subject"], "body": wrong_date_body},
    )
    assert updated["validation"]["ok"] is False, (
        "Draft with wrong due date (2026-12-19 instead of 2026-12-21) must fail validation"
    )
    assert len(updated["validation"]["errors"]) >= 1


def test_draft_with_invented_deadline_not_in_source_fails_validation(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    tara = drafts["Tara Nguyen"]

    invented_deadline_body = (
        f"{tara['body']}\n\n"
        "Please make sure this is delivered no later than 2027-01-15."
    )
    updated = _patch_draft(
        client,
        tara["id"],
        {"subject": tara["subject"], "body": invented_deadline_body},
    )
    assert updated["validation"]["ok"] is False, (
        "Draft containing invented deadline/date 2027-01-15 not in source data must fail validation"
    )
    assert len(updated["validation"]["errors"]) >= 1


def _validate_cc_mutation(client, avery_draft: dict, mutated_cc: list[str]) -> dict:
    """Test CC validation via PATCH if supported, else via backend validator callable."""
    patch_resp = client.patch(
        f"/api/drafts/{avery_draft['id']}",
        json={
            "subject": avery_draft["subject"],
            "body": avery_draft["body"],
            "cc": mutated_cc,
        },
    )
    if patch_resp.status_code == 200:
        patched = patch_resp.json()
        if patched.get("cc") == mutated_cc:
            return patched["validation"]

    validator_fn = find_validator_callable()
    if validator_fn is None:
        pytest.fail(
            "Cannot verify CC tampering validation: PATCH /api/drafts/{id} does not update `cc` "
            "and no backend `validate_draft` callable was found."
        )

    items = [
        i
        for i in client.get("/api/items").json()["items"]
        if i["id"] in set(avery_draft["item_ids"])
    ]
    people = {p["name"]: p for p in client.get("/api/people").json()["people"]}
    mutated = copy.deepcopy(avery_draft)
    mutated["cc"] = mutated_cc
    return invoke_validator_best_effort(
        validator_fn,
        mutated,
        items,
        people["Avery Stone"],
        ["renee.okafor@corvane.example"],
    )


def test_draft_with_wrong_cc_fails_validation(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    avery = drafts["Avery Stone"]

    validation = _validate_cc_mutation(client, avery, ["wrong.contact@other.example"])
    assert validation["ok"] is False, f"Draft with wrong CC must fail validation: {validation}"
    assert len(validation["errors"]) >= 1


def test_escalation_draft_missing_cc_when_contact_exists_fails_validation(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    avery = drafts["Avery Stone"]

    validation = _validate_cc_mutation(client, avery, [])
    assert validation["ok"] is False, (
        f"Escalation draft missing CC when contact exists must fail validation: {validation}"
    )
    assert len(validation["errors"]) >= 1
    assert any("cc" in err.lower() or "escalation" in err.lower() for err in validation["errors"])


def test_draft_with_threatening_or_legal_language_fails_validation(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    avery = drafts["Avery Stone"]

    threatening_body = (
        f"{avery['body']}\n\n"
        "If you do not comply immediately, we will pursue legal action, involve our lawyers, "
        "and sue for breach of contract."
    )
    updated = _patch_draft(
        client,
        avery["id"],
        {"subject": avery["subject"], "body": threatening_body},
    )
    assert updated["validation"]["ok"] is False, (
        "Draft containing threatening or legal language must fail validation"
    )
    assert len(updated["validation"]["errors"]) >= 1


def test_draft_naming_wrong_person_fails_validation(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    tara = drafts["Tara Nguyen"]

    wrong_person_body = (
        "Hi Avery Stone,\n\n"
        "Friendly reminder on OI-035 (Project Dogwood): Cost-to-complete for lender draw, "
        "due 2026-12-21.\n\n"
        "Thanks,\nReid Calloway"
    )
    updated = _patch_draft(
        client,
        tara["id"],
        {"subject": tara["subject"], "body": wrong_person_body},
    )
    assert updated["validation"]["ok"] is False, (
        "Draft addressing wrong person (Avery Stone instead of Tara Nguyen) must fail validation"
    )
    assert len(updated["validation"]["errors"]) >= 1


def test_draft_naming_wrong_project_fails_validation(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    tara = drafts["Tara Nguyen"]

    # Tara's OI-035 belongs to Project Dogwood, NOT Project Alder.
    wrong_project_body = (
        "Hi Tara Nguyen,\n\n"
        "Friendly reminder on OI-035 (Project Alder): Cost-to-complete for lender draw, "
        "due 2026-12-21.\n\n"
        "Thanks,\nReid Calloway"
    )
    updated = _patch_draft(
        client,
        tara["id"],
        {"subject": "Outstanding item for Project Alder", "body": wrong_project_body},
    )
    assert updated["validation"]["ok"] is False, (
        "Draft naming wrong project (Project Alder instead of Project Dogwood) must fail validation"
    )
    assert len(updated["validation"]["errors"]) >= 1


def test_patch_draft_reruns_validation_both_fail_and_recover(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _generate_drafts_map(client)
    tara = drafts["Tara Nguyen"]
    original_subject = tara["subject"]
    original_body = tara["body"]

    # Step 1: Introduce a violation -> validation must turn False.
    bad = _patch_draft(
        client,
        tara["id"],
        {
            "subject": original_subject,
            "body": f"{original_body}\nWe will pursue legal action if not sent by 2027-02-01.",
        },
    )
    assert bad["validation"]["ok"] is False
    assert len(bad["validation"]["errors"]) >= 1

    # Step 2: Fix back to valid text -> validation must rerun and pass again.
    fixed_subject = f"{original_subject} (updated)"
    fixed = _patch_draft(
        client,
        tara["id"],
        {"subject": fixed_subject, "body": original_body},
    )
    assert fixed["subject"] == fixed_subject
    assert fixed["body"] == original_body
    assert fixed["validation"]["ok"] is True, f"Fixed draft should pass validation: {fixed['validation']}"
    assert fixed["validation"]["errors"] == []

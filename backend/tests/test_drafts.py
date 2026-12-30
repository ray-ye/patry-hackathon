"""Section 5: Deterministic draft generation tests (stub/template mode, no real AI API)."""

from __future__ import annotations

import re

from tests.helpers import assert_draft_shape, contains_date, find_flags

EXPECTED_DRAFT_PEOPLE = {
    "Avery Stone",
    "Tomas Lindqvist",
    "Sofia Marchetti",
    "Daniel Cho",
    "Omar Haddad",
    "Liam Gauthier",
    "Yusuf Demir",
    "Colette Baird",
    "Wesley Tan",
    "Bianca Rossi",
    "Sam Whitlock",
    "Tara Nguyen",
    "Margot Leclerc",
}

EXCLUDED_DRAFT_PEOPLE = {
    "Felix Arsenault",
    "Priya Nair",
    "Ingrid Solberg",
    "Owen Fitzgerald",
    "Naomi Tremblay",
}

NON_ACTIONABLE_ITEM_IDS = {
    "OI-006",
    "OI-008",
    "OI-010",
    "OI-013",
    "OI-014",
    "OI-016",
    "OI-017",
    "OI-018",
    "OI-020",
    "OI-022",
    "OI-023",
    "OI-026",
    "OI-027",
    "OI-028",
    "OI-030",
    "OI-034",
    "OI-036",
    "OI-037",
    "OI-038",
    "OI-040",
    "OI-041",
    "OI-042",
}


def _generate_drafts_map(client) -> dict[str, dict]:
    resp = client.post("/api/drafts")
    assert resp.status_code == 200, f"POST /api/drafts failed ({resp.status_code}): {resp.text}"
    drafts = resp.json()["drafts"]
    people = [d["person"] for d in drafts]
    assert len(people) == len(set(people)), f"Duplicate drafts generated: {people}"
    return {d["person"]: d for d in drafts}


def test_post_drafts_returns_one_per_actionable_person_with_email(imported_sample) -> None:
    client, _ = imported_sample
    drafts_by_person = _generate_drafts_map(client)

    assert set(drafts_by_person.keys()) == EXPECTED_DRAFT_PEOPLE
    for excluded in EXCLUDED_DRAFT_PEOPLE:
        assert excluded not in drafts_by_person

    for draft in drafts_by_person.values():
        assert_draft_shape(draft, require_deterministic_source=True)
        assert draft["status"] == "draft"


def test_avery_stone_escalate_draft_details(imported_sample) -> None:
    client, _ = imported_sample
    drafts_by_person = _generate_drafts_map(client)
    avery = drafts_by_person["Avery Stone"]

    assert avery["to"] == "avery.stone@corvane.example"
    assert avery["cc"] == ["renee.okafor@corvane.example"]
    assert avery["from_name"] == "Dana Kessler"
    assert avery["stage"] == "escalate"
    assert set(avery["item_ids"]) == {"OI-001", "OI-002", "OI-003", "OI-004"}
    assert avery["status"] == "draft"

    body_lower = avery["body"].lower()
    assert "site plan resubmission" in body_lower, (
        "Avery escalation draft must mention blocking impact ('Site plan resubmission')"
    )
    assert "oi-042" not in body_lower
    assert "stormwater management report, 1st submission" not in body_lower


def test_omar_haddad_draft_empty_cc_and_missing_escalation_surfaced(imported_sample) -> None:
    client, import_payload = imported_sample
    drafts_by_person = _generate_drafts_map(client)
    omar = drafts_by_person["Omar Haddad"]

    assert omar["to"] == "omar.haddad@velloway.example"
    assert omar["cc"] == []
    assert omar["stage"] == "escalate"
    assert set(omar["item_ids"]) == {"OI-011", "OI-012"}

    # Missing escalation must be mentioned in draft validation/flags and/or import/person flags.
    validation_errors_text = " ".join(omar["validation"]["errors"]).lower()
    draft_flags = omar.get("flags", [])
    people_by_name = {p["name"]: p for p in client.get("/api/people").json()["people"]}
    person_flags = people_by_name["Omar Haddad"]["flags"]

    has_validation_mention = (
        "escalation" in validation_errors_text or "cc" in validation_errors_text
    )
    has_flag_mention = bool(
        find_flags(
            list(draft_flags) + list(person_flags) + list(import_payload["flags"]),
            flag_type="missing_escalation",
            person="Omar Haddad",
        )
    )
    assert has_validation_mention or has_flag_mention, (
        f"Omar Haddad missing escalation must be reported in validation or flags: {omar}"
    )
    assert "zoning amendment submission" in omar["body"].lower(), (
        "Omar escalation draft must mention blocking impact ('Zoning amendment submission')"
    )


def test_tara_nguyen_internal_reminder_1_draft(imported_sample) -> None:
    client, _ = imported_sample
    drafts_by_person = _generate_drafts_map(client)
    tara = drafts_by_person["Tara Nguyen"]
    avery = drafts_by_person["Avery Stone"]

    assert tara["to"] == "tara.nguyen@ourcompany.example"
    assert tara["cc"] == []
    assert tara["from_name"] == "Reid Calloway"
    assert tara["stage"] == "reminder_1"
    assert tara["item_ids"] == ["OI-035"]
    assert tara["source"] in {"stub", "template"}

    body_lower = tara["body"].lower()
    assert "cost-to-complete" in body_lower or "oi-035" in body_lower
    assert contains_date(tara["body"], "2026-12-21"), (
        f"Tara reminder_1 draft must include due date 2026-12-21: {tara['body']}"
    )
    assert len(tara["body"]) < len(avery["body"]), (
        "Internal reminder_1 draft should be shorter than multi-item external escalation draft"
    )


def test_escalation_drafts_mention_blocking_impact(imported_sample) -> None:
    client, _ = imported_sample
    drafts_by_person = _generate_drafts_map(client)

    expected_blocking_by_person = {
        "Avery Stone": "site plan resubmission",
        "Tomas Lindqvist": "foundation permit",
        "Omar Haddad": "zoning amendment submission",
        "Wesley Tan": "draft plan submission",
    }
    for person_name, expected_blocking in expected_blocking_by_person.items():
        draft = drafts_by_person[person_name]
        assert draft["stage"] == "escalate"
        assert expected_blocking in draft["body"].lower(), (
            f"Escalation draft for {person_name} must mention blocking impact "
            f"{expected_blocking!r}. Got body:\n{draft['body']}"
        )


def test_reminder_2_drafts_ask_for_delivery_date(imported_sample) -> None:
    client, _ = imported_sample
    drafts_by_person = _generate_drafts_map(client)

    delivery_date_re = re.compile(
        r"(delivery\s+date|expected\s+date|target\s+date|when\s+we\s+can\s+expect|"
        r"when\s+(?:do\s+)?you\s+(?:can|will|expect)|confirm\s+(?:a\s+|the\s+)?(?:date|when|delivery)|"
        r"date\s+(?:you|we)\s+(?:can\s+)?expect|eta|timeline|provide\s+a\s+date)",
        re.IGNORECASE,
    )

    reminder_2_drafts = [d for d in drafts_by_person.values() if d["stage"] == "reminder_2"]
    assert len(reminder_2_drafts) == 6
    for draft in reminder_2_drafts:
        assert delivery_date_re.search(draft["body"]), (
            f"Reminder 2 draft for {draft['person']} must ask for a delivery date. "
            f"Got body:\n{draft['body']}"
        )


def test_reminder_1_drafts_include_item_and_due_date(imported_sample) -> None:
    client, _ = imported_sample
    drafts_by_person = _generate_drafts_map(client)

    expected_checks = {
        "Daniel Cho": [("OI-009", "unit area schedule", "2026-12-19")],
        "Bianca Rossi": [
            ("OI-031", "offer to connect", "2026-12-19"),
            ("OI-032", "transformer location approval", "2026-12-01"),
        ],
        "Tara Nguyen": [("OI-035", "cost-to-complete", "2026-12-21")],
    }
    for person_name, item_expectations in expected_checks.items():
        draft = drafts_by_person[person_name]
        assert draft["stage"] == "reminder_1"
        body_lower = draft["body"].lower()
        for item_id, item_phrase, due_date in item_expectations:
            assert item_id.lower() in body_lower or item_phrase in body_lower, (
                f"Reminder 1 draft for {person_name} missing item {item_id}/{item_phrase}"
            )
            assert contains_date(draft["body"], due_date), (
                f"Reminder 1 draft for {person_name} missing due date {due_date}"
            )


def test_non_actionable_items_never_appear_in_draft_bodies(imported_sample) -> None:
    client, _ = imported_sample
    drafts_by_person = _generate_drafts_map(client)

    for draft in drafts_by_person.values():
        combined_text = f"{draft['subject']}\n{draft['body']}".upper()
        for non_actionable_id in NON_ACTIONABLE_ITEM_IDS:
            assert non_actionable_id not in draft["item_ids"]
            assert non_actionable_id not in combined_text, (
                f"Draft for {draft['person']} mentioned non-actionable item {non_actionable_id}"
            )

    # Specifically verify Tomas's draft omits wait item OI-006 ("Proposal for test pit program")
    assert "test pit" not in drafts_by_person["Tomas Lindqvist"]["body"].lower()
    # Sofia's draft omits due-today item OI-008 ("Response to urban design comments")
    assert "urban design" not in drafts_by_person["Sofia Marchetti"]["body"].lower()
    # Yusuf's draft omits cancelled item OI-023 ("Fee proposal for commissioning")
    assert "commissioning" not in drafts_by_person["Yusuf Demir"]["body"].lower()

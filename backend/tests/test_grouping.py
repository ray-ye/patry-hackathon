"""Section 4: Grouping and actionable people tests."""

from __future__ import annotations

from tests.helpers import ACTIONABLE_STAGES, assert_flag_shape, find_flags

EXPECTED_ACTIONABLE_PEOPLE = {
    "Avery Stone",
    "Tomas Lindqvist",
    "Sofia Marchetti",
    "Daniel Cho",
    "Omar Haddad",
    "Liam Gauthier",
    "Felix Arsenault",
    "Yusuf Demir",
    "Colette Baird",
    "Wesley Tan",
    "Bianca Rossi",
    "Sam Whitlock",
    "Tara Nguyen",
    "Margot Leclerc",
}

WAIT_ONLY_PEOPLE = {"Priya Nair", "Ingrid Solberg", "Owen Fitzgerald"}
NON_ACTIONABLE_ONLY_PEOPLE = WAIT_ONLY_PEOPLE | {"Naomi Tremblay"}

NON_ACTIONABLE_ITEM_IDS = {
    # wait (4)
    "OI-006",
    "OI-017",
    "OI-027",
    "OI-037",
    # no_due_date (1)
    "OI-020",
    # received (7)
    "OI-010",
    "OI-013",
    "OI-018",
    "OI-028",
    "OI-036",
    "OI-040",
    "OI-042",
    # cancelled (1)
    "OI-023",
    # not_overdue (9)
    "OI-008",
    "OI-014",
    "OI-016",
    "OI-022",
    "OI-026",
    "OI-030",
    "OI-034",
    "OI-038",
    "OI-041",
}


def _get_people_map(client) -> dict[str, dict]:
    resp = client.get("/api/people")
    assert resp.status_code == 200, resp.text
    people = resp.json()["people"]
    names = [p["name"] for p in people]
    assert len(names) == len(set(names)), f"Duplicate people in /api/people: {names}"
    return {p["name"]: p for p in people}


def test_people_grouping_returns_exact_actionable_people(imported_sample) -> None:
    client, _ = imported_sample
    people_by_name = _get_people_map(client)

    assert set(people_by_name.keys()) == EXPECTED_ACTIONABLE_PEOPLE

    required_keys = {"name", "email", "organisation", "party_type", "stage", "cc", "item_ids", "flags"}
    for person in people_by_name.values():
        assert required_keys.issubset(person.keys()), f"Person missing keys: {person}"
        assert person["stage"] in ACTIONABLE_STAGES
        assert isinstance(person["cc"], list)
        assert isinstance(person["item_ids"], list) and len(person["item_ids"]) >= 1
        assert isinstance(person["flags"], list)
        for flag in person["flags"]:
            assert_flag_shape(flag)


def test_avery_stone_grouped_escalate_with_cc(imported_sample) -> None:
    client, _ = imported_sample
    people_by_name = _get_people_map(client)

    avery = people_by_name["Avery Stone"]
    assert avery["email"] == "avery.stone@corvane.example"
    assert avery["organisation"] == "Corvane Civil Consulting"
    assert avery["party_type"] == "Consultant"
    assert avery["stage"] == "escalate"
    assert set(avery["item_ids"]) == {"OI-001", "OI-002", "OI-003", "OI-004"}
    assert "OI-042" not in avery["item_ids"]
    assert avery["cc"] == ["renee.okafor@corvane.example"]


def test_tomas_lindqvist_excludes_wait_item_and_ccs_escalation(imported_sample) -> None:
    client, _ = imported_sample
    people_by_name = _get_people_map(client)

    tomas = people_by_name["Tomas Lindqvist"]
    assert tomas["stage"] == "escalate"
    assert tomas["item_ids"] == ["OI-005"]
    assert "OI-006" not in tomas["item_ids"]
    assert tomas["cc"] == ["hannah.weiss@greywick.example"]


def test_omar_haddad_escalate_missing_escalation_flag_and_empty_cc(imported_sample) -> None:
    client, import_payload = imported_sample
    people_by_name = _get_people_map(client)

    omar = people_by_name["Omar Haddad"]
    assert omar["stage"] == "escalate"
    assert set(omar["item_ids"]) == {"OI-011", "OI-012"}
    assert omar["cc"] == []

    combined_flags = list(omar["flags"]) + list(import_payload["flags"])
    assert find_flags(combined_flags, flag_type="missing_escalation", person="Omar Haddad"), (
        f"Expected missing_escalation flag for Omar Haddad; person.flags={omar['flags']}, "
        f"import.flags={import_payload['flags']}"
    )


def test_wesley_tan_escalate_missing_escalation_flag_and_empty_cc(imported_sample) -> None:
    client, import_payload = imported_sample
    people_by_name = _get_people_map(client)

    wesley = people_by_name["Wesley Tan"]
    assert wesley["stage"] == "escalate"
    assert wesley["item_ids"] == ["OI-029"]
    assert "OI-030" not in wesley["item_ids"]
    assert wesley["cc"] == []

    combined_flags = list(wesley["flags"]) + list(import_payload["flags"])
    assert find_flags(combined_flags, flag_type="missing_escalation", person="Wesley Tan"), (
        f"Expected missing_escalation flag for Wesley Tan; person.flags={wesley['flags']}, "
        f"import.flags={import_payload['flags']}"
    )


def test_felix_arsenault_appears_with_missing_email_flag_and_no_draft(imported_sample) -> None:
    client, import_payload = imported_sample
    people_by_name = _get_people_map(client)

    felix = people_by_name["Felix Arsenault"]
    assert felix["email"] is None
    assert felix["stage"] == "reminder_1"
    assert felix["item_ids"] == ["OI-019"]
    assert "OI-020" not in felix["item_ids"]

    combined_flags = list(felix["flags"]) + list(import_payload["flags"])
    assert find_flags(combined_flags, flag_type="missing_email", person="Felix Arsenault"), (
        f"Expected missing_email flag for Felix Arsenault; person.flags={felix['flags']}"
    )

    drafts_resp = client.post("/api/drafts")
    assert drafts_resp.status_code == 200, drafts_resp.text
    draft_people = {d["person"] for d in drafts_resp.json()["drafts"]}
    assert "Felix Arsenault" not in draft_people


def test_tara_nguyen_internal_reminder_1(imported_sample) -> None:
    client, _ = imported_sample
    people_by_name = _get_people_map(client)

    tara = people_by_name["Tara Nguyen"]
    assert tara["stage"] == "reminder_1"
    assert tara["party_type"] == "Internal"
    assert tara["item_ids"] == ["OI-035"]
    assert "OI-036" not in tara["item_ids"]
    assert tara["cc"] == []


def test_wait_only_and_non_actionable_people_excluded_from_people_and_drafts(imported_sample) -> None:
    client, _ = imported_sample
    people_by_name = _get_people_map(client)

    for person_name in NON_ACTIONABLE_ONLY_PEOPLE:
        assert person_name not in people_by_name, (
            f"{person_name} has no actionable items and must not appear in /api/people"
        )

    drafts_resp = client.post("/api/drafts")
    assert drafts_resp.status_code == 200, drafts_resp.text
    draft_people = {d["person"] for d in drafts_resp.json()["drafts"]}
    for person_name in NON_ACTIONABLE_ONLY_PEOPLE:
        assert person_name not in draft_people, (
            f"{person_name} must not receive a draft"
        )


def test_non_actionable_items_never_appear_in_people_or_drafts(imported_sample) -> None:
    client, _ = imported_sample
    people_by_name = _get_people_map(client)

    for person in people_by_name.values():
        overlap = NON_ACTIONABLE_ITEM_IDS.intersection(person["item_ids"])
        assert not overlap, f"{person['name']} includes non-actionable items {overlap}"

    drafts_resp = client.post("/api/drafts")
    assert drafts_resp.status_code == 200, drafts_resp.text
    for draft in drafts_resp.json()["drafts"]:
        overlap = NON_ACTIONABLE_ITEM_IDS.intersection(draft["item_ids"])
        assert not overlap, f"Draft for {draft['person']} includes non-actionable items {overlap}"


def test_non_escalate_people_do_not_get_escalation_cc(imported_sample) -> None:
    client, _ = imported_sample
    people_by_name = _get_people_map(client)

    for person in people_by_name.values():
        if person["stage"] != "escalate":
            assert person["cc"] == [], (
                f"Non-escalate person {person['name']} ({person['stage']}) should have empty cc, "
                f"got {person['cc']}"
            )

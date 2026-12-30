"""Section 8: Reply parser twist feature tests (xfail if endpoint not yet implemented)."""

from __future__ import annotations

import pytest

from tests.helpers import (
    EXPECTED_SAMPLE_SUMMARY,
    REPLY_ACTION_ENUM,
    REPLY_CONFIDENCE_ENUM,
    assert_flag_shape,
    assert_iso_date,
    assert_summary_shape,
    find_flags,
)

NOT_IMPLEMENTED_STATUSES = {404, 405, 501}


def _parse_reply_or_xfail(client, *, person: str, reply_text: str) -> dict:
    resp = client.post(
        "/api/replies/parse",
        json={"person": person, "reply_text": reply_text},
    )
    if resp.status_code in NOT_IMPLEMENTED_STATUSES:
        pytest.xfail("POST /api/replies/parse not implemented yet (twist feature — build after core)")
    assert resp.status_code == 200, f"POST /api/replies/parse failed ({resp.status_code}): {resp.text}"
    data = resp.json()
    assert isinstance(data.get("proposals"), list), f"Missing proposals list: {data}"
    assert isinstance(data.get("flags"), list), f"Missing flags list: {data}"
    for flag in data["flags"]:
        assert_flag_shape(flag)
    return data


def _apply_proposals_or_xfail(client, proposals: list[dict]) -> dict:
    resp = client.post(
        "/api/replies/apply",
        json={"proposals": proposals},
    )
    if resp.status_code in NOT_IMPLEMENTED_STATUSES:
        pytest.xfail("POST /api/replies/apply not implemented yet (twist feature — build after core)")
    assert resp.status_code == 200, f"POST /api/replies/apply failed ({resp.status_code}): {resp.text}"
    return resp.json()


def _assert_proposal_shape(proposal: dict, reply_text: str) -> None:
    for key in ("item_id", "action", "promised_date", "evidence", "confidence"):
        assert key in proposal, f"Proposal missing '{key}': {proposal}"
    assert proposal["action"] in REPLY_ACTION_ENUM
    assert proposal["confidence"] in REPLY_CONFIDENCE_ENUM
    assert_iso_date(proposal["promised_date"], allow_none=True)
    evidence = proposal["evidence"]
    assert isinstance(evidence, str) and evidence.strip(), f"Evidence must be non-empty: {proposal}"
    assert evidence.strip().lower() in reply_text.lower(), (
        f"Proposal evidence {evidence!r} must be quoted verbatim from reply_text {reply_text!r}"
    )


def test_parse_reply_grading_plan_sent_yesterday_proposes_oi002_received(imported_sample) -> None:
    client, _ = imported_sample
    reply_text = "Grading plan was sent yesterday"
    data = _parse_reply_or_xfail(client, person="Avery Stone", reply_text=reply_text)

    oi002_proposals = [p for p in data["proposals"] if p.get("item_id") == "OI-002"]
    assert len(oi002_proposals) == 1, f"Expected OI-002 proposal, got: {data}"
    proposal = oi002_proposals[0]
    _assert_proposal_shape(proposal, reply_text)
    assert proposal["action"] == "received"
    assert proposal["promised_date"] is None


def test_parse_reply_stormwater_response_friday_proposes_oi001_promise(imported_sample) -> None:
    client, _ = imported_sample
    reply_text = "Stormwater response Friday"
    data = _parse_reply_or_xfail(client, person="Avery Stone", reply_text=reply_text)

    oi001_proposals = [p for p in data["proposals"] if p.get("item_id") == "OI-001"]
    assert len(oi001_proposals) == 1, f"Expected OI-001 proposal, got: {data}"
    proposal = oi001_proposals[0]
    _assert_proposal_shape(proposal, reply_text)
    assert proposal["action"] == "promise"
    assert proposal["promised_date"] == "2027-01-01", (
        f"Friday after today (Tue 2026-12-29) is 2027-01-01, got {proposal['promised_date']!r}"
    )


def test_parse_combined_contract_reply_proposes_both_items(imported_sample) -> None:
    client, _ = imported_sample
    reply_text = "Stormwater response Friday. Grading plan was sent yesterday."
    data = _parse_reply_or_xfail(client, person="Avery Stone", reply_text=reply_text)

    by_item = {p["item_id"]: p for p in data["proposals"]}
    assert "OI-001" in by_item and "OI-002" in by_item, f"Expected OI-001 and OI-002: {data}"
    _assert_proposal_shape(by_item["OI-001"], reply_text)
    _assert_proposal_shape(by_item["OI-002"], reply_text)
    assert by_item["OI-001"]["action"] == "promise"
    assert by_item["OI-001"]["promised_date"] == "2027-01-01"
    assert by_item["OI-002"]["action"] == "received"


def test_parse_reply_disputed_does_not_mark_received(imported_sample) -> None:
    client, _ = imported_sample
    reply_text = "That item is disputed — we do not agree with the grading plan comments."
    data = _parse_reply_or_xfail(client, person="Avery Stone", reply_text=reply_text)

    assert len(data["proposals"]) >= 1, f"Expected disputed/needs_info proposal, got: {data}"
    for proposal in data["proposals"]:
        _assert_proposal_shape(proposal, reply_text)
        assert proposal["action"] in {"disputed", "needs_info"}, (
            f"Disputed reply must produce disputed or needs_info, got {proposal['action']!r}"
        )
        assert proposal["action"] != "received"

    # Parsing alone must never mutate register items
    items_by_id = {i["id"]: i for i in client.get("/api/items").json()["items"]}
    assert items_by_id["OI-002"]["status"] == "Open"


def test_parse_reply_working_on_it_is_unclear_with_no_status_or_date_change(imported_sample) -> None:
    client, _ = imported_sample
    reply_text = "Working on it"
    data = _parse_reply_or_xfail(client, person="Avery Stone", reply_text=reply_text)

    for proposal in data["proposals"]:
        _assert_proposal_shape(proposal, reply_text)
        assert proposal["action"] == "unclear", (
            f"'Working on it' must be unclear, got {proposal['action']!r}"
        )
        assert proposal["promised_date"] is None


def test_parse_reply_unknown_item_creates_flag_and_never_invents_item(imported_sample) -> None:
    client, _ = imported_sample
    reply_text = "We will send the rooftop helipad structural drawings next Friday."
    data = _parse_reply_or_xfail(client, person="Avery Stone", reply_text=reply_text)

    assert find_flags(data["flags"], flag_type="unknown_item"), (
        f"Unknown item mention must produce unknown_item flag, got: {data}"
    )

    known_avery_ids = {"OI-001", "OI-002", "OI-003", "OI-004", "OI-042"}
    for proposal in data["proposals"]:
        assert proposal["item_id"] in known_avery_ids, (
            f"Parser must never invent an item_id: {proposal}"
        )


def test_apply_replies_only_applies_approved_proposals_and_updates_board(imported_sample) -> None:
    client, _ = imported_sample
    # Parse two proposals, then approve and submit ONLY OI-002 (received), leaving OI-001 unapproved.
    reply_text = "Stormwater response Friday. Grading plan was sent yesterday."
    parsed = _parse_reply_or_xfail(client, person="Avery Stone", reply_text=reply_text)

    by_item = {p["item_id"]: p for p in parsed["proposals"]}
    assert "OI-002" in by_item, f"Expected OI-002 proposal from parse: {parsed}"
    approved_oi002 = by_item["OI-002"]

    applied = _apply_proposals_or_xfail(client, [approved_oi002])
    assert "summary" in applied and "items" in applied
    assert_summary_shape(applied["summary"])

    expected_summary = dict(EXPECTED_SAMPLE_SUMMARY)
    expected_summary["reminder_2"] -= 1  # 7 -> 6
    expected_summary["received"] += 1  # 7 -> 8
    expected_summary["archived"] += 1  # 8 -> 9
    assert applied["summary"] == expected_summary

    items_by_id = {
        i["id"]: i for i in client.get("/api/items", params={"include_archived": "true"}).json()["items"]
    }
    # Approved proposal applied
    assert items_by_id["OI-002"]["status"] == "Received"
    assert items_by_id["OI-002"]["stage"] == "received"
    # Unapproved proposal (OI-001) was NOT applied
    assert items_by_id["OI-001"]["status"] == "Open"
    assert items_by_id["OI-001"]["stage"] == "escalate"
    assert items_by_id["OI-001"]["due_date"] == "2026-12-07"

    # OI-002 removed from Avery Stone's actionable items
    people_by_name = {p["name"]: p for p in client.get("/api/people").json()["people"]}
    assert "OI-002" not in people_by_name["Avery Stone"]["item_ids"]
    assert "OI-001" in people_by_name["Avery Stone"]["item_ids"]

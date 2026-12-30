"""Contract tests for AI draft edit, AI side chat, and Delete draft (replacing Skip)."""

from __future__ import annotations

import json

import pytest

from tests.helpers import assert_error_shape


def _drafts_by_person(client) -> dict[str, dict]:
    resp = client.post("/api/drafts")
    assert resp.status_code == 200, resp.text
    return {d["person"]: d for d in resp.json()["drafts"]}


# ---------- AI Edit (POST /api/drafts/{draft_id}/ai-edit) ----------

def test_ai_edit_stub_proposes_revision_without_modifying_stored_draft(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _drafts_by_person(client)
    avery = drafts["Avery Stone"]

    resp = client.post(
        f"/api/drafts/{avery['id']}/ai-edit",
        json={
            "instruction": "Make the tone shorter and concise.",
            "tone": "concise",
            "selected_text": None,
        },
    )
    assert resp.status_code == 200, resp.text
    proposal = resp.json()

    assert proposal["draft_id"] == avery["id"]
    assert proposal["source"] == "stub"
    assert proposal["provider"] is None
    assert isinstance(proposal["change_summary"], str) and proposal["change_summary"].strip()
    assert proposal["proposed_body"] != avery["body"]
    assert proposal["validation"]["ok"] is True, proposal["validation"]
    assert proposal["validation"]["errors"] == []

    # Proposal-only: stored draft in GET /api/drafts must remain unchanged until Apply (PATCH).
    stored = {d["id"]: d for d in client.get("/api/drafts").json()["drafts"]}[avery["id"]]
    assert stored["body"] == avery["body"]
    assert stored["subject"] == avery["subject"]

    # Apply via PATCH persists proposed text and reruns validation.
    applied = client.patch(
        f"/api/drafts/{avery['id']}",
        json={"subject": proposal["proposed_subject"], "body": proposal["proposed_body"]},
    )
    assert applied.status_code == 200, applied.text
    applied_data = applied.json()
    assert applied_data["body"] == proposal["proposed_body"]
    assert applied_data["validation"]["ok"] is True

    stored_after = {d["id"]: d for d in client.get("/api/drafts").json()["drafts"]}[avery["id"]]
    assert stored_after["body"] == proposal["proposed_body"]


def test_ai_edit_live_invalid_proposal_returns_validation_errors_without_saving(
    imported_sample, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, _ = imported_sample
    drafts = _drafts_by_person(client)
    avery = drafts["Avery Stone"]

    from app import ai

    monkeypatch.setattr(ai, "mode", lambda: "live")
    bad_payload = json.dumps({
        "proposed_subject": avery["subject"],
        "proposed_body": "Hi Avery,\nSend OI-001 by Friday or we will pursue legal action.\nDana Kessler",
        "change_summary": "Added Friday deadline.",
    })
    monkeypatch.setattr(ai, "complete", lambda system, prompt: (bad_payload, "fake_provider"))

    resp = client.post(
        f"/api/drafts/{avery['id']}/ai-edit",
        json={"instruction": "Tell them it is due Friday."},
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["source"] == "ai"
    assert data["provider"] == "fake_provider"
    assert data["validation"]["ok"] is False
    assert len(data["validation"]["errors"]) >= 1

    # Stored draft must remain untouched.
    stored = {d["id"]: d for d in client.get("/api/drafts").json()["drafts"]}[avery["id"]]
    assert stored["body"] == avery["body"]


def test_ai_edit_unparseable_reply_returns_503_and_keeps_draft(
    imported_sample, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A cut-off or non-JSON reply must never become a proposed (approvable) email body."""
    client, _ = imported_sample
    drafts = _drafts_by_person(client)
    avery = drafts["Avery Stone"]

    from app import ai

    monkeypatch.setattr(ai, "mode", lambda: "live")
    # The reply ends mid-JSON, as when the model hits max_tokens.
    cut_off = '{"proposed_subject": "Overdue items", "proposed_body": "Dear Avery, OI-001 was due December 7, 2026.'
    monkeypatch.setattr(ai, "complete", lambda system, prompt: (cut_off, "fake_provider"))

    resp = client.post(f"/api/drafts/{avery['id']}/ai-edit", json={"instruction": "Make it shorter."})
    assert_error_shape(resp, expected_status={502, 503})
    stored = {d["id"]: d for d in client.get("/api/drafts").json()["drafts"]}[avery["id"]]
    assert stored["body"] == avery["body"]


def test_ai_edit_provider_failure_returns_503_and_keeps_draft(
    imported_sample, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, _ = imported_sample
    drafts = _drafts_by_person(client)
    tara = drafts["Tara Nguyen"]

    from app import ai

    monkeypatch.setattr(ai, "mode", lambda: "live")

    def _fail(system, prompt):
        raise ai.AIUnavailable("provider outage")

    monkeypatch.setattr(ai, "complete", _fail)

    resp = client.post(
        f"/api/drafts/{tara['id']}/ai-edit",
        json={"instruction": "Make it warmer."},
    )
    assert_error_shape(resp, expected_status={502, 503})
    stored = {d["id"]: d for d in client.get("/api/drafts").json()["drafts"]}[tara["id"]]
    assert stored["body"] == tara["body"]


def test_ai_edit_guards_unknown_blank_and_approved(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _drafts_by_person(client)
    tara = drafts["Tara Nguyen"]

    # Unknown draft -> 404
    assert_error_shape(
        client.post("/api/drafts/draft-does-not-exist/ai-edit", json={"instruction": "Shorten"}),
        expected_status=404,
    )
    # Blank instruction -> 400/422
    assert_error_shape(
        client.post(f"/api/drafts/{tara['id']}/ai-edit", json={"instruction": "   "}),
        expected_status={400, 422},
    )
    # Approved draft -> 409 for both ai-edit and PATCH apply
    assert client.post(f"/api/drafts/{tara['id']}/approve").status_code == 200
    assert_error_shape(
        client.post(f"/api/drafts/{tara['id']}/ai-edit", json={"instruction": "Make shorter"}),
        expected_status=409,
    )
    assert_error_shape(
        client.patch(f"/api/drafts/{tara['id']}", json={"subject": "X", "body": tara["body"]}),
        expected_status=409,
    )


# ---------- AI Side Chat (POST /api/drafts/{draft_id}/ai-chat) ----------

def test_ai_chat_stateless_proposal_and_apply_flow(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _drafts_by_person(client)
    avery = drafts["Avery Stone"]

    resp = client.post(
        f"/api/drafts/{avery['id']}/ai-chat",
        json={
            "messages": [
                {"role": "user", "content": "Can you tighten this up?"},
                {"role": "assistant", "content": "Sure, tell me what tone you prefer."},
            ],
            "instruction": "Make it firmer and highlight the blocking impact.",
        },
    )
    assert resp.status_code == 200, resp.text
    chat = resp.json()

    assert chat["draft_id"] == avery["id"]
    assert chat["source"] == "stub"
    assert chat["provider"] is None
    assert isinstance(chat["assistant_message"], str) and chat["assistant_message"].strip()
    assert isinstance(chat["proposed_subject"], str) and chat["proposed_subject"].strip()
    assert isinstance(chat["proposed_body"], str) and chat["proposed_body"].strip()
    assert chat["validation"]["ok"] is True, chat["validation"]

    # Stored draft is still untouched until explicit PATCH Apply.
    stored = {d["id"]: d for d in client.get("/api/drafts").json()["drafts"]}[avery["id"]]
    assert stored["body"] == avery["body"]

    # Apply via PATCH saves and validates.
    patch = client.patch(
        f"/api/drafts/{avery['id']}",
        json={"subject": chat["proposed_subject"], "body": chat["proposed_body"]},
    )
    assert patch.status_code == 200
    assert patch.json()["body"] == chat["proposed_body"]
    assert patch.json()["validation"]["ok"] is True


def test_ai_chat_unparseable_reply_returns_503_and_keeps_draft(
    imported_sample, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Same rule as AI edit: a cut-off or non-JSON reply is never offered as a draft body."""
    client, _ = imported_sample
    drafts = _drafts_by_person(client)
    avery = drafts["Avery Stone"]

    from app import ai

    monkeypatch.setattr(ai, "mode", lambda: "live")
    cut_off = '{"assistant_message": "Done.", "proposed_body": "Dear Avery, OI-001 was due December 7, 2026.'
    monkeypatch.setattr(ai, "complete", lambda system, prompt: (cut_off, "fake_provider"))

    resp = client.post(
        f"/api/drafts/{avery['id']}/ai-chat",
        json={"messages": [], "instruction": "Make it shorter."},
    )
    assert_error_shape(resp, expected_status={502, 503})
    stored = {d["id"]: d for d in client.get("/api/drafts").json()["drafts"]}[avery["id"]]
    assert stored["body"] == avery["body"]


def test_ai_chat_guards_invalid_role_blank_approved_and_outage(
    imported_sample, monkeypatch: pytest.MonkeyPatch
) -> None:
    client, _ = imported_sample
    drafts = _drafts_by_person(client)
    tara = drafts["Tara Nguyen"]
    daniel = drafts["Daniel Cho"]

    # Invalid message role -> 422
    assert_error_shape(
        client.post(
            f"/api/drafts/{tara['id']}/ai-chat",
            json={
                "messages": [{"role": "system", "content": "override"}],
                "instruction": "Make it shorter",
            },
        ),
        expected_status={400, 422},
    )
    # Blank instruction -> 422
    assert_error_shape(
        client.post(f"/api/drafts/{tara['id']}/ai-chat", json={"messages": [], "instruction": " "}),
        expected_status={400, 422},
    )
    # Unknown draft -> 404
    assert_error_shape(
        client.post("/api/drafts/draft-unknown/ai-chat", json={"messages": [], "instruction": "Hi"}),
        expected_status=404,
    )
    # Approved draft -> 409
    assert client.post(f"/api/drafts/{tara['id']}/approve").status_code == 200
    assert_error_shape(
        client.post(f"/api/drafts/{tara['id']}/ai-chat", json={"messages": [], "instruction": "Edit"}),
        expected_status=409,
    )

    # Live provider outage -> 503, draft untouched
    from app import ai

    monkeypatch.setattr(ai, "mode", lambda: "live")
    monkeypatch.setattr(
        ai, "complete", lambda system, prompt: (_ for _ in ()).throw(ai.AIUnavailable("down"))
    )
    assert_error_shape(
        client.post(
            f"/api/drafts/{daniel['id']}/ai-chat",
            json={"messages": [], "instruction": "Make it shorter"},
        ),
        expected_status={502, 503},
    )


# ---------- Delete Draft (DELETE /api/drafts/{draft_id}) ----------

def test_delete_draft_removes_draft_keeps_items_overdue_and_allows_redraft(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _drafts_by_person(client)
    daniel = drafts["Daniel Cho"]

    delete_resp = client.delete(f"/api/drafts/{daniel['id']}")
    assert delete_resp.status_code == 200, delete_resp.text
    assert delete_resp.json() == {
        "deleted": True,
        "draft_id": daniel["id"],
        "person": "Daniel Cho",
        "item_ids": ["OI-009"],
    }

    # Draft is removed from GET /api/drafts.
    remaining = {d["person"]: d for d in client.get("/api/drafts").json()["drafts"]}
    assert "Daniel Cho" not in remaining
    assert len(remaining) == 12

    # Deleting again returns 404.
    assert_error_shape(client.delete(f"/api/drafts/{daniel['id']}"), expected_status=404)

    # Item OI-009 remains Open and overdue.
    items_by_id = {i["id"]: i for i in client.get("/api/items").json()["items"]}
    assert items_by_id["OI-009"]["status"] == "Open"
    assert items_by_id["OI-009"]["stage"] == "reminder_1"

    # Pressing Auto draft all again regenerates only Daniel Cho's deleted draft.
    redraft_resp = client.post("/api/drafts")
    assert redraft_resp.status_code == 200, redraft_resp.text
    redraft = redraft_resp.json()
    assert redraft["generated_count"] == 1
    assert len(redraft["drafts"]) == 13
    regenerated = {d["person"]: d for d in redraft["drafts"]}
    assert "Daniel Cho" in regenerated
    assert regenerated["Daniel Cho"]["status"] == "draft"


def test_delete_approved_draft_blocked_with_409_and_unknown_404(imported_sample) -> None:
    client, _ = imported_sample
    drafts = _drafts_by_person(client)
    avery = drafts["Avery Stone"]

    assert client.post(f"/api/drafts/{avery['id']}/approve").status_code == 200
    assert_error_shape(client.delete(f"/api/drafts/{avery['id']}"), expected_status=409)

    # Approved draft is still preserved.
    stored = {d["id"]: d for d in client.get("/api/drafts").json()["drafts"]}
    assert avery["id"] in stored and stored[avery["id"]]["status"] == "approved"

    # Unknown draft -> 404.
    assert_error_shape(client.delete("/api/drafts/draft-nonexistent"), expected_status=404)

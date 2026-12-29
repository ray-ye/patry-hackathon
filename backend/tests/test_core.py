"""Core tests against the sample workbook. Run from backend/: python -m pytest -q"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SAMPLE = ROOT / "data" / "project-1-sample-data.xlsx"
sys.path.insert(0, str(ROOT / "backend"))
os.environ["AI_MODE"] = "stub"  # tests never call real AI

from fastapi.testclient import TestClient  # noqa: E402

from app import store  # noqa: E402
from app.models import Item, Settings  # noqa: E402
from app.rules import compute_stage  # noqa: E402
from app.validator import find_dates  # noqa: E402


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DB_PATH", tmp_path / "test.sqlite3")
    import main
    c = TestClient(main.app)
    with SAMPLE.open("rb") as f:
        r = c.post("/api/import", files={"file": ("sample.xlsx", f)})
    assert r.status_code == 200, r.text
    return c


def by_person(drafts):
    return {d["person"]: d for d in drafts}


# ---------- stage boundaries (pure function) ----------

S = Settings(today="2026-12-29", reminder_interval_days=7, reminders_before_escalation=2)


def item(**kw):
    base = dict(id="X", project="P", item="I", owed_by="A", status="Open", due_date="2026-12-01")
    return Item(**{**base, **kw})


@pytest.mark.parametrize("kw,stage", [
    ({"due_date": "2026-12-29"}, "not_overdue"),                       # due today is not overdue
    ({"due_date": "2026-12-28"}, "reminder_1"),
    ({"due_date": None}, "no_due_date"),
    ({"status": "Received"}, "received"),
    ({"status": "Cancelled"}, "cancelled"),
    ({"reminders_sent": 1, "last_reminder": "2026-12-22"}, "reminder_2"),  # exactly 7 days -> chase
    ({"reminders_sent": 1, "last_reminder": "2026-12-23"}, "wait"),        # 6 days -> wait
    ({"reminders_sent": 2, "last_reminder": "2026-12-22"}, "escalate"),
    ({"reminders_sent": 3, "last_reminder": "2026-12-23"}, "wait"),
])
def test_stage_boundaries(kw, stage):
    assert compute_stage(item(**kw), S) == stage


def test_interval_comes_from_settings():
    ten = S.model_copy(update={"reminder_interval_days": 10})
    assert compute_stage(item(reminders_sent=1, last_reminder="2026-12-21"), S) == "reminder_2"
    assert compute_stage(item(reminders_sent=1, last_reminder="2026-12-21"), ten) == "wait"


# ---------- sample counts & grouping ----------

def test_sample_counts(client):
    r = client.get("/api/summary").json()
    assert r["today"] == "2026-12-29"
    assert r["summary"] == {"total": 42, "reminder_1": 9, "reminder_2": 7, "escalate": 4, "wait": 4,
                            "no_due_date": 1, "received": 7, "cancelled": 1, "not_overdue": 9}


def test_overdue_people_and_draft_mix(client):
    items = client.get("/api/items").json()["items"]
    overdue = [i for i in items if i["stage"] in ("reminder_1", "reminder_2", "escalate", "wait")]
    assert len(overdue) == 24
    assert len({i["owed_by"] for i in overdue}) == 17
    drafts = client.post("/api/drafts").json()["drafts"]
    assert len(drafts) == 14
    stages = [d["stage"] for d in drafts]
    assert (stages.count("escalate"), stages.count("reminder_2"), stages.count("reminder_1")) == (4, 6, 4)
    for d in drafts:
        assert d["source"] == "stub"


def test_avery_mixed_stage_escalation(client):
    d = by_person(client.post("/api/drafts").json()["drafts"])["Avery Stone"]
    assert d["stage"] == "escalate"
    assert d["cc"] == ["renee.okafor@corvane.example"]
    assert d["from_name"] == "Dana Kessler"
    assert sorted(d["item_ids"]) == ["OI-001", "OI-002", "OI-003", "OI-004"]
    assert "Reid Calloway" in d["body"] and "Site plan resubmission" in d["body"]
    assert "OI-042" not in d["body"]  # received item
    assert d["validation"]["ok"], d["validation"]
    flags = client.get("/api/flags").json()["flags"]
    assert any(f["person"] == "Avery Stone" and f["type"] == "mixed_requesters" for f in flags)


@pytest.mark.parametrize("name", ["Omar Haddad", "Wesley Tan"])
def test_missing_escalation(client, name):
    d = by_person(client.post("/api/drafts").json()["drafts"])[name]
    assert d["stage"] == "escalate" and d["cc"] == []
    assert d["validation"]["ok"]
    flags = client.get("/api/flags").json()["flags"]
    assert any(f["person"] == name and f["type"] == "missing_escalation" for f in flags)


def test_felix_missing_email_blocks_approval(client):
    flags = client.get("/api/flags").json()["flags"]
    assert {"OI-019": "missing_email", "OI-020": "missing_due_date"}.items() <= \
        {f["item_id"]: f["type"] for f in flags if f["person"] == "Felix Arsenault"}.items()
    d = by_person(client.post("/api/drafts").json()["drafts"])["Felix Arsenault"]
    assert d["to"] is None and d["item_ids"] == ["OI-019"]
    assert not d["validation"]["ok"]
    r = client.post(f"/api/drafts/{d['id']}/approve")
    assert r.status_code == 409 and "recipient" in r.json()["error"]
    d = client.patch(f"/api/drafts/{d['id']}", json={"to": "felix@merrowby.example"}).json()
    assert d["validation"]["ok"], d["validation"]
    assert client.post(f"/api/drafts/{d['id']}/approve").json()["status"] == "approved"


def test_bianca_inconsistent_dates_held_out(client):
    flags = client.get("/api/flags").json()["flags"]
    assert any(f["item_id"] == "OI-032" and f["type"] == "inconsistent_dates" for f in flags)
    d = by_person(client.post("/api/drafts").json()["drafts"])["Bianca Rossi"]
    assert d["item_ids"] == ["OI-031"] and "OI-032" not in d["body"]
    r = client.post("/api/items/OI-032/confirm-dates").json()
    assert sorted(by_person(r["drafts"])["Bianca Rossi"]["item_ids"]) == ["OI-031", "OI-032"]


def test_tara_internal_friendly(client):
    ds = by_person(client.post("/api/drafts").json()["drafts"])
    tara, avery = ds["Tara Nguyen"], ds["Avery Stone"]
    assert tara["stage"] == "reminder_1" and tara["body"].startswith("Hi Tara")
    assert len(tara["body"]) < len(avery["body"])


def test_wait_and_closed_items_never_drafted(client):
    drafted = {i for d in client.post("/api/drafts").json()["drafts"] for i in d["item_ids"]}
    items = client.get("/api/items").json()["items"]
    for i in items:
        if i["stage"] not in ("reminder_1", "reminder_2", "escalate"):
            assert i["id"] not in drafted, i["id"]


# ---------- validator ----------

def test_validator_catches_bad_edit(client):
    d = by_person(client.post("/api/drafts").json()["drafts"])["Avery Stone"]
    bad = d["body"].replace("OI-002", "item") + "\nPlease send by Friday or we will take legal action. Due January 3."
    v = client.patch(f"/api/drafts/{d['id']}", json={"body": bad}).json()["validation"]
    text = " ".join(v["errors"])
    assert not v["ok"]
    assert "missing item OI-002" in text and "legal" in text and "Friday" in text and "January 3" in text
    assert client.post(f"/api/drafts/{d['id']}/approve").status_code == 409


def test_notes_dates_allowed(client):
    d = by_person(client.post("/api/drafts").json()["drafts"])["Avery Stone"]
    v = client.patch(f"/api/drafts/{d['id']}", json={"body": d["body"] + "\nYou promised Dec 11, then Dec 18."}).json()
    assert v["validation"]["ok"], v["validation"]


def test_find_dates_formats():
    found = {(m, d, y) for _, m, d, y in find_dates("2026-12-07, December 7, 2026, Dec 11 and 3 January 2027")}
    assert found == {(12, 7, 2026), (12, 11, None), (1, 3, 2027)}


# ---------- approve / skip / received ----------

def test_approve_and_skip(client):
    ds = by_person(client.post("/api/drafts").json()["drafts"])
    assert client.post(f"/api/drafts/{ds['Avery Stone']['id']}/approve").json()["status"] == "approved"
    assert client.post(f"/api/drafts/{ds['Tara Nguyen']['id']}/skip").json()["status"] == "skipped"
    # Regenerating keeps approved/skipped drafts untouched.
    again = by_person(client.post("/api/drafts").json()["drafts"])
    assert again["Avery Stone"]["status"] == "approved" and again["Tara Nguyen"]["status"] == "skipped"


def test_received_leaves_list_and_regenerates_draft(client):
    client.post("/api/drafts")
    r = client.post("/api/items/OI-002/received").json()
    assert r["item"] == {"id": "OI-002", "status": "Received", "stage": "received"}
    assert r["summary"]["received"] == 8 and r["summary"]["reminder_2"] == 6
    avery = by_person(client.get("/api/drafts").json()["drafts"])["Avery Stone"]
    assert "OI-002" not in avery["item_ids"] and "OI-002" not in avery["body"]
    # Last actionable item received -> draft removed.
    client.post("/api/items/OI-035/received")
    assert "Tara Nguyen" not in by_person(client.get("/api/drafts").json()["drafts"])
    assert client.post("/api/items/OI-035/received").status_code == 409


def test_bad_upload_returns_error_shape(client):
    r = client.post("/api/import", files={"file": ("x.xlsx", b"not excel")})
    assert r.status_code == 400 and "error" in r.json()


# ---------- AI path (fake provider, no network) ----------

def _live(monkeypatch, replies):
    """Pretend a key exists and make ai.complete return canned bodies in order."""
    from app import ai
    monkeypatch.setattr(ai, "mode", lambda: "live")
    calls = iter(replies)

    def fake(system, prompt):
        r = next(calls)
        if isinstance(r, Exception):
            raise r
        return r, "fake"
    monkeypatch.setattr(ai, "complete", fake)


def test_ai_bad_twice_falls_back_to_template(client, monkeypatch):
    from app import ai, drafts, rules, store as st
    _live(monkeypatch, ["Hi Tara, send it by Friday.", "Hi Tara, still need it tomorrow."])
    s = st.get()
    tara = next(p for p in rules.build_people(s) if p.name == "Tara Nguyen")
    d = drafts.generate_for(s, tara)
    assert d.source == "template" and d.validation.ok
    assert len(d.generation_notes) == 3 and "Friday" in d.generation_notes[0]


def test_ai_good_on_retry(client, monkeypatch):
    from app import drafts, rules, store as st
    good = ("Hi Tara,\n\nQuick nudge on OI-035 (Project Dogwood), cost-to-complete for lender draw, "
            "due December 21, 2026. Can you send it over?\n\nThanks,\nReid Calloway")
    _live(monkeypatch, ["Hi Tara, by Friday please.", good])
    s = st.get()
    tara = next(p for p in rules.build_people(s) if p.name == "Tara Nguyen")
    d = drafts.generate_for(s, tara)
    assert d.source == "ai" and d.body == good and d.validation.ok
    assert len(d.generation_notes) == 1


def test_ai_unavailable_uses_template(client, monkeypatch):
    from app import ai, drafts, rules, store as st
    _live(monkeypatch, [ai.AIUnavailable("Gemini HTTP 500; Groq HTTP 429")])
    s = st.get()
    tara = next(p for p in rules.build_people(s) if p.name == "Tara Nguyen")
    d = drafts.generate_for(s, tara)
    assert d.source == "template" and "AI unavailable" in d.generation_notes[0]

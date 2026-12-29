"""Independent test helpers derived strictly from CONTRACT.md, the brief, and sample workbook."""

from __future__ import annotations

import datetime as dt
import importlib
import inspect
import io
import re
from pathlib import Path
from typing import Any, Callable

import openpyxl

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = Path(__file__).resolve().parents[1]
FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"

STAGE_ENUM = {
    "reminder_1",
    "reminder_2",
    "escalate",
    "wait",
    "no_due_date",
    "received",
    "cancelled",
    "not_overdue",
}
ACTIONABLE_STAGES = {"reminder_1", "reminder_2", "escalate"}
DRAFT_STATUS_ENUM = {"draft", "approved", "skipped"}
DRAFT_SOURCE_ENUM = {"ai", "stub", "template"}
DETERMINISTIC_DRAFT_SOURCES = {"stub", "template"}
FLAG_TYPE_ENUM = {
    "missing_email",
    "missing_due_date",
    "missing_escalation",
    "inconsistent_dates",
    "unknown_item",
}
ARCHIVE_REASON_ENUM = {"received", "cancelled", "manual"}
DRAFT_SKIP_REASON_ENUM = {
    "missing_email",
    "wait_stage",
    "no_due_date",
    "already_drafted",
    "already_approved",
    "already_skipped",
}
REPLY_ACTION_ENUM = {"promise", "received", "disputed", "needs_info", "unclear"}
REPLY_CONFIDENCE_ENUM = {"high", "medium", "low"}

EXPECTED_SAMPLE_TODAY = "2026-12-29"
EXPECTED_SAMPLE_ARCHIVED_AT = "2026-12-29T00:00:00Z"
EXPECTED_SAMPLE_SUMMARY = {
    "total": 42,
    "reminder_1": 9,
    "reminder_2": 7,
    "escalate": 4,
    "wait": 4,
    "no_due_date": 1,
    "received": 7,
    "cancelled": 1,
    "not_overdue": 9,
    "archived": 8,
}

ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

REGISTER_HEADERS = [
    "Item ID",
    "Project",
    "Item",
    "Type",
    "Owed by",
    "Organisation",
    "Party type",
    "Email",
    "Requested by",
    "Date requested",
    "Date due",
    "Status",
    "Date received",
    "Reminders sent",
    "Last reminder",
    "Priority",
    "Blocking",
    "Notes",
]

CONTACTS_HEADERS = [
    "Name",
    "Organisation",
    "Party type",
    "Email",
    "Escalation contact",
    "Escalation email",
]

SETTINGS_HEADERS = ["Setting", "Value", "What it means"]

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def resolve_sample_xlsx_path() -> Path:
    """Locate the sample workbook from repo data/ first, then backend test fixtures."""
    candidates = [
        REPO_ROOT / "data" / "project-1-sample-data.xlsx",
        FIXTURES_DIR / "project-1-sample-data.xlsx",
    ]
    for path in candidates:
        if path.is_file():
            return path
    raise FileNotFoundError(
        "Sample workbook not found. Checked: " + ", ".join(str(p) for p in candidates)
    )


def _to_excel_date(value: str | dt.date | None) -> dt.date | None:
    if value is None or value == "":
        return None
    if isinstance(value, dt.datetime):
        return value.date()
    if isinstance(value, dt.date):
        return value
    return dt.date.fromisoformat(value)


def make_register_row(**overrides: Any) -> dict[str, Any]:
    """Create a valid default Register row matching the sample workbook schema."""
    row: dict[str, Any] = {
        "Item ID": "OI-101",
        "Project": "Project Alder",
        "Item": "Stormwater drainage calculation update",
        "Type": "Report",
        "Owed by": "Jordan Vale",
        "Organisation": "Northwind Civil",
        "Party type": "Consultant",
        "Email": "jordan.vale@northwind.example",
        "Requested by": "Dana Kessler",
        "Date requested": "2026-12-01",
        "Date due": "2026-12-20",
        "Status": "Open",
        "Date received": None,
        "Reminders sent": 0,
        "Last reminder": None,
        "Priority": "High",
        "Blocking": "Site plan approval",
        "Notes": None,
    }
    row.update(overrides)
    return row


def make_contact_row(**overrides: Any) -> dict[str, Any]:
    """Create a valid default Contacts row matching the sample workbook schema."""
    row: dict[str, Any] = {
        "Name": "Jordan Vale",
        "Organisation": "Northwind Civil",
        "Party type": "Consultant",
        "Email": "jordan.vale@northwind.example",
        "Escalation contact": "Morgan Reed",
        "Escalation email": "morgan.reed@northwind.example",
    }
    row.update(overrides)
    return row


def build_workbook_bytes(
    register_rows: list[dict[str, Any]],
    contacts_rows: list[dict[str, Any]] | None = None,
    *,
    today: str = EXPECTED_SAMPLE_TODAY,
    days_between_reminders: int = 7,
    reminders_before_escalation: int = 2,
    heads_up_window: int = 3,
) -> bytes:
    """Build an authentic .xlsx workbook in memory matching the sample file layout."""
    wb = openpyxl.Workbook()

    ws_read = wb.active
    ws_read.title = "Read first"
    ws_read.append(["Read this first"])
    ws_read.append([f"Treat today as {today}."])

    ws_reg = wb.create_sheet("Register")
    ws_reg.append(REGISTER_HEADERS)
    date_cols = {"Date requested", "Date due", "Date received", "Last reminder"}
    for row in register_rows:
        values = []
        for header in REGISTER_HEADERS:
            val = row.get(header)
            if header in date_cols:
                val = _to_excel_date(val)
            values.append(val)
        ws_reg.append(values)
        row_idx = ws_reg.max_row
        for col_idx, header in enumerate(REGISTER_HEADERS, start=1):
            cell = ws_reg.cell(row=row_idx, column=col_idx)
            if header in date_cols and cell.value is not None:
                cell.number_format = "YYYY-MM-DD"

    ws_contacts = wb.create_sheet("Contacts")
    ws_contacts.append(CONTACTS_HEADERS)
    if contacts_rows is None:
        seen: set[str] = set()
        contacts_rows = []
        for row in register_rows:
            name = row.get("Owed by")
            if not name or name in seen:
                continue
            seen.add(name)
            email = row.get("Email")
            domain = email.split("@", 1)[1] if email and "@" in email else None
            contacts_rows.append(
                {
                    "Name": name,
                    "Organisation": row.get("Organisation"),
                    "Party type": row.get("Party type"),
                    "Email": email,
                    "Escalation contact": f"Lead for {name}" if domain else None,
                    "Escalation email": f"escalation@{domain}" if domain else None,
                }
            )
    for contact in contacts_rows:
        ws_contacts.append([contact.get(h) for h in CONTACTS_HEADERS])

    ws_settings = wb.create_sheet("Settings")
    ws_settings.append(SETTINGS_HEADERS)
    ws_settings.append(["Today", _to_excel_date(today), "Use this date, so everyone gets the same results."])
    ws_settings.cell(row=2, column=2).number_format = "YYYY-MM-DD"
    ws_settings.append(
        [
            "Days between reminders",
            days_between_reminders,
            "Do not remind someone again until this many days have passed since its last reminder.",
        ]
    )
    ws_settings.append(
        [
            "Reminders before escalation",
            reminders_before_escalation,
            "Once this many reminders have been sent, the next message is an escalation.",
        ]
    )
    ws_settings.append(
        [
            "Heads-up window (days)",
            heads_up_window,
            "Friendly note about open items due within this many days.",
        ]
    )

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def upload_workbook(client: Any, xlsx_bytes: bytes, filename: str = "test.xlsx") -> Any:
    """Upload workbook bytes to POST /api/import."""
    return client.post(
        "/api/import",
        files={"file": (filename, xlsx_bytes, XLSX_MIME)},
    )


def upload_sample_workbook(client: Any) -> dict[str, Any]:
    """Upload the real Project 1 sample workbook and assert HTTP 200."""
    sample_path = resolve_sample_xlsx_path()
    resp = upload_workbook(client, sample_path.read_bytes(), filename=sample_path.name)
    assert resp.status_code == 200, f"POST /api/import failed ({resp.status_code}): {resp.text}"
    return resp.json()


def assert_iso_date(value: Any, *, allow_none: bool = False) -> None:
    if value is None and allow_none:
        return
    assert isinstance(value, str) and ISO_DATE_RE.match(value), (
        f"Expected YYYY-MM-DD date string, got {value!r}"
    )


def assert_error_shape(response: Any, expected_status: int | set[int] | None = None) -> dict[str, Any]:
    """Assert response follows CONTRACT.md error shape: {'error': '...'}."""
    if expected_status is not None:
        allowed = {expected_status} if isinstance(expected_status, int) else expected_status
        assert response.status_code in allowed, (
            f"Expected status in {sorted(allowed)}, got {response.status_code}: {response.text}"
        )
    data = response.json()
    assert isinstance(data, dict), f"Error response must be JSON object, got {data!r}"
    assert "error" in data, f"Error response missing 'error' key: {data!r}"
    assert isinstance(data["error"], str) and data["error"].strip(), (
        f"'error' must be a non-empty string, got {data['error']!r}"
    )
    return data


def assert_summary_shape(summary: dict[str, Any]) -> None:
    expected_keys = set(EXPECTED_SAMPLE_SUMMARY.keys())
    assert expected_keys.issubset(summary.keys()), (
        f"Summary missing keys: {expected_keys - set(summary.keys())}"
    )
    for key in expected_keys:
        assert isinstance(summary[key], int), f"Summary['{key}'] must be int, got {summary[key]!r}"
    stage_keys = STAGE_ENUM
    stage_sum = sum(summary[k] for k in stage_keys)
    assert stage_sum == summary["total"], (
        f"Summary stage counts ({stage_sum}) do not sum to total ({summary['total']}): {summary}"
    )
    assert 0 <= summary["archived"] <= summary["total"]


def assert_flag_shape(flag: Any) -> None:
    assert isinstance(flag, dict), f"Flag must be an object matching CONTRACT.md, got {flag!r}"
    for key in ("item_id", "person", "type", "message"):
        assert key in flag, f"Flag missing required key '{key}': {flag!r}"
    assert flag["type"] in FLAG_TYPE_ENUM, (
        f"Invalid flag type {flag['type']!r}; expected one of {sorted(FLAG_TYPE_ENUM)}"
    )
    assert isinstance(flag["message"], str) and flag["message"].strip(), (
        f"Flag message must be non-empty string: {flag!r}"
    )


def find_flags(
    flags: list[Any],
    *,
    flag_type: str | None = None,
    item_id: str | None = None,
    person: str | None = None,
) -> list[dict[str, Any]]:
    """Filter contract-shaped flags by type, item_id, and/or person."""
    matches: list[dict[str, Any]] = []
    for f in flags:
        assert_flag_shape(f)
        if flag_type is not None and f.get("type") != flag_type:
            continue
        if item_id is not None and f.get("item_id") != item_id:
            continue
        if person is not None and f.get("person") != person:
            continue
        matches.append(f)
    return matches


def assert_draft_shape(draft: dict[str, Any], *, require_deterministic_source: bool = True) -> None:
    required_keys = {
        "id",
        "person",
        "to",
        "cc",
        "from_name",
        "stage",
        "subject",
        "body",
        "item_ids",
        "status",
        "validation",
        "source",
    }
    missing = required_keys - set(draft.keys())
    assert not missing, f"Draft missing required keys {sorted(missing)}: {draft!r}"
    assert isinstance(draft["id"], str) and draft["id"].strip()
    assert isinstance(draft["person"], str) and draft["person"].strip()
    assert isinstance(draft["to"], str) and "@" in draft["to"]
    assert isinstance(draft["cc"], list) and all(isinstance(c, str) for c in draft["cc"])
    assert isinstance(draft["from_name"], str) and draft["from_name"].strip()
    assert draft["stage"] in ACTIONABLE_STAGES, f"Invalid draft stage: {draft['stage']!r}"
    assert isinstance(draft["subject"], str) and draft["subject"].strip()
    assert isinstance(draft["body"], str) and draft["body"].strip()
    assert isinstance(draft["item_ids"], list) and len(draft["item_ids"]) >= 1
    assert draft["status"] in DRAFT_STATUS_ENUM, f"Invalid draft status: {draft['status']!r}"

    validation = draft["validation"]
    assert isinstance(validation, dict), f"validation must be dict, got {validation!r}"
    assert isinstance(validation.get("ok"), bool), f"validation.ok must be bool: {validation!r}"
    assert isinstance(validation.get("errors"), list), f"validation.errors must be list: {validation!r}"
    assert all(isinstance(e, str) for e in validation["errors"])

    assert draft["source"] in DRAFT_SOURCE_ENUM, f"Invalid draft source: {draft['source']!r}"
    if require_deterministic_source:
        assert draft["source"] in DETERMINISTIC_DRAFT_SOURCES, (
            f"Deterministic test expected stub/template source, got {draft['source']!r}"
        )


def contains_date(text: str, iso_date: str) -> bool:
    """Check whether text includes a date in ISO or common human-readable formats."""
    d = dt.date.fromisoformat(iso_date)
    day_no_zero = str(d.day)
    day_zero = f"{d.day:02d}"
    candidates = [
        iso_date,
        f"{d.strftime('%b')} {day_no_zero}",
        f"{d.strftime('%b')} {day_zero}",
        f"{d.strftime('%B')} {day_no_zero}",
        f"{d.strftime('%B')} {day_zero}",
        f"{day_no_zero} {d.strftime('%b')}",
        f"{day_no_zero} {d.strftime('%B')}",
        f"{d.month}/{d.day}/{d.year}",
        f"{d.month:02d}/{d.day:02d}/{d.year}",
    ]
    lower = text.lower()
    return any(c.lower() in lower for c in candidates)


def find_validator_callable() -> Callable[..., Any] | None:
    """Attempt to locate a backend draft validator function for direct CC-tampering checks."""
    module_candidates = [
        "validator",
        "draft_validator",
        "validation",
        "drafts",
        "services.validator",
        "services.draft_validator",
        "services.drafts",
        "app.validator",
        "app.draft_validator",
        "main",
    ]
    fn_names = ("validate_draft", "validate_email_draft", "check_draft", "validate")
    for mod_name in module_candidates:
        try:
            mod = importlib.import_module(mod_name)
        except Exception:
            continue
        for fn_name in fn_names:
            fn = getattr(mod, fn_name, None)
            if callable(fn):
                return fn
    return None


def invoke_validator_best_effort(
    fn: Callable[..., Any],
    draft: dict[str, Any],
    items: list[dict[str, Any]],
    person: dict[str, Any],
    expected_cc: list[str],
) -> dict[str, Any]:
    """Call a discovered validator function using signature inspection without altering assertions."""
    sig = inspect.signature(fn)
    params = list(sig.parameters.values())
    allowed_dates = [dt.date.fromisoformat(EXPECTED_SAMPLE_TODAY)]
    notes_parts: list[str] = []
    for item in items:
        for key in ("date_requested", "due_date", "last_reminder"):
            raw = item.get(key)
            if isinstance(raw, str) and ISO_DATE_RE.match(raw):
                allowed_dates.append(dt.date.fromisoformat(raw))
        if item.get("notes"):
            notes_parts.append(str(item["notes"]))

    kwargs: dict[str, Any] = {}
    for p in params:
        name = p.name.lower()
        if name in {"draft", "email_draft", "draft_data"}:
            kwargs[p.name] = draft
        elif name in {"items", "source_items", "actionable_items"}:
            kwargs[p.name] = items
        elif name == "person":
            kwargs[p.name] = draft["person"] if "body" in sig.parameters else person
        elif name in {"recipient", "group", "person_group"}:
            kwargs[p.name] = person
        elif name in {"expected_cc", "escalation_cc", "expected_cc_emails"}:
            kwargs[p.name] = expected_cc
        elif name == "cc":
            kwargs[p.name] = draft["cc"]
        elif name == "to":
            kwargs[p.name] = draft["to"]
        elif name == "stage":
            kwargs[p.name] = draft["stage"]
        elif name == "subject":
            kwargs[p.name] = draft["subject"]
        elif name == "body":
            kwargs[p.name] = draft["body"]
        elif name == "other_item_ids":
            kwargs[p.name] = []
        elif name == "allowed_dates":
            kwargs[p.name] = allowed_dates
        elif name == "notes_text":
            kwargs[p.name] = " ".join(notes_parts)
    result = fn(**kwargs)
    if isinstance(result, list):
        return {"ok": len(result) == 0, "errors": result}
    if hasattr(result, "model_dump"):
        result = result.model_dump()
    elif hasattr(result, "dict"):
        result = result.dict()
    assert isinstance(result, dict) and "ok" in result and "errors" in result, (
        f"Validator returned unexpected shape: {result!r}"
    )
    return result

"""Read the Register, Contacts and Settings sheets into models. No business rules here."""
from __future__ import annotations

from datetime import date, datetime
from io import BytesIO
from typing import Any, Optional

import openpyxl

from .models import Contact, Item, Settings


class ImportError_(ValueError):
    """Raised with a human-readable message when the workbook is not usable."""


REGISTER_COLUMNS = {
    "item id": "id", "project": "project", "item": "item", "type": "type",
    "owed by": "owed_by", "organisation": "organisation", "party type": "party_type",
    "email": "email", "requested by": "requested_by", "date requested": "date_requested",
    "date due": "due_date", "status": "status", "date received": "date_received",
    "reminders sent": "reminders_sent", "last reminder": "last_reminder",
    "priority": "priority", "blocking": "blocking", "notes": "notes",
}
REQUIRED_REGISTER = [
    "item id", "project", "item", "owed by", "date due", "status",
    "reminders sent", "last reminder",
]

CONTACT_COLUMNS = {
    "name": "name",
    "organisation": "organisation",
    "party type": "party_type",
    "email": "email",
    "escalation contact": "escalation_contact_name",
    "escalation email": "escalation_contact_email",
}

SETTINGS_KEYS = {
    "today": "today",
    "days between reminders": "reminder_interval_days",
    "reminders before escalation": "reminders_before_escalation",
    "heads-up window (days)": "heads_up_days",
}


def _sheet(wb, name: str):
    for ws in wb.worksheets:
        if ws.title.strip().lower() == name.lower():
            return ws
    raise ImportError_(f"Workbook has no '{name}' sheet.")


def _text(v: Any) -> Optional[str]:
    if v is None:
        return None
    s = str(v).strip()
    return s or None


def _date(v: Any) -> Optional[date]:
    if v is None or v == "":
        return None
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    try:
        return date.fromisoformat(str(v).strip()[:10])
    except ValueError:
        return None


def _int(v: Any) -> int:
    if v is None or v == "":
        return 0
    try:
        return int(v)
    except (TypeError, ValueError):
        return 0


def _rows(ws, columns: dict[str, str], required: list[str]) -> list[dict[str, Any]]:
    rows = list(ws.iter_rows(values_only=True))
    if not rows:
        raise ImportError_(f"Sheet '{ws.title}' is empty.")
    header = [(_text(h) or "").lower() for h in rows[0]]
    missing = [c for c in required if c not in header]
    if missing:
        raise ImportError_(f"Sheet '{ws.title}' is missing columns: {', '.join(missing)}.")
    index = {columns[h]: i for i, h in enumerate(header) if h in columns}
    out = []
    for r in rows[1:]:
        if all(c is None for c in r):
            continue
        out.append({field: (r[i] if i < len(r) else None) for field, i in index.items()})
    return out


def parse_workbook(data: bytes) -> tuple[Settings, list[Item], list[Contact]]:
    try:
        wb = openpyxl.load_workbook(BytesIO(data), data_only=True)
    except Exception as exc:  # openpyxl raises several types for bad files
        raise ImportError_("File is not a readable .xlsx workbook.") from exc

    # Settings
    values: dict[str, Any] = {}
    for r in _sheet(wb, "Settings").iter_rows(min_row=2, values_only=True):
        key = (_text(r[0]) or "").lower() if r else ""
        if key in SETTINGS_KEYS:
            values[SETTINGS_KEYS[key]] = r[1] if len(r) > 1 else None
    today = _date(values.get("today"))
    if today is None:
        raise ImportError_("Settings sheet has no valid 'Today' date.")
    for k in ("reminder_interval_days", "reminders_before_escalation"):
        if values.get(k) is None:
            raise ImportError_(f"Settings sheet is missing '{k.replace('_', ' ')}'.")
    settings = Settings(
        today=today,
        reminder_interval_days=_int(values["reminder_interval_days"]),
        reminders_before_escalation=_int(values["reminders_before_escalation"]),
        heads_up_days=_int(values["heads_up_days"]) if values.get("heads_up_days") is not None else None,
    )

    # Contacts
    contacts = []
    for row in _rows(_sheet(wb, "Contacts"), CONTACT_COLUMNS, ["name"]):
        if not _text(row.get("name")):
            continue
        contacts.append(Contact(**{k: _text(v) for k, v in row.items()}))

    # Register
    items = []
    for row in _rows(_sheet(wb, "Register"), REGISTER_COLUMNS, REQUIRED_REGISTER):
        if not _text(row.get("id")):
            continue
        items.append(Item(
            id=_text(row["id"]),
            project=_text(row.get("project")) or "",
            item=_text(row.get("item")) or "",
            type=_text(row.get("type")),
            owed_by=_text(row.get("owed_by")) or "",
            organisation=_text(row.get("organisation")),
            party_type=_text(row.get("party_type")),
            email=_text(row.get("email")),
            requested_by=_text(row.get("requested_by")),
            date_requested=_date(row.get("date_requested")),
            due_date=_date(row.get("due_date")),
            status=_text(row.get("status")) or "Open",
            date_received=_date(row.get("date_received")),
            reminders_sent=_int(row.get("reminders_sent")),
            last_reminder=_date(row.get("last_reminder")),
            priority=_text(row.get("priority")),
            blocking=_text(row.get("blocking")),
            notes=_text(row.get("notes")),
        ))
    if not items:
        raise ImportError_("Register sheet has no items.")
    return settings, items, contacts

"""SQLite persistence for register snapshots and the dedicated contacts table."""
from __future__ import annotations

from datetime import datetime, timezone
import os
from pathlib import Path
import re
import sqlite3
import threading
from typing import Optional

from pydantic import ValidationError

from .models import AppState, Contact

DB_PATH = Path(os.getenv("DB_PATH", Path(__file__).resolve().parent.parent / "chaser.sqlite3"))
lock = threading.RLock()
_state = AppState()

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class ContactValidationError(ValueError):
    """Raised when contact fields fail validation (400/422)."""


class ContactConflictError(ValueError):
    """Raised when a contact violates a uniqueness rule (409)."""


class ContactNotFoundError(LookupError):
    """Raised when a contact_id does not exist (404)."""


def get() -> AppState:
    return _state


def _conn() -> sqlite3.Connection:
    c = sqlite3.connect(DB_PATH)
    c.row_factory = sqlite3.Row
    c.execute(
        "CREATE TABLE IF NOT EXISTS snapshot ("
        "id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL)"
    )
    c.execute(
        "CREATE TABLE IF NOT EXISTS contacts ("
        "id TEXT PRIMARY KEY, "
        "name TEXT NOT NULL, "
        "email TEXT, "
        "organisation TEXT, "
        "party_type TEXT, "
        "escalation_contact_name TEXT, "
        "escalation_contact_email TEXT, "
        "created_at TEXT NOT NULL, "
        "updated_at TEXT NOT NULL, "
        "source TEXT NOT NULL)"
    )
    return c


def _clean_text(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None


def _validate_email(value: Optional[str], field_label: str) -> Optional[str]:
    cleaned = _clean_text(value)
    if cleaned is not None and not _EMAIL_RE.fullmatch(cleaned):
        raise ContactValidationError(f"Invalid {field_label}: '{cleaned}'.")
    return cleaned


def _slug_id(name: str, existing_ids: set[str]) -> str:
    base = "contact-" + (re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "entry")
    if base not in existing_ids:
        return base
    n = 2
    while f"{base}-{n}" in existing_ids:
        n += 1
    return f"{base}-{n}"


def _now_stamp() -> str:
    if _state.settings is not None:
        return f"{_state.settings.today.isoformat()}T00:00:00Z"
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _row_to_contact(row: sqlite3.Row) -> Contact:
    return Contact(
        id=row["id"],
        name=row["name"],
        email=row["email"],
        organisation=row["organisation"],
        party_type=row["party_type"],
        escalation_contact_name=row["escalation_contact_name"],
        escalation_contact_email=row["escalation_contact_email"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        source=row["source"],
    )


def list_contacts() -> list[Contact]:
    with _conn() as c:
        rows = c.execute(
            "SELECT * FROM contacts ORDER BY lower(name) ASC, id ASC"
        ).fetchall()
    return [_row_to_contact(r) for r in rows]


def get_contact(contact_id: str) -> Optional[Contact]:
    with _conn() as c:
        row = c.execute("SELECT * FROM contacts WHERE id = ?", (contact_id,)).fetchone()
    return _row_to_contact(row) if row else None


def _insert_contact_row(c: sqlite3.Connection, contact: Contact) -> None:
    c.execute(
        "INSERT INTO contacts "
        "(id, name, email, organisation, party_type, escalation_contact_name, "
        "escalation_contact_email, created_at, updated_at, source) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            contact.id,
            contact.name,
            contact.email,
            contact.organisation,
            contact.party_type,
            contact.escalation_contact_name,
            contact.escalation_contact_email,
            contact.created_at,
            contact.updated_at,
            contact.source,
        ),
    )


def _update_contact_row(c: sqlite3.Connection, contact: Contact) -> None:
    c.execute(
        "UPDATE contacts SET "
        "name = ?, email = ?, organisation = ?, party_type = ?, "
        "escalation_contact_name = ?, escalation_contact_email = ?, "
        "updated_at = ?, source = ? "
        "WHERE id = ?",
        (
            contact.name,
            contact.email,
            contact.organisation,
            contact.party_type,
            contact.escalation_contact_name,
            contact.escalation_contact_email,
            contact.updated_at,
            contact.source,
            contact.id,
        ),
    )


def _assert_unique_email(
    c: sqlite3.Connection, email: Optional[str], exclude_id: Optional[str] = None
) -> None:
    if not email:
        return
    row = c.execute(
        "SELECT id FROM contacts WHERE lower(email) = lower(?) AND id != ?",
        (email, exclude_id or ""),
    ).fetchone()
    if row is not None:
        raise ContactConflictError(f"A contact with email {email} already exists.")


def create_contact(
    *,
    name: str,
    email: Optional[str] = None,
    organisation: Optional[str] = None,
    party_type: Optional[str] = None,
    escalation_contact_name: Optional[str] = None,
    escalation_contact_email: Optional[str] = None,
    stamp: Optional[str] = None,
) -> Contact:
    clean_name = _clean_text(name)
    if not clean_name:
        raise ContactValidationError("Contact name must be non-empty.")
    clean_email = _validate_email(email, "email")
    clean_esc_email = _validate_email(escalation_contact_email, "escalation_contact_email")
    ts = stamp or _now_stamp()

    with _conn() as c:
        _assert_unique_email(c, clean_email)
        existing_ids = {r["id"] for r in c.execute("SELECT id FROM contacts").fetchall()}
        contact = Contact(
            id=_slug_id(clean_name, existing_ids),
            name=clean_name,
            email=clean_email,
            organisation=_clean_text(organisation),
            party_type=_clean_text(party_type),
            escalation_contact_name=_clean_text(escalation_contact_name),
            escalation_contact_email=clean_esc_email,
            created_at=ts,
            updated_at=ts,
            source="manual",
        )
        _insert_contact_row(c, contact)
    return contact


def update_contact(
    contact_id: str,
    updates: dict[str, Optional[str]],
    *,
    stamp: Optional[str] = None,
) -> tuple[Contact, str]:
    """Patch a contact in SQLite, marking source='manual'. Returns (contact, previous_name)."""
    with _conn() as c:
        row = c.execute("SELECT * FROM contacts WHERE id = ?", (contact_id,)).fetchone()
        if row is None:
            raise ContactNotFoundError(f"Contact {contact_id} not found.")
        current = _row_to_contact(row)
        previous_name = current.name

        if "name" in updates:
            clean_name = _clean_text(updates["name"])
            if not clean_name:
                raise ContactValidationError("Contact name must be non-empty.")
            current.name = clean_name
        if "email" in updates:
            current.email = _validate_email(updates["email"], "email")
            _assert_unique_email(c, current.email, exclude_id=contact_id)
        if "organisation" in updates:
            current.organisation = _clean_text(updates["organisation"])
        if "party_type" in updates:
            current.party_type = _clean_text(updates["party_type"])
        if "escalation_contact_name" in updates:
            current.escalation_contact_name = _clean_text(updates["escalation_contact_name"])
        if "escalation_contact_email" in updates:
            current.escalation_contact_email = _validate_email(
                updates["escalation_contact_email"], "escalation_contact_email"
            )

        current.source = "manual"
        current.updated_at = stamp or _now_stamp()
        _update_contact_row(c, current)
    return current, previous_name


def _norm_key(name: str, organisation: Optional[str]) -> tuple[str, str]:
    return (name.strip().lower(), (organisation or "").strip().lower())


def upsert_excel_contacts(
    incoming: list[Contact],
    *,
    stamp: str,
    replace_contacts: bool = False,
) -> list[Contact]:
    """Persist Excel Contacts into SQLite. Preserves manual contacts unless replace_contacts=True."""
    with _conn() as c:
        if replace_contacts:
            c.execute("DELETE FROM contacts")

        existing = [_row_to_contact(r) for r in c.execute("SELECT * FROM contacts").fetchall()]
        existing_ids = {x.id for x in existing}
        by_email: dict[str, Contact] = {
            x.email.lower(): x for x in existing if x.email
        }
        by_name_org: dict[tuple[str, str], Contact] = {
            _norm_key(x.name, x.organisation): x for x in existing
        }

        for row in incoming:
            clean_name = _clean_text(row.name)
            if not clean_name:
                continue
            clean_email = _clean_text(row.email)
            clean_org = _clean_text(row.organisation)
            clean_party = _clean_text(row.party_type)
            clean_esc_name = _clean_text(row.escalation_contact_name)
            clean_esc_email = _clean_text(row.escalation_contact_email)

            match: Optional[Contact] = None
            if clean_email:
                match = by_email.get(clean_email.lower())
            if match is None:
                match = by_name_org.get(_norm_key(clean_name, clean_org))

            if match is not None:
                if match.source == "manual":
                    # Preserve manually edited/created contacts across Excel re-imports.
                    continue
                if match.email and match.email.lower() in by_email:
                    del by_email[match.email.lower()]
                match.name = clean_name
                match.email = clean_email
                match.organisation = clean_org
                match.party_type = clean_party
                match.escalation_contact_name = clean_esc_name
                match.escalation_contact_email = clean_esc_email
                match.updated_at = stamp
                match.source = "excel"
                _update_contact_row(c, match)
                if match.email:
                    by_email[match.email.lower()] = match
                by_name_org[_norm_key(match.name, match.organisation)] = match
            else:
                new_id = _slug_id(clean_name, existing_ids)
                existing_ids.add(new_id)
                created = Contact(
                    id=new_id,
                    name=clean_name,
                    email=clean_email,
                    organisation=clean_org,
                    party_type=clean_party,
                    escalation_contact_name=clean_esc_name,
                    escalation_contact_email=clean_esc_email,
                    created_at=stamp,
                    updated_at=stamp,
                    source="excel",
                )
                _insert_contact_row(c, created)
                if created.email:
                    by_email[created.email.lower()] = created
                by_name_org[_norm_key(created.name, created.organisation)] = created

    return list_contacts()


def save() -> None:
    with _conn() as c:
        c.execute(
            "INSERT OR REPLACE INTO snapshot (id, json) VALUES (1, ?)",
            (_state.model_dump_json(),),
        )


def load() -> None:
    global _state
    if not DB_PATH.exists():
        return
    with _conn() as c:
        row = c.execute("SELECT json FROM snapshot WHERE id = 1").fetchone()
    if row:
        try:
            _state = AppState.model_validate_json(row[0])
        except ValidationError:
            _state = AppState()
    persisted_contacts = list_contacts()
    if persisted_contacts:
        _state.contacts = persisted_contacts


def replace(state: AppState) -> None:
    global _state
    _state = state
    save()

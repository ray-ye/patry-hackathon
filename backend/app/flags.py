"""Flag resolution engine: validate Human 1 corrections, persist to SQLite, recompute, and audit.

The system never guesses missing/wrong values and never sends email automatically.
"""
from __future__ import annotations

from datetime import date
import re
from typing import Optional

from . import rules, store
from .models import AppState, Contact, Flag, FlagResolutionAudit, FlagResolveRequest, Item

_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class FlagValidationError(ValueError):
    """Raised when a flag resolution payload fails validation (400)."""


class FlagNotFoundError(LookupError):
    """Raised when flag_id does not exist in the loaded register (404)."""


class FlagConflictError(ValueError):
    """Raised when flag_id was already resolved or is stale (409)."""


def _clean_required(value: Optional[str], field: str) -> str:
    if value is None or not isinstance(value, str) or not value.strip():
        raise FlagValidationError(f"Field '{field}' must be a non-empty string.")
    return value.strip()


def _clean_optional(payload: FlagResolveRequest, field: str) -> Optional[str]:
    if field not in payload.model_fields_set:
        return None
    raw = getattr(payload, field)
    if raw is None:
        return None
    if not isinstance(raw, str) or not raw.strip():
        raise FlagValidationError(f"Field '{field}' cannot be empty.")
    return raw.strip()


def _parse_email(value: Optional[str], field: str) -> str:
    cleaned = _clean_required(value, field)
    if not _EMAIL_RE.fullmatch(cleaned):
        raise FlagValidationError(f"Invalid {field}: '{cleaned}'.")
    return cleaned


def _parse_iso_date(value: Optional[str], field: str) -> date:
    cleaned = _clean_required(value, field)
    if not _ISO_DATE_RE.fullmatch(cleaned):
        raise FlagValidationError(f"Invalid {field}: expected YYYY-MM-DD, got '{cleaned}'.")
    try:
        return date.fromisoformat(cleaned)
    except ValueError as exc:
        raise FlagValidationError(f"Invalid {field}: '{cleaned}'.") from exc


def _find_contact_by_name(name: str) -> Optional[Contact]:
    target = name.strip().lower()
    return next((c for c in store.list_contacts() if c.name.strip().lower() == target), None)


def _find_item(state: AppState, item_id: Optional[str]) -> Optional[Item]:
    if not item_id:
        return None
    return next((i for i in state.items if i.id == item_id), None)


def resolve_flag(state: AppState, flag_id: str, payload: FlagResolveRequest) -> dict:
    """Resolve one active resolvable flag, persist changes, recompute state, and record audit."""
    active_flags = rules.all_flags(state)
    flag: Optional[Flag] = next((f for f in active_flags if f.id == flag_id), None)

    if flag is None:
        resolved_ids = {r.flag_id for r in state.flag_resolutions}
        if flag_id in state.known_flag_ids or flag_id in resolved_ids:
            raise FlagConflictError(f"Flag {flag_id} is already resolved or no longer active.")
        raise FlagNotFoundError(f"Flag {flag_id} not found.")

    if not flag.resolvable or not flag.allowed_actions:
        raise FlagValidationError(
            f"Flag {flag_id} ({flag.type}) is informational only and cannot be resolved."
        )

    action = payload.action.strip()
    if action not in flag.allowed_actions:
        allowed = ", ".join(flag.allowed_actions)
        raise FlagValidationError(
            f"Action '{action}' is not allowed for flag type '{flag.type}'. Allowed: {allowed}."
        )

    note = _clean_optional(payload, "note")
    stamp = rules.archived_timestamp(state.settings)

    updated_item: Optional[Item] = None
    updated_contact: Optional[Contact] = None
    old_value: dict[str, object] = {}
    new_value: dict[str, object] = {}

    if action == "set_recipient_email":
        email = _parse_email(payload.email, "email")
        existing = _find_contact_by_name(flag.person)
        item_ctx = _find_item(state, flag.item_id)
        old_value = {"email": existing.email if existing else (item_ctx.email if item_ctx else None)}
        if existing is not None:
            updated_contact, _ = store.update_contact(existing.id, {"email": email}, stamp=stamp)
        else:
            updated_contact = store.create_contact(
                name=flag.person,
                email=email,
                organisation=item_ctx.organisation if item_ctx else None,
                party_type=item_ctx.party_type if item_ctx else None,
                stamp=stamp,
            )
        state.contacts = store.list_contacts()
        rules.recompute(state)
        updated_item = _find_item(state, flag.item_id)
        new_value = {"email": updated_contact.email}

    elif action == "set_escalation_contact":
        esc_email = _parse_email(payload.email, "email")
        esc_name = _clean_optional(payload, "name")
        existing = _find_contact_by_name(flag.person)
        item_ctx = _find_item(state, flag.item_id)
        old_value = {
            "escalation_contact_name": existing.escalation_contact_name if existing else None,
            "escalation_contact_email": existing.escalation_contact_email if existing else None,
        }
        updates: dict[str, Optional[str]] = {"escalation_contact_email": esc_email}
        if esc_name is not None:
            updates["escalation_contact_name"] = esc_name
        if existing is not None:
            updated_contact, _ = store.update_contact(existing.id, updates, stamp=stamp)
        else:
            updated_contact = store.create_contact(
                name=flag.person,
                email=item_ctx.email if item_ctx else None,
                organisation=item_ctx.organisation if item_ctx else None,
                party_type=item_ctx.party_type if item_ctx else None,
                escalation_contact_name=esc_name,
                escalation_contact_email=esc_email,
                stamp=stamp,
            )
        state.contacts = store.list_contacts()
        rules.recompute(state)
        updated_item = _find_item(state, flag.item_id)
        new_value = {
            "escalation_contact_name": updated_contact.escalation_contact_name,
            "escalation_contact_email": updated_contact.escalation_contact_email,
        }

    elif action == "set_due_date":
        item = _find_item(state, flag.item_id)
        if item is None:
            raise FlagNotFoundError(f"Item {flag.item_id} not found for flag {flag_id}.")
        new_due = _parse_iso_date(payload.due_date, "due_date")
        if item.date_requested and new_due < item.date_requested:
            raise FlagValidationError(
                f"Due date {new_due.isoformat()} cannot be before requested date {item.date_requested.isoformat()}."
            )
        old_value = {"due_date": None, "stage": item.stage}
        item.due_date = new_due
        rules.recompute(state)
        updated_item = item
        new_value = {"due_date": new_due.isoformat(), "stage": item.stage}

    elif action == "correct_dates":
        item = _find_item(state, flag.item_id)
        if item is None:
            raise FlagNotFoundError(f"Item {flag.item_id} not found for flag {flag_id}.")
        has_req = "requested_date" in payload.model_fields_set and payload.requested_date is not None
        has_due = "due_date" in payload.model_fields_set and payload.due_date is not None
        if not has_req and not has_due:
            raise FlagValidationError("Provide requested_date and/or due_date to correct dates.")
        new_req = _parse_iso_date(payload.requested_date, "requested_date") if has_req else item.date_requested
        new_due = _parse_iso_date(payload.due_date, "due_date") if has_due else item.due_date
        if new_req and new_due and new_due < new_req:
            raise FlagValidationError(
                f"Due date {new_due.isoformat()} cannot be before requested date {new_req.isoformat()}; "
                "use confirm_dates to keep existing dates."
            )
        old_value = {
            "date_requested": item.date_requested.isoformat() if item.date_requested else None,
            "due_date": item.due_date.isoformat() if item.due_date else None,
        }
        item.date_requested = new_req
        item.due_date = new_due
        if item.id in state.dates_confirmed:
            state.dates_confirmed = [x for x in state.dates_confirmed if x != item.id]
        rules.recompute(state)
        updated_item = item
        new_value = {
            "date_requested": item.date_requested.isoformat() if item.date_requested else None,
            "due_date": item.due_date.isoformat() if item.due_date else None,
        }

    elif action == "confirm_dates":
        item = _find_item(state, flag.item_id)
        if item is None:
            raise FlagNotFoundError(f"Item {flag.item_id} not found for flag {flag_id}.")
        old_value = {
            "dates_confirmed": item.id in state.dates_confirmed,
            "date_requested": item.date_requested.isoformat() if item.date_requested else None,
            "due_date": item.due_date.isoformat() if item.due_date else None,
        }
        if item.id not in state.dates_confirmed:
            state.dates_confirmed.append(item.id)
        rules.recompute(state)
        updated_item = item
        new_value = {
            "dates_confirmed": True,
            "date_requested": item.date_requested.isoformat() if item.date_requested else None,
            "due_date": item.due_date.isoformat() if item.due_date else None,
        }

    # Draft staleness & approved-draft preservation (never silently overwrite approved drafts).
    person_key = flag.person.strip().lower()
    person_drafts = [d for d in state.drafts if d.person.strip().lower() == person_key]
    stale_approved = [d.id for d in person_drafts if d.status == "approved"]
    has_unapproved = any(d.status == "draft" for d in person_drafts)
    now_draft_eligible = any(
        p.name.strip().lower() == person_key and bool(p.email)
        for p in rules.build_people(state)
    )
    drafts_stale = bool(
        stale_approved
        or has_unapproved
        or (flag.type in ("missing_email", "missing_escalation", "missing_due_date", "inconsistent_dates") and now_draft_eligible)
    )
    if len(stale_approved) == 1:
        warning = f"An approved draft for {flag.person} was left untouched and may now be stale."
    elif stale_approved:
        warning = (
            f"{len(stale_approved)} approved drafts for {flag.person} "
            "were left untouched and may now be stale."
        )
    else:
        warning = None

    audit_entry = FlagResolutionAudit(
        id=f"res-{len(state.flag_resolutions) + 1}",
        flag_id=flag.id,
        flag_type=flag.type,
        action=action,
        item_id=flag.item_id,
        person=flag.person,
        old_value=old_value,
        new_value=new_value,
        resolved_at=stamp,
        note=note,
    )
    state.flag_resolutions.append(audit_entry)
    store.save()

    return {
        "resolved": True,
        "flag_id": flag.id,
        "updated_item": updated_item,
        "updated_contact": updated_contact,
        "remaining_flags": rules.all_flags(state),
        "summary": rules.summarize(state),
        "drafts_stale": drafts_stale,
        "stale_approved_draft_ids": stale_approved,
        "warning": warning,
        "audit_entry": audit_entry,
        "message": "Flag resolved.",
    }

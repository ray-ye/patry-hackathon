"""Deterministic rules: stage, overdue days, archive state, sorting, flags, grouping, CC.

No AI in this file. All thresholds come from Settings (the Excel Settings sheet),
so changing "Days between reminders" from 7 to 10 in the workbook changes behaviour everywhere.
"""
from __future__ import annotations

from collections import defaultdict
import re
from typing import Optional

from .models import AppState, Contact, Flag, FlagResolveAction, FlagType, Item, Person, Settings, Stage, Summary

# Higher number = firmer. Only these stages produce an email.
STAGE_RANK: dict[str, int] = {"reminder_1": 1, "reminder_2": 2, "escalate": 3}
ACTIONABLE = set(STAGE_RANK)
OVERDUE = ACTIONABLE | {"wait"}

VALID_SORT_BY = {"archived_at", "due_date", "project", "owed_by", "item", "archive_reason"}
VALID_SORT_DIR = {"asc", "desc"}

FLAG_ALLOWED_ACTIONS: dict[FlagType, list[FlagResolveAction]] = {
    "missing_email": ["set_recipient_email"],
    "missing_escalation": ["set_escalation_contact"],
    "missing_due_date": ["set_due_date"],
    "inconsistent_dates": ["correct_dates", "confirm_dates"],
    "unknown_item": [],
}


def person_slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", name.strip().lower()).strip("-") or "unknown"


def make_flag_id(flag_type: FlagType, *, item_id: Optional[str], person: str) -> str:
    if flag_type == "missing_escalation":
        return f"flag-missing_escalation-{person_slug(person)}"
    if item_id:
        return f"flag-{flag_type}-{item_id.strip().lower()}"
    return f"flag-{flag_type}-{person_slug(person)}"


def make_flag(
    flag_type: FlagType,
    *,
    person: str,
    message: str,
    item_id: Optional[str] = None,
) -> Flag:
    actions = list(FLAG_ALLOWED_ACTIONS.get(flag_type, []))
    return Flag(
        id=make_flag_id(flag_type, item_id=item_id, person=person),
        item_id=item_id,
        person=person,
        type=flag_type,
        message=message,
        resolvable=bool(actions),
        allowed_actions=actions,
    )


def archived_timestamp(s: Settings) -> str:
    """Deterministic ISO-8601 UTC timestamp anchored to Settings today."""
    return f"{s.today.isoformat()}T00:00:00Z"


def compute_stage(item: Item, s: Settings) -> Stage:
    status = item.status.strip().lower()
    if status == "received":
        return "received"
    if status == "cancelled":
        return "cancelled"
    if item.due_date is None:
        return "no_due_date"
    if item.due_date >= s.today:  # due today is not overdue
        return "not_overdue"
    if item.reminders_sent == 0:
        return "reminder_1"
    if item.last_reminder is not None and (s.today - item.last_reminder).days < s.reminder_interval_days:
        return "wait"
    if item.reminders_sent >= s.reminders_before_escalation:
        return "escalate"
    return "reminder_2"


def contact_for(state: AppState, name: str) -> Optional[Contact]:
    target = name.strip().lower()
    return next((c for c in state.contacts if c.name.strip().lower() == target), None)


def email_for(state: AppState, name: str, items: list[Item]) -> Optional[str]:
    """Manual SQLite Contact edits take precedence; otherwise Contacts / Register email. Never guessed."""
    c = contact_for(state, name)
    if c is not None:
        if c.source == "manual":
            return c.email
        if c.email:
            return c.email
    for i in items:
        if i.email:
            return i.email
    return state.email_overrides.get(name)


def _item_flags(state: AppState, item: Item) -> list[Flag]:
    flags: list[Flag] = []
    active = not item.archived and item.stage not in ("received", "cancelled")
    if active and item.stage == "no_due_date":
        flags.append(make_flag(
            "missing_due_date",
            item_id=item.id,
            person=item.owed_by,
            message="Open item has no due date; no reminder sent. Ask someone to add a date.",
        ))
    if (
        active
        and item.due_date
        and item.date_requested
        and item.due_date < item.date_requested
        and item.id not in state.dates_confirmed
    ):
        flags.append(make_flag(
            "inconsistent_dates",
            item_id=item.id,
            person=item.owed_by,
            message=f"Due date {item.due_date} is before requested date {item.date_requested}.",
        ))
    if active and item.stage in ACTIONABLE and not email_for(state, item.owed_by, [item]):
        flags.append(make_flag(
            "missing_email",
            item_id=item.id,
            person=item.owed_by,
            message="No email address; cannot draft reminder.",
        ))
    return flags


def build_people(state: AppState) -> list[Person]:
    """One entry per Recipient with active actionable items, at the highest stage among them."""
    by_person: dict[str, list[Item]] = defaultdict(list)
    for i in state.items:
        if not i.archived and i.stage in ACTIONABLE:
            by_person[i.owed_by].append(i)

    people: list[Person] = []
    for name, items in by_person.items():
        # Highest stage first, then most overdue: the first item decides stage and sender.
        items.sort(key=lambda i: (-STAGE_RANK[i.stage], -(i.days_overdue or 0), i.id))
        lead = items[0]
        stage = lead.stage
        contact = contact_for(state, name)
        flags = [f for i in items for f in i.flags]

        cc, cc_names = [], []
        if stage == "escalate":
            if contact and contact.escalation_contact_email:
                cc = [contact.escalation_contact_email]
                cc_names = [contact.escalation_contact_name or contact.escalation_contact_email]
            else:
                flags.append(make_flag(
                    "missing_escalation",
                    item_id=lead.id,
                    person=name,
                    message=(
                        "Escalation is due but Contacts has no Escalation Contact. "
                        "Draft has no CC; Project Manager should decide who to copy."
                    ),
                ))

        item_ids = [i.id for i in items]
        people.append(Person(
            name=name,
            email=email_for(state, name, items),
            organisation=(contact.organisation if contact and contact.source == "manual" else None)
            or lead.organisation
            or (contact.organisation if contact else None),
            party_type=(contact.party_type if contact and contact.source == "manual" else None)
            or lead.party_type
            or (contact.party_type if contact else None),
            stage=stage,
            cc=cc,
            cc_names=cc_names,
            item_ids=item_ids,
            draft_item_ids=list(item_ids),
            from_name=lead.requested_by,
            flags=flags,
        ))
    people.sort(key=lambda p: (-STAGE_RANK[p.stage], p.name))
    return people


def recompute(state: AppState) -> None:
    """Recompute derived fields (stage, overdue days, archive defaults, contact overrides, flags)."""
    s = state.settings
    if s is None:
        return
    stamp = archived_timestamp(s)
    for i in state.items:
        contact = contact_for(state, i.owed_by)
        if contact is not None and contact.source == "manual":
            i.email = contact.email
            if contact.organisation is not None:
                i.organisation = contact.organisation
            if contact.party_type is not None:
                i.party_type = contact.party_type

        i.stage = compute_stage(i, s)
        if i.stage == "received":
            i.archived = True
            i.archive_reason = i.archive_reason or "received"
            i.archived_at = i.archived_at or stamp
        elif i.stage == "cancelled":
            i.archived = True
            i.archive_reason = i.archive_reason or "cancelled"
            i.archived_at = i.archived_at or stamp
        elif i.archived:
            i.archive_reason = i.archive_reason or "manual"
            i.archived_at = i.archived_at or stamp

        i.days_overdue = (
            (s.today - i.due_date).days
            if (not i.archived and i.stage in OVERDUE and i.due_date)
            else None
        )
    for i in state.items:
        i.flags = _item_flags(state, i)
    seen = set(state.known_flag_ids)
    for f in all_flags(state):
        if f.id and f.id not in seen:
            seen.add(f.id)
            state.known_flag_ids.append(f.id)


def sort_items(items: list[Item], sort_by: str, sort_dir: str) -> list[Item]:
    """Backend-driven deterministic sort: nulls always last, stable id asc tie-breaker."""
    non_null = [i for i in items if getattr(i, sort_by) is not None]
    nulls = [i for i in items if getattr(i, sort_by) is None]

    def _key(item: Item):
        val = getattr(item, sort_by)
        return val.lower() if isinstance(val, str) else val

    non_null.sort(key=lambda i: i.id)
    non_null.sort(key=_key, reverse=(sort_dir == "desc"))
    nulls.sort(key=lambda i: i.id)
    return non_null + nulls


def all_flags(state: AppState) -> list[Flag]:
    flags = [f for i in state.items for f in i.flags]
    for p in build_people(state):
        flags += [f for f in p.flags if f.type == "missing_escalation"]
    return flags


def summarize(state: AppState) -> Summary:
    out = Summary(total=len(state.items))
    for i in state.items:
        setattr(out, i.stage, getattr(out, i.stage) + 1)
        if i.archived:
            out.archived += 1
    return out

"""Checks a draft body against the structured facts. Runs on AI output, templates, and PM edits."""
from __future__ import annotations

import re
from datetime import date
from typing import Optional

MONTHS = {m: i for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july",
     "august", "september", "october", "november", "december"], start=1)}
MONTHS = {k[:3]: v for k, v in MONTHS.items()}  # look up by first three letters
_MON = r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?"

_ISO = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_MON_DAY = re.compile(_MON + r"\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b", re.I)
_DAY_MON = re.compile(r"\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?" + _MON + r"(?:,?\s+(\d{4}))?\b", re.I)
_NUMERIC = re.compile(r"\b\d{1,2}/\d{1,2}(?:/\d{2,4})?\b")

_DEADLINE = re.compile(
    r"\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|tonight|next week|"
    r"end of (?:the )?(?:day|week|month)|eod|cob|within \d+ (?:hours?|days?|weeks?)|"
    r"in the next \d+ (?:hours?|days?))\b", re.I)

_THREAT = re.compile(
    r"\b(legal action|lawsuit|sue|suing|litigation|lawyer|attorney|court|breach of contract|"
    r"penalt(?:y|ies)|liable|liability|damages|consequences|terminate|termination|final warning|"
    r"or else|back-?charge)\b", re.I)

_ITEM_ID = re.compile(r"\bOI-\d{3}\b")


def find_dates(text: str) -> list[tuple[str, int, int, Optional[int]]]:
    """Return (raw, month, day, year-or-None) for every date-like phrase."""
    out = []
    for m in _ISO.finditer(text):
        out.append((m.group(0), int(m.group(2)), int(m.group(3)), int(m.group(1))))
    for m in _MON_DAY.finditer(text):
        out.append((m.group(0), MONTHS[m.group(1).lower()[:3]], int(m.group(2)),
                    int(m.group(3)) if m.group(3) else None))
    for m in _DAY_MON.finditer(text):
        out.append((m.group(0), MONTHS[m.group(2).lower()[:3]], int(m.group(1)), int(m.group(3)) if m.group(3) else None))
    return [d for d in out if 1 <= d[1] <= 12 and 1 <= d[2] <= 31]


def date_in_text(d: date, text: str) -> bool:
    return any(m == d.month and dd == d.day and (y is None or y == d.year) for _, m, dd, y in find_dates(text))


def validate(
    *,
    body: str,
    to: Optional[str],
    cc: list[str],
    person: str,
    stage: str,
    items: list[dict],          # facts for items in this draft
    other_item_ids: list[str],  # this person's items that must NOT appear
    expected_cc: list[str],
    allowed_dates: list[date],
    notes_text: str,
) -> list[str]:
    errors: list[str] = []
    low = body.lower()

    if not to:
        errors.append("No recipient email address. Add one before approving.")
    elif not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", to):
        errors.append(f"Recipient address '{to}' is not a valid email.")

    first = person.split()[0].lower()
    if first not in low:
        errors.append(f"Draft does not address {person} by name.")

    for it in items:
        if it["id"].lower() not in low:
            errors.append(f"Draft is missing item {it['id']}.")
        if it["project"].lower() not in low:
            errors.append(f"Draft is missing project {it['project']} for {it['id']}.")
        if it.get("due_date") and not date_in_text(date.fromisoformat(it["due_date"]), body):
            errors.append(f"Draft is missing the due date for {it['id']}.")
        if stage == "escalate" and it.get("blocking") and it["blocking"].lower() not in low:
            errors.append(f"Escalation draft does not say what {it['id']} is holding up ({it['blocking']}).")

    for found in sorted(set(_ITEM_ID.findall(body))):
        if found not in {it["id"] for it in items}:
            reason = "is not part of this reminder" if found in other_item_ids else "is not in the register for this person"
            errors.append(f"Draft mentions {found}, which {reason}.")

    allowed = {(d.month, d.day, d.year) for d in allowed_dates}
    allowed_md = {(m, d) for m, d, _ in allowed}
    for raw, m, d, y in find_dates(body):
        ok = (m, d, y) in allowed if y else (m, d) in allowed_md
        if not ok:
            errors.append(f"Draft mentions a date that is not in source data: '{raw}'.")
    if _NUMERIC.search(body):
        errors.append("Draft uses a numeric date like 12/07; write dates as 'December 7, 2026'.")

    for m in _DEADLINE.finditer(body):
        if m.group(0).lower() not in notes_text.lower():
            errors.append(f"Draft sets a deadline or day not in source data: '{m.group(0)}'.")
            break

    threat = _THREAT.search(body)
    if threat:
        errors.append(f"Draft contains threatening or legal language: '{threat.group(0)}'.")

    if stage == "escalate" and expected_cc and sorted(cc) != sorted(expected_cc):
        errors.append("Escalation draft is missing CC.")
    extra = set(cc) - set(expected_cc)
    if extra:
        errors.append(f"Draft CC includes an address not from Contacts: {', '.join(sorted(extra))}.")

    return errors

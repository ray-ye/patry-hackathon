"""Pydantic models. Shapes follow CONTRACT.md; fields marked "additive" are extras."""
from __future__ import annotations

from datetime import date
from typing import Literal, Optional

from pydantic import BaseModel, Field

Stage = Literal[
    "reminder_1", "reminder_2", "escalate", "wait",
    "no_due_date", "received", "cancelled", "not_overdue",
]
FlagType = Literal[
    "missing_email", "missing_due_date", "missing_escalation",
    "inconsistent_dates", "unknown_item",
]
DraftStatus = Literal["draft", "approved", "skipped"]
DraftSource = Literal["ai", "stub", "template"]
ArchiveReason = Literal["received", "cancelled", "manual"]
DraftSkipReason = Literal[
    "missing_email",
    "wait_stage",
    "no_due_date",
    "already_drafted",
    "already_approved",
    "already_skipped",
]


class Settings(BaseModel):
    """Read from the Settings sheet. Never hard-code these values elsewhere."""
    today: date
    reminder_interval_days: int        # "Days between reminders"
    reminders_before_escalation: int   # "Reminders before escalation"
    heads_up_days: Optional[int] = None


class Contact(BaseModel):
    name: str
    organisation: Optional[str] = None
    party_type: Optional[str] = None
    email: Optional[str] = None
    escalation_name: Optional[str] = None
    escalation_email: Optional[str] = None


class Flag(BaseModel):
    item_id: Optional[str] = None
    person: str
    type: FlagType
    message: str


class Item(BaseModel):
    id: str
    project: str
    item: str
    type: Optional[str] = None
    owed_by: str
    organisation: Optional[str] = None
    party_type: Optional[str] = None
    email: Optional[str] = None
    requested_by: Optional[str] = None
    date_requested: Optional[date] = None
    due_date: Optional[date] = None
    status: str
    date_received: Optional[date] = None
    reminders_sent: int = 0
    last_reminder: Optional[date] = None
    priority: Optional[str] = None
    blocking: Optional[str] = None
    notes: Optional[str] = None
    # Derived by rules.recompute(); never trusted from input.
    stage: Stage = "not_overdue"
    days_overdue: Optional[int] = None
    archived: bool = False
    archived_at: Optional[str] = None
    archive_reason: Optional[ArchiveReason] = None
    flags: list[Flag] = Field(default_factory=list)


class Summary(BaseModel):
    total: int = 0
    reminder_1: int = 0
    reminder_2: int = 0
    escalate: int = 0
    wait: int = 0
    no_due_date: int = 0
    received: int = 0
    cancelled: int = 0
    not_overdue: int = 0
    archived: int = 0


class Person(BaseModel):
    name: str
    email: Optional[str] = None
    organisation: Optional[str] = None
    party_type: Optional[str] = None
    stage: Stage
    cc: list[str] = Field(default_factory=list)
    item_ids: list[str] = Field(default_factory=list)
    flags: list[Flag] = Field(default_factory=list)
    # additive helpers for drafting
    from_name: Optional[str] = None
    draft_item_ids: list[str] = Field(default_factory=list)
    cc_names: list[str] = Field(default_factory=list)


class SkippedPerson(BaseModel):
    person: str
    reason: DraftSkipReason
    message: str


class Validation(BaseModel):
    ok: bool
    errors: list[str] = Field(default_factory=list)


class Draft(BaseModel):
    id: str
    person: str
    to: Optional[str] = None
    cc: list[str] = Field(default_factory=list)
    from_name: Optional[str] = None
    stage: Stage
    subject: str
    body: str
    item_ids: list[str]
    status: DraftStatus = "draft"
    validation: Validation
    source: DraftSource
    generation_notes: list[str] = Field(default_factory=list)  # additive: why AI output was rejected
    edited: bool = False  # additive
    provider: Optional[str] = None  # additive: active provider name when source == 'ai'


class AppState(BaseModel):
    settings: Optional[Settings] = None
    items: list[Item] = Field(default_factory=list)
    contacts: list[Contact] = Field(default_factory=list)
    drafts: list[Draft] = Field(default_factory=list)
    # Retained for backwards compatibility with optional PM overrides.
    dates_confirmed: list[str] = Field(default_factory=list)
    email_overrides: dict[str, str] = Field(default_factory=dict)

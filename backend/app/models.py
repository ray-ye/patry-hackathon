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
DraftStatus = Literal["draft", "approved", "skipped"]  # skipped is legacy deprecated
DraftSource = Literal["ai", "stub", "template"]
ArchiveReason = Literal["received", "cancelled", "manual"]
ContactSource = Literal["excel", "manual"]
AIChatRole = Literal["user", "assistant"]
ArchiveSortBy = Literal["archived_at", "due_date", "project", "owed_by", "item", "archive_reason"]
SortDir = Literal["asc", "desc"]
DraftSkipReason = Literal[
    "missing_email",
    "wait_stage",
    "no_due_date",
    "already_drafted",
    "already_approved",
    "already_skipped",
]
BatchSkipReason = Literal[
    "missing_email",
    "wait",
    "no_due_date",
    "received",
    "cancelled",
    "archived",
    "not_overdue",
    "unknown_item",
]
BatchDeleteSkipReason = Literal["approved", "unknown_draft"]
FlagResolveAction = Literal[
    "set_recipient_email",
    "set_escalation_contact",
    "set_due_date",
    "correct_dates",
    "confirm_dates",
]


class Settings(BaseModel):
    """Read from the Settings sheet. Never hard-code these values elsewhere."""
    today: date
    reminder_interval_days: int        # "Days between reminders"
    reminders_before_escalation: int   # "Reminders before escalation"
    heads_up_days: Optional[int] = None


class Contact(BaseModel):
    id: str = ""
    name: str
    email: Optional[str] = None
    organisation: Optional[str] = None
    party_type: Optional[str] = None
    escalation_contact_name: Optional[str] = None
    escalation_contact_email: Optional[str] = None
    created_at: str = ""
    updated_at: str = ""
    source: ContactSource = "excel"


class ContactCreate(BaseModel):
    name: str
    email: Optional[str] = None
    organisation: Optional[str] = None
    party_type: Optional[str] = None
    escalation_contact_name: Optional[str] = None
    escalation_contact_email: Optional[str] = None


class ContactUpdate(BaseModel):
    name: Optional[str] = None
    email: Optional[str] = None
    organisation: Optional[str] = None
    party_type: Optional[str] = None
    escalation_contact_name: Optional[str] = None
    escalation_contact_email: Optional[str] = None


class Flag(BaseModel):
    id: str = ""
    item_id: Optional[str] = None
    person: str
    type: FlagType
    message: str
    resolvable: bool = False
    allowed_actions: list[FlagResolveAction] = Field(default_factory=list)


class FlagResolutionAudit(BaseModel):
    id: str
    flag_id: str
    flag_type: FlagType
    action: FlagResolveAction
    item_id: Optional[str] = None
    person: str
    old_value: dict[str, object]
    new_value: dict[str, object]
    resolved_at: str
    note: Optional[str] = None


class FlagResolveRequest(BaseModel):
    action: str
    email: Optional[str] = None
    name: Optional[str] = None
    due_date: Optional[str] = None
    requested_date: Optional[str] = None
    note: Optional[str] = None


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


class BatchDraftRequest(BaseModel):
    item_ids: list[str] = Field(default_factory=list)


class SkippedItem(BaseModel):
    item_id: str
    reason: BatchSkipReason
    message: str


class BatchDeleteDraftsRequest(BaseModel):
    draft_ids: list[str] = Field(default_factory=list)


class SkippedDraft(BaseModel):
    draft_id: str
    reason: BatchDeleteSkipReason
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
    provider: Optional[str] = None  # additive: configured provider name when source == 'ai'


class AIEditRequest(BaseModel):
    instruction: str
    tone: Optional[str] = None
    selected_text: Optional[str] = None


class AIEditResponse(BaseModel):
    draft_id: str
    proposed_subject: str
    proposed_body: str
    change_summary: str
    validation: Validation
    source: DraftSource
    provider: Optional[str] = None


class AIChatMessage(BaseModel):
    role: AIChatRole
    content: str


class AIChatRequest(BaseModel):
    messages: list[AIChatMessage] = Field(default_factory=list)
    instruction: str


class AIChatResponse(BaseModel):
    draft_id: str
    assistant_message: str
    proposed_subject: Optional[str] = None
    proposed_body: Optional[str] = None
    change_summary: str
    validation: Validation
    source: DraftSource
    provider: Optional[str] = None


class AppState(BaseModel):
    settings: Optional[Settings] = None
    items: list[Item] = Field(default_factory=list)
    contacts: list[Contact] = Field(default_factory=list)
    drafts: list[Draft] = Field(default_factory=list)
    # Retained for backwards compatibility with optional overrides and flag resolution history.
    dates_confirmed: list[str] = Field(default_factory=list)
    email_overrides: dict[str, str] = Field(default_factory=dict)
    known_flag_ids: list[str] = Field(default_factory=list)
    flag_resolutions: list[FlagResolutionAudit] = Field(default_factory=list)

# API contract — freeze before coding, change only if Human 1 and Human 2 agree

Base URL: http://localhost:8000
All dates: YYYY-MM-DD
All timestamps: ISO-8601 UTC (YYYY-MM-DDTHH:MM:SSZ)
Stage enum: reminder_1 | reminder_2 | escalate | wait | no_due_date | received | cancelled | not_overdue
Item status enum: Open | Received | Cancelled
Draft status enum: draft | approved (legacy deprecated: skipped)
Draft skip reason enum: missing_email | wait_stage | no_due_date | already_drafted | already_approved | already_skipped (already_skipped legacy only)
Batch draft skip item reason enum: missing_email | wait | no_due_date | received | cancelled | archived | not_overdue | unknown_item
Batch delete skip draft reason enum: approved | unknown_draft
Flag resolve action enum: set_recipient_email | set_escalation_contact | set_due_date | correct_dates | confirm_dates
Archive reason enum: received | cancelled | manual
Contact source enum: excel | manual
AI chat role enum: user | assistant
Archive sort_by enum: archived_at | due_date | project | owed_by | item | archive_reason
Archive sort_dir enum: asc | desc
Error shape: { "error": "what was wrong with the input" }

Mock example: examples/response.json — Frontend Agent builds against this
until Backend Agent endpoints are live. An agent that needs a change outside its
lane stops and asks Human 1 and Human 2; it does not change this file itself.

## Rules

Treat today as Settings date from Excel: 2026-12-29.
Overdue = Status Open and Date due before today.
Reminder 1 = overdue, 0 reminders sent. Friendly.
Reminder 2 = overdue, 1 reminder sent, last reminder >= 7 days ago. Firm, ask delivery date.
Escalate = overdue, >= 2 reminders sent, last reminder >= 7 days ago. Firm, CC Escalation Contact, mention blocking impact.
Wait = overdue, last reminder < 7 days ago. No email.
No due date = open, missing due date. No email, flag.
One email per Recipient: combine actionable items, use highest stage among them.
Internal staff: same rules, shorter/less formal wording.
Every email is draft only. Nothing sends by itself.
Emails must not invent facts, dates, deadlines, Recipients, Escalation Contacts/CCs, items, projects, or blocking impact.
Auto draft all generates at most one draft per actionable Recipient with email (not one per item); repeating it never creates duplicate drafts.
Selected-item batch drafting (`POST /api/drafts/batch`) lets Human 1 select specific overdue items and generates one draft per contact at the highest stage among that contact's selected actionable items (`escalate > reminder_2 > reminder_1`), explicitly mentioning each item's project while leaving `approved` drafts and Auto draft all behavior unchanged.
Batch draft deletion (`POST /api/drafts/batch-delete`) lets Human 1 delete multiple unapproved drafts in one confirmed action with partial success (`approved` and unknown draft IDs are skipped, never deleting approved drafts, and deleted drafts can be regenerated later).
Mark received archives the item (`status = "Received"`, `stage = "received"`, `archived = true`, `archive_reason = "received"`). Imported `Received` and `Cancelled` rows also start archived (`archive_reason = "received"` or `"cancelled"`), with `archived_at` anchored to Settings `today` (`<today>T00:00:00Z`). Archived items are hidden from the overdue board, actionable people, draft generation, and default `GET /api/items` (`include_archived=false`).
Archived `received` (and `manual`) items can be recovered to `Open` via `POST /api/items/{item_id}/recover`; `cancelled` items cannot be recovered.
Items with `inconsistent_dates` remain actionable and included in drafts alongside their flag.
Contacts persist in SQLite (`contacts` table); edits to a Recipient or Escalation Contact immediately recompute flags, people grouping, and unapproved drafts.
Resolvable data-quality flags can be resolved via `POST /api/flags/{flag_id}/resolve` with explicit Human 1 corrections (the system never guesses missing/wrong values). Resolved corrections persist in SQLite, recompute derived state, record an audit entry, leave `approved` drafts untouched (warning if stale), and never send email automatically. Undo of flag resolutions is a non-goal for the hackathon.
AI draft edits and AI side chat return proposals only; nothing is saved until Project Manager applies the proposal, and validator runs on both proposed and applied text.

Expected sample counts:
total 42, reminder_1 9, reminder_2 7, escalate 4, wait 4,
no_due_date 1, received 7, cancelled 1, not_overdue 9, archived 8.

## Non-goals (Hackathon scope)

- No real email sending (drafts and approvals only).
- No user authentication or login.
- No inbox or calendar integration.
- No multi-user permissions or access control.
- No `DELETE /api/contacts/{contact_id}` endpoint (edit/clear fields instead).
- No undo for flag resolutions (edit via Contacts or re-upload the Excel register to reset).

## POST /api/import

Multipart upload: file=.xlsx

Optional query parameters:
- `replace_contacts` (boolean, default `false`):
  - `false` (default): upserts Excel `Contacts` rows into SQLite while preserving manually created or manually edited (`source = "manual"`) contacts.
  - `true`: resets the SQLite `contacts` table from the uploaded workbook (for deterministic demo resets).

Response:
{
  "today": "2026-12-29",
  "summary": {
    "total": 42,
    "reminder_1": 9,
    "reminder_2": 7,
    "escalate": 4,
    "wait": 4,
    "no_due_date": 1,
    "received": 7,
    "cancelled": 1,
    "not_overdue": 9,
    "archived": 8
  },
  "flags": []
}

## GET /api/summary

Response:
{
  "today": "2026-12-29",
  "summary": {
    "total": 42,
    "reminder_1": 9,
    "reminder_2": 7,
    "escalate": 4,
    "wait": 4,
    "no_due_date": 1,
    "received": 7,
    "cancelled": 1,
    "not_overdue": 9,
    "archived": 8
  }
}

## GET /api/items

Query parameters:
- `include_archived` (boolean, default `false`):
  - `GET /api/items` or `GET /api/items?include_archived=false`: returns active (non-archived) items only (`archived == false`).
  - `GET /api/items?include_archived=true`: returns all items including archived items, used by the Archive view.
- `sort_by` (optional enum: `archived_at | due_date | project | owed_by | item | archive_reason`):
  - When `include_archived=true` and `sort_by` is omitted, defaults to `archived_at`.
- `sort_dir` (optional enum: `asc | desc`):
  - When `include_archived=true` and `sort_dir` is omitted, defaults to `desc`.

Sorting rules (backend-driven):
- Stable tie-breaker is always `id asc` (e.g., `OI-010` before `OI-013`).
- `null` values in the sorted column always sort last regardless of `asc` or `desc`.
- Invalid `sort_by` or `sort_dir` returns `400` or `422` with `{ "error": "..." }` (never silent re-ordering).
- Frontend Agent preserves backend-returned item order and does not invent conflicting client-side archive sorting.

Response:
{
  "items": [
    {
      "id": "OI-001",
      "project": "Project Alder",
      "item": "Response to Town engineering comments, 2nd submission (stormwater)",
      "type": "Comment response",
      "owed_by": "Avery Stone",
      "organisation": "Corvane Civil Consulting",
      "party_type": "Consultant",
      "email": "avery.stone@corvane.example",
      "requested_by": "Dana Kessler",
      "date_requested": "2026-11-23",
      "due_date": "2026-12-07",
      "status": "Open",
      "date_received": null,
      "reminders_sent": 2,
      "last_reminder": "2026-12-18",
      "priority": "High",
      "blocking": "Site plan resubmission",
      "notes": "Promised for Dec 11, then Dec 18",
      "stage": "escalate",
      "days_overdue": 22,
      "archived": false,
      "archived_at": null,
      "archive_reason": null,
      "flags": []
    }
  ]
}

Nullable fields: email, due_date, date_received, last_reminder, blocking, notes, archived_at, archive_reason.
days_overdue is null when not overdue, no due date, or archived.
On initial Excel import, `Open` rows start `archived: false`, `archived_at: null`, `archive_reason: null`; imported `Received` and `Cancelled` rows start `archived: true`, `archive_reason: "received"` or `"cancelled"`, `date_received` from Excel if present, and `archived_at` anchored to Settings `today` (`"<today>T00:00:00Z"`). On the sample register, default `GET /api/items` returns 34 active items and `GET /api/items?include_archived=true` returns all 42 items (8 archived).

### Archive view data and UI needs

Frontend Agent builds the Archive view from `GET /api/items?include_archived=true&sort_by=<field>&sort_dir=<dir>` filtered to `archived === true`.
Each archived row displays:
- `id` (item ID)
- `project`
- `item` (description)
- `owed_by` (Recipient)
- `due_date`
- `date_received` and/or `archived_at` (received/archived date)
- `archive_reason` (`received | cancelled | manual`)
- **Recover** action button (enabled for `received` and `manual`; disabled/hidden with explanation for `cancelled`).

Sorting UI notes for Frontend Agent:
- Provide clickable column headers and/or sort dropdown with clear direction indicator (`asc` / `desc`).
- Default UI sort matches backend default (`archived_at desc`).
- Preserve selected `sort_by` and `sort_dir` after Recover actions or search/filter updates.

## GET /api/people

Grouped actionable Recipients only: reminder_1, reminder_2, escalate.
Recipients with missing email still appear, with flag, but no draft is generated.

Response:
{
  "people": [
    {
      "name": "Avery Stone",
      "email": "avery.stone@corvane.example",
      "organisation": "Corvane Civil Consulting",
      "party_type": "Consultant",
      "stage": "escalate",
      "cc": ["renee.okafor@corvane.example"],
      "item_ids": ["OI-001", "OI-002", "OI-003", "OI-004"],
      "flags": []
    }
  ]
}

## Contacts Database (SQLite)

Contacts persist in SQLite (`contacts` table) rather than transient import memory.

Contact object shape:
{
  "id": "contact-avery-stone",
  "name": "Avery Stone",
  "email": "avery.stone@corvane.example",
  "organisation": "Corvane Civil Consulting",
  "party_type": "Consultant",
  "escalation_contact_name": "Renee Okafor",
  "escalation_contact_email": "renee.okafor@corvane.example",
  "created_at": "2026-12-29T00:00:00Z",
  "updated_at": "2026-12-29T00:00:00Z",
  "source": "excel"
}

Nullable fields: `email`, `organisation`, `party_type`, `escalation_contact_name`, `escalation_contact_email`.
`source` enum: `excel | manual`.

Import upsert rules (`POST /api/import`):
- Upsert each Excel `Contacts` row by normalized lowercase `email` when present; otherwise match by normalized `(name, organisation)`.
- Contacts with missing email (e.g., Felix Arsenault) are still stored with `email: null` and keep the `missing_email` flag.
- When `replace_contacts=false` (default), import does not delete or overwrite existing `source: "manual"` contacts; `replace_contacts=true` resets contacts cleanly from the uploaded workbook for demo runs.

### GET /api/contacts

Response (`200`):
{
  "contacts": [
    {
      "id": "contact-avery-stone",
      "name": "Avery Stone",
      "email": "avery.stone@corvane.example",
      "organisation": "Corvane Civil Consulting",
      "party_type": "Consultant",
      "escalation_contact_name": "Renee Okafor",
      "escalation_contact_email": "renee.okafor@corvane.example",
      "created_at": "2026-12-29T00:00:00Z",
      "updated_at": "2026-12-29T00:00:00Z",
      "source": "excel"
    }
  ]
}

Sorted deterministically by `name asc`, `id asc`.

### POST /api/contacts

Create a manual contact (`source: "manual"`).

Request:
{
  "name": "Jordan Vale",
  "email": "jordan.vale@northwind.example",
  "organisation": "Northwind Civil",
  "party_type": "Consultant",
  "escalation_contact_name": "Morgan Reed",
  "escalation_contact_email": "morgan.reed@northwind.example"
}

Response (`201`):
{
  "contact": {
    "id": "contact-jordan-vale",
    "name": "Jordan Vale",
    "email": "jordan.vale@northwind.example",
    "organisation": "Northwind Civil",
    "party_type": "Consultant",
    "escalation_contact_name": "Morgan Reed",
    "escalation_contact_email": "morgan.reed@northwind.example",
    "created_at": "2026-12-29T00:00:00Z",
    "updated_at": "2026-12-29T00:00:00Z",
    "source": "manual"
  }
}

### PATCH /api/contacts/{contact_id}

Update any editable contact fields (`name`, `email`, `organisation`, `party_type`, `escalation_contact_name`, `escalation_contact_email`). Setting a nullable field to `null` or `""` clears it. Marks `source: "manual"` and updates `updated_at`.

Request:
{
  "email": "felix.arsenault@merrowby.example",
  "escalation_contact_name": "Samira Patel",
  "escalation_contact_email": "samira.patel@merrowby.example"
}

Response (`200`):
{
  "contact": {
    "id": "contact-felix-arsenault",
    "name": "Felix Arsenault",
    "email": "felix.arsenault@merrowby.example",
    "organisation": "Merrowby Surveying",
    "party_type": "Consultant",
    "escalation_contact_name": "Samira Patel",
    "escalation_contact_email": "samira.patel@merrowby.example",
    "created_at": "2026-12-29T00:00:00Z",
    "updated_at": "2026-12-29T00:00:00Z",
    "source": "manual"
  },
  "flags": []
}

Side effects when a register is loaded:
- Recomputes `GET /api/people`, flags (`missing_email`, `missing_escalation`), and unapproved drafts immediately:
  - Adding an email to a missing-email Recipient clears `missing_email` and enables `POST /api/drafts` to generate a draft for them.
  - Clearing an email re-adds `missing_email` and removes any unapproved draft for that Recipient.
  - Adding/updating an Escalation Contact email updates `cc` in `GET /api/people`, clears `missing_escalation`, and regenerates/revalidates any unapproved escalation draft (approved drafts stay untouched).
  - Clearing an Escalation Contact email for an `escalate` Recipient re-adds `missing_escalation` and clears `cc` on unapproved drafts.

Contact validation & errors:
- `name` must be non-empty (`400`/`422`).
- `email` and `escalation_contact_email`, when non-null, must match valid email syntax (`400`/`422`).
- Duplicate non-null `email` (case-insensitive) across two different contacts returns `409` `{ "error": "A contact with email <email> already exists." }`.
- Unknown `contact_id` returns `404` `{ "error": "Contact <contact_id> not found." }`.
- `DELETE /api/contacts/{contact_id}` is a non-goal for the hackathon.

Frontend UI notes for Contacts:
- Provide a Contacts table/list showing Recipient email, organisation, party type, Escalation Contact name/email, and `source`.
- Support editing Recipient email and Escalation Contact fields with Save/Cancel controls, inline validation/error messages, and immediate refresh of People, Flags, Drafts, and Summary after Save.

## POST /api/drafts

Powers the **Auto draft all** button on the Overdue page (no separate endpoint required).
Generate one draft per actionable overdue Recipient with email (not one draft per item).
AI writes body from structured facts. Stub/template allowed in dev, source must say which.
Drafts remain `status: "draft"` only. Nothing sends automatically.

Request body: optional / empty (`{}` allowed for backwards compatibility).

Duplicate / idempotency behavior:
- Pressing **Auto draft all** twice must never create duplicate drafts for the same Recipient/item set.
- If a Recipient already has a draft matching their current actionable `item_ids`:
  - Existing `status: "draft"` -> keep existing draft, do not duplicate, record Recipient in `skipped_people` with reason `already_drafted`.
  - Existing `status: "approved"` -> keep existing draft unchanged, record reason `already_approved`.
  - Legacy `status: "skipped"` (if present) -> keep unchanged, record reason `already_skipped`.
- If a Recipient's draft was previously deleted via `DELETE /api/drafts/{draft_id}`, pressing **Auto draft all** again regenerates a new `draft` for them (counted in `generated_count`, not skipped).
- Recipients who cannot be drafted are included in `skipped_people` with reason `missing_email`, `wait_stage`, or `no_due_date`.
- If a Recipient's actionable `item_ids` changed (for example, after an item was archived or recovered) and their draft is still `draft`, update/regenerate that single draft in place rather than creating a second draft.

Response:
{
  "generated_count": 13,
  "skipped_count": 4,
  "skipped_people": [
    {
      "person": "Felix Arsenault",
      "reason": "missing_email",
      "message": "No email address; cannot draft reminder."
    },
    {
      "person": "Priya Nair",
      "reason": "wait_stage",
      "message": "All overdue items are within the reminder wait window."
    }
  ],
  "drafts": [
    {
      "id": "draft-avery-stone",
      "person": "Avery Stone",
      "to": "avery.stone@corvane.example",
      "cc": ["renee.okafor@corvane.example"],
      "from_name": "Dana Kessler",
      "stage": "escalate",
      "subject": "Outstanding items for Project Alder, Project Birch and Project Cedar",
      "body": "...",
      "item_ids": ["OI-001", "OI-002", "OI-003", "OI-004"],
      "status": "draft",
      "validation": { "ok": true, "errors": [] },
      "source": "ai"
    }
  ]
}

Additive response fields (backwards-compatible with callers reading `drafts` only):
- `generated_count`: integer count of drafts newly created or regenerated in this call.
- `skipped_count`: integer equal to `skipped_people.length`.
- `skipped_people`: array of `{ "person": string, "reason": DraftSkipReason, "message": string }`.
- `drafts`: full list of current drafts (at most one per Recipient).

source enum: ai | stub | template

Validation errors examples:
- "Draft is missing item OI-002."
- "Draft mentions a date that is not in source data."
- "Escalation draft is missing CC."
- "Draft contains threatening or legal language."

Frontend UI notes for **Auto draft all** (Overdue page):
- Button label: `Auto draft all`.
- Loading state: disable button while `POST /api/drafts` is in flight to prevent double-submit; show progress label (e.g. "Drafting...").
- Empty / all-skipped state: when `generated_count === 0`, show non-blocking summary of `skipped_count` and skip reasons without clearing existing drafts.
- Error state: show API `{ "error": "..." }` message inline, keep overdue board intact, re-enable button for retry.

## POST /api/drafts/batch

Powers the **Draft selected** button on the Overdue page after Human 1 selects one or more overdue items with checkboxes.
Rules decide stage, contact grouping, and Escalation Contact CC; AI writes the email body only from locked structured facts.
Nothing sends automatically. Drafts start with `status: "draft"` and remain editable, approvable, and deletable.

Request:
{
  "item_ids": ["OI-001", "OI-002", "OI-003"]
}

Request rules:
- `item_ids`: required non-empty array of item ID strings.
- Empty `item_ids` (`[]`) or omitted list returns `400` `{ "error": "Select at least one item to draft." }`.
- Duplicate IDs in `item_ids` are deduplicated (preserving first-seen order) before grouping.

Response (`200`):
{
  "drafts": [
    {
      "id": "draft-avery-stone",
      "person": "Avery Stone",
      "to": "avery.stone@corvane.example",
      "cc": ["renee.okafor@corvane.example"],
      "from_name": "Dana Kessler",
      "stage": "escalate",
      "subject": "Escalation: Outstanding items for Project Alder and Project Birch",
      "body": "...",
      "item_ids": ["OI-001", "OI-002", "OI-003"],
      "status": "draft",
      "validation": { "ok": true, "errors": [] },
      "source": "ai",
      "generation_notes": []
    }
  ],
  "generated_count": 1,
  "skipped_count": 1,
  "skipped_items": [
    {
      "item_id": "OI-020",
      "reason": "no_due_date",
      "message": "Item has no due date."
    }
  ]
}

Response fields:
- `drafts`: array of `Draft` objects created or regenerated by this batch request.
- `generated_count`: integer count of drafts created/regenerated in this request (`drafts.length`).
- `skipped_count`: integer equal to `skipped_items.length`.
- `skipped_items`: array of `{ "item_id": string, "reason": BatchSkipReason, "message": string }`.

Grouping, facts, and validation rules:
- Group selected actionable items by contact identity: prefer normalized lowercase `email` (from Contacts DB / Register); fallback to normalized `(recipient_name, organisation)`.
- Multiple selected items for the same contact across different projects combine into **one** draft.
- Draft `item_ids` contains **exactly** that contact's selected actionable items (unselected items for that contact are excluded).
- Draft tone/stage = highest stage among that contact's selected actionable items: `escalate > reminder_2 > reminder_1`.
- Draft generation facts include for every selected item: `project`, item name (`item`), `item_id` (`id`), `due_date`, `days_overdue`, `priority`, `blocking`, and `notes` if relevant.
- Draft body must mention each item's project explicitly (e.g., `"Project Alder — Response to Town engineering comments, 2nd submission (stormwater) — due 2026-12-07"` or `"- OI-001 (Project Alder): ..."`).
- Validator must verify that **every selected item** (`item_id`) and **every selected item's `project` name** appear in the draft, alongside due dates, escalation blocking impact, CC accuracy, and zero invented dates/deadlines/legal language.
- Escalation CC rules stay identical: if highest selected stage is `escalate` and an Escalation Contact exists, copy them in `cc`; if missing, emit `missing_escalation` flag and leave `cc: []` (never invent CC).

Skipped item rules:
- Missing Recipient email: skip each selected item for that contact with `reason: "missing_email"`; do not create an undeliverable draft.
- Non-actionable selected items are skipped with clear reasons and never included in drafts:
  - `received` (Received items, including archived Received rows)
  - `cancelled` (Cancelled items, including archived Cancelled rows)
  - `archived` (other archived items)
  - `wait` (within reminder wait window)
  - `no_due_date` (open item with missing due date)
  - `not_overdue` (due today or in the future)
- Unknown item IDs: skip with `reason: "unknown_item"` and continue processing valid selected items (partial success; do not fail whole batch).
- If all selected items are skipped, return `200` with `drafts: []`, `generated_count: 0`, and `skipped_items` populated.

Existing draft interaction rules:
- Existing unapproved draft (`status: "draft"`) for the same contact: replace/regenerate it in place using the selected actionable items only.
- Existing `approved` draft for the same contact: leave the `approved` draft completely untouched. If selected items belong to a contact with an `approved` draft (overlapping or otherwise), create a **new** unapproved draft (with a distinct `id`, e.g., `draft-avery-stone-batch-1`) for the selected items and include a `generation_notes` entry noting that an approved draft already exists for this contact.
- Deleted drafts (`DELETE /api/drafts/{draft_id}`) do not block regeneration.
- Existing **Auto draft all** (`POST /api/drafts`) behavior remains unchanged.

Planned backend tests (for Backend Agent after approval):
- Selecting multiple items for the same contact across projects creates one draft.
- Draft facts and validator require each selected item's project name in the draft.
- Highest stage among selected items wins (`escalate > reminder_2 > reminder_1`).
- Missing email contact's selected items are skipped with `missing_email` and no draft is created.
- `wait`, `no_due_date`, `archived`, `received`, `cancelled`, and `not_overdue` items are skipped with explicit reasons.
- Unknown item IDs are skipped with `unknown_item` without failing valid items (partial success).
- Duplicate `item_ids` in the request are deduplicated before grouping.
- Existing unapproved draft for the same contact is replaced using selected items only.
- Existing `approved` draft is left untouched, while a new unapproved draft is created with a `generation_notes` notice.
- Empty `item_ids` returns `400` with `{ "error": "..." }`.

Frontend UI notes for **Draft selected** (Overdue page):
- Add checkboxes per overdue item row/card; allow selection only for actionable stages (`reminder_1`, `reminder_2`, `escalate`) and disable checkboxes for non-actionable items (`wait`, `no_due_date`, `received`, `cancelled`, `archived`, `not_overdue`) with short reason tooltip/helper text.
- Provide `"Select all actionable"`, `"Clear selection"`, selected count (`"3 selected"`), and primary button `"Draft selected"` (disabled when 0 selected or loading).
- Preserve selection when switching between Overdue by project and Overdue by person; prune disappeared items after refresh/archive/mark received.
- On success, display `generated_count` and `skipped_items` summary, clear drafted items from selection, refresh drafts/overdue state, and navigate to Drafts or highlight generated drafts.
- On error, keep selection intact and display backend `{ "error": "..." }` message clearly.

## PATCH /api/drafts/{draft_id}

Request:
{
  "subject": "Updated subject",
  "body": "Updated body"
}

Response: updated draft object, validation rerun.
Also used as the **Apply** step for proposals returned by `POST /api/drafts/{draft_id}/ai-edit` and `POST /api/drafts/{draft_id}/ai-chat`.
Returns `409` if draft status is `approved` (or legacy `skipped`).

## POST /api/drafts/{draft_id}/ai-edit

Project Manager asks AI to revise an existing unapproved draft (`status == "draft"`). Returns a **proposal only** — does not overwrite the stored draft until Project Manager clicks Apply (via `PATCH /api/drafts/{draft_id}`).

Request:
{
  "instruction": "Make the opening shorter and highlight the stormwater impact.",
  "tone": "concise",
  "selected_text": null
}

Fields:
- `instruction`: required non-empty string.
- `tone`: optional string (`friendly | firm | concise | neutral` or free-text hint; nullable).
- `selected_text`: optional snippet from current body to focus revision (nullable).

Response (`200`):
{
  "draft_id": "draft-avery-stone",
  "proposed_subject": "Escalation: Outstanding items for Project Alder, Project Birch and Project Cedar",
  "proposed_body": "...",
  "change_summary": "Tightened the opening sentence while preserving all four items, due dates, and blocking impacts.",
  "validation": { "ok": true, "errors": [] },
  "source": "ai",
  "provider": "configured_provider"
}

Rules:
- Validator runs automatically on `proposed_subject` and `proposed_body` against the draft's locked facts (`to`, `cc`, `item_ids`, projects, due dates, blocking impacts).
- AI must never invent facts, dates, deadlines, Recipients, Escalation Contacts/CCs, items, projects, or blocking impact, and cannot alter `to`, `cc`, `item_ids`, or `stage`.
- If validation fails, return `200` with `validation: { "ok": false, "errors": [...] }` so Project Manager can inspect errors and reject or refine; never auto-apply invalid proposals.
- Apply flow: Frontend Agent calls `PATCH /api/drafts/{draft_id}` with `{ "subject": proposed_subject, "body": proposed_body }`, which saves and reruns validation.
- Reject flow: Frontend Agent discards the proposal locally; stored draft remains untouched.
- Status guard: returns `404` for unknown/deleted `draft_id`; returns `409` for `approved` (or legacy `skipped`) drafts.
- Errors: `400`/`422` for blank/invalid `instruction`; `502`/`503` `{ "error": "AI edit unavailable. Draft unchanged; edit manually or retry." }` when live AI provider fails (in dev `stub` mode with no API key, Backend Agent may return a deterministic validated `source: "stub"` proposal).

Frontend UI notes for AI edit:
- Disable submit while loading (`"Revising..."`), preview proposed subject/body alongside `change_summary` and validation errors (if any), require explicit **Apply** or **Reject**, block Apply when `validation.ok === false`, and surface inline errors without losing draft edits.

## POST /api/drafts/{draft_id}/ai-chat

Stateless conversational revision scoped to a single unapproved draft (`status == "draft"`). Frontend Agent stores chat history per `draft_id` in client memory and sends prior turns + latest instruction on each request.

Request:
{
  "messages": [
    { "role": "user", "content": "Make this shorter." },
    { "role": "assistant", "content": "I shortened the intro while keeping all item details." }
  ],
  "instruction": "Keep the tone firm and mention that the Escalation Contact is copied."
}

Fields:
- `messages`: optional array (default `[]`) of `{ "role": "user" | "assistant", "content": string }`.
- `instruction`: required non-empty latest Project Manager prompt.

Response (`200`):
{
  "draft_id": "draft-avery-stone",
  "assistant_message": "I kept the tone firm and confirmed Renee Okafor is copied while keeping all four items and due dates.",
  "proposed_subject": "Escalation: Outstanding items for Project Alder, Project Birch and Project Cedar",
  "proposed_body": "...",
  "change_summary": "Adjusted tone to firm and confirmed Escalation Contact CC wording.",
  "validation": { "ok": true, "errors": [] },
  "source": "ai",
  "provider": "configured_provider"
}

Rules:
- Scoped strictly to one `draft_id` / Recipient / `item_ids` set. AI cannot modify `to`, `cc`, `item_ids`, or `stage`.
- `proposed_subject` / `proposed_body` may be `null` only if the assistant answered a question without proposing an edit; whenever proposed text is returned, validator runs on it.
- Proposed changes are NEVER saved automatically; Project Manager clicks **Apply** (calling `PATCH /api/drafts/{draft_id}`), which persists and reruns validation.
- Privacy & safety: no real email sending, no API keys or secrets returned in chat messages, sample/made-up data only.
- Errors: `404` unknown/deleted `draft_id`; `409` `approved` (or legacy `skipped`) draft; `400`/`422` blank instruction or invalid message role; `502`/`503` AI provider error without changing the stored draft.

Frontend UI notes for AI side chat:
- Each draft detail panel has an **AI** button opening a collapsible side chat panel for that draft.
- Empty state: show 2-3 quick prompt suggestions (e.g., "Make shorter", "Soften tone", "Highlight blocking impact").
- Loading state: disable send/input while pending and show loading state.
- Error state: render inline error message inside chat with retry; keep history and draft intact.
- Close / switch draft behavior: if an unapplied proposal is open, warn Project Manager before discarding or closing.

## POST /api/drafts/{draft_id}/approve

Response: draft object with status `approved`.
Does not send email. Returns `409` if `validation.ok === false`.

## DELETE /api/drafts/{draft_id}

Replaces the legacy **Skip draft** workflow with **Delete draft**.

Response (`200`):
{
  "deleted": true,
  "draft_id": "draft-daniel-cho",
  "person": "Daniel Cho",
  "item_ids": ["OI-009"]
}

Behavior:
- Removes the draft from the draft list (`GET /api/drafts` no longer returns it).
- Does not send email.
- Underlying items remain overdue and unchanged in `GET /api/items`, `GET /api/people`, and `GET /api/summary`.
- If Project Manager explicitly presses **Auto draft all** (`POST /api/drafts`) again later, the deleted draft may be regenerated as a fresh `draft` (counted in `generated_count`).
- Errors:
  - Unknown or already-deleted `draft_id` -> `404` `{ "error": "Draft <draft_id> not found." }`.
  - Deleting an `approved` draft -> `409` `{ "error": "Cannot delete an approved draft." }`.

Frontend UI notes for Delete draft:
- Rename button from `Skip` to `Delete draft`.
- Always show a confirmation dialog before calling `DELETE /api/drafts/{draft_id}` so Project Manager cannot delete a draft accidentally.
- Disable action while request is pending; show inline error if blocked (e.g., `409`).

## POST /api/drafts/batch-delete

Powers the **Delete selected** button on the Email Drafts page after Human 1 selects one or more unapproved drafts with checkboxes and confirms deletion.
Returns partial success instead of failing the entire request when some selected IDs are `approved` or unknown.

Request:
{
  "draft_ids": ["draft-daniel-cho", "draft-tara-nguyen", "draft-avery-stone"]
}

Request rules:
- `draft_ids`: required non-empty array of draft ID strings.
- Empty `draft_ids` (`[]`) or omitted list returns `400` `{ "error": "Select at least one draft to delete." }`.
- Duplicate IDs in `draft_ids` are deduplicated preserving first-seen order before processing.

Response (`200`):
{
  "deleted_ids": ["draft-daniel-cho", "draft-tara-nguyen"],
  "deleted_count": 2,
  "skipped_count": 1,
  "skipped_drafts": [
    {
      "draft_id": "draft-avery-stone",
      "reason": "approved",
      "message": "Approved drafts cannot be deleted."
    }
  ]
}

Response fields:
- `deleted_ids`: array of draft IDs permanently deleted in this call (preserving request order).
- `deleted_count`: integer equal to `deleted_ids.length`.
- `skipped_count`: integer equal to `skipped_drafts.length`.
- `skipped_drafts`: array of `{ "draft_id": string, "reason": "approved" | "unknown_draft", "message": string }`.

Rules:
- Unapproved drafts (`status: "draft"` or legacy `skipped`) are permanently deleted with the same semantics as `DELETE /api/drafts/{draft_id}` (nothing sends, underlying items remain overdue).
- `approved` drafts are never deleted; they are skipped with `reason: "approved"` and `message: "Approved drafts cannot be deleted."`.
- Unknown or already-deleted draft IDs are skipped with `reason: "unknown_draft"` and do not fail valid deletions.
- If all submitted `draft_ids` are skipped, return `200` with `deleted_ids: []`, `deleted_count: 0`, and `skipped_drafts` populated.
- Deleted drafts do not block regeneration by **Auto draft all** (`POST /api/drafts`) or **Draft selected** (`POST /api/drafts/batch`).
- Existing single `DELETE /api/drafts/{draft_id}` behavior remains unchanged.

Planned backend tests (for Backend Agent after approval):
- Batch delete multiple unapproved drafts.
- Approved draft skipped (`reason: "approved"`), other unapproved drafts deleted.
- Unknown draft ID skipped (`reason: "unknown_draft"`) with partial success.
- Duplicate `draft_ids` deduplicated preserving first-seen order.
- Empty `draft_ids` returns `400` with `{ "error": "..." }`.
- Deleted draft can be regenerated later by Auto draft all or selected-item batch drafting.

Frontend UI notes for **Delete selected** (Email Drafts page):
- Add a checkbox to each draft card/row; disable checkboxes on `approved` drafts with reason `"Approved drafts cannot be deleted."`.
- Provide `"Select all deletable"`, `"Clear selection"`, selected count, and `"Delete selected"` button (disabled at 0 selected or while loading).
- Show confirmation modal before calling `POST /api/drafts/batch-delete`: `"Delete N draft(s)? This cannot be undone."` with **Cancel** and **Delete** buttons.
- On success: remove deleted drafts, clear deleted selections, keep skipped drafts selected, and show deleted/skipped summary with skipped reasons.
- On error: keep selection intact and show backend `{ "error": "..." }` error.
- Keep draft selection state separate from Overdue item selection state.

## POST /api/drafts/{draft_id}/skip (Deprecated — legacy only)

Deprecated in favor of `DELETE /api/drafts/{draft_id}`. Frontend Agent must use **Delete draft** instead. Backend Agent may retain `/skip` only for temporary backwards compatibility with legacy tests; new workflows use `draft | approved` statuses only.

## POST /api/items/{item_id}/received

Triggered when the Project Manager presses **Mark received**. Marks the item received and archives it.

Response:
{
  "item": {
    "id": "OI-002",
    "status": "Received",
    "stage": "received",
    "date_received": "2026-12-29",
    "archived": true,
    "archived_at": "2026-12-29T00:00:00Z",
    "archive_reason": "received"
  },
  "summary": {
    "total": 42,
    "reminder_1": 9,
    "reminder_2": 6,
    "escalate": 4,
    "wait": 4,
    "no_due_date": 1,
    "received": 8,
    "cancelled": 1,
    "not_overdue": 9,
    "archived": 9
  }
}

Side effects:
- Sets `status = "Received"`, `stage = "received"`, `days_overdue = null`, `date_received = <Settings today>`, `archived = true`, `archived_at = "<Settings today>T00:00:00Z"` (anchored to Settings `today`, not real server clock), `archive_reason = "received"`.
- Item immediately disappears from the overdue board, `GET /api/items` (default `include_archived=false`), `GET /api/people`, and future `POST /api/drafts` runs.
- Item appears in `GET /api/items?include_archived=true` for the Archive view.
- Summary counts: `total` remains the full register total (all 8 stage buckets sum to `total`), the item's prior stage bucket decrements by 1 (`OI-002`: `reminder_2` 7 -> 6), `received` increments by 1 (7 -> 8), and additive `archived` increments by 1.
- Draft sync:
  - If the Recipient has no actionable items left, their unapproved draft is removed.
  - If the Recipient still has actionable items, their unapproved draft is regenerated without the archived item and recomputed at the highest remaining stage (clearing Escalation Contact CC if stage drops below `escalate`).
  - Already `approved` (or legacy `skipped`) drafts are left untouched.

## POST /api/items/{item_id}/recover

Triggered when the Project Manager presses **Recover** on an archived entry in the Archive view.

Response (`200`):
{
  "item": {
    "id": "OI-002",
    "status": "Open",
    "stage": "reminder_2",
    "days_overdue": 14,
    "date_received": null,
    "archived": false,
    "archived_at": null,
    "archive_reason": null
  },
  "summary": {
    "total": 42,
    "reminder_1": 9,
    "reminder_2": 7,
    "escalate": 4,
    "wait": 4,
    "no_due_date": 1,
    "received": 7,
    "cancelled": 1,
    "not_overdue": 9,
    "archived": 8
  }
}

Side effects:
- Sets `archived = false`, `archived_at = null`, `archive_reason = null`, `status = "Open"`, and clears `date_received = null`.
- Recomputes `stage`, `days_overdue`, and `flags` from `due_date`, `reminders_sent`, `last_reminder`, and `Settings`.
- Item immediately reappears in default `GET /api/items` (`include_archived=false`), the Overdue board (if stage is overdue/wait), and `GET /api/people` (if stage is actionable).
- Updates `summary` counts (`archived` decrements by 1, `received` decrements by 1, recomputed stage bucket increments by 1; `total` unchanged).
- Drafts are **not** auto-created on recover; Project Manager can press **Auto draft all** (`POST /api/drafts`) to draft or update unapproved drafts (already `approved` drafts stay untouched).

Errors:
- Unknown `item_id` -> `404` `{ "error": "Item OI-999 not found." }`.
- Item is not archived -> `409` `{ "error": "Item OI-001 is not archived." }`.
- Item is `cancelled` (`archive_reason == "cancelled"`) -> `409` `{ "error": "Cancelled item OI-023 cannot be recovered." }`.
- No register loaded -> `409` `{ "error": "No register loaded yet. Upload the Excel file first." }`.

Frontend UI notes for Recover:
- Show a lightweight confirmation dialog or undo-style toast confirmation when recovering an archived item.
- Keep current Archive `sort_by` and `sort_dir` intact and refresh Archive, Overdue, People, and Summary counts.

## Error shapes

All error responses return `{ "error": "human-readable message" }`:
- `400` / `422`:
  - Invalid or unreadable `.xlsx` upload, missing required sheets/columns, malformed JSON body.
  - Empty `item_ids` on `POST /api/drafts/batch` (`400` `{ "error": "Select at least one item to draft." }`).
  - Empty `draft_ids` on `POST /api/drafts/batch-delete` (`400` `{ "error": "Select at least one draft to delete." }`).
  - Invalid flag resolution on `POST /api/flags/{flag_id}/resolve` (`400` `{ "error": "..." }` for invalid email/date, `due_date < requested_date` on `set_due_date`/`correct_dates`, escalation name without email, empty string, unsupported action, or non-resolvable flag).
  - Blank/invalid AI `instruction`, invalid AI chat `role`.
  - Invalid `sort_by` or `sort_dir` on `GET /api/items`.
  - Blank contact `name` or invalid email syntax on `POST /api/contacts` or `PATCH /api/contacts/{contact_id}`.
- `404`:
  - Unknown `item_id` (`POST /api/items/{id}/received`, `POST /api/items/{id}/recover`).
  - Unknown or already-deleted `draft_id` (`PATCH`, `DELETE`, `/approve`, `/ai-edit`, `/ai-chat`, legacy `/skip`).
  - Unknown `contact_id` (`PATCH /api/contacts/{contact_id}`).
  - Unknown `flag_id` (`POST /api/flags/{flag_id}/resolve`).
- `409`:
  - Action called before Excel register is imported (`"No register loaded yet. Upload the Excel file first."`).
  - Archiving an item that is already archived, received, or cancelled (`"Item OI-002 is already archived."`).
  - Recovering an item that is not archived (`"Item OI-001 is not archived."`) or is cancelled (`"Cancelled item OI-023 cannot be recovered."`).
  - Editing, AI-editing, AI-chatting, or deleting an `approved` draft (`"Cannot delete an approved draft."` / `"Cannot AI-edit a draft with status approved."`).
  - Approving a draft whose `validation.ok === false`.
  - Duplicate non-null email on `POST /api/contacts`, `PATCH /api/contacts/{contact_id}`, or `POST /api/flags/{flag_id}/resolve` (`set_recipient_email`).
  - Already-resolved or stale `flag_id` on `POST /api/flags/{flag_id}/resolve` (`"Flag <flag_id> is already resolved or no longer active."`).
  - Duplicate draft conflict only if an explicit conflict prevents updating an existing draft; normal repeated `POST /api/drafts` calls succeed with `200`, `generated_count: 0`, and `skipped_people` populated.
- `502` / `503`:
  - External AI provider error on draft generation (when fallback is unavailable), `POST /api/drafts/{draft_id}/ai-edit`, or `POST /api/drafts/{draft_id}/ai-chat`. Never modifies stored drafts and never crashes import or overdue board reads.

## First-time hints popup (Frontend-only)

No backend endpoint or persistence is required. Frontend Agent stores seen hint events in browser `localStorage`.

Storage key: `chaseboard_seen_hints_v1`
Stored value: JSON array of seen event keys, e.g. `["first_upload", "first_auto_draft_all"]`.

Placement and behavior:
- Non-blocking toast/card pinned bottom-right. Never a modal, never traps focus or blocks controls.
- Shown at most once per event type on the same browser; never repeats after seen/dismissed.
- Only one hint is displayed at a time (a newer unseen hint replaces or queues cleanly without stacking overlays).
- Dismiss behavior: visible close/dismiss button using `dismiss_label` (plus close icon); optional auto-dismiss (e.g. 8-10s, paused on hover/focus).
- Reset for demo/testing: visiting the app with `?reset_hints=1` clears `chaseboard_seen_hints_v1` from `localStorage` on load; an optional "Reset hints" button in settings/header is allowed.

Hint object shape (Frontend):
{
  "id": "hint-first-upload",
  "title": "Register loaded",
  "body": "Overdue items are grouped by project and by person.",
  "event": "first_upload",
  "dismiss_label": "Got it"
}

Hint event enum and required copy intent:
- `first_upload`: register loaded; overdue items are grouped by project and by Recipient.
- `first_auto_draft_all`: drafts generated (one per actionable Recipient); review before approving — nothing sends automatically.
- `first_batch_draft`: selected items for the same contact combine into one draft email at the highest stage; review before approving — nothing sends automatically.
- `first_mark_received`: entry archived and removed from the overdue list.
- `first_approve_draft`: draft approved only; email is not sent.
- `first_delete_draft`: draft deleted; items stay overdue unless marked received/archived and can be re-drafted via Auto draft all. *(Replaces legacy `first_skip_draft`.)*
- `first_batch_delete_drafts`: multiple unapproved drafts deleted in one action; approved drafts are protected and skipped, and items remain overdue until received/archived.
- `first_flag_seen`: missing or inconsistent data is flagged instead of guessed.
- `first_resolve_flag`: resolving a flag saves Human 1's correction, recomputes stages/flags, and updates draft eligibility without sending email.
- `first_ai_edit`: AI proposed a revision from register facts; click Apply to save or Reject to discard.
- `first_ai_chat`: AI side chat is scoped to this draft only; apply proposals explicitly to save.
- `first_contact_edit`: contact saved to the database; flags, recipients, and CCs updated automatically.
- `first_recover_archived`: archived entry recovered to Open; run Auto draft all if you want a new draft.
- `first_reply_parse`: proposed reply updates require Project Manager approval before applying (only active if Reply Inbox exists).

## POST /api/replies/parse

Twist feature. Build after core demo works.

Request:
{
  "person": "Avery Stone",
  "reply_text": "Stormwater response Friday. Grading plan was sent yesterday."
}

Response:
{
  "proposals": [
    {
      "item_id": "OI-001",
      "action": "promise",
      "promised_date": "2027-01-01",
      "evidence": "Stormwater response Friday",
      "confidence": "high"
    },
    {
      "item_id": "OI-002",
      "action": "received",
      "promised_date": null,
      "evidence": "Grading plan was sent yesterday",
      "confidence": "high"
    }
  ],
  "flags": []
}

action enum: promise | received | disputed | needs_info | unclear
confidence enum: high | medium | low
Every proposal must include evidence quoted from reply_text.
Unknown item mentions become flags, not invented items.

## POST /api/replies/apply

Request:
{
  "proposals": [
    {
      "item_id": "OI-002",
      "action": "received",
      "promised_date": null,
      "evidence": "Grading plan was sent yesterday",
      "confidence": "high"
    }
  ]
}

Response:
{
  "summary": {},
  "items": []
}

Only apply proposals Project Manager approved in UI.

## Flags

Flag shape (additive fields `id`, `resolvable`, `allowed_actions` are backwards-compatible):
{
  "id": "flag-missing_email-oi-019",
  "item_id": "OI-019",
  "person": "Felix Arsenault",
  "type": "missing_email",
  "message": "No email address; cannot draft reminder.",
  "resolvable": true,
  "allowed_actions": ["set_recipient_email"]
}

Stable `flag_id` format (URL-safe, deterministic):
- Item-scoped flags (`missing_email`, `missing_due_date`, `inconsistent_dates`): `flag-<type>-<item_id_lower>` (e.g., `flag-missing_email-oi-019`, `flag-missing_due_date-oi-020`, `flag-inconsistent_dates-oi-032`).
- Contact/person-scoped flags (`missing_escalation`): `flag-missing_escalation-<person_slug>` (e.g., `flag-missing_escalation-omar-haddad`, `flag-missing_escalation-wesley-tan`, where `<person_slug>` is lowercase alphanumeric segments joined by `-`).
- Informational `unknown_item` flags (Reply Inbox): `flag-unknown_item-<person_slug>-<index>`.

Flag type enum (active):
`missing_email | missing_due_date | missing_escalation | inconsistent_dates | unknown_item`

Flag resolvability & action matrix:
- `missing_email` (active, `resolvable: true`):
  - Allowed action: `set_recipient_email` — required: `email` (valid email); optional: `note`.
- `missing_escalation` (active, `resolvable: true`):
  - Allowed action: `set_escalation_contact` — required: `email` (valid email; required even if `name` is provided); optional: `name`, `note`.
- `missing_due_date` / `no_due_date` stage (active, `resolvable: true`):
  - Allowed action: `set_due_date` — required: `due_date` (`YYYY-MM-DD`, must not be before `date_requested` when present); optional: `note`.
- `inconsistent_dates` (active, `resolvable: true`):
  - Allowed actions:
    - `correct_dates` — required: at least one of `requested_date` or `due_date` (`YYYY-MM-DD`); resulting `due_date >= requested_date` must hold; optional: `note`.
    - `confirm_dates` — required: `action` only; optional: `note` (e.g., `"Dates verified by Human 1."`). Keeps existing dates and clears the flag.
- `unknown_item` (active only if Reply Inbox exists, `resolvable: false`, `allowed_actions: []`):
  - Informational only in core contract; future/reserved mapping or dismissal with note if Reply Inbox is implemented.
- Reserved / future flag types (not emitted by current contract/code; Frontend Agent must not invent UI behavior):
  - `invalid_email` (future: `set_recipient_email`)
  - `missing_requested_by` (future: `set_requested_by`)
  - `mixed_requesters` (future: `select_sender`)

Required sample flags:
- Felix Arsenault OI-019 `missing_email` (`flag-missing_email-oi-019`)
- Felix Arsenault OI-020 `missing_due_date` (`flag-missing_due_date-oi-020`)
- Omar Haddad `missing_escalation` (`flag-missing_escalation-omar-haddad`)
- Wesley Tan `missing_escalation` (`flag-missing_escalation-wesley-tan`)
- Bianca Rossi OI-032 `inconsistent_dates` (`flag-inconsistent_dates-oi-032`), due date before requested date

## POST /api/flags/{flag_id}/resolve

Allows Human 1 to resolve a resolvable data-quality flag by supplying missing data or correcting/confirming bad data. The system never guesses values and never sends email automatically.

Request examples:

Missing email:
{
  "action": "set_recipient_email",
  "email": "person@example.com"
}

Missing escalation:
{
  "action": "set_escalation_contact",
  "name": "Escalation Contact",
  "email": "escalation@example.com"
}

Missing due date:
{
  "action": "set_due_date",
  "due_date": "2027-01-15"
}

Inconsistent dates (correct):
{
  "action": "correct_dates",
  "requested_date": "2026-12-01",
  "due_date": "2026-12-11"
}

Inconsistent dates (confirm):
{
  "action": "confirm_dates",
  "note": "Dates verified by Human 1."
}

Response (`200`):
{
  "resolved": true,
  "flag_id": "flag-missing_email-oi-019",
  "updated_item": { "...Item or null..." },
  "updated_contact": { "...Contact or null..." },
  "remaining_flags": [ /* Flag[] */ ],
  "summary": { /* Summary */ },
  "drafts_stale": true,
  "stale_approved_draft_ids": [],
  "warning": null,
  "audit_entry": {
    "id": "res-1",
    "flag_id": "flag-missing_email-oi-019",
    "flag_type": "missing_email",
    "action": "set_recipient_email",
    "item_id": "OI-019",
    "person": "Felix Arsenault",
    "old_value": { "email": null },
    "new_value": { "email": "person@example.com" },
    "resolved_at": "2026-12-29T00:00:00Z",
    "note": null
  },
  "message": "Flag resolved."
}

Validation rules:
- `action` must be in the flag's `allowed_actions` (`400` otherwise).
- No empty or whitespace-only strings on required fields or any provided optional field (`400`).
- `email` (recipient or escalation) must match valid email syntax (`^[^@\s]+@[^@\s]+\.[^@\s]+$`); duplicate recipient email belonging to another contact returns `409`.
- `set_escalation_contact`: `email` is always required (including when `name` is provided).
- `set_due_date` and `correct_dates`: valid `YYYY-MM-DD` date format; resulting `due_date` must not be before `requested_date` (when `requested_date` is present) — only `confirm_dates` allows keeping `due_date < requested_date`.
- Resolving a non-resolvable flag (`resolvable: false`) returns `400`.

Error codes:
- `400` `{ "error": "..." }`: invalid correction, invalid email/date, `due_date < requested_date`, empty string, invalid action for flag type, or non-resolvable flag.
- `404` `{ "error": "..." }`: unknown `flag_id` (not an active or previously resolved flag for the loaded register).
- `409` `{ "error": "..." }`: flag already resolved or stale (no longer active), duplicate recipient email, or no register loaded.

Persistence & re-import behavior:
- Contact resolutions (`set_recipient_email`, `set_escalation_contact`) save to the SQLite `contacts` table with `source: "manual"` and survive refresh/restart.
- Item resolutions (`set_due_date`, `correct_dates`, `confirm_dates`) and resolution `audit_entry` records persist in SQLite state and survive refresh/restart.
- Re-importing Excel with `replace_contacts=false` (default) preserves `source: "manual"` contact resolutions while reloading register items from Excel; `replace_contacts=true` resets both contacts and items cleanly from the uploaded workbook.

Recompute & draft behavior:
- Immediately recomputes item `stage`, `days_overdue`, `people` grouping, escalation `cc`, `summary`, `remaining_flags`, and draft eligibility.
- **Unapproved drafts**: flag resolution does **not** automatically trigger AI calls or send email; if an affected Recipient has an existing unapproved draft or newly changed draft eligibility/CC/stage/dates, returns `drafts_stale: true` so Human 1 can regenerate via **Auto draft all** (`POST /api/drafts`) or **Draft selected** (`POST /api/drafts/batch`).
- **Approved drafts**: left completely untouched; if an affected Recipient has an `approved` draft, returns `drafts_stale: true`, lists its ID in `stale_approved_draft_ids`, and sets `warning` explaining the approved draft was not modified and may be stale.
- Resolving `missing_email` makes the Recipient's actionable items eligible for **Draft selected** and **Auto draft all**.
- Resolving `missing_escalation` updates `cc` in `GET /api/people` and applies to future/regenerated escalation drafts.
- Resolving `missing_due_date` moves the item out of `no_due_date` into `reminder_1`, `reminder_2`, `escalate`, `wait`, or `not_overdue` per Settings.
- Resolving `inconsistent_dates` (`correct_dates` or `confirm_dates`) removes the flag and keeps/makes the item draftable if actionable.

Audit trail & undo:
- Each resolution persists an `audit_entry` recording `flag_id`, `flag_type`, `action`, `item_id`, `person`, `old_value`, `new_value`, `resolved_at` (anchored to Settings `today` `"<today>T00:00:00Z"`), and optional `note`. Never stores secrets or API keys.
- Undo of resolutions is a **non-goal** for the hackathon.

Compatibility with existing endpoints:
- Existing `PATCH /api/contacts/{contact_id}`, `POST /api/items/{item_id}/confirm-dates`, `POST /api/drafts`, `POST /api/drafts/batch`, and `POST /api/drafts/batch-delete` stay fully compatible and share the same SQLite state; if a flag is resolved via `PATCH /api/contacts/{contact_id}` or `/confirm-dates`, a subsequent `POST /api/flags/{flag_id}/resolve` returns `409` (already resolved/stale).

Planned backend tests (for Backend Agent after approval):
- Resolve `missing_email` removes flag, persists manual contact, and enables drafting (`POST /api/drafts` and `POST /api/drafts/batch`).
- Resolve `missing_escalation` removes flag, persists Escalation Contact, and adds CC to regenerated escalation draft.
- Resolve `missing_due_date` (`OI-020`) removes flag and recomputes stage (`reminder_1` / `not_overdue` based on date vs Settings `today`).
- Correct `inconsistent_dates` (`OI-032`) updates dates, removes flag, and recomputes stage/days_overdue.
- Confirm `inconsistent_dates` (`OI-032`) removes flag without changing dates and records audit note.
- Invalid email, invalid date, `due_date < requested_date`, escalation name without email, or empty string returns `400` and leaves flag unchanged.
- Unknown `flag_id` returns `404`.
- Already-resolved or stale `flag_id` returns `409`.
- Approved draft is left untouched while response returns `drafts_stale: true`, `stale_approved_draft_ids`, and `warning`.
- Re-import with `replace_contacts=false` preserves resolved manual contacts while `replace_contacts=true` resets cleanly.

## Tricky cases

- Avery Stone mixed stages -> one escalate draft, CC Renee Okafor (Escalation Contact).
- Omar Haddad escalate + reminder_1 -> one escalate draft, CC empty, `missing_escalation` flag.
- Wesley Tan escalate -> one escalate draft, CC empty, `missing_escalation` flag.
- Bianca Rossi OI-032 `inconsistent_dates` -> flagged and remains actionable/included in Bianca's draft alongside OI-031.
- Felix Arsenault missing email -> Recipient appears with flag, no draft; listed in `skipped_people` with reason `missing_email` on `POST /api/drafts`.
- Tara Nguyen internal reminder_1 -> friendly/shorter draft.
- Wait items never appear in drafts; wait-only Recipients (Priya Nair, Ingrid Solberg, Owen Fitzgerald) appear in `skipped_people` with reason `wait_stage`.
- Received/cancelled/not_overdue items never appear in drafts.
- Auto draft all pressed twice -> second `POST /api/drafts` returns `200` with `generated_count: 0`, zero duplicate drafts, and existing Recipients listed in `skipped_people` (`already_drafted` or `already_approved`).
- Selected-item batch draft (`POST /api/drafts/batch`) for Avery Stone selecting `OI-001` (Project Alder, escalate) + `OI-003` (Project Birch, reminder_1) -> creates one `escalate` draft with `item_ids: ["OI-001", "OI-003"]`, CC Renee Okafor, mentioning both Project Alder and Project Birch, excluding unselected `OI-002`/`OI-004`.
- Selected-item batch draft for Avery Stone selecting only `OI-003` + `OI-004` -> creates one `reminder_1` draft with empty CC (highest selected stage wins, not unselected `OI-001`).
- Selected-item batch draft with mixed valid/invalid IDs (`["OI-001", "OI-001", "OI-006", "OI-019", "OI-020", "OI-999"]`) -> dedupes `OI-001`, creates one draft for Avery Stone (`generated_count: 1`), and skips `OI-006` (`wait`), `OI-019` (`missing_email`), `OI-020` (`no_due_date`), `OI-999` (`unknown_item`) with `skipped_count: 4`.
- Selected-item batch draft overlapping an existing `approved` draft -> leaves the `approved` draft untouched and creates a new unapproved draft for the selected items with a `generation_notes` note explaining an approved draft already exists.
- Selected-item batch draft with empty `item_ids: []` -> returns `400` `{ "error": "..." }`.
- Batch delete drafts (`POST /api/drafts/batch-delete`) with `["draft-daniel-cho", "draft-daniel-cho", "draft-avery-stone", "draft-missing"]` where Avery is `approved` -> dedupes Daniel Cho, deletes Daniel Cho (`deleted_count: 1`), skips Avery (`reason: "approved"`) and `draft-missing` (`reason: "unknown_draft"`, `skipped_count: 2`); subsequent `POST /api/drafts` or `POST /api/drafts/batch` can regenerate Daniel Cho's draft; empty `draft_ids: []` returns `400` `{ "error": "..." }`.
- Resolve flags (`POST /api/flags/{flag_id}/resolve`):
  - Resolving `flag-missing_email-oi-019` (Felix Arsenault) with a valid email clears `missing_email`, persists manual contact in SQLite, returns `drafts_stale: true`, and makes `OI-019` draftable via **Draft selected** and **Auto draft all**.
  - Resolving `flag-missing_escalation-omar-haddad` with Escalation Contact name + email clears `missing_escalation` and adds CC when Omar's escalation draft is regenerated; if Omar's draft is already `approved`, leaves it untouched and returns `stale_approved_draft_ids` + `warning`.
  - Resolving `flag-missing_due_date-oi-020` with `"2026-12-20"` moves `OI-020` from `no_due_date` to `reminder_1` (or `"2027-01-15"` -> `not_overdue`) and updates `summary`.
  - Resolving `flag-inconsistent_dates-oi-032` with `correct_dates` updates dates and removes the flag; `confirm_dates` removes the flag without changing dates.
  - Re-resolving an already-resolved flag returns `409`; invalid email/date or `due_date < requested_date` returns `400` leaving the flag active.
- Delete draft -> `DELETE /api/drafts/draft-daniel-cho` removes Daniel Cho's draft while `OI-009` remains overdue; pressing Auto draft all again regenerates Daniel Cho's draft (`generated_count: 1`). Deleting an `approved` draft returns `409`; deleting an already-deleted draft returns `404`.
- AI edit & AI side chat -> asking AI to invent a deadline (e.g., "tell them it's due Friday") returns `validation.ok: false` with errors and never modifies the stored draft unless valid text is applied via `PATCH /api/drafts/{draft_id}`. Calling `/ai-edit` or `/ai-chat` on an `approved` draft returns `409`.
- Contacts DB edit -> adding an email for Felix Arsenault via `PATCH /api/contacts/{id}` clears his `missing_email` flag and allows Auto draft all to create his draft; adding an Escalation Contact email for Omar Haddad clears `missing_escalation` and updates his unapproved draft CC. Re-uploading Excel with default `replace_contacts=false` preserves those manual contact edits.
- Mark received on Avery Stone `OI-002` -> archives `OI-002` (`archived: true`, `archived_at: "2026-12-29T00:00:00Z"`, `archive_reason: "received"`), hides it from default `GET /api/items` (33 active) and `GET /api/people`, updates summary (`reminder_2: 6`, `received: 8`, `escalate: 4`, `archived: 9`), regenerates Avery's unapproved draft without `OI-002`, and exposes `OI-002` via `GET /api/items?include_archived=true`.
- Mark received on Tara Nguyen `OI-035` (her only actionable item) -> archives `OI-035`, removes Tara from `GET /api/people`, and removes her unapproved draft.
- Mark received called twice on `OI-002` -> returns `409` `{ "error": "..." }` without double-counting `received` or `archived`.
- Recover received item (`OI-002` or imported `OI-010`) -> sets `archived: false`, `archived_at: null`, `archive_reason: null`, `date_received: null`, `status: "Open"`, recomputes stage (`OI-002` -> `reminder_2`, `OI-010` -> `reminder_2`), updates summary, re-adds item to active lists without auto-creating a draft; subsequent Auto draft all drafts or updates the Recipient's unapproved draft.
- Recover cancelled item (`OI-023`) -> returns `409` `{ "error": "Cancelled item OI-023 cannot be recovered." }` and leaves `OI-023` archived.
- Archive sorting -> `GET /api/items?include_archived=true&sort_by=due_date&sort_dir=asc` returns items sorted by `due_date asc` with `null` values last and `id asc` tie-breaker; invalid `sort_by` returns `400`/`422` `{ "error": "..." }`.

## Acceptance notes

### Backend Agent
- Persist contacts in a SQLite `contacts` table with upsert on `POST /api/import` (match by email else name+organisation; preserve `source: "manual"` unless `replace_contacts=true`) and support `GET /api/contacts`, `POST /api/contacts`, and `PATCH /api/contacts/{contact_id}` with immediate recompute of flags, people, and unapproved drafts.
- Implement `POST /api/drafts/{draft_id}/ai-edit` and stateless `POST /api/drafts/{draft_id}/ai-chat` returning validated proposals only (never mutating stored drafts until `PATCH /api/drafts/{draft_id}`), blocking `approved` drafts (`409`), and enforcing zero invented facts/dates/CCs/items.
- Implement `DELETE /api/drafts/{draft_id}` removing unapproved drafts (blocking `approved` drafts with `409`, unknown/deleted with `404`), plus `POST /api/drafts/batch-delete` (dedupe, partial success skipping `approved` and `unknown_draft`, `400` on empty `draft_ids`), leaving items overdue and allowing Auto draft all or batch drafting to regenerate deleted drafts when explicitly run again.
- Implement `POST /api/items/{item_id}/recover` restoring `received`/`manual` archived items to `Open` (`date_received = null`, stage recomputed, summary updated, no auto-drafting) and blocking non-archived or `cancelled` items with `409`.
- Implement backend-driven sorting on `GET /api/items` (`sort_by`, `sort_dir`, default `archived_at desc` when `include_archived=true`, `null`s last, stable `id asc` tie-breaker, `400`/`422` on invalid params).
- Keep `POST /api/drafts` idempotent across repeated calls (`generated_count`, `skipped_count`, `skipped_people`, `drafts`), implement `POST /api/drafts/batch` with contact grouping (email fallback name+organisation), project-aware facts/validator checks, `skipped_items` partial success, unapproved replacement vs approved preservation, and `400` on empty selection, keep `archived`/`archived_at`/`archive_reason`/`date_received` persisted, and do not add backend endpoints or tables for first-time UI hints.
- Implement `POST /api/flags/{flag_id}/resolve` with stable `flag_id`, `resolvable` and `allowed_actions` on flags, strict `400`/`404`/`409` validation, SQLite persistence + audit trail, immediate recompute of items/people/summary/flags, `drafts_stale` + approved-draft preservation warning, and zero guessing or email sending.
- Never send real email; never leak secrets or API keys in responses or AI chat outputs.

### Frontend Agent
- Place **Auto draft all** on the Overdue page calling `POST /api/drafts` with loading, skipped summary, and inline error states.
- Add selected-item batch drafting on the Overdue page calling `POST /api/drafts/batch` with actionable-only checkboxes, disabled tooltips for non-actionable rows, `"Select all actionable"`, `"Clear selection"`, selected count, `"Draft selected"` button, cross-view selection persistence (By Project / By Person), `skipped_items` display, error-preserving selection, and `first_batch_draft` hint.
- Replace **Skip** with **Delete draft** (`DELETE /api/drafts/{draft_id}`) behind a confirmation dialog, and add **Delete selected** (`POST /api/drafts/batch-delete`) on Email Drafts with deletable-only checkboxes, disabled tooltip on `approved` drafts, `"Select all deletable"`, `"Clear selection"`, confirmation modal (`"Delete N draft(s)? This cannot be undone."`), partial-success summary keeping skipped drafts selected, separate selection state from Overdue, and `first_batch_delete_drafts` hint.
- Add **AI edit** and per-draft **AI side chat** panel (`POST /api/drafts/{draft_id}/ai-edit` and `POST /api/drafts/{draft_id}/ai-chat`) with client-managed chat history per draft, starter prompts, loading/error states, validation error display, explicit **Apply** (`PATCH /api/drafts/{draft_id}`) / **Reject** buttons, and unsaved-proposal close warning.
- Add **Contacts** view (`GET /api/contacts`, `POST /api/contacts`, `PATCH /api/contacts/{contact_id}`) for editing Recipient email and Escalation Contact fields with Save/Cancel, validation error states, and live refresh of Flags, People, Drafts, and Summary.
- In **Archive** view, use backend-driven sorting (`GET /api/items?include_archived=true&sort_by=...&sort_dir=...`) with clickable headers/dropdown, direction indicator, and **Recover** button (`POST /api/items/{item_id}/recover`) with confirmation, preserving current sort/search state and disabling recovery on `cancelled` items.
- On **Flags** view, add a **Resolve** button on every `resolvable: true` flag (show non-resolvable helper text with no fake button when `resolvable: false`), opening a prefilled modal/drawer calling `POST /api/flags/{flag_id}/resolve`, handling `missing_email`, `missing_escalation`, `missing_due_date`, and `inconsistent_dates` (both correct and confirm), showing inline validation/API errors without losing input, refreshing flags/items/summary/drafts/contacts on success, surfacing `drafts_stale` / approved-draft warning prompts, and triggering `first_resolve_flag` hint.
- Implement first-time hints strictly on the client using `localStorage` key `chaseboard_seen_hints_v1`, bottom-right non-blocking layout, updated event triggers (including `first_delete_draft`, `first_batch_draft`, `first_batch_delete_drafts`, `first_resolve_flag`, `first_ai_edit`, `first_ai_chat`, `first_contact_edit`, `first_recover_archived`), and `?reset_hints=1` reset support.
- Show clear visual confirmation that approving a draft saves approval only and never sends email.

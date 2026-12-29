# API contract — freeze before coding, change only if both humans agree

Base URL: http://localhost:8000
All dates: YYYY-MM-DD
All timestamps: ISO-8601 UTC (YYYY-MM-DDTHH:MM:SSZ)
Stage enum: reminder_1 | reminder_2 | escalate | wait | no_due_date | received | cancelled | not_overdue
Item status enum: Open | Received | Cancelled
Draft status: draft | approved | skipped
Draft skip reason enum: missing_email | wait_stage | no_due_date | already_drafted | already_approved | already_skipped
Archive reason enum: received | cancelled | manual
Error shape: { "error": "what was wrong with the input" }

Mock example: examples/response.json — frontend builds against this
until the backend is live. An agent that needs a change outside its
lane stops and asks; it does not change this file itself.

## Rules

Treat today as Settings date from Excel: 2026-12-29.
Overdue = Status Open and Date due before today.
Reminder 1 = overdue, 0 reminders sent. Friendly.
Reminder 2 = overdue, 1 reminder sent, last reminder >= 7 days ago. Firm, ask delivery date.
Escalate = overdue, >= 2 reminders sent, last reminder >= 7 days ago. Firm, CC escalation contact, mention blocking impact.
Wait = overdue, last reminder < 7 days ago. No email.
No due date = open, missing due date. No email, flag.
One email per person: combine actionable items, use highest stage among them.
Internal staff: same rules, shorter/less formal wording.
Every email is draft only. Nothing sends by itself.
Emails must not invent facts or deadlines.
Auto draft all generates at most one draft per actionable person with email (not one per item); repeating it never creates duplicate drafts.
Mark received archives the item (`status = "Received"`, `stage = "received"`, `archived = true`, `archive_reason = "received"`). Imported `Received` and `Cancelled` rows also start archived (`archive_reason = "received"` or `"cancelled"`), with `archived_at` anchored to Settings `today` (`<today>T00:00:00Z`). Archived items are hidden from the overdue board, actionable people, draft generation, and default `GET /api/items` (`include_archived=false`).
Items with `inconsistent_dates` remain actionable and included in drafts alongside their flag.
Undo/restore of archived items is a non-goal for the hackathon (re-importing the Excel workbook resets state).

Expected sample counts:
total 42, reminder_1 9, reminder_2 7, escalate 4, wait 4,
no_due_date 1, received 7, cancelled 1, not_overdue 9, archived 8.

## POST /api/import

Multipart upload: file=.xlsx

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

### Archive view data needs

Frontend Agent builds the Archive view from `GET /api/items?include_archived=true` filtered to `archived === true`.
Each archived row displays:
- `id` (item ID)
- `project`
- `item` (description)
- `owed_by`
- `due_date`
- `date_received` and/or `archived_at` (received/archived date)
- `archive_reason` (`received | cancelled | manual`)

## GET /api/people

Grouped actionable people only: reminder_1, reminder_2, escalate.
People with missing email still appear, with flag, but no draft is generated.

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

## POST /api/drafts

Powers the **Auto draft all** button on the Overdue page (no separate endpoint required).
Generate one draft per actionable overdue person with email (not one draft per item).
AI writes body from structured facts. Stub/template allowed in dev, source must say which.
Drafts remain `status: "draft"` only. Nothing sends automatically.

Request body: optional / empty (`{}` allowed for backwards compatibility).

Duplicate / idempotency behavior:
- Pressing **Auto draft all** twice must never create duplicate drafts for the same person/item set.
- If a person already has a draft matching their current actionable `item_ids`:
  - Existing `status: "draft"` -> keep existing draft, do not duplicate, record person in `skipped_people` with reason `already_drafted`.
  - Existing `status: "approved"` -> keep existing draft unchanged, record reason `already_approved`.
  - Existing `status: "skipped"` -> keep existing draft unchanged, record reason `already_skipped`.
- People who cannot be drafted are included in `skipped_people` with reason `missing_email`, `wait_stage`, or `no_due_date`.
- If a person's actionable `item_ids` changed (for example, after an item was archived) and their draft is still `draft`, update/regenerate that single draft in place rather than creating a second draft.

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
- `drafts`: full list of current drafts (at most one per person).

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

## PATCH /api/drafts/{draft_id}

Request:
{
  "subject": "Updated subject",
  "body": "Updated body"
}

Response: updated draft object, validation rerun.

## POST /api/drafts/{draft_id}/approve

Response: draft object with status approved.
Does not send email.

## POST /api/drafts/{draft_id}/skip

Response: draft object with status skipped.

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
  - If the person has no actionable items left, their unapproved draft is removed.
  - If the person still has actionable items, their unapproved draft is regenerated without the archived item and recomputed at the highest remaining stage (clearing escalation CC if stage drops below `escalate`).
  - Already `approved` or `skipped` drafts are left untouched.
- Undo / restore: non-goal for hackathon (re-uploading the Excel register resets state).

## Error shapes

All error responses return `{ "error": "human-readable message" }`:
- `400` / `422`: invalid or unreadable `.xlsx` upload, missing required sheets/columns, malformed JSON body.
- `404`: unknown `item_id` (e.g. `POST /api/items/OI-999/received`) or unknown `draft_id` (`PATCH`, `/approve`, `/skip`).
- `409`:
  - Action called before Excel register is imported (`"No register loaded yet. Upload the Excel file first."`).
  - Archiving an item that is already archived, received, or cancelled (`"Item OI-002 is already archived."`).
  - Duplicate draft conflict if an explicit conflict prevents updating an existing draft (`"Draft already exists for Avery Stone with the same item set."`); normal repeated `POST /api/drafts` calls succeed with `200`, `generated_count: 0`, and `skipped_people` populated.
- `502` / `503`: external AI provider error only when fallback to template/stub is unavailable; never crashes import or overdue board reads.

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
- `first_upload`: register loaded; overdue items are grouped by project and by person.
- `first_auto_draft_all`: drafts generated (one per actionable person); review before approving — nothing sends automatically.
- `first_mark_received`: entry archived and removed from the overdue list.
- `first_approve_draft`: draft approved only; email is not sent.
- `first_skip_draft`: draft skipped; item remains overdue unless marked received/archived.
- `first_flag_seen`: missing or inconsistent data is flagged instead of guessed.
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

Only apply proposals PM approved in UI.

## Flags

Flag shape:
{
  "item_id": "OI-019",
  "person": "Felix Arsenault",
  "type": "missing_email",
  "message": "No email address; cannot draft reminder."
}

Flag type enum:
missing_email | missing_due_date | missing_escalation | inconsistent_dates | unknown_item

Required sample flags:
- Felix Arsenault OI-019 missing_email
- Felix Arsenault OI-020 missing_due_date
- Omar Haddad missing_escalation
- Wesley Tan missing_escalation
- Bianca Rossi OI-032 inconsistent_dates, due date before requested date

## Tricky cases

- Avery Stone mixed stages -> one escalate draft, CC Renee Okafor.
- Omar Haddad escalate + reminder_1 -> one escalate draft, CC empty, missing_escalation flag.
- Wesley Tan escalate -> one escalate draft, CC empty, missing_escalation flag.
- Bianca Rossi OI-032 inconsistent_dates -> flagged and remains actionable/included in Bianca's draft alongside OI-031.
- Felix Arsenault missing email -> person appears with flag, no draft; listed in `skipped_people` with reason `missing_email` on `POST /api/drafts`.
- Tara Nguyen internal reminder_1 -> friendly/shorter draft.
- Wait items never appear in drafts; wait-only people (Priya Nair, Ingrid Solberg, Owen Fitzgerald) appear in `skipped_people` with reason `wait_stage`.
- Received/cancelled/not_overdue items never appear in drafts.
- Auto draft all pressed twice -> second `POST /api/drafts` returns `200` with `generated_count: 0`, zero duplicate drafts, and existing recipients listed in `skipped_people` (`already_drafted`, `already_approved`, or `already_skipped`).
- Mark received on Avery Stone `OI-002` -> archives `OI-002` (`archived: true`, `archived_at: "2026-12-29T00:00:00Z"`, `archive_reason: "received"`), hides it from default `GET /api/items` (33 active) and `GET /api/people`, updates summary (`reminder_2: 6`, `received: 8`, `escalate: 4`, `archived: 9`), regenerates Avery's unapproved draft without `OI-002`, and exposes `OI-002` via `GET /api/items?include_archived=true`.
- Mark received on Tara Nguyen `OI-035` (her only actionable item) -> archives `OI-035`, removes Tara from `GET /api/people`, and removes her unapproved draft.
- Mark received called twice on `OI-002` -> returns `409` `{ "error": "..." }` without double-counting `received` or `archived`.

## Acceptance notes

### Backend Agent
- Keep `POST /api/drafts` idempotent across repeated calls: never create duplicate drafts for the same person/item set; return `generated_count`, `skipped_count`, `skipped_people`, and `drafts`.
- Persist `archived`, `archived_at`, `archive_reason`, and `date_received` on items; enforce `GET /api/items?include_archived=false` default filtering and `include_archived=true` Archive view support.
- Ensure archived items never appear in `GET /api/people` or `POST /api/drafts`, update summary counts accurately (stage buckets sum to `total`, additive `archived` count tracks archived rows), and return `404`/`409` contract error shapes on unknown or already-archived items.
- Do not add backend endpoints or database tables for first-time UI hints.
- Never send real email; all drafts remain draft/approved/skipped records only.

### Frontend Agent
- Place the **Auto draft all** button on the Overdue page calling `POST /api/drafts`; handle loading (disable while pending), empty/all-skipped summary (`skipped_people`), and inline error states cleanly.
- On **Mark received**, call `POST /api/items/{item_id}/received`, remove the archived item from the Overdue view immediately, refresh summary/people/drafts, and surface archived rows in the Archive view using `GET /api/items?include_archived=true`.
- Implement first-time hints strictly on the client using `localStorage` key `chaseboard_seen_hints_v1`, bottom-right non-blocking layout, all defined event triggers, and `?reset_hints=1` reset support.
- Show clear visual confirmation that approving a draft saves approval only and never sends email.
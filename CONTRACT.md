# API contract — freeze before coding, change only if both humans agree

Base URL: http://localhost:8000
All dates: YYYY-MM-DD
Stage enum: reminder_1 | reminder_2 | escalate | wait | no_due_date | received | cancelled | not_overdue
Draft status: draft | approved | skipped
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

Expected sample counts:
total 42, reminder_1 9, reminder_2 7, escalate 4, wait 4,
no_due_date 1, received 7, cancelled 1, not_overdue 9.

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
    "not_overdue": 9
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
    "not_overdue": 9
  }
}

## GET /api/items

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
      "reminders_sent": 2,
      "last_reminder": "2026-12-18",
      "priority": "High",
      "blocking": "Site plan resubmission",
      "notes": "Promised for Dec 11, then Dec 18",
      "stage": "escalate",
      "days_overdue": 22,
      "flags": []
    }
  ]
}

Nullable fields: email, due_date, last_reminder, blocking, notes.
days_overdue is null when not overdue or no due date.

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

Generate one draft per actionable person with email.
AI writes body from structured facts. Stub/template allowed in dev, source must say which.

Response:
{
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

source enum: ai | stub | template

Validation errors examples:
- "Draft is missing item OI-002."
- "Draft mentions a date that is not in source data."
- "Escalation draft is missing CC."
- "Draft contains threatening or legal language."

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

Response:
{
  "item": {
    "id": "OI-002",
    "status": "Received",
    "stage": "received"
  },
  "summary": {
    "total": 42,
    "reminder_1": 9,
    "reminder_2": 7,
    "escalate": 3,
    "wait": 4,
    "no_due_date": 1,
    "received": 8,
    "cancelled": 1,
    "not_overdue": 9
  }
}

Side effect: item leaves overdue/actionable lists.
If person has no actionable items left, their draft is removed or regenerated without that item.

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
- Bianca Rossi OI-032 inconsistent_dates, due date before requested date

## Tricky cases

- Avery Stone mixed stages -> one escalate draft, CC Renee Okafor.
- Omar Haddad escalate + reminder_1 -> one escalate draft, CC empty, missing_escalation flag.
- Felix Arsenault missing email -> person appears with flag, no draft.
- Tara Nguyen internal reminder_1 -> friendly/shorter draft.
- Wait items never appear in drafts.
- Received/cancelled/not_overdue items never appear in drafts.
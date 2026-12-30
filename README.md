<div align="center">

# 📋 Chaseboard: Outstanding Items Chaser

**Upload a construction project's Excel register. See what's overdue, who to chase, and get one reminder email per person at the right tone. You approve every email; nothing is ever sent.**

![Python](https://img.shields.io/badge/Python-3.11+-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?logo=fastapi&logoColor=white)
![Pydantic](https://img.shields.io/badge/Pydantic-2-E92063?logo=pydantic&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-3-003B57?logo=sqlite&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)

</div>

<p align="center">
  <a href="docs/images/overview.png"><img src="docs/images/overview.png" alt="Chaseboard overview: Settings sheet values, KPI cards, overdue items by stage and by project, and who to chase first" width="720"></a>
</p>

---

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Architecture](#architecture)
- [Getting Started](#getting-started)
- [API Reference](#api-reference)
- [Testing](#testing)
- [Project Structure](#project-structure)

---

## Overview

A project manager running several construction projects tracks drawings, reports and sign-offs in an Excel register. Chasing what's late is manual, and items slip. **Chaseboard** (the app's name in the UI) takes that register and does the bookkeeping:

1. **Reads** the Register, Contacts and Settings sheets.
2. **Decides**, with plain rules and no AI, which items are overdue, what stage each one is at (friendly reminder, firm reminder, escalation, or waiting), who owes what, and who gets copied on escalations.
3. **Flags** missing or inconsistent data (no email, no due date, no escalation contact, due date before requested date) instead of guessing.
4. **Drafts** one email per person, covering all their overdue items at their highest stage. The AI writes only the wording, from a fixed set of facts, and every draft is checked before it's shown.
5. **Waits for you.** You review, edit and approve drafts. Approving saves; it never sends.

The project has two parts:

- A **FastAPI backend**: Excel import, the stage engine, flags, draft generation with a multi-provider AI chain and a validator, and SQLite persistence.
- A **React + TypeScript single-page app** built with Vite and Tailwind CSS, with light and dark themes and a mobile layout.

**AI is optional.** With no API key, drafts come from a labelled template ("STUB, not AI") and everything else works the same.

## Features

### Overview

<a href="docs/images/overview-chase.png"><img src="docs/images/overview-chase.png" alt="Who to chase first: four people with Escalate items, oldest due date first, each with a View draft button" width="400" align="right"></a>

- **Settings at a glance.** Today's date, the reminder interval and the escalation threshold, read straight from the workbook's Settings sheet.
- **KPI cards** for overdue items, people to email, drafts, and data flags, each linking to its page.
- **Overdue by stage** (bar chart) and **Overdue by project** (donut chart: the six largest projects plus "All other projects", with a scrollable legend and hover details).
- **Who to chase first.** Everyone with items at the Escalate stage, oldest due date first, with a **Quick draft** per person and a **Draft all** button. Once someone has a draft, the button becomes **View draft**.

<br clear="right">

### Overdue

<a href="docs/images/overdue-select.png"><img src="docs/images/overdue-select.png" alt="The Overdue page in selection mode with one item ticked and the sticky selection bar" width="400" align="right"></a>

- **By project or by person**, with collapsible groups, search, a stage filter and sorting within each group.
- **Select and draft.** Press **Select**, then click any row to tick it (waiting items can't be ticked). **Draft selected** writes one email per contact at their highest stage, and **Select all actionable** ticks everything that can be chased.
- **Mark received** on any row archives the item and updates that person's unapproved draft.
- **Sticky toolbar.** Filters, sorting and the selection bar stay pinned while you scroll (tablet and desktop).

<br clear="right">

### Email Drafts

<a href="docs/images/drafts-review.png"><img src="docs/images/drafts-review.png" alt="Email Drafts review: the draft list beside Avery Stone's escalation draft with CC, sender and four items" width="400" align="right"></a>

- **Review.** A filterable list (stage, status, search) beside the open draft: recipient, CC, sender, every item with its stage and due date, subject and body.
- **Friendly vs Firm.** Two drafts side by side, to compare tone across stages.
- **Edit, AI edit, approve.** Edit by hand, or ask the AI to revise the draft and review its proposal before applying it. Approve saves the draft as final; nothing is sent.
- **Delete, one or many.** Press **Select** to tick several drafts and delete them together. Approved drafts are protected and can't be deleted.
- **Validation on screen.** Each draft shows whether it passed the checks, and why not if it didn't.

<br clear="right">

### Flags

<a href="docs/images/flags-resolve.png"><img src="docs/images/flags-resolve.png" alt="The Resolve dialog for inconsistent dates, showing current dates, editable fields and a Dates are correct option" width="400" align="right"></a>

- **Flagged, not guessed.** Missing email, missing due date, no escalation contact and inconsistent dates are listed by type, each with the person, item and message.
- **Resolve in place.** A **Resolve** button opens a dialog showing the current (bad or missing) value and a form for your correction: an email, an escalation contact, a due date, corrected dates, or "Dates are correct". Nothing is ever prefilled with a guess.
- **Instant recompute.** Saving a resolution recalculates stages, flags, people and counts. If drafts are now out of date, a prompt offers to redraft the unapproved one.

<br clear="right">

### Archive and Contacts

- **Archive.** Received, cancelled and manually archived items, sortable by any column, with **Recover** to bring an item back.
- **Contacts.** A small contacts database (from Excel or added by hand) with emails and escalation contacts. Saving a contact updates flags, recipients and CCs everywhere.

### AI, kept on a short leash

| Feature | What it does | Preview |
|---|---|---|
| **Draft writing**<br><sub>Draft selected, Quick draft, Draft all</sub> | Writes the email body from a facts JSON (person, items, projects, due dates, stage, CC, sender). The subject line is built by code, not the AI. | <a href="docs/images/drafts-compare.png"><img src="docs/images/drafts-compare.png" alt="Friendly vs Firm: Tara's friendly reminder beside Avery's escalation, both written by Claude Haiku" width="260"></a> |
| **AI edit**<br><sub>on any unapproved draft</sub> | Revises a draft from your instruction. You see the proposal and the validator's result before choosing to apply it. | <a href="docs/images/ai-edit.png"><img src="docs/images/ai-edit.png" alt="An AI-proposed revision from Claude Haiku with a change summary, the new subject and body, and Apply or Reject" width="260"></a> |

Behind them:

- **Facts in, wording out.** The AI never decides who, what, when or who to copy. Those come from the rules.
- **Validator on every draft.** Checks the recipient, first name, every item ID, project, due date, blocking text on escalations and the CC, and rejects foreign item IDs, dates not in the source data, invented deadlines ("tomorrow", "within 3 days"…) and threatening or legal language. It runs again after every edit and before approval.
- **Retry, then fall back.** If a draft fails the check, the AI gets one retry with the errors. After that, a labelled template is used.
- **Provider chain.** Gemini, Claude (Haiku) and OpenAI, tried in the order set by `AI_PROVIDERS`. Only providers with a key are used, requests are queued, and temporary `429`/`503` errors are retried. Each draft shows which provider wrote it.
- **Stub mode.** No key, or `AI_MODE=stub`, means template drafts clearly marked "STUB, not AI".

<details>
<summary><b>More screens</b>: Overdue by project, Flags, Contacts, Archive and dark mode</summary>
<br>
<p align="center">
  <a href="docs/images/overdue.png"><img src="docs/images/overdue.png" alt="Overdue items grouped by project" width="300"></a>
  <a href="docs/images/flags.png"><img src="docs/images/flags.png" alt="The Flags page grouped by flag type" width="300"></a>
  <a href="docs/images/contacts.png"><img src="docs/images/contacts.png" alt="The Contacts database" width="300"></a>
  <a href="docs/images/archive.png"><img src="docs/images/archive.png" alt="The Archive with sortable columns and Recover" width="300"></a>
  <a href="docs/images/overview-dark.png"><img src="docs/images/overview-dark.png" alt="The overview in dark mode" width="300"></a>
  <a href="docs/images/drafts-dark.png"><img src="docs/images/drafts-dark.png" alt="Email Drafts in dark mode" width="300"></a>
</p>
</details>

### Under the hood

- **Rules, not AI, decide.** Stage, overdue days, grouping, CC and flags live in `backend/app/rules.py`. The reminder interval and escalation threshold come only from the Settings sheet, so changing "Days between reminders" from 7 to 10 and re-uploading changes every stage with no code edit.
- **Never invents facts.** No made-up deadlines, recipients, CCs or items, in drafts or in flag resolutions.
- **Persistence.** State is snapshotted to SQLite and survives restarts. Manually added contacts survive a re-upload unless you ask to replace them.
- **Consistent errors.** Every error is JSON `{ "error": "..." }` with a meaningful status (`400` bad input, `404` unknown, `409` conflict or no register loaded).
- **Notifications.** Short confirmations for drafting, approving, deleting, resolving, marking received and saving, bottom-right, with errors kept until read.
- **First-time hints.** One-time tips per action, stored in `localStorage` (`?reset_hints=1` brings them back).
- **Accessible UI.** Keyboard reachable, visible focus, native `<dialog>` modals (focus moves in, Escape closes, focus returns), labelled controls, and loading, empty and error states on every page.
- **Secrets stay server-side.** API keys live only in `backend/.env`, are sent in headers only, and never appear in responses, errors or logs.

## Tech Stack

| Layer | Technologies |
|---|---|
| **Backend** | Python 3.11+, FastAPI, Pydantic 2, Uvicorn, openpyxl, httpx, python-dotenv |
| **AI providers** | Google Gemini (`gemini-3.5-flash-lite`), Anthropic Claude (`claude-haiku-5-5`), OpenAI (`gpt-4.1-mini`), called over REST with no SDKs |
| **Database** | SQLite (state snapshot, `backend/chaser.sqlite3`) |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS 4, React Router 7, Phosphor icons, Geist font |
| **Testing** | pytest (backend), `tsc` type-check (frontend) |

## Architecture

### System

<p align="center">
  <a href="docs/images/system-architecture.svg"><img src="docs/images/system-architecture.svg" alt="System architecture: Excel upload goes to the FastAPI parser and SQLite, the rules engine decides stages and CC, grouping and flags feed the React board, facts JSON goes to the AI layer, the validator checks every draft, and the project manager approves; nothing sends" width="760"></a>
</p>

Vite serves the frontend and proxies `/api` to the backend on port 8000, so there is no CORS setup.

### Stage decision flow

<p align="center">
  <a href="docs/images/stage-decision-flow.svg"><img src="docs/images/stage-decision-flow.svg" alt="Stage decision flow: received or cancelled items are archived, missing due dates are flagged, items due today or later are not overdue, then the number of reminders sent and the time since the last one decide Reminder 1, Reminder 2, Wait or Escalate, and escalations CC the escalation contact or flag a missing one" width="760"></a>
</p>

This is `compute_stage` in `rules.py`: plain code, no AI. The reminder interval (7 days) and the escalation threshold (2 reminders) come from the Settings sheet's "Days between reminders" and "Reminders before escalation", so changing them in Excel and re-uploading changes every stage.

<details>
<summary><b>The same rules as a table</b></summary>
<br>

| Condition | Stage |
|---|---|
| Status is Received / Cancelled | `received` / `cancelled` (archived) |
| No due date | `no_due_date` (flagged) |
| Due today or later | `not_overdue` |
| Overdue, never reminded | `reminder_1`: friendly reminder |
| Reminded less than *interval* days ago | `wait` |
| Reminders sent ≥ *escalation threshold* | `escalate`: escalation, CC the escalation contact |
| Otherwise | `reminder_2`: firm reminder |
</details>

### User workflow

<p align="center">
  <a href="docs/images/user-workflow.svg"><img src="docs/images/user-workflow.svg" alt="User workflow: upload Excel, review summary counts and the overdue board, select items, generate drafts, review the combined draft per contact and friendly versus firm tone, resolve flags, approve or delete drafts, mark items received, and archive or recover them" width="760"></a>
</p>

**Draft flow.** `drafts.py` groups a person's actionable items (one email per contact, at their highest stage, sent from the requester of the highest-stage item) into a facts JSON. The AI chain writes the body, the validator checks it, a failure gets one retry with the errors, and a second failure falls back to the template. Approved drafts are never overwritten; drafting again only replaces unapproved ones.

**Flag resolution flow.** `POST /api/flags/{flag_id}/resolve` validates your correction strictly, saves it (contacts as `manual`, item fixes in state), records an audit entry, recomputes everything, and reports whether drafts are now stale. Approved drafts are left untouched, with a warning.

---

## Getting Started

### Prerequisites

| Tool | Version | Notes |
|---|---|---|
| [Python](https://www.python.org/) | 3.11+ | On Windows, use the official installer (see Troubleshooting) |
| [Node.js](https://nodejs.org/) | 20+ | Includes npm |
| AI API key | | Optional: a Gemini, Anthropic or OpenAI key. Without one, drafts use the labelled template |

### 1. Clone the repository

```bash
git clone https://github.com/ray-ye/patry-hackathon.git
cd patry-hackathon
```

### 2. Set up and run the backend

```bash
cd backend
python -m venv .venv          # Windows: py -3.13 -m venv .venv
# Activate: Windows cmd/PowerShell  .venv\Scripts\activate
#           Git Bash                source .venv/Scripts/activate
#           macOS/Linux             source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # optional: add an AI key
uvicorn main:app --reload --port 8000
```

`backend/.env` (gitignored; never commit real keys):

```properties
# auto uses keys when present; stub forces the labelled template writer
AI_MODE=auto

# Providers tried in this order; only those with a key are used.
# e.g. AI_PROVIDERS=anthropic  (Claude Haiku only)
AI_PROVIDERS=gemini,anthropic,openai

GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite

ANTHROPIC_API_KEY=
ANTHROPIC_MODEL=claude-haiku-5-5

OPENAI_API_KEY=
OPENAI_MODEL=gpt-4.1-mini
```

`DB_PATH` can point the SQLite file somewhere else (handy for a throwaway test database).

### 3. Run the frontend

In a second terminal:

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**.

### 4. Load the sample register

Click **Upload new register** and pick `data/project-1-sample-data.xlsx`. You should see 42 items: 24 overdue across 17 people (4 escalate, 7 firm, 9 friendly, 4 waiting), 1 with no due date, 9 not yet due, 7 received and 1 cancelled.

**Workbook format.** Three sheets, read by header name:

| Sheet | What it holds |
|---|---|
| **Register** | One row per item: ID, project, item, owed by, organisation, email, requested by, dates requested/due/received, status, reminders sent, last reminder, priority, blocking, notes |
| **Contacts** | People, emails, organisations and escalation contacts |
| **Settings** | `Today`, `Days between reminders`, `Reminders before escalation`, and optionally `Heads-up window (days)` |

A missing sheet or column is reported as a clear error, not a crash.

### Troubleshooting

| Problem | Fix |
|---|---|
| `pip install` tries to compile Rust (`pydantic-core`) on Windows | The venv was made with MSYS2/Git-Bash Python. Recreate it with the official Windows Python: `py -3.13 -m venv .venv`. `python -c "import sys; print(sys.version)"` should say `MSC`, not `GCC`. |
| Every page says "No register loaded" | Expected on a fresh start (the API answers `409`). Upload the workbook from the Overview page. |
| Drafts say "STUB, not AI" | No AI key is set, or `AI_MODE=stub`. Add a key to `backend/.env` and restart the backend. |
| "Can't reach the backend" | The backend isn't running on port 8000. Start it with `uvicorn main:app --port 8000` from `backend/`. |
| AI edit fails with `503` | No provider is configured or available. Check `AI_PROVIDERS` and that the matching key is set. |
| Resolve buttons missing on some flags after an update | The register was loaded by an older version. Upload it again to recompute flags. |

---

## API Reference

Every endpoint is under `/api`. Errors are `{ "error": "..." }`. Until a register is uploaded, data endpoints answer `409`. The full contract, with request and response shapes, is in [`CONTRACT.md`](CONTRACT.md).

### Register and status
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | AI mode (`live` / `stub`) and configured providers |
| `POST` | `/api/import` | Upload the Excel workbook (multipart `file`; optional `replace_contacts`) |
| `GET` | `/api/summary` | Counts per stage, today's date and the Settings values |
| `GET` | `/api/items` | Items (`include_archived`, `sort_by`, `sort_dir`) |
| `GET` | `/api/people` | One entry per person: stage, items, CC and flags |

### Items
| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/items/{item_id}/received` | Mark received: archives the item and updates drafts |
| `POST` | `/api/items/{item_id}/recover` | Bring an archived item back |
| `POST` | `/api/items/{item_id}/confirm-dates` | Confirm an item's inconsistent dates are correct |

### Flags
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/flags` | All active flags, with `resolvable` and `allowed_actions` |
| `POST` | `/api/flags/{flag_id}/resolve` | Resolve a flag with your correction |

### Drafts
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/drafts` | List drafts without generating |
| `POST` | `/api/drafts` | Draft every actionable person |
| `POST` | `/api/drafts/batch` | Draft selected items (`{ item_ids }`): one email per contact |
| `POST` | `/api/drafts/batch-delete` | Delete several unapproved drafts (`{ draft_ids }`) |
| `PATCH` | `/api/drafts/{draft_id}` | Save an edit (re-validated) |
| `POST` | `/api/drafts/{draft_id}/ai-edit` | Ask the AI for a revision (a proposal; nothing is saved) |
| `POST` | `/api/drafts/{draft_id}/ai-chat` | Chat with the AI about a draft |
| `POST` | `/api/drafts/{draft_id}/approve` | Approve (saves only; `409` if the draft fails validation) |
| `DELETE` | `/api/drafts/{draft_id}` | Delete an unapproved draft |

### Contacts
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/contacts` | All contacts |
| `POST` | `/api/contacts` | Add a contact |
| `PATCH` | `/api/contacts/{contact_id}` | Update a contact; returns the recomputed flags |

<details>
<summary><b>Example: resolve a missing email</b></summary>

```http
POST /api/flags/flag-missing_email-oi-019/resolve
Content-Type: application/json

{ "action": "set_recipient_email", "email": "felix@merrowby.example" }
```

The response includes the updated contact, the remaining flags, the new summary, `drafts_stale`, any approved draft left untouched (`stale_approved_draft_ids` and `warning`), and an audit entry. Invalid input returns `400`; an already-resolved flag or a duplicate email returns `409`.
</details>

---

## Testing

Backend tests use pytest with a faked AI layer, so they need no API key or network:

```bash
cd backend
python -m pytest -q
```

| Area | What it covers |
|---|---|
| `test_stage_rules`, `test_core` | Stage boundaries (due today, exactly 7 days, 6 days), the interval read from Settings (7 → 10), sample counts |
| `test_import_sample`, `test_grouping` | Importing the sample workbook, 24 overdue across 17 people, one email per contact at the highest stage |
| `test_drafts`, `test_validator`, `test_safety` | Draft facts, the tricky sample cases, every validator rule, invented dates and deadlines, threatening language |
| `test_ai_providers`, `test_ai_edit_chat_and_delete` | Provider order and selection, retries, fallback, AI edit and chat, draft deletion |
| `test_batch_draft_and_delete`, `test_auto_draft_and_archive` | Draft selected, batch delete, approved-draft protection, archiving |
| `test_api_state_changes`, `test_contacts_recover_and_sorting` | Approve, mark received, recover, contacts, archive sorting |
| `test_flag_resolution` | Every resolve action, validation errors, `404`/`409`, stale drafts and approved-draft protection |

Frontend check:

```bash
cd frontend
npm run build      # type-checks with tsc, then bundles
```

---

## Project Structure

```
.
├── backend/                         # FastAPI API
│   ├── main.py                      # Routes, error handling, request models
│   ├── app/
│   │   ├── excel_import.py          # Reads Register, Contacts and Settings by header name
│   │   ├── rules.py                 # Stage engine, grouping, CC, flags (no AI)
│   │   ├── flags.py                 # Flag resolution: validation, persistence, audit
│   │   ├── drafts.py                # Facts JSON, draft generation, retry and fallback
│   │   ├── validator.py             # Draft checks (recipient, items, dates, CC, tone)
│   │   ├── ai.py                    # Gemini / Claude / OpenAI chain, queueing, retries
│   │   ├── store.py                 # In-memory state with a SQLite snapshot
│   │   └── models.py                # Pydantic models
│   ├── tests/                       # pytest suite
│   ├── requirements.txt
│   └── .env.example                 # Copy to .env; keys only here
├── frontend/                        # React SPA
│   ├── src/
│   │   ├── views/                   # Overview, Overdue, Drafts, Flags, Archive, Contacts
│   │   ├── components/              # UI kit, charts, AI edit panel, Resolve dialog
│   │   ├── state/                   # Shared data, notifications, hints, theme
│   │   ├── layout/Shell.tsx         # Sidebar, top bar, dark mode toggle
│   │   ├── lib/format.ts            # Labels, dates, stage colours
│   │   ├── api.ts                   # Typed API client (mirrors CONTRACT.md)
│   │   └── index.css                # Theme tokens (light and dark)
│   └── vite.config.ts               # Dev server; proxies /api to :8000
├── data/project-1-sample-data.xlsx  # Sample register
├── docs/images/                     # README screenshots
├── CONTRACT.md                      # API contract between frontend and backend
├── PLAN.md                          # Plan, demo script and known gaps
└── AGENTS.md                        # Rules for AI coding agents on this repo
```

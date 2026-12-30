# Frontend Selected-Item Batch Drafting Prompt (Copy-Paste Ready)

> Send the prompt below to **Frontend Agent** after **Human 1** approves `CONTRACT.md` and **Backend Agent** finishes `POST /api/drafts/batch`.

```text
You are the Frontend Agent for Project 1: Outstanding Items Chaser.

## Context
- The Overdue page needs multi-item selection so Human 1 can select specific overdue items and draft reminder emails in a batch.
- Backend endpoint: `POST /api/drafts/batch`
- Request body:
  ```json
  {
    "item_ids": ["OI-001", "OI-002"]
  }
  ```
- Response body (`200`):
  ```json
  {
    "drafts": [ /* Draft[] */ ],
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
  ```
- Backend groups selected items by contact identity (normalized email, fallback normalized name + organisation).
- Multiple selected items for the same contact across different projects combine into ONE email draft.
- Every generated draft explicitly mentions the project for each item (e.g., `Project name — Item name — due YYYY-MM-DD`).
- Draft stage/tone uses the highest stage among that contact's selected actionable items: `escalate > reminder_2 > reminder_1`.
- Nothing sends automatically. Drafts remain editable, approvable, and deletable.

## Rules & Scope
- Read `CONTRACT.md` first and treat it as the exact source of truth.
- Verify the actual repository structure under `frontend/` before editing; do not assume file paths or component names.
- Edit files inside `frontend/` ONLY. Do NOT edit `backend/`, backend tests, `CONTRACT.md`, `PLAN.md`, `AGENTS.md`, `README.md`, or `data/`.
- Stay on branch `frontend` only (never switch, create, or merge branches unless Human 1 or Human 2 asks; if asked, use `git switch frontend`, never `git checkout frontend`).
- Use role labels only in comments, docs, and commits (`Backend Agent`, `Frontend Agent`, `Human 1`, `Human 2`). Never include personal names, school names, employer names, or model names.
- Do NOT change the backend contract. If the live backend response differs from `CONTRACT.md`, stop and report the exact mismatch rather than guessing or working around it silently.

## Frontend Implementation Requirements

### 1. API Client & Types
- Inspect the existing API client and TypeScript types in `frontend/` and add exact types and a helper for `POST /api/drafts/batch` matching `CONTRACT.md`:
  - Request: `{ item_ids: string[] }`
  - Response: `{ drafts: Draft[], generated_count: number, skipped_count: number, skipped_items: Array<{ item_id: string, reason: string, message: string }> }`
  - Error: `{ error: string }` (including `400` on empty `item_ids`).

### 2. Item Selection Controls on the Overdue Page
- Add a checkbox to every overdue item row/card.
- **Actionable stages only are selectable**: `reminder_1`, `reminder_2`, `escalate`.
- **Disable the checkbox** for non-actionable stages/states: `wait`, `no_due_date`, `received`, `cancelled`, `archived`, `not_overdue`.
- Disabled checkboxes must show a short reason tooltip or helper text where practical (e.g., `"Waiting for reminder interval"`, `"No due date"`, `"Archived / not overdue"`).
- Add a `"Select all actionable"` control (selects all currently visible/filtered actionable items).
- Add a `"Clear selection"` control.
- Display the selected count clearly near the batch action (e.g., `"3 selected"`).
- Add a primary button labeled `"Draft selected"` (include the selected count when practical, e.g., `"Draft selected (3)"`):
  - Disabled when `0` items are selected or while a request is in flight.
  - Accessible checkbox labels must include both item name and project (e.g., `Select OI-001: Response to Town engineering comments — Project Alder`).

### 3. Selection State Behavior
- Selection state must persist when switching between Overdue **By Project** and Overdue **By Person** views (since both group the same underlying overdue items).
- Automatically prune any item ID from the selection if that item disappears after a refresh, archive, or **Mark received** action.

### 4. Batch Submission, Loading, Success, and Error States
- On clicking `"Draft selected"`, `POST` the selected `item_ids` to `/api/drafts/batch`.
- **While loading**: show a clear progress state (e.g., `"Drafting selected..."`), disable `"Draft selected"` and selection submission controls, and prevent duplicate clicks.
- **On success**:
  - Show a clear result summary: `generated_count` drafts created and `skipped_count` items skipped.
  - List any `skipped_items` with their `item_id`, `reason`, and `message` cleanly (without crashing on unknown or extra reasons).
  - Clear selection for successfully drafted items (items included in the returned `drafts[].item_ids`).
  - Refresh drafts and overdue data using the existing app data flow so counts, drafts, and flags stay synchronized.
  - Navigate to the Drafts view or highlight the newly generated drafts (whichever fits existing app patterns cleanly; if highlighting or navigating, keep the result summary/skipped items visible or easily readable).
  - Trigger first-time hint `first_batch_draft` if the hint system is present (explaining that selected items for the same contact combine into one draft email at the highest stage and nothing sends automatically).
- **On error**:
  - Keep the current checkbox selection completely intact — do NOT clear checkboxes.
  - Display the backend `{ "error": "..." }` message clearly inline with an option to retry or dismiss.

### 5. Compatibility & Visual Consistency
- Keep existing **Auto draft all** (`POST /api/drafts`) working identically.
- Keep existing **Mark received**, **Archive**, **Recover**, **Contacts**, **AI edit / AI side chat**, **Approve**, and **Delete draft** flows working without regressions.
- Match the existing visual design system, spacing, typography, dark/light theme tokens, and interactive button styles — do NOT redesign the Overdue page.

## Acceptance Checks
Verify every check below before finishing:
1. Select two actionable items for the same contact across different projects (e.g., `OI-001` Project Alder + `OI-003` Project Birch for Avery Stone), click `"Draft selected"` -> **one** draft appears and its body mentions both projects.
2. Select actionable items belonging to two different contacts -> **two** drafts appear.
3. `wait` and `no_due_date` items have disabled checkboxes with reason helper text/tooltip and cannot be selected.
4. With 0 items selected, `"Draft selected"` is disabled and cannot submit.
5. Backend `skipped_items` (e.g., `missing_email`, `wait`, `no_due_date`, `unknown_item`) render cleanly with their reasons without crashing.
6. Selection survives toggling between **By Project** and **By Person** views, and drops an item if it is marked received/archived.
7. API error keeps checkboxes selected and displays `{ "error": "..." }`.
8. Existing **Auto draft all** button still works cleanly.
9. Run the frontend typecheck/build (`cd frontend && npm run build`) and confirm it passes with zero errors.

## Required Report
Report back with:
- Branch name and exact list of files changed under `frontend/`
- Exact build/typecheck command run and pass/fail result
- Manual verification steps performed and observed results
- Any contract mismatches or known gaps
- Confirmation that `backend/`, backend tests, and `CONTRACT.md` were not edited
```

# Project: Outstanding Items Chaser

User: project manager running several construction projects.
Problem: overdue drawings/reports/sign-offs are tracked in Excel, chasing is manual, items slip.

## Demo script (1–3 min video)
Start both servers (README "Run it"). Open http://localhost:5173. Use a fresh state: upload the file again, which resets everything.

1. Click **Upload Excel register** → pick `data/project-1-sample-data.xlsx`. The summary row shows 42 total, 24 overdue, 4 escalate, 7 reminder 2, 9 reminder 1, 4 wait, 1 no due date, 9 not overdue, 7 received, 1 cancelled. Point at the "from the Settings sheet" line (today, 7 days, 2 reminders).
2. **Overdue (24)** tab → **By project** (Alder, Birch, Cedar, Dogwood, Elm) → click **By person** (17 people, each with its email stage or "waiting").
3. **Email drafts (14)** tab → the "Friendly vs firm" panel defaults to **Tara Nguyen** (internal, Reminder 1, short) on the left and **Avery Stone** (escalation, CC Renee Okafor, from Dana Kessler, names Reid Calloway's items, blocking text) on the right. Point at the source badge and the "Checks passed" box.
4. **Data-quality flags (6)** tab: Omar Haddad and Wesley Tan have no escalation contact (drafted, no CC). Felix Arsenault has a missing email (OI-019) and a missing due date (OI-020). Bianca Rossi OI-032's due date is before its requested date, so it's held out of the draft. Avery has mixed requesters. Optional: go back to Drafts and show Felix's Approve button disabled and the red "No recipient email address" check.
5. Back on **Email drafts**, click **Approve** on Avery → green "Approved. Saved as a draft; nothing was sent."
6. **Overdue** tab → **Mark received** on OI-035 (Tara). The count drops to 23, the row disappears and Tara's unapproved draft is removed. (Or OI-003: Avery's draft is already approved, so it stays as approved.)
7. Reply Inbox twist: not built yet.

Required steps from brief: load Excel, overdue by project/person, friendly vs firm emails, approve email, mark item received.
Twist: Promise Ledger + Reply Inbox after core works.
Cut list: auth, real email sending, inbox/calendar integration, phone app, other file types, licence file.

## Stack
React/Vite/TypeScript/Tailwind frontend; FastAPI/SQLite/openpyxl/Pydantic backend; Gemini API primary, Groq fallback, optional Anthropic (Claude Haiku) and OpenAI providers, stub dev mode; keys only in backend/.env.

## Lanes
frontend/ = Teammate A + Claude; backend/ = Teammate B + Gemini; one-shot branch = reference only until verified.

## Branches (for the humans; agents stay on the branch they were started on)
main, frontend, backend, one-shot. Use `git switch <branch>`, not `git checkout <branch>`. The branch names collide with folder names.

## Current state (one-shot prototype)
What is built and real:
- `backend/app/excel_import.py`: reads Register, Contacts and Settings by header name. A missing sheet or column gives `{ "error": ... }` (400).
- `backend/app/rules.py`: stage engine, `days_overdue`, flags, one person per actionable owner at their highest stage. The sender is the requester of the highest-stage item. CC is the escalation contact only on escalation. Thresholds come from Settings only.
- `backend/app/drafts.py`: facts JSON goes to the AI body, then the validator; on failure, retry once with the errors, then the fallback template. Subject is deterministic. Approved and skipped drafts are never overwritten.
- `backend/app/validator.py`: checks recipient, first name, every item ID, project, due date, blocking text (escalation), CC, foreign item IDs, dates not in the source data (notes dates like "Dec 11" allowed), invented deadlines (weekdays, "tomorrow", "within N days"…) and threatening/legal words. Runs again on every PM edit and before approve.
- `backend/app/ai.py`: provider chain over REST (no SDKs): Gemini, Groq, Anthropic (`claude-haiku-5-5`), OpenAI (`gpt-4.1-mini`). Order and selection via `AI_PROVIDERS`; models via `*_MODEL` env vars. Only providers with a key are tried. Keys are sent in headers only and never appear in errors. `AI_MODE=stub`, or no key, means stub. Each AI draft records `provider`, and the badge shows e.g. "AI-written · Claude Haiku".
- `backend/app/store.py`: in-memory state snapshotted to SQLite (`backend/chaser.sqlite3`, gitignored).
- `backend/tests/test_core.py`: 28 pytest tests, all passing. They cover stage boundaries (due today, exactly 7 days, 6 days), the interval read from Settings (7 → 10), sample counts, 24 overdue across 17 people, 14 drafts (4/6/4), Avery, Omar, Wesley, Felix, Bianca, Tara, wait/closed items never drafted, the validator, approve/skip/received, and the AI retry/fallback with a fake provider.
- Frontend: upload, summary tiles, Overdue by project/person with Mark received, Drafts (friendly-vs-firm compare and all drafts; edit, save, approve, skip; add a missing email), Flags (with "Dates are correct" for Bianca). Loading, error and empty states are handled.

What is stubbed/mocked:
- No API key was available while this was built, so every draft on screen is **STUB · not AI** (the template). The real Gemini/Groq/Anthropic/OpenAI calls are written, and their request shapes are unit-tested with a faked HTTP layer, but they have **never run against the live APIs**. The retry/fallback logic is tested only with a fake provider.
- Reply Inbox / Promise Ledger: not started.

How to run: see README. Backend `uvicorn main:app --reload --port 8000` from backend/ with the venv active. Frontend `npm run dev` from frontend/ (Vite proxies /api to :8000).

Sample counts observed (UI and tests): total 42, reminder_1 9, reminder_2 7, escalate 4, wait 4, no_due_date 1, received 7, cancelled 1, not_overdue 9. 24 overdue across 17 people. 14 drafts: 4 escalate (Avery, Omar, Tomas, Wesley), 6 reminder_2 (Colette, Liam, Margot, Sam, Sofia, Yusuf), 4 reminder_1 (Bianca, Daniel, Felix, Tara).

Live-change readiness: changing "Days between reminders" in the workbook's Settings sheet from 7 to 10 and re-uploading changes every stage. No code edit is needed (see `test_interval_comes_from_settings`).

## Known gaps
Mismatches vs CONTRACT.md (the contract was not edited; both humans should decide):
1. **Felix missing email:** CONTRACT says "no draft is generated" for people with missing email. INSTRUCTIONS say to draft OI-019 and block approval until the PM adds an address. The prototype follows INSTRUCTIONS: draft with `to: null`, validation error, approve returns 409, and PATCH accepts `to`. So the drafts count is 14, not 13.
2. **New flag type `mixed_requesters`** (Avery), not in the contract's flag enum.
3. **Flag `item_id` can be null** (`mixed_requesters` is person-level). `missing_escalation` uses the escalation item ID (OI-011, OI-029).
4. **Additive fields:** `settings` on /api/import and /api/summary; `date_received` on items; `from_name`, `draft_item_ids` and `cc_names` on people; `generation_notes`, `edited` and `provider` on drafts; `ai_mode` on draft list responses; `providers` on /api/health.
5. **Additive endpoints:** `GET /api/health`, `GET /api/flags`, `GET /api/drafts` (list without regenerating), `POST /api/items/{id}/confirm-dates` (Bianca), `PATCH /api/drafts/{id}` accepts optional `to`.
6. **Approve on invalid draft** returns 409 `{error}`. The contract doesn't specify this.
7. **Bianca:** /api/people `item_ids` includes OI-032, but the draft's `item_ids` excludes it until confirm-dates.
8. **Subject** is prefixed with "Reminder:", "Follow-up:" or "Escalation:". The contract example has no prefix.
9. `examples/response.json` is still the old scaffold placeholder, not contract-shaped.
10. `POST /api/replies/parse` and `/api/replies/apply` are not implemented.

TODOs ranked:
1. **Repo hygiene before going public:** existing commit author metadata contains personal names/emails. Rewrite author identity on all commits (e.g. `git filter-repo --mailmap`) and set a neutral `user.name`/`user.email` before pushing public.
2. Put a real key in backend/.env and run all 14 drafts through Gemini. Check how many pass validation on the first try, and adjust the prompt or validator. Record the numbers here.
3. Build the Reply Inbox twist and score it on about 20 made-up replies. Report the score and every miss here.
4. Validator gaps: it does not check that `from_name` signs the email. Deadline detection is keyword-based (e.g. "by the 5th" is not caught). The threat word list is small.
5. Mark received cannot be undone, and there is no item timeline yet (needed for the Promise Ledger).
6. Single-user global state; uploading replaces everything.

## Next slices
1. Gemini: backend hardening and tests against CONTRACT.md (see handoff below).
2. Claude: frontend polish (timeline per item, heads-up for items due in 3 days, export updated Excel).
3. Integration: frontend and backend branches against the contract; settle the Known gaps 1–8 with both humans.
4. Reply Inbox / Promise Ledger twist with a scored test set.
5. README final pass, one-page note, video recording (real AI on, not stub).

## Gemini handoff
Start here: read CONTRACT.md, AGENTS.md, this PLAN.md.
First task: write/run backend tests against contract and sample data; report pass/fail before changing prototype logic.
Then harden backend parser/stage engine/grouping/flags/validator in backend/.
Do not trust prototype counts until tests pass.
Report exact failing item IDs/persons if mismatch.

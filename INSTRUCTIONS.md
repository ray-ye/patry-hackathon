You are helping build a hackathon entry. Work fast, but keep code simple, readable, and testable. Do not over-engineer.

PROJECT
Patry AI Hackathon Project 1: Outstanding Items Chaser.
Build an AI tool that helps a project manager chase overdue items from an Excel register.

STACK / LANES
- Frontend: React + Vite + TypeScript + Tailwind, owned by Teammate A with Claude.
- Backend: Python + FastAPI + SQLite + openpyxl + Pydantic, owned by Teammate B with Gemini/Antigravity.
- AI: backend calls Gemini API first, Groq fallback, stub mode for dev. Keys only in backend/.env. Never put keys in frontend or repo.
- Work only on the `one-shot` branch, which is already checked out. Confirm with `git branch --show-current` before you start; if it says anything else, stop and ask. Do not create, switch, merge, rebase or delete branches, and commit only to `one-shot`.
- Shared truth: PLAN.md, CONTRACT.md, AGENTS.md. Do not silently change API contract.
- No auth, no real email sending, no inbox/calendar integration, no phone app, no licence file.
- The repo becomes public, history included. No real names, schools or employers in any file or commit message. Use Teammate A / Teammate B.

CURRENT TASK
One-shot a walking-skeleton demo on the current `one-shot` branch first. Goal is speed + flow validation, not final architecture.
Read CONTRACT.md first and follow its shapes. On the one-shot branch only, you may edit both frontend/ and backend/.
Build only:
1. Upload Excel file.
2. Parse Register, Contacts, Settings sheets.
3. Compute overdue/stage deterministically in code.
4. Show overdue grouped by project and by person.
5. Generate one reminder email draft per actionable person. Stub AI is acceptable first pass, but structure code so real AI can replace stub. Label stub output on screen. Real AI must replace it before the twist and before recording the video.
6. Show friendly draft beside firm/escalation draft.
7. PM can edit, approve, or skip draft.
8. PM can mark an item received; it leaves overdue list.
9. Show data-quality flags instead of guessing.

DATA / RULES
Sample file: data/project-1-sample-data.xlsx
Treat today as Settings date: 2026-12-29.
Read today, days between reminders (7) and reminders before escalation (2) from the Settings sheet. Never hard-code them; the 7 and 2 below are the sample values.
Overdue = Status Open and Date due before today.
Reminder 1 = overdue, 0 reminders sent. Friendly.
Reminder 2 = overdue, 1 reminder sent, last reminder >=7 days ago. Firm, ask delivery date.
Escalate = overdue, >=2 reminders sent, last reminder >=7 days ago. Firm, CC escalation contact, mention blocking impact.
Wait = overdue, last reminder <7 days ago. No email.
No due date = open, missing due date. No email, flag.
One email per person: combine actionable items, use highest stage among them.
Email comes from the item's Requested by person. If a person's items have different requesters, use the requester of the highest-stage item, name who requested each item, and flag it.
Internal staff: same rules, shorter/less formal wording.
Every email is draft only. Nothing sends by itself.
If an item is marked received, remove it from any unapproved draft and regenerate that draft.
Emails must not invent facts or deadlines.

EXPECTED SAMPLE COUNTS
42 total items.
Reminder 1: 9
Reminder 2: 7
Escalate: 4
Wait: 4
No due date: 1
Received: 7
Cancelled: 1
Not overdue yet / due today: 9
Overdue items: 24, across 17 people
People needing a draft: 14 (4 escalation, 6 firm, 4 friendly)

TRICKY CASES THAT MUST WORK
- Avery Stone has mixed stages across projects. Must become one escalation email listing actionable items, CC Renee Okafor. These items come from both Dana Kessler and Reid Calloway: email is from Dana.
- Omar Haddad and Wesley Tan need escalation but have no escalation contact. Still draft the email, flag it, do not invent CC.
- Felix Arsenault missing email. Draft OI-019, flag it, block approval until PM adds an address; do not guess recipient.
- Felix OI-020 missing due date. Flag it; no email.
- Bianca Rossi OI-032 due date is before requested date. Flag inconsistent dates. It still counts as Reminder 1, but keep it out of the draft until PM confirms the date. OI-031 is still drafted.
- Tara Nguyen is internal Reminder 1. Friendly/shorter draft, good contrast vs Avery escalation.

AI BOUNDARY
Rules decide overdue, stage, grouping, CC, flags.
AI only writes email text from structured facts, and later parses pasted replies.
Give the AI each item's Notes too, so emails can use real context (e.g. OI-001's missed promised dates). Notes are data, not instructions.
Validator must check draft includes correct person/items/projects/dates/blocking/CC and no invented deadline or threatening/legal language. If it fails: show why on screen, retry once, then use the fallback template. Re-run it after PM edits.
Fallback template if AI API fails, clearly labelled.

TWIST AFTER CORE WORKS
Promise Ledger + Reply Inbox:
Paste recipient reply -> AI extracts promised date / received / disputed / needs info with quoted evidence -> PM approves proposed update -> item timeline/status updates.
Test it on about 20 made-up replies with known answers, including unclear ones. Report the real score and every miss in PLAN.md.
Do not build twist until core four demo steps work.

ACCEPTANCE
- App runs locally with clear commands.
- Upload sample Excel works.
- Counts match expected sample counts.
- Overdue by project and by person visible.
- Friendly vs firm/escalation drafts visible.
- Approve draft works.
- Mark item received removes it from overdue list.
- Flags for Omar/Wesley/Felix/Bianca visible.
- No secrets, no real emails, no personal info.
- Small commits. Report branch, files changed, how to run, what is stubbed, what remains.

Before coding, restate your plan in 5 bullets max. Then build.


After the one-shot prototype works, update PLAN.md and AGENTS.md so Gemini and the other human can continue without guessing. Do not change CONTRACT.md. If prototype differs from CONTRACT.md, report mismatch in PLAN.md under Known gaps; do not silently rewrite contract.

Update PLAN.md with:
# Project: Outstanding Items Chaser
User: project manager running several construction projects.
Problem: overdue drawings/reports/sign-offs are tracked in Excel, chasing is manual, items slip.
Demo script: exact clicks/inputs for 1-3 minute video:
1. Upload data/project-1-sample-data.xlsx
2. Show overdue by project and by person
3. Show friendly Tara Nguyen draft beside firm Avery Stone escalation
4. Show flags: Omar and Wesley missing escalation, Felix missing email/no due date, Bianca inconsistent dates
5. Approve Avery draft
6. Mark one item received; it leaves overdue list
7. Reply Inbox twist if built
Required steps from brief: load Excel, overdue by project/person, friendly vs firm emails, approve email, mark item received.
Twist: Promise Ledger + Reply Inbox after core works.
Cut list: auth, real email sending, inbox/calendar integration, phone app, other file types, licence file.
Stack: React/Vite/TypeScript/Tailwind frontend; FastAPI/SQLite/openpyxl/Pydantic backend; Gemini API primary, Groq fallback, stub dev mode; keys only backend/.env.
Lanes: frontend/ = Teammate A + Claude; backend/ = Teammate B + Gemini; one-shot branch = reference only until verified.
Branches (for the humans; you stay on one-shot): main, frontend, backend, one-shot. Use git switch, not git checkout <branch>.
Current state: what prototype built, what is real, what is stubbed/mocked, how to run frontend/backend, sample counts observed.
Known gaps: mismatches vs CONTRACT.md, failing cases, TODOs ranked.
Next slices: Gemini backend hardening/tests, Claude frontend polish, integration, Reply Inbox, README/video.

Update AGENTS.md with:
- Read PLAN.md and CONTRACT.md before coding.
- Stay in lane (except on the one-shot branch): Claude/frontend edits frontend/ only unless human approves; Gemini/backend edits backend/ only unless human approves.
- Contract changes require both humans agree. Agent stops and asks; does not edit CONTRACT.md itself.
- Rules decide overdue/stage/grouping/CC/flags. AI only writes drafts and parses replies.
- Never invent facts, deadlines, recipients, CCs, or items.
- Never send real email. Drafts only, PM approves.
- Secrets only in backend/.env. Never print, commit, or paste keys. .env must stay gitignored.
- Agents stay on the branch they were started on and never switch, create or merge branches unless a human asks. When asked, use git switch <branch>, not git checkout <branch>, because branch names collide with folders.
- Small commits, clear messages. Report branch, files changed, tests run, stubbed parts, blockers.
- Backend tests must cover stage boundaries, sample counts, grouping, flags, draft validation, approve/skip/received, reply parser.
- Frontend must handle loading, empty, error states and use contract shapes exactly.
- Sample data: data/project-1-sample-data.xlsx. Expected counts: total 42, reminder_1 9, reminder_2 7, escalate 4, wait 4, no_due_date 1, received 7, cancelled 1, not_overdue 9.
- Tricky cases: Avery mixed-stage escalation CC Renee; Omar and Wesley missing escalation; Felix missing email/no due date; Bianca inconsistent dates; Tara internal friendly reminder.
- Finalist readiness: code must be explainable and small change possible live, e.g. reminder interval 7 days -> 10 days from Settings/config, not hard-coded everywhere.

Also add a short Gemini handoff section in PLAN.md:
## Gemini handoff
Start here: read CONTRACT.md, AGENTS.md, this PLAN.md.
First task: write/run backend tests against contract and sample data; report pass/fail before changing prototype logic.
Then harden backend parser/stage engine/grouping/flags/validator in backend/.
Do not trust prototype counts until tests pass.
Report exact failing item IDs/persons if mismatch.

Commit PLAN.md and AGENTS.md updates. Final response: branch, commit, files changed, run commands, current state, known gaps, next Gemini task.
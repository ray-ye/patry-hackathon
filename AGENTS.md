# Agent rules (Claude, Gemini, any other agent)

- Read PLAN.md and CONTRACT.md before coding.
- Stay in lane (except on the one-shot branch): Claude/frontend edits frontend/ only unless a human approves; Gemini/backend edits backend/ only unless a human approves.
- Contract changes require both humans to agree. The agent stops and asks; it does not edit CONTRACT.md itself.
- Rules decide overdue, stage, grouping, CC and flags (backend/app/rules.py). AI only writes drafts and parses replies.
- Never invent facts, deadlines, recipients, CCs or items.
- Never send real email. Drafts only; the PM approves.
- Secrets only in backend/.env. Never print, commit or paste keys. .env must stay gitignored.
- Agents stay on the branch they were started on and never switch, create or merge branches unless a human asks. When asked, use `git switch <branch>`, not `git checkout <branch>`, because branch names collide with folders.
- Small commits, clear messages. Report branch, files changed, tests run, stubbed parts and blockers.
- Backend tests must cover stage boundaries, sample counts, grouping, flags, draft validation, approve/skip/received and the reply parser.
- Frontend must handle loading, empty and error states and use contract shapes exactly.
- Sample data: data/project-1-sample-data.xlsx. Expected counts: total 42, reminder_1 9, reminder_2 7, escalate 4, wait 4, no_due_date 1, received 7, cancelled 1, not_overdue 9.
- Tricky cases: Avery mixed-stage escalation, CC Renee; Omar and Wesley missing escalation; Felix missing email / no due date; Bianca inconsistent dates; Tara internal friendly reminder.
- Finalist readiness: code must be explainable, and a small change must be possible live, e.g. reminder interval 7 days → 10 days from Settings/config, not hard-coded everywhere. Today, interval and escalation threshold come only from the Excel Settings sheet via the `Settings` model.
- No real names, schools or employers in any file or commit message. Use Teammate A / Teammate B.
- Do not add a licence file.

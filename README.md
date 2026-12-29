# Outstanding Items Chaser — Hackathon Entry

Upload a construction project's Excel register. The tool finds what's overdue, groups it by project and by person, and drafts one reminder email per person at the right stage (friendly, firm or escalation). It flags missing or wrong data instead of guessing, and the project manager approves every email. Nothing is ever sent.

## Run it

Backend (Python 3.11+):
```bash
cd backend
python -m venv .venv        # Windows: use  py -3.13 -m venv .venv  (see note below)
# Windows cmd/PowerShell: .venv\Scripts\activate   Git Bash: source .venv/Scripts/activate   macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # optional: add any of GEMINI / GROQ / ANTHROPIC / OPENAI _API_KEY
uvicorn main:app --reload --port 8000
```

> **Windows note:** create the venv with the official Windows Python (`py -3.13 -m venv .venv`), not MSYS2/Git-Bash Python. MSYS2's Python is a MinGW build with no prebuilt `pydantic-core` packages, so `pip install` tries to compile Rust and fails. Check with `python -c "import sys; print(sys.version)"`: it should say `MSC`, not `GCC`.

Frontend (Node 20+), in a second terminal:
```bash
cd frontend
npm install
npm run dev                 # open http://localhost:5173
```

Then click **Upload Excel register** and pick `data/project-1-sample-data.xlsx`.

Tests: `cd backend && python -m pytest -q`

## How it works
- `backend/app/excel_import.py` reads the Register, Contacts and Settings sheets.
- `backend/app/rules.py` decides stage, overdue days, grouping, CC and flags. This is plain code with no AI. Today, the reminder interval and the escalation threshold all come from the Settings sheet.
- `backend/app/drafts.py` turns each person's items into a facts JSON. The AI writes only the email body from those facts. Providers are tried in `AI_PROVIDERS` order (default Gemini → Groq → Claude Haiku → OpenAI); only those with a key are used, so `AI_PROVIDERS=anthropic` means Claude Haiku only.
- `backend/app/validator.py` checks every draft for the right person, items, projects, due dates, blocking and CC, and for invented dates, deadlines or legal language. If the AI fails the check it retries once, then falls back to a labelled template. The check runs again after every PM edit.

## What's real / what's mocked
- Real: Excel import, stage engine, grouping, flags, validator, approve/skip/edit, mark received with draft regeneration, SQLite persistence.
- Stubbed: without an API key the drafts come from a template, and the screen says **STUB · not AI**.
- Known limits: see PLAN.md → Known gaps.

"""FastAPI routes. Shapes follow CONTRACT.md. Run: uvicorn main:app --reload --port 8000"""
from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")

from fastapi import FastAPI, File, HTTPException, UploadFile  # noqa: E402
from fastapi.exceptions import RequestValidationError  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from app import ai, drafts, rules, store  # noqa: E402
from app.excel_import import ImportError_, parse_workbook  # noqa: E402
from app.models import AppState, Draft  # noqa: E402


@asynccontextmanager
async def lifespan(_app):
    store.load()  # restore last session from SQLite
    yield


app = FastAPI(title="Outstanding Items Chaser", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(HTTPException)
async def _http_error(_, exc: HTTPException):
    return JSONResponse(status_code=exc.status_code, content={"error": exc.detail})


@app.exception_handler(RequestValidationError)
async def _validation_error(_, exc: RequestValidationError):
    return JSONResponse(status_code=422, content={"error": "; ".join(e["msg"] for e in exc.errors())})


def _state() -> AppState:
    s = store.get()
    if s.settings is None:
        raise HTTPException(409, "No register loaded yet. Upload the Excel file first.")
    return s


def _settings_out(s: AppState) -> dict:
    return s.settings.model_dump(mode="json")


# ---------- import / read ----------

@app.get("/api/health")
def health():
    return {"ok": True, "ai_mode": ai.mode(), "providers": ai.active_providers()}


@app.post("/api/import")
async def import_excel(file: UploadFile = File(...)):
    if not (file.filename or "").lower().endswith(".xlsx"):
        raise HTTPException(400, "Please upload an .xlsx file.")
    try:
        settings, items, contacts = parse_workbook(await file.read())
    except ImportError_ as e:
        raise HTTPException(400, str(e))
    with store.lock:
        state = AppState(settings=settings, items=items, contacts=contacts)
        rules.recompute(state)
        store.replace(state)
        return {
            "today": settings.today.isoformat(),
            "summary": rules.summarize(state),
            "flags": rules.all_flags(state),
            "settings": _settings_out(state),
        }


@app.get("/api/summary")
def summary():
    s = _state()
    return {"today": s.settings.today.isoformat(), "summary": rules.summarize(s), "settings": _settings_out(s)}


@app.get("/api/items")
def items(include_archived: bool = False):
    all_items = _state().items
    if include_archived:
        return {"items": all_items}
    return {"items": [i for i in all_items if not i.archived]}


@app.get("/api/people")
def people():
    return {"people": rules.build_people(_state())}


@app.get("/api/flags")
def flags():
    return {"flags": rules.all_flags(_state())}


# ---------- drafts ----------

def _find_draft(s: AppState, draft_id: str) -> Draft:
    d = next((d for d in s.drafts if d.id == draft_id), None)
    if d is None:
        raise HTTPException(404, f"No draft with id {draft_id}.")
    return d


@app.get("/api/drafts")
def list_drafts():
    return {"drafts": _state().drafts, "ai_mode": ai.mode()}


@app.post("/api/drafts")
def generate_drafts():
    with store.lock:
        s = _state()
        generated_count, skipped_people = drafts.auto_draft_all(s)
        store.save()
        return {
            "generated_count": generated_count,
            "skipped_count": len(skipped_people),
            "skipped_people": skipped_people,
            "drafts": s.drafts,
            "ai_mode": ai.mode(),
        }


class DraftEdit(BaseModel):
    subject: Optional[str] = None
    body: Optional[str] = None
    to: Optional[str] = None  # additive: optional recipient address edit


@app.patch("/api/drafts/{draft_id}")
def edit_draft(draft_id: str, edit: DraftEdit):
    with store.lock:
        s = _state()
        d = _find_draft(s, draft_id)
        if d.status != "draft":
            raise HTTPException(409, f"Draft is already {d.status}.")
        if edit.subject is not None:
            d.subject = edit.subject
        if edit.body is not None:
            d.body = edit.body
        if edit.to is not None and edit.to.strip():
            d.to = edit.to.strip()
            s.email_overrides[d.person] = d.to
            rules.recompute(s)
        d.edited = True
        drafts.revalidate(s, d)
        store.save()
        return d


@app.post("/api/drafts/{draft_id}/approve")
def approve_draft(draft_id: str):
    with store.lock:
        s = _state()
        d = _find_draft(s, draft_id)
        drafts.revalidate(s, d)
        if not d.validation.ok:
            raise HTTPException(409, "Fix these before approving: " + " ".join(d.validation.errors))
        d.status = "approved"  # Draft only. Nothing is sent.
        store.save()
        return d


@app.post("/api/drafts/{draft_id}/skip")
def skip_draft(draft_id: str):
    with store.lock:
        s = _state()
        d = _find_draft(s, draft_id)
        d.status = "skipped"
        store.save()
        return d


# ---------- item actions ----------

@app.post("/api/items/{item_id}/received")
def mark_received(item_id: str):
    with store.lock:
        s = _state()
        item = next((i for i in s.items if i.id == item_id), None)
        if item is None:
            raise HTTPException(404, f"Item {item_id} not found.")
        if item.archived or item.stage in ("received", "cancelled"):
            raise HTTPException(409, f"Item {item_id} is already archived.")
        item.status = "Received"
        item.date_received = s.settings.today
        item.archived = True
        item.archived_at = rules.archived_timestamp(s.settings)
        item.archive_reason = "received"
        rules.recompute(s)
        drafts.sync_person_draft(s, item.owed_by)
        store.save()
        return {
            "item": {
                "id": item.id,
                "status": item.status,
                "stage": item.stage,
                "date_received": item.date_received.isoformat(),
                "archived": item.archived,
                "archived_at": item.archived_at,
                "archive_reason": item.archive_reason,
            },
            "summary": rules.summarize(s),
        }


@app.post("/api/items/{item_id}/confirm-dates")
def confirm_dates(item_id: str):
    """Additive endpoint retained for backwards compatibility."""
    with store.lock:
        s = _state()
        item = next((i for i in s.items if i.id == item_id), None)
        if item is None:
            raise HTTPException(404, f"Item {item_id} not found.")
        if item_id not in s.dates_confirmed:
            s.dates_confirmed.append(item_id)
        rules.recompute(s)
        drafts.sync_person_draft(s, item.owed_by)
        store.save()
        return {"item": item, "drafts": s.drafts}

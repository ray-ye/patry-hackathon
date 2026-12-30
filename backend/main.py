"""FastAPI routes. Shapes follow CONTRACT.md. Run: uvicorn main:app --reload --port 8000"""
from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile  # noqa: E402
from fastapi.exceptions import RequestValidationError  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.responses import JSONResponse  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from app import ai, drafts, flags as flag_resolver, rules, store  # noqa: E402
from app.excel_import import ImportError_, parse_workbook  # noqa: E402
from app.models import (  # noqa: E402
    AIChatRequest,
    AIEditRequest,
    AppState,
    BatchDeleteDraftsRequest,
    BatchDraftRequest,
    ContactCreate,
    ContactUpdate,
    Draft,
    FlagResolveRequest,
)


@asynccontextmanager
async def lifespan(_app):
    store.load()  # restore last session and contacts from SQLite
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
async def import_excel(
    file: UploadFile = File(...),
    replace_contacts: Optional[bool] = Query(default=None),
    replace_contacts_form: Optional[bool] = Form(default=None, alias="replace_contacts"),
):
    if not (file.filename or "").lower().endswith(".xlsx"):
        raise HTTPException(400, "Please upload an .xlsx file.")
    try:
        settings, items, excel_contacts = parse_workbook(await file.read())
    except ImportError_ as e:
        raise HTTPException(400, str(e))
    effective_replace = (
        replace_contacts if replace_contacts is not None else bool(replace_contacts_form)
    )
    with store.lock:
        stamp = rules.archived_timestamp(settings)
        persisted_contacts = store.upsert_excel_contacts(
            excel_contacts,
            stamp=stamp,
            replace_contacts=effective_replace,
        )
        state = AppState(settings=settings, items=items, contacts=persisted_contacts)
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
def items(
    include_archived: bool = False,
    sort_by: Optional[str] = None,
    sort_dir: Optional[str] = None,
):
    if sort_by is not None and sort_by not in rules.VALID_SORT_BY:
        allowed = ", ".join(sorted(rules.VALID_SORT_BY))
        raise HTTPException(400, f"Invalid sort_by '{sort_by}'. Allowed: {allowed}.")
    if sort_dir is not None and sort_dir not in rules.VALID_SORT_DIR:
        raise HTTPException(400, f"Invalid sort_dir '{sort_dir}'. Allowed: asc, desc.")

    all_items = _state().items
    result = list(all_items) if include_archived else [i for i in all_items if not i.archived]

    if include_archived and sort_by is None:
        result = rules.sort_items(result, "archived_at", sort_dir or "desc")
    elif sort_by is not None:
        default_dir = "desc" if sort_by == "archived_at" else "asc"
        result = rules.sort_items(result, sort_by, sort_dir or default_dir)

    return {"items": result}


@app.get("/api/people")
def people():
    return {"people": rules.build_people(_state())}


@app.get("/api/flags")
def flags():
    return {"flags": rules.all_flags(_state())}


@app.post("/api/flags/{flag_id}/resolve")
def resolve_flag_route(flag_id: str, payload: FlagResolveRequest):
    with store.lock:
        s = _state()
        try:
            return flag_resolver.resolve_flag(s, flag_id, payload)
        except flag_resolver.FlagNotFoundError as e:
            raise HTTPException(404, str(e))
        except (flag_resolver.FlagConflictError, store.ContactConflictError) as e:
            raise HTTPException(409, str(e))
        except (flag_resolver.FlagValidationError, store.ContactValidationError) as e:
            raise HTTPException(400, str(e))


# ---------- contacts database ----------

@app.get("/api/contacts")
def get_contacts():
    with store.lock:
        return {"contacts": store.list_contacts()}


@app.post("/api/contacts", status_code=201)
def create_contact(payload: ContactCreate):
    with store.lock:
        try:
            contact = store.create_contact(
                name=payload.name,
                email=payload.email,
                organisation=payload.organisation,
                party_type=payload.party_type,
                escalation_contact_name=payload.escalation_contact_name,
                escalation_contact_email=payload.escalation_contact_email,
            )
        except store.ContactValidationError as e:
            raise HTTPException(422, str(e))
        except store.ContactConflictError as e:
            raise HTTPException(409, str(e))

        s = store.get()
        if s.settings is not None:
            s.contacts = store.list_contacts()
            rules.recompute(s)
            drafts.sync_person_draft(s, contact.name)
            store.save()
        return {"contact": contact}


@app.patch("/api/contacts/{contact_id}")
def patch_contact(contact_id: str, payload: ContactUpdate):
    with store.lock:
        updates = {field: getattr(payload, field) for field in payload.model_fields_set}
        try:
            contact, previous_name = store.update_contact(contact_id, updates)
        except store.ContactNotFoundError as e:
            raise HTTPException(404, str(e))
        except store.ContactValidationError as e:
            raise HTTPException(422, str(e))
        except store.ContactConflictError as e:
            raise HTTPException(409, str(e))

        s = store.get()
        if s.settings is not None:
            if previous_name != contact.name:
                for item in s.items:
                    if item.owed_by == previous_name:
                        item.owed_by = contact.name
                for draft in s.drafts:
                    if draft.person == previous_name and draft.status == "draft":
                        draft.person = contact.name
            s.contacts = store.list_contacts()
            rules.recompute(s)
            drafts.sync_person_draft(s, contact.name)
            if previous_name != contact.name:
                drafts.sync_person_draft(s, previous_name)
            store.save()
            return {"contact": contact, "flags": rules.all_flags(s)}
        return {"contact": contact, "flags": []}


# ---------- drafts ----------

def _find_draft(s: AppState, draft_id: str) -> Draft:
    d = next((d for d in s.drafts if d.id == draft_id), None)
    if d is None:
        raise HTTPException(404, f"Draft {draft_id} not found.")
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


@app.post("/api/drafts/batch")
def batch_generate_drafts(payload: BatchDraftRequest):
    if not any(i.strip() for i in payload.item_ids):
        raise HTTPException(400, "Select at least one item to draft.")
    with store.lock:
        s = _state()
        generated, skipped_items = drafts.batch_draft_items(s, payload.item_ids)
        store.save()
        return {
            "drafts": generated,
            "generated_count": len(generated),
            "skipped_count": len(skipped_items),
            "skipped_items": skipped_items,
        }


@app.post("/api/drafts/batch-delete")
def batch_delete_drafts_route(payload: BatchDeleteDraftsRequest):
    if not any(d.strip() for d in payload.draft_ids):
        raise HTTPException(400, "Select at least one draft to delete.")
    with store.lock:
        s = _state()
        deleted_ids, skipped_drafts = drafts.batch_delete_drafts(s, payload.draft_ids)
        if deleted_ids:
            store.save()
        return {
            "deleted_ids": deleted_ids,
            "deleted_count": len(deleted_ids),
            "skipped_count": len(skipped_drafts),
            "skipped_drafts": skipped_drafts,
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


@app.post("/api/drafts/{draft_id}/ai-edit")
def ai_edit(draft_id: str, payload: AIEditRequest):
    with store.lock:
        s = _state()
        d = _find_draft(s, draft_id)
        if d.status != "draft":
            raise HTTPException(409, f"Cannot AI-edit a draft with status {d.status}.")
        instruction = payload.instruction.strip()
        if not instruction:
            raise HTTPException(422, "Instruction must be a non-empty string.")
        try:
            return drafts.ai_edit_draft(
                s,
                d,
                instruction=instruction,
                tone=payload.tone,
                selected_text=payload.selected_text,
            )
        except ai.AIUnavailable:
            raise HTTPException(503, "AI edit unavailable. Draft unchanged; edit manually or retry.")


@app.post("/api/drafts/{draft_id}/ai-chat")
def ai_chat(draft_id: str, payload: AIChatRequest):
    with store.lock:
        s = _state()
        d = _find_draft(s, draft_id)
        if d.status != "draft":
            raise HTTPException(409, f"Cannot chat-edit a draft with status {d.status}.")
        instruction = payload.instruction.strip()
        if not instruction:
            raise HTTPException(422, "Instruction must be a non-empty string.")
        try:
            return drafts.ai_chat_draft(
                s,
                d,
                messages=payload.messages,
                instruction=instruction,
            )
        except ai.AIUnavailable:
            raise HTTPException(503, "AI chat unavailable. Draft unchanged; edit manually or retry.")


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


@app.delete("/api/drafts/{draft_id}")
def delete_draft(draft_id: str):
    with store.lock:
        s = _state()
        d = _find_draft(s, draft_id)
        if d.status == "approved":
            raise HTTPException(409, "Cannot delete an approved draft.")
        s.drafts = [x for x in s.drafts if x.id != draft_id]
        store.save()
        return {
            "deleted": True,
            "draft_id": d.id,
            "person": d.person,
            "item_ids": d.item_ids,
        }


@app.post("/api/drafts/{draft_id}/skip", deprecated=True)
def skip_draft(draft_id: str):
    """Legacy deprecated endpoint kept temporarily for backwards compatibility."""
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


@app.post("/api/items/{item_id}/recover")
def recover_item(item_id: str):
    with store.lock:
        s = _state()
        item = next((i for i in s.items if i.id == item_id), None)
        if item is None:
            raise HTTPException(404, f"Item {item_id} not found.")
        if not item.archived:
            raise HTTPException(409, f"Item {item_id} is not archived.")
        if item.archive_reason == "cancelled" or item.status.strip().lower() == "cancelled":
            raise HTTPException(409, f"Cancelled item {item_id} cannot be recovered.")
        item.status = "Open"
        item.date_received = None
        item.archived = False
        item.archived_at = None
        item.archive_reason = None
        rules.recompute(s)
        store.save()
        return {
            "item": {
                "id": item.id,
                "status": item.status,
                "stage": item.stage,
                "days_overdue": item.days_overdue,
                "date_received": None,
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

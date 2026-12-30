// Types mirror CONTRACT.md exactly. Fields marked "optional extra" are sent by the
// current backend but are not in the contract, so the UI treats them as optional.

export type Stage =
  | "reminder_1" | "reminder_2" | "escalate" | "wait"
  | "no_due_date" | "received" | "cancelled" | "not_overdue";

export type FlagType = "missing_email" | "missing_due_date" | "missing_escalation" | "inconsistent_dates" | "unknown_item";
export type ArchiveReason = "received" | "cancelled" | "manual";

/** Flag resolve actions (CONTRACT.md "Flag resolve action enum"). */
export type FlagAction = "set_recipient_email" | "set_escalation_contact" | "set_due_date" | "correct_dates" | "confirm_dates";

export interface Flag {
  id: string; item_id: string | null; person: string; type: FlagType; message: string;
  /** Drive the Resolve UI only from these two fields; never infer from the type. */
  resolvable: boolean; allowed_actions: FlagAction[];
}

/** POST /api/flags/{flag_id}/resolve request bodies. `note` is optional everywhere; never send an empty string. */
export type ResolveFlagPayload =
  | { action: "set_recipient_email"; email: string; note?: string }
  | { action: "set_escalation_contact"; email: string; name?: string; note?: string }
  | { action: "set_due_date"; due_date: string; note?: string }
  | { action: "correct_dates"; requested_date?: string; due_date?: string; note?: string }
  | { action: "confirm_dates"; note?: string };

export interface Summary {
  total: number; reminder_1: number; reminder_2: number; escalate: number; wait: number;
  no_due_date: number; received: number; cancelled: number; not_overdue: number; archived: number;
}

/** Optional extra on /api/summary: the Settings sheet values. */
export interface Settings {
  today: string; reminder_interval_days: number; reminders_before_escalation: number; heads_up_days: number | null;
}

export interface Item {
  id: string; project: string; item: string; type: string | null; owed_by: string;
  organisation: string | null; party_type: string | null; email: string | null; requested_by: string | null;
  date_requested: string | null; due_date: string | null; status: string; date_received: string | null;
  reminders_sent: number; last_reminder: string | null; priority: string | null; blocking: string | null;
  notes: string | null; stage: Stage; days_overdue: number | null;
  archived: boolean; archived_at: string | null; archive_reason: ArchiveReason | null; flags: Flag[];
}

export interface Person {
  name: string; email: string | null; organisation: string | null; party_type: string | null;
  stage: Stage; cc: string[]; item_ids: string[]; flags: Flag[];
  cc_names?: string[];               // optional extra: escalation contact names, sent only on escalation
}

export interface Draft {
  id: string; person: string; to: string | null; cc: string[]; from_name: string | null; stage: Stage;
  subject: string; body: string; item_ids: string[]; status: "draft" | "approved" | "skipped"; // skipped: legacy only
  validation: { ok: boolean; errors: string[] }; source: "ai" | "stub" | "template";
  provider?: string | null;          // optional extra: which AI provider wrote it
  generation_notes?: string[];       // optional extra: why AI text was replaced
}

export type ArchiveSortBy = "archived_at" | "due_date" | "project" | "owed_by" | "item" | "archive_reason";
export type SortDir = "asc" | "desc";

export interface DeleteDraftResult { deleted: boolean; draft_id: string; person: string; item_ids: string[] }

/** AI edit result: a proposal only. Nothing is saved until Apply (PATCH). */
export interface AiProposal {
  draft_id: string;
  proposed_subject: string | null;
  proposed_body: string | null;
  change_summary: string | null;
  validation: { ok: boolean; errors: string[] };
  source: "ai" | "stub" | "template";
  provider: string | null;
}
export interface AiEditRequest { instruction: string; tone?: string | null; selected_text?: string | null }

export interface RecoverResult {
  item: Pick<Item, "id" | "status" | "stage" | "days_overdue" | "date_received" | "archived" | "archived_at" | "archive_reason">;
  summary: Summary;
}

export type ContactSource = "excel" | "manual";
export interface Contact {
  id: string; name: string; email: string | null; organisation: string | null; party_type: string | null;
  escalation_contact_name: string | null; escalation_contact_email: string | null;
  created_at: string; updated_at: string; source: ContactSource;
}
export type ContactFields = Pick<Contact, "name" | "email" | "organisation" | "party_type" | "escalation_contact_name" | "escalation_contact_email">;


export interface AuditEntry {
  id: string; flag_id: string; flag_type: FlagType; action: FlagAction; item_id: string | null; person: string;
  old_value: Record<string, unknown>; new_value: Record<string, unknown>; resolved_at: string; note: string | null;
}

export interface ResolveFlagResult {
  resolved: boolean; flag_id: string;
  updated_item: Item | null; updated_contact: Contact | null;
  remaining_flags: Flag[]; summary: Summary;
  drafts_stale: boolean; stale_approved_draft_ids: string[]; warning: string | null;
  audit_entry: AuditEntry; message: string;
}

/** POST /api/drafts/batch ("Draft selected" on the Overdue page). */
export type BatchSkipReason =
  | "missing_email" | "wait" | "no_due_date" | "received" | "cancelled" | "archived" | "not_overdue" | "unknown_item";
export interface SkippedItem { item_id: string; reason: BatchSkipReason; message: string }
export interface BatchDraftResult {
  drafts: Draft[]; generated_count: number; skipped_count: number; skipped_items: SkippedItem[];
}

/** POST /api/drafts/batch-delete ("Delete selected" on the Email Drafts page). Partial success. */
export type BatchDeleteSkipReason = "approved" | "unknown_draft";
export interface SkippedDraft { draft_id: string; reason: BatchDeleteSkipReason; message: string }
export interface BatchDeleteResult {
  deleted_ids: string[]; deleted_count: number; skipped_count: number; skipped_drafts: SkippedDraft[];
}

export interface ReceivedResult {
  item: Pick<Item, "id" | "status" | "stage" | "date_received" | "archived" | "archived_at" | "archive_reason">;
  summary: Summary;
}

/** Error carrying the HTTP status, so callers can tell "no register yet" (409) from real failures. */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError("Can't reach the backend. Start it with: uvicorn main:app --port 8000", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status}).`, res.status);
  return data as T;
}

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body ?? {}),
});

export const api = {
  importFile(file: File) {
    const form = new FormData();
    form.append("file", file);
    return call<{ today: string; summary: Summary; flags: Flag[] }>("/api/import", { method: "POST", body: form });
  },
  summary: () => call<{ today: string; summary: Summary; settings?: Settings }>("/api/summary"),
  items: (includeArchived = false) =>
    call<{ items: Item[] }>(`/api/items${includeArchived ? "?include_archived=true" : ""}`),
  /** Archive view: backend-driven order. The caller must not re-sort. */
  archive: (sortBy: ArchiveSortBy, sortDir: SortDir) =>
    call<{ items: Item[] }>(`/api/items?include_archived=true&sort_by=${sortBy}&sort_dir=${sortDir}`),
  people: () => call<{ people: Person[] }>("/api/people"),
  /** Not in CONTRACT.md: lists drafts without generating. Used only to restore drafts after a reload. */
  listDrafts: () => call<{ drafts: Draft[] }>("/api/drafts"),
  /** Not in CONTRACT.md: AI mode badge. Optional; failures are ignored. */
  health: () => call<{ ai_mode: "live" | "stub"; providers?: string[] }>("/api/health"),
  batchDraft: (itemIds: string[]) => call<BatchDraftResult>("/api/drafts/batch", send("POST", { item_ids: itemIds })),
  batchDeleteDrafts: (draftIds: string[]) =>
    call<BatchDeleteResult>("/api/drafts/batch-delete", send("POST", { draft_ids: draftIds })),
  editDraft: (id: string, edit: { subject: string; body: string }) => call<Draft>(`/api/drafts/${id}`, send("PATCH", edit)),
  approve: (id: string) => call<Draft>(`/api/drafts/${id}/approve`, send("POST")),
  deleteDraft: (id: string) => call<DeleteDraftResult>(`/api/drafts/${id}`, { method: "DELETE" }),
  aiEdit: (id: string, req: AiEditRequest) => call<AiProposal>(`/api/drafts/${id}/ai-edit`, send("POST", req)),
  recover: (id: string) => call<RecoverResult>(`/api/items/${id}/recover`, send("POST")),
  contacts: () => call<{ contacts: Contact[] }>("/api/contacts"),
  createContact: (fields: Partial<ContactFields> & { name: string }) => call<{ contact: Contact }>("/api/contacts", send("POST", fields)),
  updateContact: (id: string, fields: Partial<ContactFields>) =>
    call<{ contact: Contact; flags: Flag[] }>(`/api/contacts/${encodeURIComponent(id)}`, send("PATCH", fields)),
  resolveFlag: (flagId: string, payload: ResolveFlagPayload) =>
    call<ResolveFlagResult>(`/api/flags/${encodeURIComponent(flagId)}/resolve`, send("POST", payload)),
  received: (id: string) => call<ReceivedResult>(`/api/items/${id}/received`, send("POST")),
};

// Types mirror CONTRACT.md exactly. Fields marked "optional extra" are sent by the
// current backend but are not in the contract, so the UI treats them as optional.

export type Stage =
  | "reminder_1" | "reminder_2" | "escalate" | "wait"
  | "no_due_date" | "received" | "cancelled" | "not_overdue";

export type FlagType = "missing_email" | "missing_due_date" | "missing_escalation" | "inconsistent_dates" | "unknown_item";
export type ArchiveReason = "received" | "cancelled" | "manual";
export type DraftSkipReason =
  | "missing_email" | "wait_stage" | "no_due_date" | "already_drafted" | "already_approved" | "already_skipped";

export interface Flag { item_id: string | null; person: string; type: FlagType; message: string }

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
  subject: string; body: string; item_ids: string[]; status: "draft" | "approved" | "skipped";
  validation: { ok: boolean; errors: string[] }; source: "ai" | "stub" | "template";
  provider?: string | null;          // optional extra: which AI provider wrote it
  generation_notes?: string[];       // optional extra: why AI text was replaced
}

export interface SkippedPerson { person: string; reason: DraftSkipReason; message: string }

export interface AutoDraftResult {
  generated_count: number; skipped_count: number; skipped_people: SkippedPerson[]; drafts: Draft[];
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
  people: () => call<{ people: Person[] }>("/api/people"),
  autoDraftAll: () => call<AutoDraftResult>("/api/drafts", send("POST")),
  /** Not in CONTRACT.md: lists drafts without generating. Used only to restore drafts after a reload. */
  listDrafts: () => call<{ drafts: Draft[] }>("/api/drafts"),
  /** Not in CONTRACT.md: AI mode badge. Optional; failures are ignored. */
  health: () => call<{ ai_mode: "live" | "stub"; providers?: string[] }>("/api/health"),
  editDraft: (id: string, edit: { subject: string; body: string }) => call<Draft>(`/api/drafts/${id}`, send("PATCH", edit)),
  approve: (id: string) => call<Draft>(`/api/drafts/${id}/approve`, send("POST")),
  skip: (id: string) => call<Draft>(`/api/drafts/${id}/skip`, send("POST")),
  received: (id: string) => call<ReceivedResult>(`/api/items/${id}/received`, send("POST")),
};

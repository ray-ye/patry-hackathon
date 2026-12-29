// Types mirror CONTRACT.md. Fields marked "additive" are prototype extras (see PLAN.md Known gaps).

export type Stage =
  | "reminder_1" | "reminder_2" | "escalate" | "wait"
  | "no_due_date" | "received" | "cancelled" | "not_overdue";

export type FlagType =
  | "missing_email" | "missing_due_date" | "missing_escalation"
  | "inconsistent_dates" | "unknown_item" | "mixed_requesters";

export interface Flag { item_id: string | null; person: string; type: FlagType; message: string }

export interface Summary {
  total: number; reminder_1: number; reminder_2: number; escalate: number; wait: number;
  no_due_date: number; received: number; cancelled: number; not_overdue: number;
}

export interface Settings { // additive
  today: string; reminder_interval_days: number; reminders_before_escalation: number; heads_up_days: number | null;
}

export interface Item {
  id: string; project: string; item: string; type: string | null; owed_by: string;
  organisation: string | null; party_type: string | null; email: string | null;
  requested_by: string | null; date_requested: string | null; due_date: string | null;
  status: string; reminders_sent: number; last_reminder: string | null; priority: string | null;
  blocking: string | null; notes: string | null; stage: Stage; days_overdue: number | null; flags: Flag[];
}

export interface Person {
  name: string; email: string | null; organisation: string | null; party_type: string | null;
  stage: Stage; cc: string[]; item_ids: string[]; flags: Flag[];
}

export interface Draft {
  id: string; person: string; to: string | null; cc: string[]; from_name: string | null; stage: Stage;
  subject: string; body: string; item_ids: string[]; status: "draft" | "approved" | "skipped";
  validation: { ok: boolean; errors: string[] }; source: "ai" | "stub" | "template";
  generation_notes: string[]; edited: boolean; provider: string | null; // additive
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error("Cannot reach the backend. Is it running on port 8000?");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const api = {
  health: () => call<{ ok: boolean; ai_mode: "live" | "stub"; providers: string[] }>("/api/health"),
  importFile: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return call<{ today: string; summary: Summary; flags: Flag[] }>("/api/import", { method: "POST", body: form });
  },
  summary: () => call<{ today: string; summary: Summary; settings: Settings }>("/api/summary"),
  items: () => call<{ items: Item[] }>("/api/items"),
  people: () => call<{ people: Person[] }>("/api/people"),
  flags: () => call<{ flags: Flag[] }>("/api/flags"),
  drafts: () => call<{ drafts: Draft[] }>("/api/drafts"),
  generateDrafts: () => call<{ drafts: Draft[] }>("/api/drafts", json("POST")),
  editDraft: (id: string, edit: { subject?: string; body?: string; to?: string }) =>
    call<Draft>(`/api/drafts/${id}`, json("PATCH", edit)),
  approve: (id: string) => call<Draft>(`/api/drafts/${id}/approve`, json("POST")),
  skip: (id: string) => call<Draft>(`/api/drafts/${id}/skip`, json("POST")),
  received: (id: string) =>
    call<{ item: { id: string; status: string; stage: Stage }; summary: Summary }>(`/api/items/${id}/received`, json("POST")),
  confirmDates: (id: string) => call<unknown>(`/api/items/${id}/confirm-dates`, json("POST")),
};

export const OVERDUE: Stage[] = ["escalate", "reminder_2", "reminder_1", "wait"];
export const ACTIONABLE: Stage[] = ["escalate", "reminder_2", "reminder_1"];

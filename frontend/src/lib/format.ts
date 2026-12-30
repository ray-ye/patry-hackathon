import type { ArchiveReason, DraftSkipReason, FlagType, Stage } from "../api";

// Dates from the API are plain YYYY-MM-DD. Formatting them in UTC stops a
// timezone from shifting "2026-12-07" to Dec 6.
const dateFmt = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const shortFmt = new Intl.DateTimeFormat("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
const numFmt = new Intl.NumberFormat("en-CA");

function toUtc(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
export const fmtDate = (iso: string | null | undefined) => (iso ? dateFmt.format(toUtc(iso)) : "None");
export const fmtShort = (iso: string | null | undefined) => (iso ? shortFmt.format(toUtc(iso)) : "None");
export const fmtNum = (n: number) => numFmt.format(n);
export const plural = (n: number, one: string, many = `${one}s`) => `${fmtNum(n)} ${n === 1 ? one : many}`;

export const OVERDUE_STAGES: Stage[] = ["escalate", "reminder_2", "reminder_1", "wait"];
/** Stages with a solid color of their own (see --stage-* in index.css). */
export const COLORED_STAGES: readonly Stage[] = OVERDUE_STAGES;
export const stageColor = (s: Stage) => `var(--stage-${s})`;
export const stageInk = (s: Stage) => `var(--stage-${s}-ink)`;
export const EMAIL_STAGES: Stage[] = ["escalate", "reminder_2", "reminder_1"];
export const STAGE_RANK: Record<Stage, number> = {
  escalate: 0, reminder_2: 1, reminder_1: 2, wait: 3, no_due_date: 4, not_overdue: 5, received: 6, cancelled: 7,
};

export const STAGE_LABEL: Record<Stage, string> = {
  escalate: "Escalate", reminder_2: "Firm reminder", reminder_1: "Friendly reminder", wait: "Waiting",
  no_due_date: "No due date", received: "Received", cancelled: "Cancelled", not_overdue: "Not overdue",
};

export const FLAG_LABEL: Record<FlagType, string> = {
  missing_email: "Missing email", missing_due_date: "Missing due date", missing_escalation: "No escalation contact",
  inconsistent_dates: "Inconsistent dates", unknown_item: "Unknown item",
};

export const FLAG_HELP: Record<FlagType, string> = {
  missing_email: "No address on file, so no draft is written. Add an email in the register and re-upload.",
  missing_due_date: "Open item with no due date. It can't be chased until someone adds a date.",
  missing_escalation: "Escalation is due but there is nobody to copy. The draft goes out with no CC.",
  inconsistent_dates: "Due date is before the requested date. The item stays in the draft; check the date.",
  unknown_item: "A reply mentioned an item that isn't in the register.",
};

export const SKIP_LABEL: Record<DraftSkipReason, string> = {
  missing_email: "No email address", wait_stage: "Reminded recently, waiting", no_due_date: "No due date",
  already_drafted: "Draft already exists", already_approved: "Already approved", already_skipped: "Skipped earlier",
};

export const ARCHIVE_LABEL: Record<ArchiveReason, string> = { received: "Received", cancelled: "Cancelled", manual: "Archived" };

export const PROVIDER_LABEL: Record<string, string> = {
  gemini: "Gemini", groq: "Groq", anthropic: "Claude Haiku", openai: "OpenAI",
};

/** Natural, case-insensitive A-Z: "Project 2" sorts before "Project 10". */
const collator = new Intl.Collator("en-CA", { numeric: true, sensitivity: "base" });
export const natCmp = (a: string, b: string) => collator.compare(a, b);

/** High first. Unknown or blank priorities sort last (rank undefined). */
export const PRIORITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
export const priorityRank = (p: string | null | undefined) => (p ? PRIORITY_RANK[p.trim().toLowerCase()] : undefined);

/** Compare two optional values with blanks last; ties fall through to 0. */
export function blanksLast<T>(a: T | null | undefined, b: T | null | undefined, cmp: (x: T, y: T) => number) {
  const na = a === null || a === undefined || a === "";
  const nb = b === null || b === undefined || b === "";
  if (na || nb) return na === nb ? 0 : na ? 1 : -1;
  return cmp(a as T, b as T);
}

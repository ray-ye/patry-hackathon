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

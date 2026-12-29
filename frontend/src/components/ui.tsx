import type { ReactNode } from "react";
import type { Draft, FlagType, Stage } from "../api";

export const STAGE_LABEL: Record<Stage, string> = {
  escalate: "Escalate", reminder_2: "Reminder 2 · firm", reminder_1: "Reminder 1 · friendly", wait: "Wait",
  no_due_date: "No due date", received: "Received", cancelled: "Cancelled", not_overdue: "Not overdue",
};

const STAGE_STYLE: Record<Stage, string> = {
  escalate: "bg-red-100 text-red-800 ring-red-200",
  reminder_2: "bg-orange-100 text-orange-800 ring-orange-200",
  reminder_1: "bg-sky-100 text-sky-800 ring-sky-200",
  wait: "bg-stone-200 text-stone-700 ring-stone-300",
  no_due_date: "bg-yellow-100 text-yellow-800 ring-yellow-200",
  received: "bg-emerald-100 text-emerald-800 ring-emerald-200",
  cancelled: "bg-stone-100 text-stone-500 ring-stone-200",
  not_overdue: "bg-white text-stone-600 ring-stone-200",
};

export function StageBadge({ stage, short }: { stage: Stage; short?: boolean }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${STAGE_STYLE[stage]}`}>
      {short ? STAGE_LABEL[stage].split(" ·")[0] : STAGE_LABEL[stage]}
    </span>
  );
}

export const FLAG_LABEL: Record<FlagType, string> = {
  missing_email: "Missing email", missing_due_date: "Missing due date", missing_escalation: "No escalation contact",
  inconsistent_dates: "Inconsistent dates", unknown_item: "Unknown item", mixed_requesters: "Mixed requesters",
};

export function FlagBadge({ type }: { type: FlagType }) {
  return (
    <span className="inline-flex whitespace-nowrap rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900 ring-1 ring-amber-300">
      ⚑ {FLAG_LABEL[type]}
    </span>
  );
}

const PROVIDER_LABEL: Record<string, string> = {
  gemini: "Gemini", groq: "Groq", anthropic: "Claude Haiku", openai: "OpenAI",
};
export const providerLabel = (p: string) => PROVIDER_LABEL[p] ?? p;

export function SourceBadge({ source, provider }: { source: Draft["source"]; provider?: string | null }) {
  if (source === "ai") return <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-xs font-semibold text-white">AI-written{provider ? ` · ${providerLabel(provider)}` : ""}</span>;
  if (source === "stub") return <span className="rounded bg-amber-500 px-1.5 py-0.5 text-xs font-semibold text-white">STUB · not AI</span>;
  return <span className="rounded bg-orange-600 px-1.5 py-0.5 text-xs font-semibold text-white">FALLBACK TEMPLATE</span>;
}

export function Button({ children, onClick, disabled, variant = "secondary", title }: {
  children: ReactNode; onClick?: () => void; disabled?: boolean; title?: string;
  variant?: "primary" | "secondary" | "danger" | "ghost";
}) {
  const styles = {
    primary: "bg-stone-900 text-white hover:bg-stone-700",
    secondary: "bg-white text-stone-800 ring-1 ring-stone-300 hover:bg-stone-50",
    danger: "bg-white text-red-700 ring-1 ring-red-200 hover:bg-red-50",
    ghost: "text-stone-600 hover:bg-stone-200",
  }[variant];
  return (
    <button type="button" title={title} onClick={onClick} disabled={disabled}
      className={`rounded-md px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${styles}`}>
      {children}
    </button>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-lg bg-white shadow-sm ring-1 ring-stone-200 ${className}`}>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-stone-300 p-8 text-center text-sm text-stone-500">{children}</div>;
}

export function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
}

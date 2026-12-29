import { CheckCircle, Robot, Warning, WarningCircle, X } from "@phosphor-icons/react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { Draft, FlagType, Stage } from "../api";
import { FLAG_LABEL, PROVIDER_LABEL, STAGE_LABEL } from "../lib/format";

export const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

type Variant = "primary" | "secondary" | "ghost" | "danger";
const VARIANT: Record<Variant, string> = {
  primary: "bg-cta text-cta-ink hover:bg-cta-hover border border-transparent",
  secondary: "bg-surface text-ink border border-line-strong hover:bg-surface-2",
  ghost: "text-ink-2 border border-transparent hover:bg-surface-2 hover:text-ink",
  danger: "bg-surface text-danger border border-line-strong hover:bg-danger-soft",
};

export function Button({ variant = "secondary", size = "md", className = "", children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" }) {
  const pad = size === "sm" ? "px-2.5 py-1 text-[13px]" : "px-3.5 py-2 text-sm";
  return (
    <button type="button" {...rest}
      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-btn font-medium transition-[background-color,color,border-color,transform] active:translate-y-px disabled:pointer-events-none disabled:opacity-45 ${pad} ${VARIANT[variant]} ${focusRing} ${className}`}>
      {children}
    </button>
  );
}

export function StageBadge({ stage }: { stage: Stage }) {
  return (
    <span
      style={{ background: `var(--st-${stage}-bg)`, color: `var(--st-${stage}-fg)` }}
      className={`inline-flex items-center whitespace-nowrap rounded-badge px-2 py-0.5 text-xs font-medium ${stage === "not_overdue" ? "border border-line" : ""}`}>
      {STAGE_LABEL[stage]}
    </span>
  );
}

export function FlagBadge({ type }: { type: FlagType }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-badge bg-warn-soft px-1.5 py-0.5 text-xs font-medium text-warn">
      <Warning size={12} weight="bold" aria-hidden="true" />{FLAG_LABEL[type]}
    </span>
  );
}

/** Says plainly where draft text came from. Stub and template are never presented as AI. */
export function SourceBadge({ draft }: { draft: Pick<Draft, "source" | "provider"> }) {
  if (draft.source === "ai") {
    const p = draft.provider ? PROVIDER_LABEL[draft.provider] ?? draft.provider : null;
    return (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-badge bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent">
        <Robot size={12} weight="bold" aria-hidden="true" />AI{p ? `: ${p}` : ""}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-badge border border-line-strong px-1.5 py-0.5 text-xs font-semibold text-ink-2">
      {draft.source === "stub" ? "STUB, not AI" : "Fallback template"}
    </span>
  );
}

export function ValidationPill({ ok, count }: { ok: boolean; count: number }) {
  return ok ? (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-ok">
      <CheckCircle size={14} weight="fill" aria-hidden="true" />Checks passed
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-danger">
      <WarningCircle size={14} weight="fill" aria-hidden="true" />{count} issue{count === 1 ? "" : "s"}
    </span>
  );
}

export function StatusPill({ status }: { status: Draft["status"] }) {
  const style = {
    draft: "border border-line-strong text-ink-2",
    approved: "bg-ok-soft text-ok",
    skipped: "bg-surface-2 text-muted",
  }[status];
  const label = { draft: "Draft", approved: "Approved", skipped: "Skipped" }[status];
  return <span className={`inline-flex whitespace-nowrap rounded-badge px-1.5 py-0.5 text-xs font-medium ${style}`}>{label}</span>;
}

export function Panel({ children, className = "", as: Tag = "section" }:
  { children: ReactNode; className?: string; as?: "section" | "div" | "article" }) {
  return <Tag className={`rounded-card border border-line bg-surface shadow-card ${className}`}>{children}</Tag>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="display text-2xl text-ink sm:text-[28px]">{title}</h1>
        {description && <p className="mt-1 max-w-[65ch] text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-card border border-dashed border-line-strong px-6 py-14 text-center">
      {icon && <div className="mb-3 text-muted" aria-hidden="true">{icon}</div>}
      <p className="font-semibold text-ink">{title}</p>
      {body && <p className="mt-1 max-w-[52ch] text-sm text-muted">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function InlineError({ message, onDismiss, action }: { message: string; onDismiss?: () => void; action?: ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-card border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
      <WarningCircle size={18} weight="fill" className="mt-px shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1 break-words">{message}</p>
      {action}
      {onDismiss && (
        <button type="button" onClick={onDismiss} aria-label="Dismiss error" className={`rounded-btn p-0.5 hover:bg-danger/10 ${focusRing}`}>
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-card bg-surface-2 ${className}`} />;
}

/** Loading placeholder shaped like a page: header, KPI row, two panels. */
export function PageSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading…">
      <Skeleton className="h-9 w-56" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4"><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /></div>
      <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-64" /><Skeleton className="h-64" /></div>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }:
  { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-btn border border-line bg-surface-2 p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)}
          className={`rounded-btn px-3 py-1.5 text-sm font-medium transition-colors ${focusRing} ${value === o.value ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Compact select whose visible label shares the control's hit area. */
export function SelectField({ label, value, onChange, options, name }:
  { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; name: string }) {
  return (
    <label className="inline-flex items-center gap-2 rounded-input border border-line bg-surface py-1 pl-3 pr-1 text-sm focus-within:outline-2 focus-within:outline-accent">
      <span className="whitespace-nowrap text-muted">{label}</span>
      <select name={name} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off"
        className="max-w-[16rem] cursor-pointer truncate rounded-input bg-transparent py-1 pr-1 text-ink outline-none">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

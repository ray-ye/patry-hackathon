import { Robot, Warning, WarningCircle, X } from "@phosphor-icons/react";
import { useCallback, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { Draft, FlagType, Stage } from "../api";
import { COLORED_STAGES, FLAG_LABEL, PROVIDER_LABEL, STAGE_LABEL, stageColor, stageInk } from "../lib/format";

export const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

/**
 * Shared press feedback for anything clickable: pointer cursor, a short colour and
 * shadow transition, and a slight press-in. Movement is motion-safe only, so it is
 * skipped under prefers-reduced-motion. Properties are listed, never "all".
 */
export const interactive =
  "cursor-pointer transition-[background-color,color,border-color,box-shadow,scale,translate] duration-150 ease-out motion-safe:active:scale-[0.98]";

type Variant = "primary" | "secondary" | "ghost" | "danger";
// enabled: keeps hover styling off disabled buttons, which show a not-allowed cursor instead.
const VARIANT: Record<Variant, string> = {
  primary: "bg-cta text-cta-ink border border-transparent enabled:hover:bg-cta-hover enabled:hover:shadow-lift motion-safe:enabled:hover:-translate-y-px",
  secondary: "bg-surface text-ink border border-line-strong enabled:hover:border-muted enabled:hover:bg-surface-2 enabled:hover:shadow-lift motion-safe:enabled:hover:-translate-y-px",
  ghost: "text-ink-2 border border-transparent enabled:hover:bg-surface-2 enabled:hover:text-ink",
  danger: "bg-surface text-danger border border-line-strong enabled:hover:border-danger/40 enabled:hover:bg-danger-soft",
};
// Same looks for links styled as buttons (links have no disabled state). Written out in
// full because Tailwind only generates class names it finds literally in the source.
const LINK_VARIANT: Record<"primary" | "secondary", string> = {
  primary: "bg-cta text-cta-ink border border-transparent hover:bg-cta-hover hover:shadow-lift motion-safe:hover:-translate-y-px",
  secondary: "bg-surface text-ink border border-line-strong hover:border-muted hover:bg-surface-2 hover:shadow-lift motion-safe:hover:-translate-y-px",
};
const SIZE = { sm: "px-2.5 py-1 text-[13px]", md: "px-3.5 py-2 text-sm" };

/** Button look as a class string, for links that should look like buttons. */
export function buttonClass(variant: "primary" | "secondary" = "secondary", size: "sm" | "md" = "md") {
  const v = LINK_VARIANT[variant];
  return `inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-btn font-medium ${interactive} ${SIZE[size]} ${v} ${focusRing}`;
}

export function Button({ variant = "secondary", size = "md", className = "", children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" }) {
  return (
    <button type="button" {...rest}
      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-btn font-medium ${interactive} disabled:cursor-not-allowed disabled:opacity-45 disabled:active:scale-100 ${SIZE[size]} ${VARIANT[variant]} ${focusRing} ${className}`}>
      {children}
    </button>
  );
}

/** Stage name on its stage color. The four chase stages are solid; the rest stay quiet. */
export function StageBadge({ stage }: { stage: Stage }) {
  const solid = COLORED_STAGES.includes(stage);
  return (
    <span
      style={solid ? { background: stageColor(stage), color: stageInk(stage) } : { background: `var(--st-${stage}-bg)`, color: `var(--st-${stage}-fg)` }}
      className={`inline-flex items-center whitespace-nowrap rounded-badge px-2 py-0.5 text-xs font-semibold ${stage === "not_overdue" ? "border border-line" : ""}`}>
      {STAGE_LABEL[stage]}
    </span>
  );
}

/** Small square in a stage color, always shown next to the stage name. */
export function StageSwatch({ stage }: { stage: Stage }) {
  return <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-[3px]" style={{ background: stageColor(stage) }} />;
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

/** Shown only when a draft fails its checks. A passing draft needs no badge. */
export function ValidationPill({ ok, count }: { ok: boolean; count: number }) {
  if (ok) return null;
  return (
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
        <button type="button" onClick={onDismiss} aria-label="Dismiss error" className={`rounded-btn p-0.5 hover:bg-danger/10 ${interactive} ${focusRing}`}>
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
          className={`rounded-btn px-3 py-1.5 text-sm font-medium ${interactive} ${focusRing} ${value === o.value ? "bg-surface text-ink shadow-sm" : "text-muted hover:bg-surface hover:text-ink"}`}>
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
    <label className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-2 rounded-input border border-line bg-surface py-1 pl-3 pr-1 text-sm transition-[border-color] duration-150 hover:border-line-strong focus-within:outline-2 focus-within:outline-accent">
      <span className="whitespace-nowrap text-muted">{label}</span>
      <select name={name} value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off"
        className="min-w-0 max-w-[16rem] cursor-pointer truncate rounded-input bg-transparent py-1 pr-1 text-ink outline-none">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

/**
 * Vertical scroll region. Keyboard reachable (it takes focus and scrolls with the
 * arrow keys), named for screen readers, and shows a bottom fade while more
 * content sits below. The fade is only a cue; the native scrollbar stays.
 */
export function ScrollArea({ label, className = "", maxHeight, fade = "surface", children }:
  { label: string; className?: string; maxHeight: string; fade?: "surface" | "canvas"; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const check = useCallback(() => {
    const el = ref.current;
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 2);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [check, children]);
  return (
    <div className="relative">
      <div ref={ref} role="region" aria-label={label} tabIndex={0} onScroll={check}
        className={`relative overflow-y-auto overscroll-contain [scrollbar-gutter:stable] ${focusRing} ${className}`} style={{ maxHeight }}>
        {children}
      </div>
      <div aria-hidden="true"
        className={`pointer-events-none absolute inset-x-0 bottom-0 h-6 rounded-b-[inherit] bg-gradient-to-t ${fade === "canvas" ? "from-canvas" : "from-surface"} to-transparent transition-[opacity] duration-150 ${more ? "opacity-100" : "opacity-0"}`} />
    </div>
  );
}

/**
 * Confirmation step before a destructive or state-changing action. Native <dialog>
 * with showModal(): focus moves into it, Escape cancels, and the page behind is inert.
 * Cancel gets initial focus so Enter never confirms by accident.
 */
export function ConfirmDialog({ open, title, children, confirmLabel, busyLabel, busy = false, tone = "primary", error, onConfirm, onCancel }: {
  open: boolean; title: string; children: ReactNode; confirmLabel: string; busyLabel?: string; busy?: boolean;
  tone?: "primary" | "danger"; error?: string | null; onConfirm: () => void; onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const bodyId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-labelledby={titleId} aria-describedby={bodyId}
      onCancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }}
      onClick={(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}
      className="m-auto w-[min(30rem,calc(100vw-2rem))] rounded-card border border-line bg-surface p-0 text-ink shadow-float backdrop:bg-[rgb(20_20_19/0.45)]">
      {open && (
        <div className="space-y-4 p-5">
          <h2 id={titleId} className="display text-lg text-ink">{title}</h2>
          <div id={bodyId} className="space-y-2 text-sm leading-relaxed text-ink-2">{children}</div>
          {error && <InlineError message={error} />}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={onCancel} disabled={busy} autoFocus>Cancel</Button>
            <Button variant={tone} onClick={onConfirm} disabled={busy}>{busy ? (busyLabel ?? "Working…") : confirmLabel}</Button>
          </div>
        </div>
      )}
    </dialog>
  );
}

/** Native checkbox. A disabled one shows its reason as a tooltip and in its accessible name. */
export function Checkbox({ checked, onChange, label, disabledReason }: {
  checked: boolean; onChange: (checked: boolean) => void; label: string; disabledReason?: string;
}) {
  const disabled = Boolean(disabledReason);
  return (
    <span className="inline-flex" title={disabledReason}>
      <input type="checkbox" checked={!disabled && checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)}
        aria-label={disabled ? `${label} (unavailable: ${disabledReason})` : label}
        className={`size-4 shrink-0 accent-accent ${disabled ? "cursor-not-allowed opacity-40" : "cursor-pointer"} ${focusRing}`} />
    </span>
  );
}

/**
 * Callback ref plus the element's height while it is position: sticky (0 when it
 * is not, e.g. on small screens), so content below can stick just under it.
 */
export function useStickyHeight<T extends HTMLElement>() {
  const [el, setEl] = useState<T | null>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!el) return;
    const measure = () => setHeight(getComputedStyle(el).position === "sticky" ? el.offsetHeight : 0);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => { ro.disconnect(); window.removeEventListener("resize", measure); };
  }, [el]);
  return [setEl, height] as const;
}

/** Page toolbar that sticks under the top bar (h-14) from md up, edge to edge. */
export const stickyToolbar =
  "z-20 -mx-4 space-y-2 bg-canvas px-4 py-3 sm:-mx-6 sm:px-6 md:sticky md:top-14 md:border-b md:border-line lg:-mx-8 lg:px-8";

/** True when a click landed on a control inside a clickable row, so the row ignores it. */
export const fromControl = (e: { target: EventTarget }) =>
  e.target instanceof Element && Boolean(e.target.closest("button, a, input, select, textarea, label, summary"));

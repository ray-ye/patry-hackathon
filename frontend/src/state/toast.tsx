import { CheckCircle, CircleNotch, WarningCircle, X } from "@phosphor-icons/react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useHints } from "./hints";

// Notifications (toasts). Short confirmations for actions: drafting, approving,
// deleting, archiving, recovering, saving. Bottom-right, in one column with the
// first-time hint card (hint at the bottom, notifications stacked above), so the
// two never overlap.

export type ToastTone = "pending" | "success" | "warn" | "error";
export interface ToastInput { tone: ToastTone; title: string; body?: string }
interface Toast extends ToastInput { id: number }

interface ToastApi {
  /** Shows a toast and returns its id. */
  notify: (t: ToastInput) => number;
  /** Replaces a toast's content in place, e.g. "Drafting..." -> "2 drafts created". */
  update: (id: number, t: ToastInput) => void;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastApi>({ notify: () => 0, update: () => {}, dismiss: () => {} });
export const useToast = () => useContext(ToastContext);

const MAX_VISIBLE = 3;
const LIFETIME: Record<ToastTone, number | null> = { pending: null, success: 5000, warn: 7000, error: 8000 };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const { card: hintCard } = useHints();
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const notify = useCallback((t: ToastInput) => {
    const id = nextId.current++;
    setToasts((ts) => [...ts, { ...t, id }].slice(-MAX_VISIBLE));
    return id;
  }, []);
  const update = useCallback((id: number, t: ToastInput) => {
    setToasts((ts) => (ts.some((x) => x.id === id) ? ts.map((x) => (x.id === id ? { ...t, id } : x)) : [...ts, { ...t, id }].slice(-MAX_VISIBLE)));
  }, []);

  return (
    <ToastContext.Provider value={{ notify, update, dismiss }}>
      {children}
      <div className="pointer-events-none fixed bottom-5 right-5 z-50 flex w-[min(22rem,calc(100vw-2.5rem))] flex-col gap-2">
        <ol aria-label="Notifications" className="flex flex-col gap-2 empty:hidden">
          {toasts.map((t) => <ToastCard key={t.id} toast={t} onDismiss={() => dismiss(t.id)} />)}
        </ol>
        {hintCard}
      </div>
    </ToastContext.Provider>
  );
}

function ToastCard({ toast, onDismiss }: { toast: Toast; onDismiss: () => void }) {
  const paused = useRef(false);
  // Auto-dismiss (not while pending, and paused on hover or focus).
  useEffect(() => {
    const life = LIFETIME[toast.tone];
    if (life === null) return;
    let left = life;
    const id = window.setInterval(() => {
      if (paused.current) return;
      left -= 250;
      if (left <= 0) onDismiss();
    }, 250);
    return () => window.clearInterval(id);
  }, [toast.tone, toast.title, onDismiss]);

  const icon = toast.tone === "pending"
    ? <CircleNotch size={18} weight="bold" className="shrink-0 text-muted motion-safe:animate-spin" aria-hidden="true" />
    : toast.tone === "success"
      ? <CheckCircle size={18} weight="fill" className="shrink-0 text-ok" aria-hidden="true" />
      : <WarningCircle size={18} weight="fill" className={`shrink-0 ${toast.tone === "warn" ? "text-warn" : "text-danger"}`} aria-hidden="true" />;

  return (
    <li role={toast.tone === "error" ? "alert" : "status"} aria-live={toast.tone === "error" ? "assertive" : "polite"}
      onMouseEnter={() => { paused.current = true; }} onMouseLeave={() => { paused.current = false; }}
      onFocus={() => { paused.current = true; }} onBlur={() => { paused.current = false; }}
      className="pointer-events-auto flex items-start gap-2.5 rounded-card border border-line bg-surface px-3.5 py-3 shadow-float motion-safe:animate-[toast-in_160ms_ease-out]">
      <span className="mt-px">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">{toast.title}</p>
        {toast.body && <p className="mt-0.5 text-xs leading-relaxed text-muted">{toast.body}</p>}
      </div>
      {toast.tone !== "pending" && (
        <button type="button" onClick={onDismiss} aria-label="Dismiss notification"
          className="-m-0.5 cursor-pointer rounded-btn p-0.5 text-muted transition-[background-color,color] duration-150 hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

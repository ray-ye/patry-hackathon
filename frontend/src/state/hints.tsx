import { X } from "@phosphor-icons/react";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

// First-time hints (CONTRACT.md "First-time hints popup"). Client only: seen events
// live in localStorage; no backend. One hint at a time, bottom-right, never modal.

export type HintEvent =
  | "first_upload" | "first_batch_draft" | "first_mark_received" | "first_approve_draft"
  | "first_delete_draft" | "first_batch_delete_drafts" | "first_flag_seen" | "first_ai_edit" | "first_contact_edit"
  | "first_recover_archived" | "first_reply_parse" | "first_resolve_flag";

interface Hint { id: string; title: string; body: string; event: HintEvent; dismiss_label: string }

export const STORAGE_KEY = "chaseboard_seen_hints_v1";
const AUTO_DISMISS_MS = 9000;

const HINTS: Record<HintEvent, Hint> = {
  first_upload: { id: "hint-first-upload", event: "first_upload", dismiss_label: "Got it",
    title: "Register loaded", body: "Overdue items are grouped by project and by person." },
  first_batch_draft: { id: "hint-first-batch-draft", event: "first_batch_draft", dismiss_label: "Got it",
    title: "Drafted from your selection", body: "Selected items for the same contact share one email at the highest stage. Review before approving. Nothing sends automatically." },
  first_mark_received: { id: "hint-first-mark-received", event: "first_mark_received", dismiss_label: "Got it",
    title: "Item archived", body: "It left the overdue list. Find it any time in Archive." },
  first_approve_draft: { id: "hint-first-approve-draft", event: "first_approve_draft", dismiss_label: "Got it",
    title: "Draft approved", body: "Approval is saved only. The email is not sent." },
  first_delete_draft: { id: "hint-first-delete-draft", event: "first_delete_draft", dismiss_label: "Got it",
    title: "Draft deleted", body: "The items stay overdue until marked received. Draft selected on the Overdue page can draft them again." },
  first_batch_delete_drafts: { id: "hint-first-batch-delete-drafts", event: "first_batch_delete_drafts", dismiss_label: "Got it",
    title: "Drafts deleted", body: "Approved drafts are always protected and skipped. The items stay overdue until marked received." },
  first_flag_seen: { id: "hint-first-flag-seen", event: "first_flag_seen", dismiss_label: "Got it",
    title: "Flags, not guesses", body: "Missing or inconsistent data is flagged here instead of guessed." },
  first_resolve_flag: { id: "hint-first-resolve-flag", event: "first_resolve_flag", dismiss_label: "Got it",
    title: "Flag resolved", body: "Your correction is saved, stages and flags are recomputed, and draft eligibility updates. Nothing is sent." },
  first_ai_edit: { id: "hint-first-ai-edit", event: "first_ai_edit", dismiss_label: "Got it",
    title: "AI proposed a revision", body: "It was written from the register facts. Apply saves it; Reject discards it." },
  first_contact_edit: { id: "hint-first-contact-edit", event: "first_contact_edit", dismiss_label: "Got it",
    title: "Contact saved", body: "Saved to the database. Flags, recipients and CCs updated automatically." },
  first_recover_archived: { id: "hint-first-recover-archived", event: "first_recover_archived", dismiss_label: "Got it",
    title: "Item recovered", body: "It's Open again. Select it on the Overdue page and press Draft selected if you want a draft." },
  // Reply Inbox is not built yet, so nothing triggers this one.
  first_reply_parse: { id: "hint-first-reply-parse", event: "first_reply_parse", dismiss_label: "Got it",
    title: "Review before applying", body: "Proposed updates from a reply need your approval before they change anything." },
};

function readSeen(): HintEvent[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function writeSeen(seen: HintEvent[]) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(seen)); } catch { /* private mode: hints just repeat */ }
}

// The current hint card is rendered by ToastProvider, at the bottom of the shared
// bottom-right column, so hints and notifications never overlap.
const HintsContext = createContext<{ trigger: (e: HintEvent) => void; reset: () => void; card: ReactNode }>({ trigger: () => {}, reset: () => {}, card: null });
export const useHints = () => useContext(HintsContext);

export function HintsProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<Hint[]>([]);

  // ?reset_hints=1 clears seen hints on load, then the param is removed from the URL.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("reset_hints") === "1") {
      localStorage.removeItem(STORAGE_KEY);
      url.searchParams.delete("reset_hints");
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    }
  }, []);

  const trigger = useCallback((event: HintEvent) => {
    const seen = readSeen();
    if (seen.includes(event)) return;
    writeSeen([...seen, event]); // mark on show, so it never repeats even if the tab closes
    setQueue((q) => (q.some((h) => h.event === event) ? q : [...q, HINTS[event]]));
  }, []);

  const reset = useCallback(() => { localStorage.removeItem(STORAGE_KEY); setQueue([]); }, []);
  const dismiss = useCallback(() => setQueue((q) => q.slice(1)), []);

  return (
    <HintsContext.Provider value={{ trigger, reset, card: queue[0]
      ? <div aria-live="polite" role="status"><HintCard key={queue[0].id} hint={queue[0]} onDismiss={dismiss} remaining={queue.length - 1} /></div>
      : null }}>
      {children}
    </HintsContext.Provider>
  );
}

function HintCard({ hint, onDismiss, remaining }: { hint: Hint; onDismiss: () => void; remaining: number }) {
  const paused = useRef(false);
  useEffect(() => {
    let left = AUTO_DISMISS_MS;
    const tick = 250;
    const id = window.setInterval(() => {
      if (paused.current) return;
      left -= tick;
      if (left <= 0) onDismiss();
    }, tick);
    return () => window.clearInterval(id);
  }, [onDismiss]);

  const pause = () => { paused.current = true; };
  const resume = () => { paused.current = false; };

  return (
    <div
      onMouseEnter={pause} onMouseLeave={resume} onFocus={pause} onBlur={resume}
      className="pointer-events-auto rounded-card border border-line bg-surface p-4 text-ink shadow-float motion-safe:animate-[hint-in_240ms_cubic-bezier(0.16,1,0.3,1)]"
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{hint.title}</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">{hint.body}</p>
        </div>
        <button type="button" onClick={onDismiss} aria-label="Dismiss hint"
          className="-m-1 rounded-btn p-1 text-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <div className="mt-3 flex items-center justify-between">
        <span className="text-xs text-muted">{remaining > 0 ? `${remaining} more tip${remaining > 1 ? "s" : ""}` : ""}</span>
        <button type="button" onClick={onDismiss}
          className="rounded-btn bg-cta px-3 py-1.5 text-sm font-medium text-cta-ink transition-colors hover:bg-cta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
          {hint.dismiss_label}
        </button>
      </div>
    </div>
  );
}

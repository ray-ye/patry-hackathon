import { ArrowClockwise, CheckCircle, PaperPlaneRight, Sparkle, WarningCircle, X } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";
import { api, type AiProposal, type Draft } from "../api";
import { useData, type ChatTurn } from "../state/data";
import { useHints } from "../state/hints";
import { Button, InlineError, SelectField, SourceBadge, focusRing } from "./ui";

// AI edit and AI side chat (CONTRACT.md). Both return proposals only: the stored
// draft changes only when the Project Manager presses Apply, which calls
// PATCH /api/drafts/{id} and reruns validation server-side.

const TONES = [
  { value: "", label: "Keep current" },
  { value: "friendly", label: "Friendly" },
  { value: "firm", label: "Firm" },
  { value: "concise", label: "Concise" },
  { value: "neutral", label: "Neutral" },
];
const STARTERS = ["Make shorter", "Soften tone", "Highlight blocking impact"];

/** A chat proposal the Project Manager has not applied or rejected yet. */
export const pendingTurn = (turns: ChatTurn[] | undefined) =>
  [...(turns ?? [])].reverse().find((t) => t.role === "assistant" && t.proposal?.proposed_body != null && !t.outcome);

/** Proposed subject/body with change summary and validation. Apply is blocked when validation fails. */
export function ProposalCard({ proposal, onApply, onReject, busy, compact = false }: {
  proposal: AiProposal; onApply: () => void; onReject: () => void; busy: boolean; compact?: boolean;
}) {
  const ok = proposal.validation.ok;
  return (
    <div className={`space-y-3 rounded-input border ${ok ? "border-line-strong" : "border-danger/40"} bg-surface p-3`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-ink"><Sparkle size={14} weight="fill" aria-hidden="true" />Proposed revision</p>
        <span className="ml-auto"><SourceBadge draft={proposal} /></span>
      </div>
      {proposal.change_summary && <p className="text-sm text-ink-2">{proposal.change_summary}</p>}
      {proposal.proposed_subject && (
        <p className="text-sm"><span className="text-muted">Subject: </span><span className="font-medium text-ink">{proposal.proposed_subject}</span></p>
      )}
      {proposal.proposed_body && (
        <div className={`whitespace-pre-wrap break-words rounded-input bg-surface-2 px-3 py-2 text-sm leading-relaxed text-ink-2 ${compact ? "max-h-72 overflow-y-auto" : ""}`}>
          {proposal.proposed_body}
        </div>
      )}
      {!ok && (
        <div role="alert" className="rounded-input bg-danger-soft px-3 py-2 text-xs text-danger">
          <p className="flex items-center gap-1.5 font-semibold"><WarningCircle size={14} weight="fill" aria-hidden="true" />Can't apply: the checks failed</p>
          <ul className="mt-1 list-inside list-disc space-y-0.5">{proposal.validation.errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" onClick={onApply} disabled={busy || !ok} title={ok ? undefined : "Fix or reject: this proposal failed the checks"}>
          <CheckCircle size={14} weight="bold" aria-hidden="true" />{busy ? "Applying…" : "Apply"}
        </Button>
        <Button variant="ghost" size="sm" onClick={onReject} disabled={busy}>Reject</Button>
        <span className="ml-auto self-center text-xs text-muted">Nothing is saved until you apply.</span>
      </div>
    </div>
  );
}

/** Inline "AI edit" form plus the proposal preview. */
export function AiEditPanel({ draft, initialSelection, onClose, onPendingChange }: {
  draft: Draft; initialSelection: string; onClose: () => void; onPendingChange: (pending: boolean) => void;
}) {
  const { editDraft } = useData();
  const { trigger } = useHints();
  const [instruction, setInstruction] = useState("");
  const [tone, setTone] = useState("");
  const [selected, setSelected] = useState(initialSelection);
  const [proposal, setProposal] = useState<AiProposal | null>(null);
  const [busy, setBusy] = useState<"propose" | "apply" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [blank, setBlank] = useState(false);
  const fieldId = useId();

  useEffect(() => { onPendingChange(proposal !== null); }, [proposal, onPendingChange]);
  useEffect(() => () => onPendingChange(false), [onPendingChange]);

  async function propose() {
    const text = instruction.trim();
    if (!text) { setBlank(true); return; }
    setBlank(false); setBusy("propose"); setError(null);
    try {
      const res = await api.aiEdit(draft.id, { instruction: text, tone: tone || null, selected_text: selected.trim() || null });
      setProposal(res);
      trigger("first_ai_edit");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function apply() {
    if (!proposal?.proposed_subject || !proposal.proposed_body) return;
    setBusy("apply"); setError(null);
    try {
      await editDraft(draft.id, { subject: proposal.proposed_subject, body: proposal.proposed_body });
      setProposal(null);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (proposal) {
    return (
      <div className="space-y-2">
        <ProposalCard proposal={proposal} busy={busy === "apply"} onApply={() => void apply()} onReject={() => setProposal(null)} />
        {error && <InlineError message={error} onDismiss={() => setError(null)} />}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-input border border-line-strong bg-surface p-3">
      <div className="flex items-center gap-2">
        <p className="flex items-center gap-1.5 text-sm font-semibold text-ink"><Sparkle size={14} weight="fill" aria-hidden="true" />AI edit</p>
        <button type="button" onClick={onClose} aria-label="Close AI edit"
          className={`ml-auto rounded-btn p-1 text-muted transition-[background-color,color] duration-150 hover:bg-surface-2 hover:text-ink ${focusRing}`}>
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-1.5">
        <label htmlFor={fieldId} className="text-sm font-medium text-ink">What should change?</label>
        <textarea id={fieldId} name="ai-instruction" rows={2} value={instruction} autoComplete="off"
          onChange={(e) => { setInstruction(e.target.value); if (blank) setBlank(false); }}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void propose(); }}
          placeholder="e.g. Make the opening shorter and mention what each item is holding up…"
          aria-invalid={blank || undefined} aria-describedby={blank ? `${fieldId}-err` : undefined}
          className="w-full rounded-input border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent" />
        {blank && <p id={`${fieldId}-err`} className="text-xs text-danger">Write an instruction first.</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SelectField name="ai-tone" label="Tone" value={tone} onChange={setTone} options={TONES} />
        {selected ? (
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-badge bg-surface-2 px-2 py-1 text-xs text-ink-2">
            <span className="truncate">Focus: “{selected}”</span>
            <button type="button" onClick={() => setSelected("")} aria-label="Remove focus text" className={`rounded-btn text-muted hover:text-ink ${focusRing}`}>
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        ) : (
          <span className="text-xs text-muted">Tip: select text in the email before opening AI edit to focus on it.</span>
        )}
      </div>
      {error && <InlineError message={error} onDismiss={() => setError(null)} />}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" onClick={() => void propose()} disabled={busy !== null}>
          {busy === "propose" ? "Revising…" : "Propose revision"}
        </Button>
        <Button variant="ghost" size="sm" onClick={onClose} disabled={busy !== null}>Cancel</Button>
      </div>
    </div>
  );
}

/** Collapsible side chat scoped to one draft. History lives in memory per draft_id. */
export function ChatPanel({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { chats, setChat, editDraft } = useData();
  const { trigger } = useHints();
  const turns = chats[draft.id] ?? [];
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"send" | "apply" | null>(null);
  const [error, setError] = useState<{ message: string; instruction: string } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const locked = draft.status !== "draft";
  const pending = pendingTurn(turns);

  useEffect(() => { listRef.current?.scrollTo({ top: listRef.current.scrollHeight }); }, [turns.length, busy, error]);

  async function send(instruction: string, retry = false) {
    const clean = instruction.trim();
    if (!clean || busy) return;
    // History sent to the API: prior turns only, role + content.
    const history = (retry ? turns.slice(0, -1) : turns).map(({ role, content }) => ({ role, content }));
    if (!retry) setChat(draft.id, (t) => [...t, { role: "user", content: clean }]);
    setText(""); setBusy("send"); setError(null);
    try {
      const res = await api.aiChat(draft.id, history, clean);
      setChat(draft.id, (t) => [...t.map((x) => (x.proposal && !x.outcome ? { ...x, outcome: "rejected" as const } : x)),
        { role: "assistant", content: res.assistant_message, proposal: res.proposed_body != null ? res : undefined }]);
      trigger("first_ai_chat");
    } catch (e) {
      setError({ message: (e as Error).message, instruction: clean });
    } finally {
      setBusy(null);
    }
  }

  async function apply(turn: ChatTurn) {
    const p = turn.proposal;
    if (!p?.proposed_body) return;
    setBusy("apply"); setError(null);
    try {
      await editDraft(draft.id, { subject: p.proposed_subject ?? draft.subject, body: p.proposed_body });
      setChat(draft.id, (t) => t.map((x) => (x === turn ? { ...x, outcome: "applied" } : x)));
    } catch (e) {
      setError({ message: (e as Error).message, instruction: "" });
    } finally {
      setBusy(null);
    }
  }
  const reject = (turn: ChatTurn) => setChat(draft.id, (t) => t.map((x) => (x === turn ? { ...x, outcome: "rejected" } : x)));

  function close() {
    if (pending) {
      if (!window.confirm("Close the chat and discard the AI proposal you haven't applied?")) return;
      reject(pending);
    }
    onClose();
  }

  return (
    <aside aria-label={`AI chat for the draft to ${draft.person}`}
      className="flex max-h-[calc(100dvh-7rem)] min-h-[24rem] flex-col rounded-card border border-line bg-surface shadow-card">
      <header className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Sparkle size={16} weight="fill" aria-hidden="true" className="text-ink" />
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-ink">AI chat</h2>
          <p className="truncate text-xs text-muted">Only this draft: {draft.person}</p>
        </div>
        <button type="button" onClick={close} aria-label="Close AI chat"
          className={`rounded-btn p-1.5 text-muted transition-[background-color,color] duration-150 hover:bg-surface-2 hover:text-ink ${focusRing}`}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      <div ref={listRef} role="log" aria-live="polite" aria-label="Chat messages" tabIndex={0}
        className={`relative flex-1 space-y-3 overflow-y-auto px-4 py-3 ${focusRing}`}>
        {turns.length === 0 && !busy && (
          <div className="space-y-3 py-2">
            <p className="text-sm text-ink-2">Ask for a change to this email. The AI can't change the recipient, CC, items or stage, and nothing is saved until you apply.</p>
            {!locked && (
              <div className="flex flex-wrap gap-2">
                {STARTERS.map((s) => (
                  <Button key={s} size="sm" onClick={() => void send(s)}>{s}</Button>
                ))}
              </div>
            )}
          </div>
        )}
        {turns.map((t, n) => (
          <div key={n} className={t.role === "user" ? "flex justify-end" : "space-y-2"}>
            {t.role === "user" ? (
              <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-input bg-cta px-3 py-2 text-sm text-cta-ink">{t.content}</p>
            ) : (
              <>
                <p className="whitespace-pre-wrap break-words rounded-input bg-surface-2 px-3 py-2 text-sm text-ink-2">{t.content}</p>
                {t.proposal && !t.outcome && (
                  <ProposalCard compact proposal={t.proposal} busy={busy === "apply"} onApply={() => void apply(t)} onReject={() => reject(t)} />
                )}
                {t.proposal && t.outcome && (
                  <p className="text-xs text-muted">{t.outcome === "applied" ? "Proposal applied and saved to the draft." : "Proposal rejected. The draft was not changed."}</p>
                )}
              </>
            )}
          </div>
        ))}
        {busy === "send" && <p className="text-sm text-muted" role="status">Thinking…</p>}
        {error && (
          <InlineError message={/unchanged|not changed/i.test(error.message) ? error.message : `${error.message} The draft was not changed.`} onDismiss={() => setError(null)}
            action={error.instruction ? (
              <Button size="sm" onClick={() => void send(error.instruction, true)} disabled={busy !== null}>
                <ArrowClockwise size={14} aria-hidden="true" />Retry
              </Button>
            ) : undefined} />
        )}
      </div>

      <form className="border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        {locked ? (
          <p className="text-xs text-muted">This draft is {draft.status}, so it can't be changed.</p>
        ) : (
          <div className="flex items-end gap-2">
            <label htmlFor={inputId} className="sr-only">Message to the AI about this draft</label>
            <textarea id={inputId} name="ai-chat" rows={2} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(text); } }}
              disabled={busy !== null} placeholder="Ask for a change…"
              className="min-w-0 flex-1 resize-none rounded-input border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60" />
            <Button type="submit" variant="primary" disabled={busy !== null || !text.trim()} aria-label="Send">
              <PaperPlaneRight size={16} weight="fill" aria-hidden="true" />
            </Button>
          </div>
        )}
      </form>
    </aside>
  );
}

import { CheckCircle, Sparkle, WarningCircle, X } from "@phosphor-icons/react";
import { useEffect, useId, useState } from "react";
import { api, type AiProposal, type Draft } from "../api";
import { useData } from "../state/data";
import { useHints } from "../state/hints";
import { useToast } from "../state/toast";
import { Button, InlineError, SelectField, SourceBadge, focusRing } from "./ui";

// AI edit (CONTRACT.md). It returns a proposal only: the stored
// draft changes only when the Project Manager presses Apply, which calls
// PATCH /api/drafts/{id} and reruns validation server-side.

const TONES = [
  { value: "", label: "Keep current" },
  { value: "friendly", label: "Friendly" },
  { value: "firm", label: "Firm" },
  { value: "concise", label: "Concise" },
  { value: "neutral", label: "Neutral" },
];

/** Proposed subject/body with change summary and validation. Apply is blocked when validation fails. */
function ProposalCard({ proposal, onApply, onReject, busy }: {
  proposal: AiProposal; onApply: () => void; onReject: () => void; busy: boolean;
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
        <div className="whitespace-pre-wrap break-words rounded-input bg-surface-2 px-3 py-2 text-sm leading-relaxed text-ink-2">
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
  const toast = useToast();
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
    const t = toast.notify({ tone: "pending", title: `AI is revising the draft to ${draft.person}…` });
    try {
      const res = await api.aiEdit(draft.id, { instruction: text, tone: tone || null, selected_text: selected.trim() || null });
      setProposal(res);
      toast.update(t, res.validation.ok
        ? { tone: "success", title: "Revision ready to review", body: "Apply saves it; Reject discards it." }
        : { tone: "warn", title: "Revision has issues", body: "It failed the checks, so it can't be applied." });
      trigger("first_ai_edit");
    } catch (e) {
      setError((e as Error).message);
      toast.update(t, { tone: "error", title: "AI edit failed", body: "The draft is unchanged." });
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

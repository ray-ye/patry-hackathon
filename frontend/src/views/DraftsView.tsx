import { CheckCircle, CheckSquare, EnvelopeSimple, MagnifyingGlass, PencilSimple, Prohibit, Sparkle, Trash, WarningCircle, X } from "@phosphor-icons/react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { BatchDeleteResult, BatchDeleteSkipReason, Draft, Item, Person } from "../api";
import { AiEditPanel } from "../components/draftAi";
import {
  Button, buttonClass, Checkbox, ConfirmDialog, EmptyState, InlineError, PageHeader, PageSkeleton, Panel, ScrollArea, Segmented, SelectField, SourceBadge, StageBadge,
  StatusPill, ValidationPill, focusRing, interactive, stickyToolbar, useStickyHeight,
} from "../components/ui";
import { blanksLast, EMAIL_STAGES, fmtDate, fmtNum, natCmp, plural, STAGE_LABEL, STAGE_RANK } from "../lib/format";
import { useData } from "../state/data";

type Tab = "review" | "compare";
type ItemSort = "due" | "severity" | "id";
type StatusFilter = "" | Draft["status"];

// People are always A-Z. This only reorders the item list inside a draft's detail
// panel; the email text is never touched.
const ITEM_SORTS: { value: ItemSort; label: string }[] = [
  { value: "due", label: "Due date (oldest first)" },
  { value: "severity", label: "Stage severity" },
  { value: "id", label: "Item ID" },
];
const ITEM_COMPARE: Record<ItemSort, (a: Item | undefined, b: Item | undefined, ia: string, ib: string) => number> = {
  due: (a, b, ia, ib) => blanksLast(a?.due_date, b?.due_date, (x, y) => x.localeCompare(y)) || natCmp(ia, ib),
  severity: (a, b, ia, ib) => blanksLast(a ? STAGE_RANK[a.stage] : undefined, b ? STAGE_RANK[b.stage] : undefined, (x, y) => x - y) || natCmp(ia, ib),
  id: (_a, _b, ia, ib) => natCmp(ia, ib),
};
const byPerson = (a: Draft, b: Draft) => natCmp(a.person, b.person);
const APPROVED_REASON = "Approved drafts cannot be deleted.";
const DELETE_SKIP_LABEL: Record<BatchDeleteSkipReason, string> = { approved: "Approved", unknown_draft: "Not found" };

/** Friendly default prefers an internal person (shorter, informal); firm prefers an escalation with a CC. */
function defaultPair(all: Draft[], people: Person[]): [string, string] {
  // Status-independent order, so the pick is the same before and after approvals.
  const drafts = [...all].sort((a, b) => STAGE_RANK[a.stage] - STAGE_RANK[b.stage] || a.person.localeCompare(b.person));
  const internal = new Set(people.filter((p) => p.party_type?.toLowerCase() === "internal").map((p) => p.name));
  const friendly = drafts.find((d) => d.stage === "reminder_1" && internal.has(d.person)) ?? drafts.find((d) => d.stage === "reminder_1") ?? drafts[0];
  const firm = drafts.find((d) => d.stage === "escalate" && d.cc.length > 0) ?? drafts.find((d) => d.stage === "escalate")
    ?? drafts.find((d) => d.stage === "reminder_2") ?? drafts[drafts.length - 1];
  return [friendly?.id ?? "", firm?.id ?? ""];
}

export function DraftsView() {
  const data = useData();
  const { status, error, drafts, people, items, refresh } = data;
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "review";
  const dirty = useRef(false);     // unsaved manual edits
  const proposal = useRef(false);  // an AI edit proposal not yet applied or rejected
  // Draft selection for Delete selected, behind the Select toggle (in selection mode
  // a click anywhere on a list item ticks it). Separate from the Overdue selection.
  const [selecting, setSelecting] = useState(false);
  const [toolbarRef, toolbarHeight] = useStickyHeight<HTMLDivElement>();
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [confirmBatch, setConfirmBatch] = useState(false);
  // The drafts named in the confirm dialog, frozen when it opens: the list refreshes as
  // soon as the delete succeeds, which would otherwise flash "Delete 0 drafts?".
  const [batchTargets, setBatchTargets] = useState<Draft[]>([]);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchResult, setBatchResult] = useState<{ res: BatchDeleteResult; names: Map<string, string> } | null>(null);

  // Drop picked drafts that disappeared or were approved.
  useEffect(() => {
    const deletable = new Set(drafts.filter((d) => d.status !== "approved").map((d) => d.id));
    setPicked((prev) => {
      const next = new Set([...prev].filter((id) => deletable.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [drafts]);

  // Warn before leaving the page with unsaved edits.
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => { if (dirty.current) e.preventDefault(); };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  // Review list filters live in the URL, like the Overdue page.
  const q = params.get("q") ?? "";
  const stageFilter = params.get("stage") ?? "";
  const statusFilter = (params.get("status") ?? "") as StatusFilter;
  const sortParam = params.get("sort") as ItemSort | null;
  const itemSort: ItemSort = sortParam && sortParam in ITEM_COMPARE ? sortParam : "due";

  const sorted = useMemo(() => [...drafts].sort(byPerson), [drafts]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const personByName = useMemo(() => new Map(people.map((p) => [p.name, p])), [people]);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return drafts
      .filter((d) => !stageFilter || d.stage === stageFilter)
      .filter((d) => !statusFilter || d.status === statusFilter)
      .filter((d) => !needle || [d.person, personByName.get(d.person)?.organisation, d.subject, ...d.item_ids]
        .some((v) => v?.toLowerCase().includes(needle)))
      .sort(byPerson);
  }, [drafts, q, stageFilter, statusFilter, personByName]);
  const filtersOn = Boolean(q || stageFilter || statusFilter);

  /** Confirms before anything unsaved is lost: manual edits or an AI edit proposal. */
  const confirmLeave = () => {
    if (dirty.current && !window.confirm("Discard your unsaved edits to this draft?")) return false;
    if (proposal.current && !window.confirm("Discard the AI proposal you haven't applied?")) return false;
    dirty.current = false; proposal.current = false;
    return true;
  };
  const setParam = (updates: Record<string, string | null>) => {
    if (!confirmLeave()) return;
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(updates)) { if (v) next.set(k, v); else next.delete(k); }
    setParams(next, { replace: true });
  };

  const pickedDrafts = sorted.filter((d) => picked.has(d.id));
  const visibleDeletable = filtered.filter((d) => d.status !== "approved").map((d) => d.id);
  const hiddenPicked = pickedDrafts.filter((d) => !filtered.some((f) => f.id === d.id)).length;
  const allVisiblePicked = visibleDeletable.length > 0 && visibleDeletable.every((id) => picked.has(id));
  const togglePick = (id: string, on: boolean) => setPicked((prev) => {
    const next = new Set(prev);
    if (on) next.add(id); else next.delete(id);
    return next;
  });

  async function runBatchDelete() {
    const ids = pickedDrafts.map((d) => d.id);
    const names = new Map(pickedDrafts.map((d) => [d.id, d.person]));
    const openId = (filtered.find((d) => d.id === params.get("draft")) ?? filtered[0])?.id;
    setBatchDeleting(true); setBatchError(null);
    try {
      const res = await data.batchDeleteDrafts(ids);
      const gone = new Set(res.deleted_ids);
      // The open draft was deleted: its unsaved edits or AI proposal go with it.
      if (openId && gone.has(openId)) {
        dirty.current = false; proposal.current = false;
        const next = new URLSearchParams(params); next.delete("draft"); setParams(next, { replace: true });
      }
      // Deleted ones leave the selection; skipped ones stay selected.
      setPicked((prev) => new Set([...prev].filter((id) => !gone.has(id))));
      setBatchResult({ res, names });
      setConfirmBatch(false);
    } catch (e) {
      setBatchError((e as Error).message); // selection is kept; the dialog stays open
    } finally {
      setBatchDeleting(false);
    }
  }

  if (status === "loading") return <PageSkeleton />;
  if (status === "error") return <InlineError message={error ?? "Couldn't load drafts."} action={<Button size="sm" onClick={() => void refresh()}>Retry</Button>} />;
  if (status === "empty") {
    return <EmptyState title="No register loaded" body="Upload the Excel register on the Overview page first."
      action={<Link to="/" className={buttonClass("primary")}>Go to Overview</Link>} />;
  }

  const counts = {
    draft: drafts.filter((d) => d.status === "draft").length,
    approved: drafts.filter((d) => d.status === "approved").length,
    skipped: drafts.filter((d) => d.status === "skipped").length, // legacy only
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Email Drafts"
        description={drafts.length
          ? `${plural(drafts.length, "draft")}: ${counts.draft} to review, ${counts.approved} approved${counts.skipped ? `, ${counts.skipped} skipped` : ""}. Approving saves only; nothing is sent.`
          : "One draft per person who needs chasing. You approve every email."}
        actions={drafts.length > 0 && (
          <Segmented label="Drafts view" value={tab} onChange={(v) => setParam({ tab: v === "review" ? null : v })}
            options={[{ value: "review", label: "Review" }, { value: "compare", label: "Friendly vs Firm" }]} />
        )}
      />
      {drafts.length === 0 ? (
        <EmptyState icon={<EnvelopeSimple size={28} />} title="No drafts yet"
          body="On the Overdue page, press Select, tick the items to chase and press Draft selected. Items for the same person share one email."
          action={<Link to="/overdue" className={buttonClass("primary")}>Go to Overdue</Link>} />
      ) : tab === "compare" ? (
        <Compare drafts={sorted} people={people} itemById={itemById} itemSort={itemSort} params={params} setParam={setParam} dirty={dirty} proposal={proposal} confirmLeave={confirmLeave} />
      ) : (
        <div className="space-y-4">
          {/* Filters, sorting and the selection bar stick to the top of the screen. */}
          <div ref={toolbarRef} className={stickyToolbar}>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative flex min-w-[14rem] flex-1 items-center sm:flex-none">
              <span className="sr-only">Search drafts</span>
              <MagnifyingGlass size={16} className="pointer-events-none absolute left-3 text-muted" aria-hidden="true" />
              <input type="search" name="q" value={q} onChange={(e) => setParam({ q: e.target.value })} autoComplete="off" spellCheck={false}
                placeholder="Search person, subject, ID…"
                className="w-full rounded-input border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink transition-[border-color] duration-150 placeholder:text-muted hover:border-line-strong focus-visible:outline-2 focus-visible:outline-accent sm:w-72" />
            </label>
            <SelectField name="stage" label="Stage" value={stageFilter} onChange={(v) => setParam({ stage: v })}
              options={[{ value: "", label: "All" }, ...EMAIL_STAGES.map((st) => ({ value: st, label: STAGE_LABEL[st] }))]} />
            <SelectField name="status" label="Status" value={statusFilter} onChange={(v) => setParam({ status: v })}
              options={[{ value: "", label: "All" }, { value: "draft", label: "To review" }, { value: "approved", label: "Approved" }]} />
            <SelectField name="sort" label="Sort items in each draft" value={itemSort} onChange={(v) => setParam({ sort: v === "due" ? null : v })} options={ITEM_SORTS} />
            {filtersOn && (
              <Button variant="ghost" size="sm" onClick={() => setParam({ q: null, stage: null, status: null })}>Clear filters</Button>
            )}
            <p className="tnum ml-auto text-xs text-muted" aria-live="polite">
              {filtered.length === drafts.length ? `${plural(drafts.length, "draft")}` : `Showing ${fmtNum(filtered.length)} of ${plural(drafts.length, "draft")}`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button onClick={() => { if (selecting) setPicked(new Set()); setSelecting((v) => !v); }}
              aria-pressed={selecting} disabled={batchDeleting} className={selecting ? "bg-surface-2" : ""}>
              <CheckSquare size={16} weight={selecting ? "fill" : "regular"} aria-hidden="true" />{selecting ? "Cancel" : "Select"}
            </Button>
            {selecting ? (
              <>
                <Button variant="danger" onClick={() => { setBatchError(null); setBatchTargets(pickedDrafts); setConfirmBatch(true); }} disabled={picked.size === 0 || batchDeleting}>
                  <Trash size={16} aria-hidden="true" />{picked.size > 0 ? `Delete selected (${picked.size})` : "Delete selected"}
                </Button>
                <p className="tnum text-sm text-ink" aria-live="polite">
                  <span className="font-medium">{picked.size} selected</span>
                  {hiddenPicked > 0 && <span className="text-muted"> ({hiddenPicked} hidden by filters)</span>}
                </p>
                <Button variant="ghost" size="sm" onClick={() => setPicked((prev) => new Set([...prev, ...visibleDeletable]))}
                  disabled={allVisiblePicked || visibleDeletable.length === 0 || batchDeleting}>Select all deletable</Button>
                <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())} disabled={picked.size === 0 || batchDeleting}>Clear selection</Button>
                <span className="ml-auto text-xs text-muted">Click any draft to tick it. Approved drafts can't be deleted.</span>
              </>
            ) : (
              <span className="text-sm text-muted">Select drafts to delete several at once.</span>
            )}
          </div>
          </div>
          {batchResult && <DeleteSummary {...batchResult} onDismiss={() => setBatchResult(null)} />}
          {filtered.length === 0 ? (
            <EmptyState title="No drafts match these filters" body="Try a different search, stage or status."
              action={<Button onClick={() => setParam({ q: null, stage: null, status: null })}>Clear filters</Button>} />
          ) : (
            <Review drafts={filtered} itemById={itemById} itemSort={itemSort} personByName={personByName} selectedId={params.get("draft")} setParam={setParam}
              dirty={dirty} proposal={proposal} confirmLeave={confirmLeave} selecting={selecting} picked={picked} onPick={togglePick} toolbarHeight={toolbarHeight} />
          )}
        </div>
      )}
      <ConfirmDialog open={confirmBatch} title={`Delete ${plural(batchTargets.length, "draft")}? This cannot be undone.`} tone="danger"
        confirmLabel="Delete" busyLabel="Deleting…" busy={batchDeleting} error={batchError}
        onConfirm={() => void runBatchDelete()} onCancel={() => setConfirmBatch(false)}>
        <p className="font-medium text-ink">{batchTargets.map((d) => d.person).join(", ")}</p>
        <ul className="mt-2 list-inside list-disc space-y-1">
          <li>No email is sent.</li>
          <li>The items stay overdue until marked received.</li>
          <li><span className="font-medium text-ink">Draft selected</span> on the Overdue page can create them again.</li>
        </ul>
      </ConfirmDialog>
    </div>
  );
}

/** Result of Delete selected: counts, and each skipped draft with its reason. */
function DeleteSummary({ res, names, onDismiss }: { res: BatchDeleteResult; names: Map<string, string>; onDismiss: () => void }) {
  return (
    <Panel as="div" className="px-4 py-3 text-sm">
      <div className="flex items-start gap-3">
        {res.deleted_count > 0 ? <CheckCircle size={18} weight="fill" className="mt-px shrink-0 text-ok" aria-hidden="true" />
          : <WarningCircle size={18} weight="fill" className="mt-px shrink-0 text-warn" aria-hidden="true" />}
        <div className="min-w-0 flex-1 space-y-1" role="status">
          <p className="text-ink">
            <span className="font-semibold">{res.deleted_count > 0 ? `${plural(res.deleted_count, "draft")} deleted.` : "No drafts were deleted."}</span>
            {res.skipped_count > 0 && ` ${plural(res.skipped_count, "draft")} skipped and still selected.`} Nothing was sent; the items stay overdue.
          </p>
          {res.skipped_drafts.length > 0 && (
            <ul className="space-y-0.5 text-xs text-muted">
              {res.skipped_drafts.map((s, n) => (
                <li key={`${s.draft_id}-${n}`}>
                  <span className="text-ink-2">{names.get(s.draft_id) ?? s.draft_id}</span>{" "}
                  <span className="text-ink-2">({DELETE_SKIP_LABEL[s.reason] ?? s.reason})</span>{s.message && <>: {s.message}</>}
                </li>
              ))}
            </ul>
          )}
        </div>
        <button type="button" onClick={onDismiss} aria-label="Dismiss delete summary" className={`rounded-btn p-0.5 text-muted hover:bg-surface-2 hover:text-ink ${interactive} ${focusRing}`}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    </Panel>
  );
}

interface GuardProps {
  dirty: React.MutableRefObject<boolean>; proposal: React.MutableRefObject<boolean>; confirmLeave: () => boolean;
}

function Review({ drafts, itemById, itemSort, personByName, selectedId, setParam, dirty, proposal, selecting, picked, onPick, toolbarHeight }: {
  drafts: Draft[]; itemById: Map<string, Item>; itemSort: ItemSort; personByName: Map<string, Person>; selectedId: string | null;
  setParam: (u: Record<string, string | null>) => void; selecting: boolean; picked: Set<string>; onPick: (id: string, on: boolean) => void;
  toolbarHeight: number;
} & GuardProps) {
  const selected = drafts.find((d) => d.id === selectedId) ?? drafts[0];
  // After a delete, select the next draft in the list (or the previous one at the end).
  const selectAfterDelete = (deletedId: string) => {
    const i = drafts.findIndex((d) => d.id === deletedId);
    const next = drafts[i + 1] ?? drafts[i - 1];
    setParam({ draft: next ? next.id : null });
  };
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(18rem,24rem)_1fr]">
      {/* The list sticks just under the sticky toolbar on wide screens. */}
      <div className="lg:sticky" style={{ top: `calc(3.5rem + ${toolbarHeight}px + 1rem)` }}>
      <Panel className="overflow-clip">
        <h2 className="sr-only">Draft list</h2>
        <ScrollArea label={`Draft list, ${plural(drafts.length, "draft")}, A-Z`} maxHeight={`calc(100dvh - 3.5rem - ${toolbarHeight}px - 2rem)`} className="rounded-card">
        <ul className="divide-y divide-line">
          {drafts.map((d) => {
            const active = d.id === selected?.id;
            const approved = d.status === "approved";
            const body = (
              <span className="block min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate font-medium text-ink">{d.person}</span>
                  <StatusPill status={d.status} />
                </span>
                <span className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <StageBadge stage={d.stage} />
                  <span className="text-xs text-muted">{plural(d.item_ids.length, "item")}</span>
                  <ValidationPill ok={d.validation.ok} count={d.validation.errors.length} />
                  <span className="ml-auto"><SourceBadge draft={d} /></span>
                </span>
              </span>
            );
            return (
              <li key={d.id} className={`transition-[background-color,box-shadow] duration-150 ${selecting && picked.has(d.id) ? "bg-accent-soft/40" : active ? "bg-surface-2 shadow-[inset_3px_0_0_var(--ink)]" : "hover:bg-surface-2/70 hover:shadow-[inset_3px_0_0_var(--line-strong)]"}`}>
                {selecting ? (
                  // Selection mode: the whole item is a label for its checkbox, so a click anywhere ticks it.
                  <label title={approved ? APPROVED_REASON : undefined}
                    className={`flex w-full items-start gap-3 px-4 py-3 ${approved ? "cursor-not-allowed" : "cursor-pointer"}`}>
                    <span className="pt-0.5">
                      <Checkbox checked={picked.has(d.id)} onChange={(on) => onPick(d.id, on)} label={`Select draft for ${d.person}: ${d.subject}`}
                        disabledReason={approved ? APPROVED_REASON : undefined} />
                    </span>
                    {body}
                  </label>
                ) : (
                  <button type="button" onClick={() => setParam({ draft: d.id })} aria-current={active ? "true" : undefined}
                    className={`flex w-full cursor-pointer px-4 py-3 text-left ${focusRing}`}>
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        </ScrollArea>
      </Panel>
      </div>
      {selected && (
        <DraftDetail key={selected.id} draft={selected} itemById={itemById} itemSort={itemSort} person={personByName.get(selected.person)}
          onDirty={(v) => { dirty.current = v; }} onProposal={(v) => { proposal.current = v; }}
          onDeleted={() => selectAfterDelete(selected.id)} />
      )}
    </div>
  );
}

function Compare({ drafts, people, itemById, itemSort, params, setParam, dirty, proposal, confirmLeave }: {
  drafts: Draft[]; people: Person[]; itemById: Map<string, Item>; itemSort: ItemSort; params: URLSearchParams;
  setParam: (u: Record<string, string | null>) => void;
} & GuardProps) {
  const [defLeft, defRight] = defaultPair(drafts, people);
  // Pin the default pair into the URL once, so later data changes never swap the
  // drafts on screen. It also makes the comparison shareable.
  useEffect(() => {
    if (!params.get("left") && !params.get("right") && defLeft && defRight) setParam({ left: defLeft, right: defRight });
  }, [params, defLeft, defRight, setParam]);
  const left = drafts.find((d) => d.id === params.get("left")) ?? drafts.find((d) => d.id === defLeft);
  const right = drafts.find((d) => d.id === params.get("right")) ?? drafts.find((d) => d.id === defRight);
  const personByName = new Map(people.map((p) => [p.name, p]));
  const options = drafts.map((d) => ({ value: d.id, label: `${d.person} (${STAGE_LABEL[d.stage]})` }));

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {([["left", left], ["right", right]] as const).map(([side, d]) => (
        <div key={side} className="min-w-0 space-y-3">
          <SelectField name={side} label={side === "left" ? "Left" : "Right"} value={d?.id ?? ""} options={options}
            onChange={(v) => setParam({ [side]: v })} />
          {d ? (
            <DraftDetail key={d.id} draft={d} itemById={itemById} itemSort={itemSort} person={personByName.get(d.person)}
                onDirty={(v) => { dirty.current = v; }} onProposal={(v) => { proposal.current = v; }}
                onDeleted={() => setParam({ [side]: null })} />
          ) : <EmptyState title="Pick a draft to compare" />}
        </div>
      ))}
    </div>
  );
}

function DraftDetail({ draft, itemById, itemSort, person, onDirty, onProposal, onDeleted }: {
  draft: Draft; itemById: Map<string, Item>; itemSort: ItemSort; person?: Person; onDirty: (dirty: boolean) => void;
  onProposal: (pending: boolean) => void; onDeleted: () => void;
}) {
  const { editDraft, approve, deleteDraft } = useData();
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [busy, setBusy] = useState<"save" | "approve" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [aiEdit, setAiEdit] = useState<{ selection: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const subjectId = useId();
  const bodyId = useId();

  // Server text changed (saved, or regenerated after Mark received): show the new text.
  useEffect(() => { if (!editing) { setSubject(draft.subject); setBody(draft.body); } }, [draft.subject, draft.body, editing]);

  const dirty = editing && (subject !== draft.subject || body !== draft.body);
  useEffect(() => { onDirty(dirty); }, [dirty, onDirty]);

  const locked = draft.status !== "draft";
  const internal = person?.party_type?.toLowerCase() === "internal";

  // Text selected inside the email body becomes the AI edit's focus (selected_text).
  function openAiEdit() {
    const sel = window.getSelection();
    const inBody = sel && bodyRef.current && sel.anchorNode && bodyRef.current.contains(sel.anchorNode);
    setAiEdit({ selection: inBody ? sel.toString().trim() : "" });
  }

  async function runDelete() {
    setDeleting(true); setDeleteError(null);
    try {
      await deleteDraft(draft.id);
      setConfirmDelete(false);
      onProposal(false);
      onDeleted();
    } catch (e) {
      setDeleteError((e as Error).message);
    } finally {
      setDeleting(false);
    }
  }

  async function run(kind: "save" | "approve", fn: () => Promise<unknown>) {
    setBusy(kind); setError(null);
    try { await fn(); if (kind === "save") setEditing(false); } catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  }

  return (
    <Panel as="article" className={`flex min-w-0 flex-col ${draft.status === "approved" ? "border-ok/50" : ""}`}>
      <header className="space-y-3 border-b border-line px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="display mr-1 text-lg text-ink">{draft.person}</h2>
          <StageBadge stage={draft.stage} />
          {internal && <span className="rounded-badge bg-surface-2 px-1.5 py-0.5 text-xs font-medium text-ink-2">Internal</span>}
          <span className="ml-auto flex items-center gap-2"><SourceBadge draft={draft} /><StatusPill status={draft.status} /></span>
        </div>
        <dl className="grid grid-cols-[3.5rem_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-muted">To</dt><dd className="min-w-0 break-all text-ink">{draft.to ?? "No address"}</dd>
          <dt className="text-muted">CC</dt>
          <dd className="min-w-0 break-all text-ink">
            {draft.cc.length ? draft.cc.join(", ") : <span className="text-muted">{draft.stage === "escalate" ? "None: no escalation contact on file" : "None"}</span>}
          </dd>
          <dt className="text-muted">From</dt><dd className="text-ink">{draft.from_name ?? "Unknown"}</dd>
          <dt className="text-muted">Items</dt>
          <dd>
            <ul className="space-y-1.5">
              {[...draft.item_ids].sort((a, b) => ITEM_COMPARE[itemSort](itemById.get(a), itemById.get(b), a, b)).map((id, n) => {
                const it = itemById.get(id);
                return (
                  <li key={`${id}-${n}`} className="text-ink-2">
                    <span className="font-mono text-xs text-muted" translate="no">{id}</span> {it ? <>{it.item} <span className="text-muted">({it.project})</span></> : null}
                    {it && (
                      <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                        <StageBadge stage={it.stage} /><span>Due {fmtDate(it.due_date)}</span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </dd>
        </dl>
      </header>

      <div className="flex-1 space-y-3 px-5 py-4">
        {editing ? (
          <>
            <div className="space-y-1.5">
              <label htmlFor={subjectId} className="text-sm font-medium text-ink">Subject</label>
              <input id={subjectId} name="subject" value={subject} onChange={(e) => setSubject(e.target.value)} autoComplete="off"
                className="w-full rounded-input border border-line-strong bg-surface px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent" />
            </div>
            <div className="space-y-1.5">
              <label htmlFor={bodyId} className="text-sm font-medium text-ink">Body</label>
              <textarea id={bodyId} name="body" value={body} onChange={(e) => setBody(e.target.value)} autoComplete="off"
                rows={Math.min(22, Math.max(8, body.split("\n").length + 2))}
                className="w-full rounded-input border border-line-strong bg-surface px-3 py-2 text-sm leading-relaxed text-ink focus-visible:outline-2 focus-visible:outline-accent" />
              <p className="text-xs text-muted">Saving re-runs the checks. Any problems show here.</p>
            </div>
          </>
        ) : (
          <>
            <p className="font-medium text-ink">{draft.subject}</p>
            <div ref={bodyRef} className="whitespace-pre-wrap break-words rounded-input bg-surface-2 px-4 py-3 text-sm leading-relaxed text-ink-2">{draft.body}</div>
          </>
        )}

        {/* Only failures are shown. They explain why Approve is disabled. */}
        {!draft.validation.ok && (
          <div role="alert" className="rounded-input bg-danger-soft px-3 py-2 text-xs text-danger">
            <p className="flex items-center gap-1.5 font-semibold"><WarningCircle size={14} weight="fill" aria-hidden="true" />Fix before approving</p>
            <ul className="mt-1 list-inside list-disc space-y-0.5">{draft.validation.errors.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}
        {draft.generation_notes && draft.generation_notes.length > 0 && (
          <details className="text-xs text-muted">
            <summary className={`cursor-pointer rounded-btn ${focusRing}`}>Why the AI text was replaced ({draft.generation_notes.length})</summary>
            <ul className="mt-1 list-inside list-disc space-y-0.5">{draft.generation_notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </details>
        )}
        {aiEdit && !locked && (
          <AiEditPanel draft={draft} initialSelection={aiEdit.selection} onClose={() => setAiEdit(null)} onPendingChange={onProposal} />
        )}
        {error && <InlineError message={error} onDismiss={() => setError(null)} />}
      </div>

      <footer className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
        {draft.status === "approved" ? (
          <p className="flex items-center gap-2 text-sm font-medium text-ok" role="status">
            <CheckCircle size={18} weight="fill" aria-hidden="true" />Approved. Saved only; this email was not sent.
          </p>
        ) : draft.status === "skipped" ? (
          <p className="flex items-center gap-2 text-sm text-muted" role="status">
            <Prohibit size={18} aria-hidden="true" />Skipped. The items stay overdue until marked received.
          </p>
        ) : editing ? (
          <>
            <Button variant="primary" onClick={() => void run("save", () => editDraft(draft.id, { subject, body }))} disabled={busy !== null || !dirty}>
              {busy === "save" ? "Checking…" : "Save Changes"}
            </Button>
            <Button variant="ghost" onClick={() => { setEditing(false); setSubject(draft.subject); setBody(draft.body); }} disabled={busy !== null}>Cancel</Button>
          </>
        ) : (
          <>
            <Button variant="primary" onClick={() => void run("approve", () => approve(draft.id))} disabled={busy !== null || !draft.validation.ok || locked}
              title={draft.validation.ok ? undefined : "Fix the issues above first"}>
              <CheckCircle size={16} weight="bold" aria-hidden="true" />{busy === "approve" ? "Approving…" : "Approve"}
            </Button>
            <Button onClick={() => setEditing(true)} disabled={busy !== null || aiEdit !== null}>
              <PencilSimple size={16} aria-hidden="true" />Edit
            </Button>
            <Button onClick={openAiEdit} disabled={busy !== null || aiEdit !== null} aria-expanded={aiEdit !== null}>
              <Sparkle size={16} aria-hidden="true" />AI edit
            </Button>
            <Button variant="danger" onClick={() => { setDeleteError(null); setConfirmDelete(true); }} disabled={busy !== null}>
              <Trash size={16} aria-hidden="true" />Delete draft
            </Button>
            <span className="ml-auto text-xs text-muted">Approving does not send email.</span>
          </>
        )}
      </footer>
      <ConfirmDialog open={confirmDelete} title={`Delete the draft to ${draft.person}?`} tone="danger"
        confirmLabel="Delete draft" busyLabel="Deleting…" busy={deleting} error={deleteError}
        onConfirm={() => void runDelete()} onCancel={() => setConfirmDelete(false)}>
        <ul className="list-inside list-disc space-y-1">
          <li>The draft is removed from the draft list.</li>
          <li>No email is sent.</li>
          <li>The {plural(draft.item_ids.length, "item")} stay overdue until marked received.</li>
          <li><span className="font-medium text-ink">Draft selected</span> on the Overdue page can create this draft again.</li>
        </ul>
      </ConfirmDialog>
    </Panel>
  );
}

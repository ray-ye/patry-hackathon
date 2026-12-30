import { ArrowsInSimple, ArrowsOutSimple, CaretDown, CheckCircle, EnvelopeSimple, MagnifyingGlass, Sparkle, WarningCircle, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { BatchDraftResult, BatchSkipReason, Item, Stage } from "../api";
import {
  Button, buttonClass, Checkbox, EmptyState, FlagBadge, InlineError, PageHeader, PageSkeleton, Panel, Segmented, SelectField,
  StageBadge, StageSwatch, focusRing, interactive,
} from "../components/ui";
import {
  blanksLast, EMAIL_STAGES, fmtDate, natCmp, OVERDUE_STAGES, plural, priorityRank, SKIP_LABEL, STAGE_LABEL, STAGE_RANK,
} from "../lib/format";
import { useData } from "../state/data";

type Group = "project" | "person";
type Sort = "due" | "severity" | "priority" | "id";

// Sorting only reorders items inside each group. Groups are always A-Z.
const SORTS: { value: Sort; label: string }[] = [
  { value: "due", label: "Due date (oldest first)" },
  { value: "severity", label: "Stage severity" },
  { value: "priority", label: "Priority" },
  { value: "id", label: "Item ID" },
];

const byId = (a: Item, b: Item) => natCmp(a.id, b.id);
// Blank values go last; ties fall back to Item ID.
const COMPARE: Record<Sort, (a: Item, b: Item) => number> = {
  due: (a, b) => blanksLast(a.due_date, b.due_date, (x, y) => x.localeCompare(y)) || byId(a, b),
  severity: (a, b) => STAGE_RANK[a.stage] - STAGE_RANK[b.stage] || byId(a, b),
  priority: (a, b) => blanksLast(priorityRank(a.priority), priorityRank(b.priority), (x, y) => x - y) || byId(a, b),
  id: byId,
};

/** Shortest stage names, for the per-stage counts in group headers. */
const HEADER_STAGES: Stage[] = ["escalate", "reminder_2"];
const SHORT: Record<string, string> = { escalate: "Escalate", reminder_2: "Firm", reminder_1: "Friendly", wait: "Waiting" };

// Draft selected (POST /api/drafts/batch): only stages that get an email can be selected.
const selectable = (i: Item) => !i.archived && EMAIL_STAGES.includes(i.stage);
const NOT_SELECTABLE: Partial<Record<Stage, string>> = {
  wait: "Waiting for reminder interval", no_due_date: "No due date", received: "Already received",
  cancelled: "Cancelled", not_overdue: "Not overdue yet",
};
const notSelectableReason = (i: Item) => (i.archived ? "Archived" : NOT_SELECTABLE[i.stage] ?? "Can't be drafted");
const BATCH_SKIP_LABEL: Record<BatchSkipReason, string> = {
  missing_email: "No email address", wait: "Waiting for reminder interval", no_due_date: "No due date",
  received: "Already received", cancelled: "Cancelled", archived: "Archived", not_overdue: "Not overdue yet",
  unknown_item: "Item not found",
};

export function OverdueView() {
  const data = useData();
  const { status, error, items, people, refresh } = data;
  // Filters live in the URL, so a filtered view can be shared or reloaded.
  const [params, setParams] = useSearchParams();
  const group = (params.get("group") as Group) === "person" ? "person" : "project";
  const q = params.get("q") ?? "";
  const stage = params.get("stage") ?? "";
  const sortParam = params.get("sort") as Sort | null;
  const sort: Sort = sortParam && sortParam in COMPARE ? sortParam : "due";
  const openParam = params.get("open");
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  const [drafting, setDrafting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Item selection for Draft selected. It lives here, not in the URL, so it survives
  // switching By Project / By Person; it is separate from the Drafts page selection.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [batching, setBatching] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [batchResult, setBatchResult] = useState<BatchDraftResult | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  // Every group starts collapsed. Keys include the grouping, so switching
  // By Project / By Person also starts collapsed.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const keyOf = (name: string) => `${group}:${name}`;

  const overdue = useMemo(() => items.filter((i) => OVERDUE_STAGES.includes(i.stage)), [items]);

  // Filters and search work on items; groups with no matching items disappear.
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return overdue
      .filter((i) => !stage || i.stage === stage)
      .filter((i) => !needle || [i.id, i.item, i.owed_by, i.organisation, i.project, i.blocking].some((v) => v?.toLowerCase().includes(needle)));
  }, [overdue, q, stage]);

  const groups = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const i of filtered) {
      const key = group === "project" ? i.project : i.owed_by;
      map.set(key, [...(map.get(key) ?? []), i]);
    }
    return [...map.entries()]
      .sort(([a], [b]) => natCmp(a, b))
      .map(([name, rows]) => [name, [...rows].sort(COMPARE[sort])] as const);
  }, [filtered, group, sort]);

  const personByName = useMemo(() => new Map(people.map((p) => [p.name, p])), [people]);

  // Drop selected items that are gone or no longer actionable (received, archived, refreshed).
  const selectableIds = useMemo(() => new Set(items.filter(selectable).map((i) => i.id)), [items]);
  useEffect(() => {
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => selectableIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [selectableIds]);
  const visibleSelectable = useMemo(() => [...new Set(filtered.filter(selectable).map((i) => i.id))], [filtered]);
  const visibleIds = useMemo(() => new Set(filtered.map((i) => i.id)), [filtered]);
  const hiddenSelected = [...selected].filter((id) => !visibleIds.has(id)).length;
  const allVisibleSelected = visibleSelectable.length > 0 && visibleSelectable.every((id) => selected.has(id));
  const toggleItem = (id: string, on: boolean) => setSelected((prev) => {
    const next = new Set(prev);
    if (on) next.add(id); else next.delete(id);
    return next;
  });
  const filtersOn = Boolean(q || stage);
  const anyOpen = groups.some(([name]) => expanded.has(keyOf(name)));
  const toggleAll = () => setExpanded(anyOpen ? new Set() : new Set(groups.map(([name]) => keyOf(name))));
  const toggle = (key: string) => setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  // Deep link (?open=<name>, from Contacts or Who to chase first): expand that
  // group, bring it into view, then drop the parameter so it is applied once.
  useEffect(() => {
    if (!openParam || status !== "ready") return;
    const key = `${group}:${openParam}`;
    setExpanded((prev) => new Set(prev).add(key));
    const next = new URLSearchParams(params);
    next.delete("open");
    setParams(next, { replace: true });
    requestAnimationFrame(() => document.getElementById(headerId(key))?.scrollIntoView({ block: "nearest" }));
  }, [openParam, status, group, params, setParams]);

  async function runAutoDraft() {
    setDrafting(true); setDraftError(null); setBatchResult(null);
    try { await data.autoDraftAll(); } catch (e) { setDraftError((e as Error).message); } finally { setDrafting(false); }
  }

  async function runBatchDraft() {
    const ids = [...selected].sort(natCmp);
    if (ids.length === 0) return;
    setBatching(true); setBatchError(null); setBatchResult(null);
    try {
      const res = await data.batchDraft(ids);
      // Only items that made it into a draft leave the selection; skipped ones stay.
      const drafted = new Set(res.drafts.flatMap((d) => d.item_ids));
      setSelected((prev) => new Set([...prev].filter((id) => !drafted.has(id))));
      setBatchResult(res);
      requestAnimationFrame(() => { resultRef.current?.scrollIntoView({ block: "nearest" }); resultRef.current?.focus({ preventScroll: true }); });
    } catch (e) {
      setBatchError((e as Error).message); // selection is kept as it was
    } finally {
      setBatching(false);
    }
  }

  async function received(id: string) {
    setBusyId(id); setRowError(null); setNotice(null);
    try {
      await data.markReceived(id);
      setNotice(`${id} marked received and moved to Archive.`);
    } catch (e) {
      setRowError(`${id}: ${(e as Error).message}`);
    } finally {
      setBusyId(null);
    }
  }

  if (status === "loading") return <PageSkeleton />;
  if (status === "error") return <InlineError message={error ?? "Couldn't load items."} action={<Button size="sm" onClick={() => void refresh()}>Retry</Button>} />;
  if (status === "empty") {
    return <EmptyState title="No register loaded" body="Upload the Excel register on the Overview page to see what's overdue."
      action={<Link to="/" className={buttonClass("primary")}>Go to Overview</Link>} />;
  }

  const result = data.lastAutoDraft;
  const skippedByReason = result
    ? Object.entries(result.skipped_people.reduce<Record<string, string[]>>((acc, s) => {
        (acc[s.reason] ??= []).push(s.person); return acc;
      }, {}))
    : [];
  const unit = group === "project" ? ["project", "projects"] as const : ["person", "people"] as const;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Overdue"
        description={`${plural(overdue.length, "item")} past due across ${plural(new Set(overdue.map((i) => i.owed_by)).size, "person", "people")}. Open, and due before today.`}
        actions={
          <Button variant="primary" onClick={() => void runAutoDraft()} disabled={drafting} aria-busy={drafting}>
            <Sparkle size={16} weight="fill" aria-hidden="true" />{drafting ? "Drafting…" : "Auto draft all"}
          </Button>
        }
      />

      {draftError && <InlineError message={`Auto draft all failed: ${draftError} Try again.`} onDismiss={() => setDraftError(null)} />}

      {batchResult && <BatchSummary ref={resultRef} result={batchResult} onDismiss={() => setBatchResult(null)} />}

      {result && (
        <Panel as="div" className="px-4 py-3 text-sm">
          <div className="flex items-start gap-3">
            <CheckCircle size={18} weight="fill" className="mt-px shrink-0 text-ok" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-ink">
                {result.generated_count > 0
                  ? <><span className="font-semibold">{plural(result.generated_count, "draft")} created or updated.</span> One per person, nothing sent.</>
                  : <span className="font-semibold">No new drafts needed.</span>}
                {" "}
                <Link to="/drafts" className={`cursor-pointer rounded-btn font-medium text-accent underline-offset-2 hover:underline ${focusRing}`}>Review drafts</Link>
              </p>
              {result.skipped_count > 0 && (
                <ul className="space-y-0.5 text-muted">
                  {skippedByReason.map(([reason, names]) => (
                    <li key={reason}><span className="text-ink-2">{SKIP_LABEL[reason as keyof typeof SKIP_LABEL] ?? reason}:</span> {names.join(", ")}</li>
                  ))}
                </ul>
              )}
            </div>
            <button type="button" onClick={data.clearAutoDraft} aria-label="Dismiss draft summary" className={`rounded-btn p-0.5 text-muted hover:bg-surface-2 hover:text-ink ${interactive} ${focusRing}`}>
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </Panel>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Segmented label="Group overdue items" value={group} onChange={(v) => setParam("group", v === "project" ? "" : v)}
          options={[{ value: "project", label: "By Project" }, { value: "person", label: "By Person" }]} />
        {groups.length > 0 && (
          <Button onClick={toggleAll} aria-label={anyOpen ? "Collapse all groups" : "Expand all groups"}>
            {anyOpen ? <ArrowsInSimple size={16} aria-hidden="true" /> : <ArrowsOutSimple size={16} aria-hidden="true" />}
            {anyOpen ? "Collapse all" : "Expand all"}
          </Button>
        )}
        <label className="relative flex min-w-[14rem] flex-1 items-center sm:flex-none">
          <span className="sr-only">Search overdue items</span>
          <MagnifyingGlass size={16} className="pointer-events-none absolute left-3 text-muted" aria-hidden="true" />
          <input type="search" name="q" value={q} onChange={(e) => setParam("q", e.target.value)} autoComplete="off" spellCheck={false}
            placeholder="Search item, person, ID…"
            className="w-full rounded-input border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink transition-[border-color] duration-150 placeholder:text-muted hover:border-line-strong focus-visible:outline-2 focus-visible:outline-accent" />
        </label>
        <SelectField name="stage" label="Stage" value={stage} onChange={(v) => setParam("stage", v)}
          options={[{ value: "", label: "All overdue" }, ...OVERDUE_STAGES.map((s) => ({ value: s, label: STAGE_LABEL[s] }))]} />
        <SelectField name="sort" label={`Sort items within each ${unit[0]}`} value={sort}
          onChange={(v) => setParam("sort", v === "due" ? "" : v)} options={SORTS} />
        {filtersOn && (
          <Button variant="ghost" size="sm" onClick={() => setParams(group === "person" ? { group } : {}, { replace: true })}>Clear filters</Button>
        )}
      </div>

      <div aria-live="polite" className="empty:hidden">
        {notice && (
          <p className="flex items-center gap-2 text-sm text-ok">
            <CheckCircle size={16} weight="fill" aria-hidden="true" />{notice}
            <Link to="/archive" className={`rounded-btn font-medium text-accent hover:underline ${focusRing}`}>View archive</Link>
          </p>
        )}
      </div>
      {rowError && <InlineError message={rowError} onDismiss={() => setRowError(null)} />}
      {error && <InlineError message={`Couldn't refresh: ${error}`} action={<Button size="sm" onClick={() => void refresh()}>Retry</Button>} />}

      {overdue.length === 0 ? (
        <EmptyState icon={<CheckCircle size={28} />} title="Nothing is overdue" body="Every open item is on time. Received items are in Archive." />
      ) : filtered.length === 0 ? (
        <EmptyState title="No items match these filters" action={<Button onClick={() => setParams(group === "person" ? { group } : {}, { replace: true })}>Clear filters</Button>} />
      ) : (
        <div className="space-y-2">
          <p className="text-sm text-muted" aria-live="polite">
            <span className="font-medium text-ink">{plural(groups.length, unit[0], unit[1])}</span>, {plural(filtered.length, "item")}{filtersOn ? " match" : ""}. A-Z.
          </p>
          {/* The groups fill the page; each header sticks just below the top bar (h-14). */}
          <div className="space-y-3">
              {groups.map(([name, rows]) => {
                const key = keyOf(name);
                const open = expanded.has(key);
                const person = group === "person" ? personByName.get(name) : undefined;
                const top = rows.reduce<Stage>((best, i) => (STAGE_RANK[i.stage] < STAGE_RANK[best] ? i.stage : best), rows[0].stage);
                // Headers only call out the stages that need attention: Escalate and Firm.
                const perStage = HEADER_STAGES.map((s) => [s, rows.filter((i) => i.stage === s).length] as const).filter(([, n]) => n > 0);
                const badge = person?.stage ?? top;
                const bodyId = `group-body-${slug(key)}`;
                return (
                  // overflow-clip (not hidden) keeps the rounded corners without breaking the sticky header.
                  <Panel key={key} className={`overflow-clip transition-[border-color,box-shadow] duration-150 ${open ? "border-line-strong" : "hover:border-line-strong hover:shadow-lift"}`}>
                    <h2 className="sticky top-14 z-10 bg-surface">
                      <button type="button" id={headerId(key)} onClick={() => toggle(key)} aria-expanded={open} aria-controls={bodyId}
                        className={`group flex w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 text-left transition-[background-color] duration-150 hover:bg-surface-2 ${open ? "shadow-[inset_0_-1px_0_var(--line)]" : ""} ${focusRing}`}>
                        <span className="grid size-6 shrink-0 place-items-center rounded-btn text-muted transition-[background-color,color] duration-150 group-hover:bg-surface group-hover:text-ink">
                          <CaretDown size={14} weight="bold" aria-hidden="true" className={`transition-[rotate] duration-200 ease-out ${open ? "" : "-rotate-90"}`} />
                        </span>
                        <span className="min-w-0 flex-1 basis-48">
                          <span className="break-words font-semibold text-ink">{name}</span>
                          {group === "person" && rows[0].organisation && <span className="ml-2 text-sm text-muted">{rows[0].organisation}</span>}
                        </span>
                        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                          <span className="hidden flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted md:flex">
                            {perStage.map(([s, n]) => (
                              <span key={s} className="inline-flex items-center gap-1"><StageSwatch stage={s} /><span className="tnum">{n}</span> {SHORT[s]}</span>
                            ))}
                          </span>
                          {(() => {
                            const n = rows.filter((i) => selected.has(i.id)).length;
                            return n > 0 && <span className="tnum rounded-badge bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent">{n} selected</span>;
                          })()}
                          {group === "person" && !person && <span className="text-xs text-muted">No email yet</span>}
                          {HEADER_STAGES.includes(badge) && <StageBadge stage={badge} />}
                          <span className="tnum w-16 text-right text-muted">{plural(rows.length, "item")}</span>
                        </span>
                      </button>
                    </h2>
                    {open && (
                      <div id={bodyId} role="region" aria-label={`${name}: items`} tabIndex={0} className={`relative overflow-x-auto ${focusRing}`}>
                        <ItemTable rows={rows} group={group} busyId={busyId} onReceived={received} selected={selected} onToggle={toggleItem} />
                      </div>
                    )}
                  </Panel>
                );
              })}
          </div>

          {/* Batch bar: sticks to the bottom of the screen while the list is long. */}
          <div className="sticky bottom-3 z-20 space-y-2 pt-2">
            {batchError && <InlineError message={`Draft selected failed: ${batchError} Your selection is kept.`} onDismiss={() => setBatchError(null)} />}
            <Panel as="div" className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 shadow-lift">
              <Button variant="primary" onClick={() => void runBatchDraft()} disabled={selected.size === 0 || batching || drafting} aria-busy={batching}>
                <EnvelopeSimple size={16} weight="bold" aria-hidden="true" />
                {batching ? "Drafting selected…" : selected.size > 0 ? `Draft selected (${selected.size})` : "Draft selected"}
              </Button>
              <p className="tnum text-sm text-ink" aria-live="polite">
                <span className="font-medium">{selected.size} selected</span>
                {hiddenSelected > 0 && <span className="text-muted"> ({hiddenSelected} hidden by filters)</span>}
              </p>
              <Button variant="ghost" size="sm" onClick={() => setSelected((prev) => new Set([...prev, ...visibleSelectable]))}
                disabled={allVisibleSelected || visibleSelectable.length === 0 || batching}>Select all actionable</Button>
              <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())} disabled={selected.size === 0 || batching}>Clear selection</Button>
              <span className="ml-auto text-xs text-muted">Same contact, one email at the highest stage. Nothing is sent.</span>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

/** Result of Draft selected: drafts made (with links) and skipped items with reasons. */
function BatchSummary({ result, onDismiss, ref }: { result: BatchDraftResult; onDismiss: () => void; ref: React.Ref<HTMLDivElement> }) {
  const ok = result.generated_count > 0;
  return (
    <div ref={ref} tabIndex={-1} className="rounded-card outline-none">
      <Panel as="div" className="px-4 py-3 text-sm">
        <div className="flex items-start gap-3">
          {ok ? <CheckCircle size={18} weight="fill" className="mt-px shrink-0 text-ok" aria-hidden="true" />
            : <WarningCircle size={18} weight="fill" className="mt-px shrink-0 text-warn" aria-hidden="true" />}
          <div className="min-w-0 flex-1 space-y-2" role="status">
            <p className="text-ink">
              <span className="font-semibold">
                {ok ? `${plural(result.generated_count, "draft")} created or updated from your selection.` : "No drafts were created."}
              </span>
              {result.skipped_count > 0 && ` ${plural(result.skipped_count, "item")} skipped.`} Nothing was sent.{" "}
              {ok && <Link to={`/drafts?draft=${encodeURIComponent(result.drafts[0].id)}`} className={`rounded-btn font-medium text-accent underline-offset-2 hover:underline ${focusRing}`}>Review drafts</Link>}
            </p>
            {ok && (
              <ul className="flex flex-wrap gap-1.5">
                {result.drafts.map((d) => (
                  <li key={d.id}>
                    <Link to={`/drafts?draft=${encodeURIComponent(d.id)}`}
                      className={`inline-flex items-center gap-1.5 rounded-btn border border-line px-2 py-1 text-xs text-ink hover:border-line-strong hover:bg-surface-2 ${interactive} ${focusRing}`}>
                      <span className="font-medium">{d.person}</span>
                      <StageBadge stage={d.stage} />
                      <span className="text-muted">{plural(d.item_ids.length, "item")}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {result.skipped_items.length > 0 && (
              <div>
                <p className="text-xs font-medium text-ink-2">Skipped</p>
                <ul className="mt-0.5 space-y-0.5 text-xs text-muted">
                  {result.skipped_items.map((s, n) => (
                    <li key={`${s.item_id}-${n}`}>
                      <span className="font-mono text-ink-2" translate="no">{s.item_id}</span>{" "}
                      <span className="text-ink-2">{BATCH_SKIP_LABEL[s.reason] ?? s.reason}</span>
                      {s.message && <>: {s.message}</>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <button type="button" onClick={onDismiss} aria-label="Dismiss selection draft summary" className={`rounded-btn p-0.5 text-muted hover:bg-surface-2 hover:text-ink ${interactive} ${focusRing}`}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </Panel>
    </div>
  );
}

const slug = (s: string) => s.replace(/\W+/g, "-");
const headerId = (key: string) => `group-header-${slug(key)}`;

function ItemTable({ rows, group, busyId, onReceived, selected, onToggle }: {
  rows: readonly Item[]; group: Group; busyId: string | null; onReceived: (id: string) => void;
  selected: Set<string>; onToggle: (id: string, on: boolean) => void;
}) {
  return (
    <table className="w-full min-w-[880px] text-sm">
      <thead className="bg-surface-2 text-left text-xs text-muted">
        <tr>
          <th scope="col" className="w-10 py-2 pl-4 pr-0"><span className="sr-only">Select</span></th>
          <th scope="col" className="w-20 px-2 py-2 font-medium">ID</th>
          <th scope="col" className="px-2 py-2 font-medium">Item</th>
          <th scope="col" className="px-2 py-2 font-medium">{group === "project" ? "Owed by" : "Project"}</th>
          <th scope="col" className="px-2 py-2 font-medium">Due date</th>
          <th scope="col" className="px-2 py-2 font-medium">Priority</th>
          <th scope="col" className="px-2 py-2 text-right font-medium">Reminders</th>
          <th scope="col" className="px-2 py-2 font-medium">Stage</th>
          <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {/* Index in the key: a register with a duplicate Item ID must still render every row. */}
        {rows.map((i, n) => (
          <tr key={`${i.id}-${n}`} className={`align-top transition-[background-color] duration-150 ${selected.has(i.id) ? "bg-accent-soft/40" : "hover:bg-surface-2/60"}`}>
            <td className="py-3 pl-4 pr-0">
              <Checkbox checked={selected.has(i.id)} onChange={(on) => onToggle(i.id, on)}
                label={`Select ${i.id}: ${i.item} — ${i.project}`} disabledReason={selectable(i) ? undefined : notSelectableReason(i)} />
            </td>
            <td className="px-2 py-3 font-mono text-xs text-muted" translate="no">{i.id}</td>
            <td className="max-w-[26rem] px-2 py-3">
              <p className="break-words font-medium text-ink">{i.item}</p>
              {i.blocking && <p className="mt-0.5 text-xs text-muted">Blocking: {i.blocking}</p>}
              {i.flags.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{i.flags.map((f) => <FlagBadge key={f.type} type={f.type} />)}</div>}
            </td>
            <td className="px-2 py-3 text-ink-2">
              {group === "project" ? <>{i.owed_by}<span className="block text-xs text-muted">{i.organisation}</span></> : i.project}
            </td>
            <td className="whitespace-nowrap px-2 py-3 text-ink-2">{fmtDate(i.due_date)}</td>
            <td className="whitespace-nowrap px-2 py-3 text-ink-2">{i.priority ?? <span className="text-muted">None</span>}</td>
            <td className="tnum whitespace-nowrap px-2 py-3 text-right text-ink-2">
              {i.reminders_sent}
              {i.last_reminder && <span className="block text-xs text-muted">last {fmtDate(i.last_reminder)}</span>}
            </td>
            <td className="px-2 py-3"><StageBadge stage={i.stage} /></td>
            <td className="px-4 py-3 text-right">
              <Button size="sm" onClick={() => onReceived(i.id)} disabled={busyId !== null} aria-label={`Mark ${i.id} received`}>
                {busyId === i.id ? "Archiving…" : "Mark received"}
              </Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

import { Archive, ArrowCounterClockwise, CaretDown, CaretUp, CheckCircle, MagnifyingGlass } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type ArchiveSortBy, type Item, type SortDir } from "../api";
import { Button, buttonClass, ConfirmDialog, EmptyState, InlineError, PageHeader, PageSkeleton, Panel, SelectField, focusRing } from "../components/ui";
import { ARCHIVE_LABEL, fmtDate, plural } from "../lib/format";
import { useData } from "../state/data";

// Order comes from the backend (GET /api/items?include_archived=true&sort_by&sort_dir).
// This view filters to archived rows and searches, but never re-sorts.

const SORT_LABEL: Record<ArchiveSortBy, string> = {
  archived_at: "Archived", due_date: "Due date", project: "Project", owed_by: "Owed by", item: "Item", archive_reason: "Reason",
};
const SORT_KEYS = Object.keys(SORT_LABEL) as ArchiveSortBy[];
const DEFAULT_SORT: ArchiveSortBy = "archived_at";
// Matches the backend: archived_at defaults to newest first, everything else A-Z / oldest first.
const defaultDir = (by: ArchiveSortBy): SortDir => (by === "archived_at" ? "desc" : "asc");
const recoverable = (i: Item) => i.archive_reason === "received" || i.archive_reason === "manual";

export function ArchiveView() {
  const { status, version, recover } = useData();
  const [params, setParams] = useSearchParams();
  const sortBy: ArchiveSortBy = SORT_KEYS.includes(params.get("sort_by") as ArchiveSortBy) ? (params.get("sort_by") as ArchiveSortBy) : DEFAULT_SORT;
  const sortDir: SortDir = params.get("sort_dir") === "asc" || params.get("sort_dir") === "desc" ? (params.get("sort_dir") as SortDir) : defaultDir(sortBy);
  const q = params.get("q") ?? "";

  const [rows, setRows] = useState<Item[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [target, setTarget] = useState<Item | null>(null);
  const [recoveringId, setRecoveringId] = useState<string | null>(null);
  const [recoverError, setRecoverError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const setParam = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(updates)) { if (v) next.set(k, v); else next.delete(k); }
    setParams(next, { replace: true });
  };
  const sortOn = (by: ArchiveSortBy) => {
    const dir = by === sortBy ? (sortDir === "asc" ? "desc" : "asc") : defaultDir(by);
    setParam({ sort_by: by === DEFAULT_SORT && dir === defaultDir(by) ? null : by, sort_dir: dir === defaultDir(by) ? null : dir });
  };

  // Refetch on sort change and whenever shared data changes (Recover, Mark received, upload).
  useEffect(() => {
    if (status !== "ready") return;
    let alive = true;
    setLoading(true); setError(null);
    api.archive(sortBy, sortDir)
      .then((r) => { if (alive) setRows(r.items.filter((i) => i.archived)); })
      .catch((e) => { if (alive) setError((e as Error).message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [status, version, attempt, sortBy, sortDir]);

  // Search only filters; the backend order is kept as-is.
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows ?? []).filter((i) => !needle || [i.id, i.item, i.owed_by, i.project].some((v) => v.toLowerCase().includes(needle)));
  }, [rows, q]);

  async function runRecover() {
    if (!target) return;
    const id = target.id;
    setRecoveringId(id); setRecoverError(null); setNotice(null);
    try {
      await recover(id);
      setRows((r) => r?.filter((i) => i.id !== id) ?? r);
      setTarget(null);
      setNotice(`${id} recovered to Open. No draft was created; select it on the Overdue page and press Draft selected if you want one.`);
    } catch (e) {
      setRecoverError((e as Error).message);
    } finally {
      setRecoveringId(null);
    }
  }

  if (status === "loading") return <PageSkeleton />;
  if (status === "empty") {
    return <EmptyState title="No register loaded" body="Upload the Excel register on the Overview page first."
      action={<Link to="/" className={buttonClass("primary")}>Go to Overview</Link>} />;
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Archive"
        description={rows ? `${plural(rows.length, "item")} received or cancelled. Re-uploading the register resets the archive.` : "Received and cancelled items."} />

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-[14rem] flex-1 items-center sm:flex-none">
          <span className="sr-only">Search archive</span>
          <MagnifyingGlass size={16} className="pointer-events-none absolute left-3 text-muted" aria-hidden="true" />
          <input type="search" name="archive-q" value={q} onChange={(e) => setParam({ q: e.target.value })} autoComplete="off" spellCheck={false}
            placeholder="Search archive…"
            className="w-full rounded-input border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink transition-[border-color] duration-150 placeholder:text-muted hover:border-line-strong focus-visible:outline-2 focus-visible:outline-accent sm:w-72" />
        </label>
        <SelectField name="sort_by" label="Sort by" value={sortBy}
          onChange={(v) => { const by = v as ArchiveSortBy; setParam({ sort_by: by === DEFAULT_SORT ? null : by, sort_dir: null }); }}
          options={SORT_KEYS.map((k) => ({ value: k, label: SORT_LABEL[k] }))} />
        <Button size="sm" onClick={() => sortOn(sortBy)} aria-label={`Sort direction: ${sortDir === "asc" ? "ascending" : "descending"}. Switch.`}>
          {sortDir === "asc" ? <CaretUp size={14} weight="bold" aria-hidden="true" /> : <CaretDown size={14} weight="bold" aria-hidden="true" />}
          {sortDir === "asc" ? "Ascending" : "Descending"}
        </Button>
        {loading && rows && <span className="text-xs text-muted" role="status">Sorting…</span>}
      </div>

      <div aria-live="polite" className="empty:hidden">
        {notice && (
          <p className="flex flex-wrap items-center gap-2 text-sm text-ok">
            <CheckCircle size={16} weight="fill" aria-hidden="true" />{notice}
            <Link to="/overdue" className={`rounded-btn font-medium text-accent hover:underline ${focusRing}`}>Go to Overdue</Link>
          </p>
        )}
      </div>

      {error && (
        <InlineError message={`Couldn't load the archive: ${error}`} action={
          <span className="flex gap-2">
            <Button size="sm" onClick={() => setAttempt((a) => a + 1)}>Retry</Button>
            {(sortBy !== DEFAULT_SORT || sortDir !== defaultDir(sortBy)) && <Button size="sm" onClick={() => setParam({ sort_by: null, sort_dir: null })}>Reset sort</Button>}
          </span>
        } />
      )}
      {!rows && !error ? <PageSkeleton /> : rows && rows.length === 0 ? (
        <EmptyState icon={<Archive size={28} />} title="Archive is empty" body="Items appear here when you mark them received." />
      ) : rows && shown.length === 0 ? (
        <EmptyState title="Nothing matches your search" action={<Button onClick={() => setParam({ q: null })}>Clear search</Button>} />
      ) : rows && (
        <Panel className="overflow-clip">
          <div role="region" aria-label={`Archived items, ${plural(shown.length, "item")}, sorted by ${SORT_LABEL[sortBy]} ${sortDir === "asc" ? "ascending" : "descending"}`}
            tabIndex={0} className={`relative overflow-x-auto ${focusRing}`}>
            <table className="w-full min-w-[1000px] text-sm">
              <thead className="bg-surface-2 text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="w-20 px-4 py-2 font-medium">ID</th>
                  <SortHeader by="project" {...{ sortBy, sortDir, sortOn }} />
                  <SortHeader by="item" {...{ sortBy, sortDir, sortOn }} />
                  <SortHeader by="owed_by" {...{ sortBy, sortDir, sortOn }} />
                  <SortHeader by="due_date" label="Due" {...{ sortBy, sortDir, sortOn }} />
                  <th scope="col" className="px-2 py-2 font-medium">Received</th>
                  <SortHeader by="archived_at" {...{ sortBy, sortDir, sortOn }} />
                  <SortHeader by="archive_reason" {...{ sortBy, sortDir, sortOn }} />
                  <th scope="col" className="px-4 py-2 text-right font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((i, n) => (
                  <tr key={`${i.id}-${n}`} className="transition-[background-color] duration-150 hover:bg-surface-2/60">
                    <td className="px-4 py-3 font-mono text-xs text-muted" translate="no">{i.id}</td>
                    <td className="whitespace-nowrap px-2 py-3 text-ink-2">{i.project}</td>
                    <td className="max-w-[22rem] px-2 py-3 font-medium text-ink">{i.item}</td>
                    <td className="px-2 py-3 text-ink-2">{i.owed_by}</td>
                    <td className="whitespace-nowrap px-2 py-3 text-ink-2">{fmtDate(i.due_date)}</td>
                    <td className="whitespace-nowrap px-2 py-3 text-ink-2">{i.date_received ? fmtDate(i.date_received) : <span className="text-muted">None</span>}</td>
                    <td className="whitespace-nowrap px-2 py-3 text-ink-2">{fmtDate(i.archived_at)}</td>
                    <td className="px-2 py-3">
                      <span style={{ background: `var(--st-${i.archive_reason === "cancelled" ? "cancelled" : "received"}-bg)`, color: `var(--st-${i.archive_reason === "cancelled" ? "cancelled" : "received"}-fg)` }}
                        className="inline-flex rounded-badge px-2 py-0.5 text-xs font-medium">
                        {i.archive_reason ? ARCHIVE_LABEL[i.archive_reason] : "Archived"}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      {recoverable(i) ? (
                        <Button size="sm" onClick={() => { setRecoverError(null); setTarget(i); }} disabled={recoveringId !== null} aria-label={`Recover ${i.id}`}>
                          <ArrowCounterClockwise size={14} aria-hidden="true" />{recoveringId === i.id ? "Recovering…" : "Recover"}
                        </Button>
                      ) : (
                        <span className="text-xs text-muted">Cancelled items can't be recovered</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <ConfirmDialog open={target !== null} title={`Recover ${target?.id ?? ""}?`} confirmLabel="Recover" busyLabel="Recovering…"
        busy={recoveringId !== null} error={recoverError} onConfirm={() => void runRecover()} onCancel={() => setTarget(null)}>
        <p><span className="font-medium text-ink">{target?.item}</span> ({target?.project}) goes back to Open and returns to the Overdue page if it's past due.</p>
        <p>No draft is created. Use Draft selected on the Overdue page afterwards if you want one.</p>
      </ConfirmDialog>
    </div>
  );
}

function SortHeader({ by, label, sortBy, sortDir, sortOn }: {
  by: ArchiveSortBy; label?: string; sortBy: ArchiveSortBy; sortDir: SortDir; sortOn: (by: ArchiveSortBy) => void;
}) {
  const active = by === sortBy;
  return (
    <th scope="col" aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className="px-2 py-1.5 font-medium">
      <button type="button" onClick={() => sortOn(by)}
        className={`-mx-1.5 inline-flex cursor-pointer items-center gap-1 rounded-btn px-1.5 py-0.5 transition-[background-color,color] duration-150 hover:bg-surface hover:text-ink ${active ? "text-ink" : ""} ${focusRing}`}>
        {label ?? SORT_LABEL[by]}
        {active
          ? (sortDir === "asc" ? <CaretUp size={12} weight="bold" aria-hidden="true" /> : <CaretDown size={12} weight="bold" aria-hidden="true" />)
          : <CaretDown size={12} aria-hidden="true" className="opacity-0" />}
      </button>
    </th>
  );
}

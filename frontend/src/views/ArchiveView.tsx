import { Archive, MagnifyingGlass } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Item } from "../api";
import { Button, buttonClass, EmptyState, InlineError, PageHeader, PageSkeleton, Panel, focusRing } from "../components/ui";
import { ARCHIVE_LABEL, fmtDate, plural } from "../lib/format";
import { useData } from "../state/data";

export function ArchiveView() {
  const { status, version } = useData();
  const [rows, setRows] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [attempt, setAttempt] = useState(0);

  // Archive has its own fetch (include_archived=true), re-run whenever shared data changes.
  useEffect(() => {
    if (status !== "ready") return;
    let alive = true;
    setError(null);
    api.items(true)
      .then((r) => { if (alive) setRows(r.items.filter((i) => i.archived)); })
      .catch((e) => { if (alive) setError((e as Error).message); });
    return () => { alive = false; };
  }, [status, version, attempt]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows ?? [])
      .filter((i) => !needle || [i.id, i.item, i.owed_by, i.project].some((v) => v.toLowerCase().includes(needle)))
      .sort((a, b) => (b.archived_at ?? "").localeCompare(a.archived_at ?? "") || (b.date_received ?? "").localeCompare(a.date_received ?? "") || a.id.localeCompare(b.id));
  }, [rows, q]);

  if (status === "loading") return <PageSkeleton />;
  if (status === "empty") {
    return <EmptyState title="No register loaded" body="Upload the Excel register on the Overview page first."
      action={<Link to="/" className={buttonClass("primary")}>Go to Overview</Link>} />;
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Archive"
        description={rows ? `${plural(rows.length, "item")} received or cancelled. Re-uploading the register resets the archive.` : "Received and cancelled items."}
        actions={
          <label className="relative flex items-center">
            <span className="sr-only">Search archive</span>
            <MagnifyingGlass size={16} className="pointer-events-none absolute left-3 text-muted" aria-hidden="true" />
            <input type="search" name="archive-q" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" spellCheck={false}
              placeholder="Search archive…"
              className="w-64 rounded-input border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent" />
          </label>
        } />

      {error && <InlineError message={`Couldn't load the archive: ${error}`} action={<Button size="sm" onClick={() => setAttempt((a) => a + 1)}>Retry</Button>} />}
      {!rows && !error ? <PageSkeleton /> : rows && rows.length === 0 ? (
        <EmptyState icon={<Archive size={28} />} title="Archive is empty" body="Items appear here when you mark them received." />
      ) : rows && shown.length === 0 ? (
        <EmptyState title="Nothing matches your search" action={<Button onClick={() => setQ("")}>Clear search</Button>} />
      ) : rows && (
        <Panel className="overflow-clip">
          <div role="region" aria-label={`Archived items, ${plural(shown.length, "item")}`} tabIndex={0} className={`relative overflow-x-auto ${focusRing}`}>
          <table className="w-full min-w-[860px] text-sm">
            <thead className="bg-surface-2 text-left text-xs text-muted">
              <tr>
                <th scope="col" className="w-20 px-4 py-2 font-medium">ID</th>
                <th scope="col" className="px-2 py-2 font-medium">Project</th>
                <th scope="col" className="px-2 py-2 font-medium">Item</th>
                <th scope="col" className="px-2 py-2 font-medium">Owed by</th>
                <th scope="col" className="px-2 py-2 font-medium">Due</th>
                <th scope="col" className="px-2 py-2 font-medium">Received</th>
                <th scope="col" className="px-2 py-2 font-medium">Archived</th>
                <th scope="col" className="px-4 py-2 font-medium">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((i, n) => (
                <tr key={`${i.id}-${n}`}>
                  <td className="px-4 py-3 font-mono text-xs text-muted" translate="no">{i.id}</td>
                  <td className="whitespace-nowrap px-2 py-3 text-ink-2">{i.project}</td>
                  <td className="max-w-[22rem] px-2 py-3 font-medium text-ink">{i.item}</td>
                  <td className="px-2 py-3 text-ink-2">{i.owed_by}</td>
                  <td className="whitespace-nowrap px-2 py-3 text-ink-2">{fmtDate(i.due_date)}</td>
                  <td className="whitespace-nowrap px-2 py-3 text-ink-2">{i.date_received ? fmtDate(i.date_received) : <span className="text-muted">None</span>}</td>
                  <td className="whitespace-nowrap px-2 py-3 text-ink-2">{fmtDate(i.archived_at)}</td>
                  <td className="px-4 py-3">
                    <span style={{ background: `var(--st-${i.archive_reason === "cancelled" ? "cancelled" : "received"}-bg)`, color: `var(--st-${i.archive_reason === "cancelled" ? "cancelled" : "received"}-fg)` }}
                      className="inline-flex rounded-badge px-2 py-0.5 text-xs font-medium">
                      {i.archive_reason ? ARCHIVE_LABEL[i.archive_reason] : "Archived"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </Panel>
      )}
    </div>
  );
}

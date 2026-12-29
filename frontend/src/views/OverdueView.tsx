import { ArrowsInSimple, ArrowsOutSimple, CaretDown, CheckCircle, MagnifyingGlass, Sparkle, X } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Item, Stage } from "../api";
import {
  Button, buttonClass, EmptyState, FlagBadge, InlineError, PageHeader, PageSkeleton, Panel, Segmented, SelectField, StageBadge, focusRing, interactive,
} from "../components/ui";
import { fmtDate, OVERDUE_STAGES, plural, SKIP_LABEL, STAGE_LABEL, STAGE_RANK } from "../lib/format";
import { useData } from "../state/data";

type Group = "project" | "person";
type Sort = "severity" | "late" | "due" | "project" | "owner";

const SORTS: { value: Sort; label: string }[] = [
  { value: "severity", label: "Stage severity" },
  { value: "late", label: "Days overdue" },
  { value: "due", label: "Due date" },
  { value: "project", label: "Project" },
  { value: "owner", label: "Owner" },
];

const COMPARE: Record<Sort, (a: Item, b: Item) => number> = {
  severity: (a, b) => STAGE_RANK[a.stage] - STAGE_RANK[b.stage] || (b.days_overdue ?? 0) - (a.days_overdue ?? 0),
  late: (a, b) => (b.days_overdue ?? 0) - (a.days_overdue ?? 0),
  due: (a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? ""),
  project: (a, b) => a.project.localeCompare(b.project) || COMPARE.severity(a, b),
  owner: (a, b) => a.owed_by.localeCompare(b.owed_by) || COMPARE.severity(a, b),
};

export function OverdueView() {
  const data = useData();
  const { status, error, items, people, refresh } = data;
  // Filters live in the URL, so a filtered view can be shared or reloaded.
  const [params, setParams] = useSearchParams();
  const group = (params.get("group") as Group) || "project";
  const q = params.get("q") ?? "";
  const project = params.get("project") ?? "";
  const stage = params.get("stage") ?? "";
  const party = params.get("party") ?? "";
  const sort = (params.get("sort") as Sort) || "severity";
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
  // Every group starts collapsed. Keys include the grouping, so switching
  // By Project / By Person also starts collapsed.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const overdue = useMemo(() => items.filter((i) => OVERDUE_STAGES.includes(i.stage)), [items]);
  const projects = useMemo(() => [...new Set(overdue.map((i) => i.project))].sort(), [overdue]);
  const parties = useMemo(() => [...new Set(overdue.map((i) => i.party_type).filter(Boolean) as string[])].sort(), [overdue]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return overdue
      .filter((i) => !project || i.project === project)
      .filter((i) => !stage || i.stage === stage)
      .filter((i) => !party || i.party_type === party)
      .filter((i) => !needle || [i.id, i.item, i.owed_by, i.organisation, i.project, i.blocking].some((v) => v?.toLowerCase().includes(needle)))
      .sort(COMPARE[sort]);
  }, [overdue, q, project, stage, party, sort]);

  const groups = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const i of filtered) {
      const key = group === "project" ? i.project : i.owed_by;
      map.set(key, [...(map.get(key) ?? []), i]);
    }
    const entries = [...map.entries()];
    // Keep group order meaningful: by name for projects/owner sorts, else by the first row's rank.
    if (group === "project" || sort === "owner" || sort === "project") entries.sort(([a], [b]) => a.localeCompare(b));
    return entries;
  }, [filtered, group, sort]);

  const personByName = useMemo(() => new Map(people.map((p) => [p.name, p])), [people]);
  const filtersOn = Boolean(q || project || stage || party);
  const keyOf = (name: string) => `${group}:${name}`;
  const anyOpen = groups.some(([name]) => expanded.has(keyOf(name)));
  const toggleAll = () => setExpanded(anyOpen ? new Set() : new Set(groups.map(([name]) => keyOf(name))));

  async function runAutoDraft() {
    setDrafting(true); setDraftError(null);
    try { await data.autoDraftAll(); } catch (e) { setDraftError((e as Error).message); } finally { setDrafting(false); }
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
            className="w-full rounded-input border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent" />
        </label>
        <SelectField name="project" label="Project" value={project} onChange={(v) => setParam("project", v)}
          options={[{ value: "", label: "All" }, ...projects.map((p) => ({ value: p, label: p }))]} />
        <SelectField name="stage" label="Stage" value={stage} onChange={(v) => setParam("stage", v)}
          options={[{ value: "", label: "All overdue" }, ...OVERDUE_STAGES.map((s) => ({ value: s, label: STAGE_LABEL[s] }))]} />
        <SelectField name="party" label="Party" value={party} onChange={(v) => setParam("party", v)}
          options={[{ value: "", label: "All" }, ...parties.map((p) => ({ value: p, label: p }))]} />
        <SelectField name="sort" label="Sort" value={sort} onChange={(v) => setParam("sort", v === "severity" ? "" : v)} options={SORTS} />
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
        <EmptyState title="No items match these filters" action={<Button onClick={() => setParams({}, { replace: true })}>Clear filters</Button>} />
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-muted">Showing {plural(filtered.length, "item")} in {plural(groups.length, group === "project" ? "project" : "person", group === "project" ? "projects" : "people")}</p>
          {groups.map(([name, rows]) => {
            const open = expanded.has(keyOf(name));
            const person = group === "person" ? personByName.get(name) : undefined;
            const toggle = () => setExpanded((prev) => {
              const next = new Set(prev);
              if (next.has(keyOf(name))) next.delete(keyOf(name)); else next.add(keyOf(name));
              return next;
            });
            const bodyId = `group-${group}-${name.replace(/\W+/g, "-")}`;
            const top = rows.reduce((best, i) => (STAGE_RANK[i.stage] < STAGE_RANK[best] ? i.stage : best), rows[0].stage);
            const maxLate = Math.max(0, ...rows.map((i) => i.days_overdue ?? 0));
            return (
              <Panel key={keyOf(name)} className={`overflow-hidden transition-[border-color,box-shadow] duration-150 ${open ? "border-line-strong" : "hover:border-line-strong hover:shadow-lift"}`}>
                <h2>
                  <button type="button" onClick={toggle} aria-expanded={open} aria-controls={bodyId}
                    className={`group flex w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 text-left transition-[background-color] duration-150 hover:bg-surface-2 ${focusRing}`}>
                    <span className="grid size-6 shrink-0 place-items-center rounded-btn text-muted transition-[background-color,color] duration-150 group-hover:bg-surface group-hover:text-ink">
                      <CaretDown size={14} weight="bold" aria-hidden="true" className={`transition-[rotate] duration-200 ease-out ${open ? "" : "-rotate-90"}`} />
                    </span>
                    <span className="min-w-0">
                      <span className="font-semibold text-ink">{name}</span>
                      {group === "person" && rows[0].organisation && <span className="ml-2 text-sm text-muted">{rows[0].organisation}</span>}
                    </span>
                    <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                      {group === "person" && !person && <span className="text-xs text-muted">No email yet</span>}
                      <StageBadge stage={person?.stage ?? top} />
                      <span className="tnum w-16 text-right text-muted">{plural(rows.length, "item")}</span>
                      <span className="tnum w-24 text-right text-muted">most late <span className="font-medium text-danger">{maxLate}d</span></span>
                    </span>
                  </button>
                </h2>
                {open && (
                  <div id={bodyId} className="overflow-x-auto border-t border-line">
                    <ItemTable rows={rows} group={group} busyId={busyId} onReceived={received} />
                  </div>
                )}
              </Panel>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ItemTable({ rows, group, busyId, onReceived }:
  { rows: Item[]; group: Group; busyId: string | null; onReceived: (id: string) => void }) {
  return (
    <table className="w-full min-w-[880px] text-sm">
      <thead className="bg-surface-2 text-left text-xs text-muted">
        <tr>
          <th scope="col" className="w-20 px-4 py-2 font-medium">ID</th>
          <th scope="col" className="px-2 py-2 font-medium">Item</th>
          <th scope="col" className="px-2 py-2 font-medium">{group === "project" ? "Owed by" : "Project"}</th>
          <th scope="col" className="px-2 py-2 font-medium">Due</th>
          <th scope="col" className="px-2 py-2 text-right font-medium">Late</th>
          <th scope="col" className="px-2 py-2 text-right font-medium">Reminders</th>
          <th scope="col" className="px-2 py-2 font-medium">Stage</th>
          <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line">
        {rows.map((i) => (
          <tr key={i.id} className="align-top transition-colors hover:bg-surface-2/60">
            <td className="px-4 py-3 font-mono text-xs text-muted" translate="no">{i.id}</td>
            <td className="max-w-[26rem] px-2 py-3">
              <p className="font-medium text-ink">{i.item}</p>
              {i.blocking && <p className="mt-0.5 text-xs text-muted">Blocking: {i.blocking}</p>}
              {i.flags.length > 0 && <div className="mt-1.5 flex flex-wrap gap-1">{i.flags.map((f) => <FlagBadge key={f.type} type={f.type} />)}</div>}
            </td>
            <td className="px-2 py-3 text-ink-2">
              {group === "project" ? <>{i.owed_by}<span className="block text-xs text-muted">{i.organisation}</span></> : i.project}
            </td>
            <td className="whitespace-nowrap px-2 py-3 text-ink-2">{fmtDate(i.due_date)}</td>
            <td className="tnum whitespace-nowrap px-2 py-3 text-right font-medium text-danger">{i.days_overdue}d</td>
            <td className="tnum whitespace-nowrap px-2 py-3 text-right text-ink-2">
              {i.reminders_sent}
              {i.last_reminder && <span className="block text-xs text-muted">last {fmtDate(i.last_reminder)}</span>}
            </td>
            <td className="px-2 py-3"><StageBadge stage={i.stage as Stage} /></td>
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

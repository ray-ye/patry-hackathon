import { ArrowRight, EnvelopeSimple, FileXls, UploadSimple } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { DonutChart, HBarChart, type Datum } from "../components/charts";
import { Button, buttonClass, InlineError, PageHeader, PageSkeleton, Panel, ScrollArea, StageBadge, focusRing, interactive } from "../components/ui";
import { blanksLast, EMAIL_STAGES, fmtDate, fmtNum, natCmp, OVERDUE_STAGES, plural, STAGE_LABEL, STAGE_RANK, stageColor } from "../lib/format";
import { useData } from "../state/data";


/** Upload control shared by the empty state and the loaded header. */
function UploadButton({ variant = "primary", label }: { variant?: "primary" | "secondary"; label: string }) {
  const { upload } = useData();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File) {
    setBusy(true); setError(null);
    try { await upload(file); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <input ref={input} type="file" accept=".xlsx" className="sr-only" tabIndex={-1} aria-hidden="true"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); e.target.value = ""; }} />
      <Button variant={variant} onClick={() => input.current?.click()} disabled={busy}>
        <UploadSimple size={16} weight="bold" aria-hidden="true" />{busy ? "Reading workbook…" : label}
      </Button>
      {error && <InlineError message={error} onDismiss={() => setError(null)} />}
    </div>
  );
}

/**
 * Quick draft for one person in "Who to chase first": drafts one email from all of
 * their actionable overdue items (POST /api/drafts/batch, same as Draft selected).
 * When they already have a draft, it links to it instead. Nothing is sent.
 */
function QuickDraft({ name, email, itemIds, draftId }: { name: string; email: string | null; itemIds: string[]; draftId?: string }) {
  const { batchDraft } = useData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (draftId) {
    return (
      <Link to={`/drafts?draft=${encodeURIComponent(draftId)}`} aria-label={`View the draft to ${name}`}
        className={buttonClass("secondary", "sm")}>View draft<ArrowRight size={14} aria-hidden="true" /></Link>
    );
  }
  const reason = !email ? "No email address on file" : itemIds.length === 0 ? "Only waiting items, nothing to chase yet" : undefined;
  async function run() {
    setBusy(true); setError(null);
    try { await batchDraft(itemIds); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <span className="inline-flex flex-col items-end gap-1" title={reason}>
      <Button size="sm" onClick={() => void run()} disabled={busy || Boolean(reason)} aria-busy={busy}
        aria-label={reason ? `Quick draft for ${name} unavailable: ${reason}` : `Quick draft an email to ${name} for ${plural(itemIds.length, "item")}`}>
        <EnvelopeSimple size={14} aria-hidden="true" />{busy ? "Drafting…" : "Quick draft"}
      </Button>
      {error && <span role="alert" className="max-w-[14rem] text-right text-xs text-danger">{error}</span>}
    </span>
  );
}

/**
 * Draft all for "Who to chase first": one batch call (POST /api/drafts/batch) with the
 * actionable items of every listed person who has an email and no draft yet. The
 * backend groups them into one email per person. Nothing is sent.
 */
function DraftAll({ todo }: { todo: { name: string; actionable: string[] }[] }) {
  const { batchDraft } = useData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run() {
    setBusy(true); setError(null);
    try { await batchDraft(todo.flatMap((p) => p.actionable)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button variant="primary" size="sm" onClick={() => void run()} disabled={busy || todo.length === 0} aria-busy={busy}
        title={todo.length === 0 ? "Everyone listed already has a draft" : undefined}
        aria-label={todo.length === 0 ? "Draft all: everyone listed already has a draft" : `Draft all: one email each for ${plural(todo.length, "person", "people")}`}>
        <EnvelopeSimple size={14} weight="bold" aria-hidden="true" />
        {busy ? "Drafting…" : todo.length === 0 ? "All drafted" : `Draft all (${todo.length})`}
      </Button>
      {error && <span role="alert" className="max-w-[16rem] text-right text-xs text-danger">{error}</span>}
    </span>
  );
}

export function OverviewView() {
  const { status, error, summary, settings, today, items, people, drafts, flags, refresh } = useData();

  if (status === "loading") return <PageSkeleton />;
  if (status === "error") {
    return <InlineError message={error ?? "Something went wrong."} action={<Button size="sm" onClick={() => void refresh()}>Retry</Button>} />;
  }
  if (status === "empty" || !summary) {
    return (
      <div className="grid min-h-[70dvh] items-center gap-10 lg:grid-cols-[1.1fr_0.9fr]">
        <div>
          <h1 className="display max-w-[16ch] text-4xl leading-[1.05] text-ink md:text-5xl">Chase what's overdue, one email per person.</h1>
          <p className="mt-4 max-w-[46ch] text-base leading-relaxed text-muted">
            Load your Excel register. Stages, groups and flags are worked out from its own Settings sheet.
          </p>
          <div className="mt-8"><UploadButton label="Upload Excel register" /></div>
        </div>
        <Panel className="p-6">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-btn bg-surface-2 text-ink-2" aria-hidden="true"><FileXls size={22} /></span>
            <div>
              <p className="font-medium text-ink">What the workbook needs</p>
              <p className="text-sm text-muted">An .xlsx file with three sheets</p>
            </div>
          </div>
          <dl className="mt-5 divide-y divide-line text-sm">
            {[["Register", "One row per outstanding item"], ["Contacts", "Who owes it and who to escalate to"], ["Settings", "Today's date and reminder rules"]].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 py-2.5"><dt className="font-medium text-ink">{k}</dt><dd className="text-right text-muted">{v}</dd></div>
            ))}
          </dl>
          <p className="mt-4 text-xs text-muted">Sample file: <span className="font-mono">data/project-1-sample-data.xlsx</span></p>
        </Panel>
      </div>
    );
  }

  const overdue = items.filter((i) => OVERDUE_STAGES.includes(i.stage));
  const overduePeople = new Set(overdue.map((i) => i.owed_by)).size;
  const byStage: Datum[] = OVERDUE_STAGES.map((s) => ({ label: STAGE_LABEL[s], value: summary[s], color: stageColor(s) }));
  const projectCounts = new Map<string, number>();
  for (const i of overdue) projectCounts.set(i.project, (projectCounts.get(i.project) ?? 0) + 1);
  const byProject: Datum[] = [...projectCounts].map(([p, n]) => ({
    label: p, detail: p, value: n, href: `/overdue?open=${encodeURIComponent(p)}`,
  }));
  const stageCount = (s: string) => people.filter((p) => p.stage === s).length;
  const pending = drafts.filter((d) => d.status === "draft").length;
  const approved = drafts.filter((d) => d.status === "approved").length;

  // People with at least one item at the Escalate stage. Order: the oldest overdue
  // due date first (the same order as "most overdue"), then name A-Z.
  const chase = people
    .map((p) => {
      const mine = overdue.filter((i) => i.owed_by === p.name);
      const oldestDue = mine.map((i) => i.due_date).filter((d): d is string => Boolean(d)).sort()[0] ?? null;
      const actionable = mine.filter((i) => EMAIL_STAGES.includes(i.stage)).map((i) => i.id);
      // Prefer an unapproved draft to link to; otherwise an approved one.
      const draft = drafts.find((d) => d.person === p.name && d.status === "draft") ?? drafts.find((d) => d.person === p.name && d.status === "approved");
      const escalating = mine.some((i) => i.stage === "escalate");
      return { ...p, count: mine.length, oldestDue, actionable, draftId: draft?.id, escalating };
    })
    .filter((p) => p.escalating)
    .sort((a, b) => STAGE_RANK[a.stage] - STAGE_RANK[b.stage]
      || blanksLast(a.oldestDue, b.oldestDue, (x, y) => x.localeCompare(y))
      || natCmp(a.name, b.name));

  // Draft all covers everyone listed who can get an email and has no draft yet.
  const toDraft = chase.filter((p) => !p.draftId && p.email && p.actionable.length > 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description={<>Register as of <span className="text-ink">{fmtDate(today)}</span>. Nothing is ever sent; you approve every email.</>}
        actions={<UploadButton variant="secondary" label="Upload new register" />}
      />

      <Panel as="div" className="flex flex-wrap items-center gap-x-8 gap-y-2 px-5 py-3 text-sm">
        <span className="font-medium text-ink">From the Settings sheet</span>
        <span className="text-muted">Today <span className="font-medium text-ink">{fmtDate(settings?.today ?? today)}</span></span>
        {settings && <>
          <span className="text-muted">Remind again after <span className="tnum font-medium text-ink">{settings.reminder_interval_days} days</span></span>
          <span className="text-muted">Escalate after <span className="tnum font-medium text-ink">{settings.reminders_before_escalation} reminders</span></span>
        </>}
      </Panel>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label="Overdue items" value={overdue.length} note={`across ${plural(overduePeople, "person", "people")}`} to="/overdue" />
        <Kpi label="People to email" value={people.length}
          note={`${stageCount("escalate")} escalate, ${stageCount("reminder_2")} firm, ${stageCount("reminder_1")} friendly`} to="/drafts" />
        <Kpi label="Drafts" value={drafts.length} note={drafts.length ? `${pending} to review, ${approved} approved` : "None yet. Select items on Overdue."} to="/drafts" />
        <Kpi label="Data flags" value={flags.length} note={`${fmtNum(summary.archived)} items archived`} to="/flags" />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Panel className="flex min-w-0 flex-col p-5">
          <ChartHead title="Overdue by stage" sub={`${plural(summary.no_due_date, "more open item")} with no due date`} />
          <HBarChart data={byStage} caption="Overdue items by stage" unit="items" />
        </Panel>
        <Panel className="min-w-0 p-5">
          <ChartHead title="Overdue by project" sub={`${plural(projectCounts.size, "project")} with overdue items`} />
          <DonutChart data={byProject} caption="Overdue items by project" unit="items" totalLabel="overdue items" />
        </Panel>
      </div>

      <Panel className="min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-5 pt-5">
          <ChartHead title="Who to chase first" sub={`${plural(chase.length, "person", "people")} with items at the Escalate stage. Oldest due date first.`} />
          <span className="flex items-start gap-3">
            <Link to="/drafts" className={`group mt-1 inline-flex shrink-0 items-center gap-1 rounded-btn px-1.5 py-0.5 text-sm font-medium text-accent hover:bg-accent-soft ${interactive} ${focusRing}`}>
              Drafts<ArrowRight size={14} aria-hidden="true" className="transition-[translate] duration-150 motion-safe:group-hover:translate-x-0.5" />
            </Link>
            {chase.length > 0 && <DraftAll todo={toDraft} />}
          </span>
        </div>
        {chase.length === 0 ? (
          <p className="px-5 pb-6 text-sm text-muted">Nobody has items at the Escalate stage right now.</p>
        ) : (
          <ScrollArea label={`Who to chase first, ${plural(chase.length, "person", "people")}`} maxHeight="21rem" className="rounded-b-card">
            <table className="w-full min-w-[42rem] text-sm">
              <thead className="sticky top-0 z-10 bg-surface">
                <tr className="text-left text-xs text-muted shadow-[inset_0_-1px_0_var(--line)]">
                  <th scope="col" className="px-5 py-2 font-medium">Person</th>
                  <th scope="col" className="px-2 py-2 font-medium">Stage</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Overdue items</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Oldest due date</th>
                  <th scope="col" className="px-5 py-2"><span className="sr-only">Draft</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {chase.map((p) => (
                  <tr key={p.name} className="h-14 transition-[background-color] duration-150 hover:bg-surface-2">
                    <td className="px-5 py-2">
                      <Link to={`/overdue?group=person&open=${encodeURIComponent(p.name)}`}
                        className={`rounded-btn font-medium text-ink underline-offset-2 hover:underline ${focusRing}`}>{p.name}</Link>
                      <span className="block max-w-[22rem] truncate text-xs text-muted">{p.organisation ?? "No organisation"}</span>
                    </td>
                    <td className="px-2 py-2"><StageBadge stage={p.stage} /></td>
                    <td className="tnum px-2 py-2 text-right">{p.count}</td>
                    <td className="tnum whitespace-nowrap px-2 py-2 text-right text-ink-2">{fmtDate(p.oldestDue)}</td>
                    <td className="px-5 py-2 text-right">
                      <QuickDraft name={p.name} email={p.email} itemIds={p.actionable} draftId={p.draftId} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollArea>
        )}
      </Panel>
    </div>
  );
}

function ChartHead({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="mb-4">
      <h2 className="font-semibold text-ink">{title}</h2>
      <p className="text-xs text-muted">{sub}</p>
    </div>
  );
}

function Kpi({ label, value, note, to }: { label: string; value: number; note: string; to: string }) {
  return (
    <Link to={to} className={`group rounded-card border border-line bg-surface p-4 shadow-card hover:border-line-strong hover:shadow-lift motion-safe:hover:-translate-y-0.5 ${interactive} ${focusRing}`}>
      <p className="flex items-center justify-between gap-2 text-sm text-muted">
        {label}
        <ArrowRight size={14} aria-hidden="true" className="shrink-0 opacity-0 transition-[opacity,translate] duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:group-hover:translate-x-0.5" />
      </p>
      <p className="display tnum mt-1 text-3xl text-ink">{fmtNum(value)}</p>
      <p className="mt-1 truncate text-xs text-muted">{note}</p>
    </Link>
  );
}


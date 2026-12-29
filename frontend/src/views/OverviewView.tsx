import { ArrowRight, FileXls, UploadSimple } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ColumnChart, HBarChart, type Datum } from "../components/charts";
import { Button, InlineError, PageHeader, PageSkeleton, Panel, StageBadge, focusRing } from "../components/ui";
import { fmtDate, fmtNum, OVERDUE_STAGES, plural, STAGE_LABEL, STAGE_RANK } from "../lib/format";
import { useData } from "../state/data";

const AGE_BUCKETS: { label: string; min: number; max: number }[] = [
  { label: "1-7 days", min: 1, max: 7 },
  { label: "8-14 days", min: 8, max: 14 },
  { label: "15-21 days", min: 15, max: 21 },
  { label: "22+ days", min: 22, max: Infinity },
];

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

export function OverviewView() {
  const { status, error, summary, settings, today, items, people, drafts, flags, refresh } = useData();
  const { skin } = useParams();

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
  const byStage: Datum[] = OVERDUE_STAGES.map((s) => ({ label: STAGE_LABEL[s], value: summary[s] }));
  const projects = [...new Set(overdue.map((i) => i.project))].sort();
  const byProject: Datum[] = projects.map((p) => ({ label: p.replace(/^Project /, ""), value: overdue.filter((i) => i.project === p).length, detail: p }));
  const byAge: Datum[] = AGE_BUCKETS.map((b) => ({ label: b.label, value: overdue.filter((i) => (i.days_overdue ?? 0) >= b.min && (i.days_overdue ?? 0) <= b.max).length }));
  const stageCount = (s: string) => people.filter((p) => p.stage === s).length;
  const pending = drafts.filter((d) => d.status === "draft").length;
  const approved = drafts.filter((d) => d.status === "approved").length;

  const chase = people
    .map((p) => {
      const mine = overdue.filter((i) => i.owed_by === p.name);
      return { ...p, count: mine.length, maxLate: Math.max(0, ...mine.map((i) => i.days_overdue ?? 0)) };
    })
    .sort((a, b) => STAGE_RANK[a.stage] - STAGE_RANK[b.stage] || b.maxLate - a.maxLate)
    .slice(0, 7);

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
        <Kpi label="Overdue items" value={overdue.length} note={`across ${plural(overduePeople, "person", "people")}`} strong to={`/${skin}/overdue`} />
        <Kpi label="People to email" value={people.length}
          note={`${stageCount("escalate")} escalate, ${stageCount("reminder_2")} firm, ${stageCount("reminder_1")} friendly`} to={`/${skin}/drafts`} />
        <Kpi label="Drafts" value={drafts.length} note={drafts.length ? `${pending} to review, ${approved} approved` : "None yet. Use Auto draft all."} to={`/${skin}/drafts`} />
        <Kpi label="Data flags" value={flags.length} note={`${fmtNum(summary.archived)} items archived`} to={`/${skin}/flags`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel className="p-5">
          <ChartHead title="Overdue by stage" sub={`${summary.no_due_date} more open item${summary.no_due_date === 1 ? "" : "s"} with no due date`} />
          <HBarChart data={byStage} caption="Overdue items by stage" unit="items" />
        </Panel>
        <Panel className="p-5">
          <ChartHead title="Overdue by project" sub={`${projects.length} projects`} />
          <ColumnChart data={byProject} caption="Overdue items by project" unit="items" />
        </Panel>
        <Panel className="p-5">
          <ChartHead title="How late" sub="Days past the due date" />
          <ColumnChart data={byAge} caption="Overdue items by days late" unit="items" />
        </Panel>
        <Panel className="flex flex-col">
          <div className="flex items-baseline justify-between px-5 pt-5">
            <ChartHead title="Who to chase first" sub="Highest stage, then most overdue" />
            <Link to={`/${skin}/drafts`} className={`inline-flex items-center gap-1 rounded-btn text-sm font-medium text-accent hover:underline ${focusRing}`}>
              Drafts<ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted">
              <th scope="col" className="px-5 py-2 font-medium">Person</th>
              <th scope="col" className="px-2 py-2 font-medium">Stage</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">Items</th>
              <th scope="col" className="px-5 py-2 text-right font-medium">Most late</th>
            </tr></thead>
            <tbody className="divide-y divide-line border-t border-line">
              {chase.map((p) => (
                <tr key={p.name}>
                  <td className="px-5 py-2.5"><span className="whitespace-nowrap font-medium text-ink">{p.name}</span>
                    <span className="block max-w-[16rem] truncate text-xs text-muted">{p.organisation}</span></td>
                  <td className="px-2 py-2.5"><StageBadge stage={p.stage} /></td>
                  <td className="tnum px-2 py-2.5 text-right">{p.count}</td>
                  <td className="tnum px-5 py-2.5 text-right font-medium text-danger">{p.maxLate}d</td>
                </tr>
              ))}
            </tbody>
          </table>
          {people.length === 0 && <p className="px-5 py-6 text-sm text-muted">Nobody needs an email right now.</p>}
        </Panel>
      </div>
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

function Kpi({ label, value, note, to, strong }: { label: string; value: number; note: string; to: string; strong?: boolean }) {
  return (
    <Link to={to} className={`group rounded-card border border-line bg-surface p-4 shadow-card transition-colors hover:border-line-strong ${focusRing}`}>
      <p className="text-sm text-muted">{label}</p>
      <p className={`display tnum mt-1 text-3xl ${strong ? "text-danger" : "text-ink"}`}>{fmtNum(value)}</p>
      <p className="mt-1 truncate text-xs text-muted">{note}</p>
    </Link>
  );
}


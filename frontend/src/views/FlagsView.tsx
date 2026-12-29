import { CheckCircle } from "@phosphor-icons/react";
import { useEffect, useMemo } from "react";
import { Link, useParams } from "react-router-dom";
import type { FlagType } from "../api";
import { Button, EmptyState, FlagBadge, InlineError, PageHeader, PageSkeleton, Panel, focusRing } from "../components/ui";
import { FLAG_HELP, FLAG_LABEL, plural } from "../lib/format";
import { useData } from "../state/data";
import { useHints } from "../state/hints";

const ORDER: FlagType[] = ["missing_email", "missing_escalation", "missing_due_date", "inconsistent_dates", "unknown_item"];

export function FlagsView() {
  const { status, error, flags, items, refresh } = useData();
  const { trigger } = useHints();
  const { skin } = useParams();
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  useEffect(() => { if (status === "ready" && flags.length > 0) trigger("first_flag_seen"); }, [status, flags.length, trigger]);

  if (status === "loading") return <PageSkeleton />;
  if (status === "error") return <InlineError message={error ?? "Couldn't load flags."} action={<Button size="sm" onClick={() => void refresh()}>Retry</Button>} />;
  if (status === "empty") {
    return <EmptyState title="No register loaded" body="Upload the Excel register on the Overview page first."
      action={<Link to={`/${skin}`} className={`rounded-btn bg-cta px-3.5 py-2 text-sm font-medium text-cta-ink hover:bg-cta-hover ${focusRing}`}>Go to Overview</Link>} />;
  }

  const groups = ORDER.map((type) => ({ type, rows: flags.filter((f) => f.type === type) })).filter((g) => g.rows.length > 0);

  return (
    <div className="space-y-5">
      <PageHeader title="Flags"
        description={`${plural(flags.length, "issue")} in the register. These are flagged for you, not guessed: the tool never invents an email, CC or date.`} />

      {flags.length === 0 ? (
        <EmptyState icon={<CheckCircle size={28} />} title="No data issues found" body="Every open item has what it needs to be chased." />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {ORDER.map((t) => {
              const n = flags.filter((f) => f.type === t).length;
              return (
                <span key={t} className={`inline-flex items-center gap-2 rounded-btn border border-line bg-surface px-3 py-1.5 text-sm ${n ? "text-ink" : "text-muted"}`}>
                  {FLAG_LABEL[t]}<span className="tnum font-semibold">{n}</span>
                </span>
              );
            })}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            {groups.map(({ type, rows }) => (
              <Panel key={type} className="overflow-hidden">
                <div className="border-b border-line px-5 py-3.5">
                  <h2 className="flex items-center gap-2 font-semibold text-ink"><FlagBadge type={type} /><span className="tnum text-sm font-normal text-muted">{rows.length}</span></h2>
                  <p className="mt-1 text-sm text-muted">{FLAG_HELP[type]}</p>
                </div>
                <ul className="divide-y divide-line">
                  {rows.map((f) => {
                    const it = f.item_id ? itemById.get(f.item_id) : undefined;
                    return (
                      <li key={`${f.person}-${f.item_id}`} className="px-5 py-3 text-sm">
                        <p className="flex flex-wrap items-baseline gap-x-2">
                          <span className="font-medium text-ink">{f.person}</span>
                          {f.item_id && <span className="font-mono text-xs text-muted" translate="no">{f.item_id}</span>}
                          {it && <span className="text-ink-2">{it.item}</span>}
                        </p>
                        <p className="mt-0.5 text-muted">{f.message}</p>
                      </li>
                    );
                  })}
                </ul>
              </Panel>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

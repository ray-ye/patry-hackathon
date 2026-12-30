import { ArrowRight, CheckCircle, Info, WarningCircle, Wrench, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { Flag, FlagType, ResolveFlagResult } from "../api";
import { ResolveFlagDialog, resolveLabel } from "../components/ResolveFlagDialog";
import { Button, buttonClass, EmptyState, FlagBadge, InlineError, PageHeader, PageSkeleton, Panel, focusRing } from "../components/ui";
import { EMAIL_STAGES, FLAG_HELP, FLAG_LABEL, plural } from "../lib/format";
import { useData } from "../state/data";
import { useHints } from "../state/hints";

const ORDER: FlagType[] = ["missing_email", "missing_escalation", "missing_due_date", "inconsistent_dates", "unknown_item"];

export function FlagsView() {
  const { status, error, flags, items, refresh } = useData();
  const { trigger } = useHints();
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const [resolving, setResolving] = useState<Flag | null>(null);
  const [stale, setStale] = useState<ResolveFlagResult | null>(null);

  useEffect(() => { if (status === "ready" && flags.length > 0) trigger("first_flag_seen"); }, [status, flags.length, trigger]);

  if (status === "loading") return <PageSkeleton />;
  if (status === "error") return <InlineError message={error ?? "Couldn't load flags."} action={<Button size="sm" onClick={() => void refresh()}>Retry</Button>} />;
  if (status === "empty") {
    return <EmptyState title="No register loaded" body="Upload the Excel register on the Overview page first."
      action={<Link to="/" className={buttonClass("primary")}>Go to Overview</Link>} />;
  }

  const groups = ORDER.map((type) => ({ type, rows: flags.filter((f) => f.type === type) })).filter((g) => g.rows.length > 0);

  return (
    <div className="space-y-5">
      <PageHeader title="Flags"
        description={`${plural(flags.length, "issue")} in the register. These are flagged for you, not guessed: the tool never invents an email, CC or date.`} />

      {stale && <StalePrompt res={stale} onDismiss={() => setStale(null)} />}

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
                      <li key={f.id ?? `${f.type}-${f.person}-${f.item_id}`} className="flex items-start gap-3 px-5 py-3 text-sm">
                        <div className="min-w-0 flex-1">
                          <p className="flex flex-wrap items-baseline gap-x-2">
                            <span className="font-medium text-ink">{f.person}</span>
                            {f.item_id && <span className="font-mono text-xs text-muted" translate="no">{f.item_id}</span>}
                            {it && <span className="text-ink-2">{it.item}</span>}
                          </p>
                          <p className="mt-0.5 text-muted">{f.message}</p>
                          {f.resolvable === false && (
                            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                              <Info size={14} aria-hidden="true" />Informational only. There is nothing to correct here.
                            </p>
                          )}
                        </div>
                        {/* Resolve only when the backend says so; never inferred from the flag type. */}
                        {f.resolvable === true && f.allowed_actions?.length > 0 && (
                          <Button size="sm" className="shrink-0" aria-label={resolveLabel(f)} onClick={() => setResolving(f)}>
                            <Wrench size={14} aria-hidden="true" />Resolve
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Panel>
            ))}
          </div>
        </>
      )}

      <ResolveFlagDialog flag={resolving} item={resolving?.item_id ? itemById.get(resolving.item_id) : undefined}
        onClose={() => setResolving(null)}
        onResolved={(res) => { setResolving(null); setStale(res.drafts_stale ? res : null); }} />
    </div>
  );
}

/**
 * Non-blocking prompt after a resolution that left drafts out of date. Offers to
 * redraft the recipient's unapproved draft (Draft selected on their actionable
 * items; approved drafts are always left untouched) or to open Email Drafts.
 */
function StalePrompt({ res, onDismiss }: { res: ResolveFlagResult; onDismiss: () => void }) {
  const { items, people, drafts, batchDraft } = useData();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = res.audit_entry.person;
  const person = people.find((p) => p.name === name);
  const actionable = items.filter((i) => i.owed_by === name && EMAIL_STAGES.includes(i.stage)).map((i) => i.id);
  const reason = !person?.email ? "No email address on file yet" : actionable.length === 0 ? "No items to chase right now" : undefined;
  const onlyApproved = res.stale_approved_draft_ids.length > 0;
  // Redraft only replaces an existing unapproved draft; with only an approved one it
  // would create a second draft, so the button is hidden then.
  const hasUnapproved = drafts.some((d) => d.person === name && d.status === "draft");

  async function redraft() {
    setBusy(true); setError(null);
    try { await batchDraft(actionable); setDone(true); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <div role="status" className="flex items-start gap-3 rounded-card border border-line bg-warn-soft px-4 py-3 text-sm">
      <WarningCircle size={18} weight="fill" className="mt-0.5 shrink-0 text-warn" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-ink">
          <span className="font-medium">Drafts for {name} may be out of date.</span>{" "}
          {done ? "Unapproved draft redrafted. Review it in Email Drafts."
            : hasUnapproved ? "Redraft to pick up the correction. Nothing is sent."
            : "Review them in Email Drafts. Nothing is sent."}
        </p>
        {res.warning && <p className="text-ink-2">{res.warning}</p>}
        {onlyApproved && !res.warning && <p className="text-ink-2">An approved draft was not changed and may be out of date.</p>}
        {error && <p role="alert" className="text-danger">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {!done && hasUnapproved && (
            <Button size="sm" variant="primary" onClick={() => void redraft()} disabled={busy || Boolean(reason)} aria-busy={busy} title={reason}
              aria-label={reason ? `Redraft unapproved draft for ${name} unavailable: ${reason}` : `Redraft unapproved draft for ${name}`}>
              {busy ? "Redrafting…" : "Redraft unapproved"}
            </Button>
          )}
          <Link to="/drafts" className={buttonClass("secondary", "sm")}>Email Drafts<ArrowRight size={14} aria-hidden="true" /></Link>
          {reason && !done && hasUnapproved && <span className="text-xs text-muted">{reason}.</span>}
        </div>
      </div>
      <button type="button" onClick={onDismiss} aria-label="Dismiss out-of-date drafts notice" className={`-m-1 rounded-btn p-1 text-muted hover:text-ink ${focusRing}`}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

import { AddressBook, ArrowRight, Info, MagnifyingGlass } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type Item } from "../api";
import { Button, buttonClass, EmptyState, InlineError, PageHeader, PageSkeleton, Panel, SelectField, focusRing, interactive } from "../components/ui";
import { natCmp, OVERDUE_STAGES, plural } from "../lib/format";
import { useData } from "../state/data";

// CONTRACT.md has no contacts endpoint. This page is built only from fields other
// endpoints already return, and shows a value only when the API sent it:
//   GET /api/items?include_archived=true  -> owed_by, organisation, party_type, email (every Register row)
//   GET /api/people                       -> cc (+ optional cc_names) and missing_escalation flags, escalation stage only
// Nothing is guessed or filled in. People who appear only in the Contacts sheet,
// and escalation contacts for anyone not at the Escalate stage, are not available.

interface ContactRow {
  name: string;
  organisations: string[];
  partyTypes: string[];
  emails: string[];
  /** Known escalation contact (escalation stage only), "none" when the backend flags it missing, else unknown. */
  escalation: { names: string[]; emails: string[] } | "none" | "unknown";
  overdue: number;
}

const distinct = (values: (string | null)[]) => [...new Set(values.map((v) => v?.trim()).filter((v): v is string => Boolean(v)))].sort(natCmp);

export function ContactsView() {
  const { status, version, people, items: activeItems, refresh } = useData();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const party = params.get("party") ?? "";
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  // Every Register row, archived included, so people with only received items still appear.
  const [allItems, setAllItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (status !== "ready") return;
    let alive = true;
    setError(null);
    api.items(true)
      .then((r) => { if (alive) setAllItems(r.items); })
      .catch((e) => { if (alive) setError((e as Error).message); });
    return () => { alive = false; };
  }, [status, version, attempt]);

  const rows = useMemo<ContactRow[]>(() => {
    if (!allItems) return [];
    const byName = new Map<string, Item[]>();
    for (const i of allItems) byName.set(i.owed_by, [...(byName.get(i.owed_by) ?? []), i]);
    const personByName = new Map(people.map((p) => [p.name, p]));
    return [...byName.entries()].map(([name, mine]) => {
      const p = personByName.get(name);
      const escalation: ContactRow["escalation"] =
        p?.flags.some((f) => f.type === "missing_escalation") ? "none"
        : p && p.cc.length > 0 ? { names: p.cc_names ?? [], emails: p.cc }
        : "unknown";
      return {
        name,
        organisations: distinct(mine.map((i) => i.organisation)),
        partyTypes: distinct(mine.map((i) => i.party_type)),
        emails: distinct(mine.map((i) => i.email)),
        escalation,
        overdue: activeItems.filter((i) => i.owed_by === name && OVERDUE_STAGES.includes(i.stage)).length,
      };
    }).sort((a, b) => natCmp(a.name, b.name));
  }, [allItems, people, activeItems]);

  const parties = useMemo(() => distinct(rows.flatMap((r) => r.partyTypes)), [rows]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows
      .filter((r) => !party || r.partyTypes.includes(party))
      .filter((r) => !needle || [r.name, ...r.organisations, ...r.emails].some((v) => v.toLowerCase().includes(needle)));
  }, [rows, q, party]);

  if (status === "loading") return <PageSkeleton />;
  if (status === "error") return <InlineError message="Couldn't load the register." action={<Button size="sm" onClick={() => void refresh()}>Retry</Button>} />;
  if (status === "empty") {
    return <EmptyState title="No register loaded" body="Upload the Excel register on the Overview page first."
      action={<Link to="/" className={buttonClass("primary")}>Go to Overview</Link>} />;
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Contacts"
        description={allItems ? `${plural(rows.length, "person", "people")} who owe items in the register, A-Z.` : "People who owe items in the register."} />

      <Panel as="div" className="flex items-start gap-3 px-4 py-3 text-sm text-ink-2">
        <Info size={18} className="mt-px shrink-0 text-muted" aria-hidden="true" />
        <p className="max-w-[90ch]">
          Built from the register rows the API returns. Escalation contacts are only sent for people at the Escalate stage, so other
          people show <span className="font-medium text-ink">Not provided by the API</span>. People listed only in the Contacts sheet do not appear yet.
        </p>
      </Panel>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex min-w-[14rem] flex-1 items-center sm:flex-none">
          <span className="sr-only">Search contacts</span>
          <MagnifyingGlass size={16} className="pointer-events-none absolute left-3 text-muted" aria-hidden="true" />
          <input type="search" name="q" value={q} onChange={(e) => setParam("q", e.target.value)} autoComplete="off" spellCheck={false}
            placeholder="Search name, company, email…"
            className="w-full rounded-input border border-line bg-surface py-2 pl-9 pr-3 text-sm text-ink transition-[border-color] duration-150 placeholder:text-muted hover:border-line-strong focus-visible:outline-2 focus-visible:outline-accent sm:w-72" />
        </label>
        <SelectField name="party" label="Party type" value={party} onChange={(v) => setParam("party", v)}
          options={[{ value: "", label: "All" }, ...parties.map((p) => ({ value: p, label: p }))]} />
        {(q || party) && <Button variant="ghost" size="sm" onClick={() => setParams({}, { replace: true })}>Clear filters</Button>}
        {allItems && (
          <p className="tnum ml-auto text-xs text-muted" aria-live="polite">
            {shown.length === rows.length ? plural(rows.length, "person", "people") : `Showing ${shown.length} of ${plural(rows.length, "person", "people")}`}
          </p>
        )}
      </div>

      {error && <InlineError message={`Couldn't load contacts: ${error}`} action={<Button size="sm" onClick={() => setAttempt((a) => a + 1)}>Retry</Button>} />}
      {!allItems && !error ? <PageSkeleton /> : allItems && rows.length === 0 ? (
        <EmptyState icon={<AddressBook size={28} />} title="No people in the register" />
      ) : allItems && shown.length === 0 ? (
        <EmptyState title="No contacts match these filters" action={<Button onClick={() => setParams({}, { replace: true })}>Clear filters</Button>} />
      ) : allItems && (
        <Panel className="overflow-clip">
          <div role="region" aria-label={`Contacts, ${plural(shown.length, "person", "people")}`} tabIndex={0} className={`relative overflow-x-auto ${focusRing}`}>
            <table className="w-full min-w-[960px] text-sm">
              <thead className="bg-surface-2 text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">Name</th>
                  <th scope="col" className="px-2 py-2 font-medium">Organisation</th>
                  <th scope="col" className="whitespace-nowrap px-2 py-2 font-medium">Party type</th>
                  <th scope="col" className="px-2 py-2 font-medium">Email</th>
                  <th scope="col" className="px-2 py-2 font-medium">Escalation contact</th>
                  <th scope="col" className="px-2 py-2 font-medium">Escalation email</th>
                  <th scope="col" className="px-4 py-2 font-medium">Overdue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((r) => (
                  <tr key={r.name} className="align-top transition-[background-color] duration-150 hover:bg-surface-2/60">
                    <td className="px-4 py-3 font-medium text-ink">{r.name}</td>
                    <td className="px-2 py-3 text-ink-2"><Values values={r.organisations} missing="No organisation" /></td>
                    <td className="px-2 py-3 text-ink-2"><Values values={r.partyTypes} missing="No party type" /></td>
                    <td className="px-2 py-3 text-ink-2">
                      <Values values={r.emails} missing="Missing email" warn mono />
                      {r.emails.length > 1 && <p className="mt-0.5 text-xs text-warn">Rows disagree on the email</p>}
                    </td>
                    <td className="px-2 py-3 text-ink-2">
                      {r.escalation === "none" ? <Missing label="No escalation contact" warn />
                        : r.escalation === "unknown" ? <Missing label="Not provided by the API" />
                        : <Values values={r.escalation.names} missing="Not provided by the API" />}
                    </td>
                    <td className="px-2 py-3 text-ink-2">
                      {r.escalation === "none" ? <Missing label="No escalation contact" warn />
                        : r.escalation === "unknown" ? <Missing label="Not provided by the API" />
                        : <Values values={r.escalation.emails} missing="Not provided by the API" mono />}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      {r.overdue > 0 ? (
                        <Link to={`/overdue?group=person&open=${encodeURIComponent(r.name)}`}
                          className={`group inline-flex items-center gap-1 rounded-btn px-1.5 py-0.5 font-medium text-ink hover:bg-surface-2 ${interactive} ${focusRing}`}
                          aria-label={`${r.name}: ${plural(r.overdue, "overdue item")}, open on the Overdue page`}>
                          {plural(r.overdue, "item")}
                          <ArrowRight size={14} aria-hidden="true" className="transition-[translate] duration-150 motion-safe:group-hover:translate-x-0.5" />
                        </Link>
                      ) : <span className="text-muted">None</span>}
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

function Missing({ label, warn }: { label: string; warn?: boolean }) {
  return warn
    ? <span className="inline-flex whitespace-nowrap rounded-badge bg-warn-soft px-1.5 py-0.5 text-xs font-medium text-warn">{label}</span>
    : <span className="text-xs text-muted">{label}</span>;
}

function Values({ values, missing, warn, mono }: { values: string[]; missing: string; warn?: boolean; mono?: boolean }) {
  if (values.length === 0) return <Missing label={missing} warn={warn} />;
  return <>{values.map((v) => <span key={v} className={`block ${mono ? "break-all font-mono text-xs" : "break-words"}`}>{v}</span>)}</>;
}

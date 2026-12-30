import { AddressBook, ArrowRight, MagnifyingGlass, PencilSimple, Plus, X } from "@phosphor-icons/react";
import { Fragment, useEffect, useId, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type Contact, type ContactFields } from "../api";
import { Button, EmptyState, InlineError, PageHeader, PageSkeleton, Panel, SelectField, focusRing, interactive } from "../components/ui";
import { natCmp, OVERDUE_STAGES, plural } from "../lib/format";
import { useData } from "../state/data";

// Contacts live in the backend database (GET/POST/PATCH /api/contacts). A save
// recomputes flags, people, CCs and unapproved drafts server-side; the data layer
// then refetches everything so those changes show at once. There is no delete.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
type FormValues = Record<keyof ContactFields, string>;
const EMPTY_FORM: FormValues = { name: "", email: "", organisation: "", party_type: "", escalation_contact_name: "", escalation_contact_email: "" };
const EDIT_FIELDS: (keyof ContactFields)[] = ["email", "escalation_contact_name", "escalation_contact_email"];
const LABEL: Record<keyof ContactFields, string> = {
  name: "Name", email: "Email", organisation: "Organisation", party_type: "Party type",
  escalation_contact_name: "Escalation contact", escalation_contact_email: "Escalation email",
};

function validate(v: Partial<FormValues>, requireName: boolean): Partial<Record<keyof ContactFields, string>> {
  const errs: Partial<Record<keyof ContactFields, string>> = {};
  if (requireName && !v.name?.trim()) errs.name = "Name is required.";
  if (v.email?.trim() && !EMAIL_RE.test(v.email.trim())) errs.email = "Enter a valid email address.";
  if (v.escalation_contact_email?.trim() && !EMAIL_RE.test(v.escalation_contact_email.trim())) errs.escalation_contact_email = "Enter a valid email address.";
  return errs;
}
/** Blank clears a field (null), per CONTRACT.md. */
const clean = (s: string) => (s.trim() ? s.trim() : null);

export function ContactsView() {
  const { status, version, items, createContact, updateContact } = useData();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const party = params.get("party") ?? "";
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  };

  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // The contacts endpoint works with or without a register loaded.
  useEffect(() => {
    let alive = true;
    setError(null);
    api.contacts()
      .then((r) => { if (alive) setContacts(r.contacts); })
      .catch((e) => { if (alive) setError((e as Error).message); });
    return () => { alive = false; };
  }, [version, attempt]);

  const overdueBy = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of items) if (OVERDUE_STAGES.includes(i.stage)) m.set(i.owed_by, (m.get(i.owed_by) ?? 0) + 1);
    return m;
  }, [items]);
  const parties = useMemo(() => [...new Set((contacts ?? []).map((c) => c.party_type).filter((p): p is string => Boolean(p)))].sort(natCmp), [contacts]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    // Backend order is name A-Z, then id; filtering keeps it.
    return (contacts ?? [])
      .filter((c) => !party || c.party_type === party)
      .filter((c) => !needle || [c.name, c.organisation, c.email, c.escalation_contact_name, c.escalation_contact_email].some((v) => v?.toLowerCase().includes(needle)));
  }, [contacts, q, party]);
  const missingEmail = (contacts ?? []).filter((c) => !c.email).length;
  const missingEsc = (contacts ?? []).filter((c) => !c.escalation_contact_email).length;

  async function saveEdit(c: Contact, values: FormValues) {
    // Only the fields that changed; these three are all nullable.
    const changes: Record<string, string | null> = {};
    for (const f of EDIT_FIELDS) if (clean(values[f]) !== (c[f] ?? null)) changes[f] = clean(values[f]);
    if (Object.keys(changes).length === 0) { setEditingId(null); return; }
    const saved = await updateContact(c.id, changes);
    setContacts((list) => list?.map((x) => (x.id === saved.id ? saved : x)) ?? list);
    setEditingId(null);
    setNotice(`Saved ${saved.name}. Flags, recipients and CCs are updated.`);
  }
  async function saveNew(values: FormValues) {
    const fields = Object.fromEntries((Object.keys(EMPTY_FORM) as (keyof ContactFields)[]).map((k) => [k, clean(values[k])])) as ContactFields;
    const saved = await createContact({ ...fields, name: fields.name ?? "" });
    setContacts((list) => [...(list ?? []), saved].sort((a, b) => natCmp(a.name, b.name) || a.id.localeCompare(b.id)));
    setAdding(false);
    setNotice(`Added ${saved.name}.`);
  }

  if (status === "loading" && !contacts) return <PageSkeleton />;

  return (
    <div className="space-y-5">
      <PageHeader title="Contacts"
        description={contacts
          ? `${plural(contacts.length, "contact")} in the database, A-Z.${missingEmail ? ` ${missingEmail} missing an email.` : ""}${missingEsc ? ` ${missingEsc} without an escalation email.` : ""}`
          : "Recipients and their escalation contacts."}
        actions={<Button variant="primary" onClick={() => { setAdding(true); setEditingId(null); setNotice(null); }} disabled={adding}>
          <Plus size={16} weight="bold" aria-hidden="true" />Add contact
        </Button>} />

      {adding && (
        <Panel className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-ink">New contact</h2>
          <ContactForm fields={Object.keys(EMPTY_FORM) as (keyof ContactFields)[]} initial={EMPTY_FORM} requireName label="New contact"
            submitLabel="Add contact" onSubmit={saveNew} onCancel={() => setAdding(false)} />
        </Panel>
      )}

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
        {contacts && (
          <p className="tnum ml-auto text-xs text-muted" aria-live="polite">
            {shown.length === contacts.length ? plural(contacts.length, "contact") : `Showing ${shown.length} of ${plural(contacts.length, "contact")}`}
          </p>
        )}
      </div>

      <div aria-live="polite" className="empty:hidden">
        {notice && <p className="text-sm text-ok">{notice}</p>}
      </div>
      {error && <InlineError message={`Couldn't load contacts: ${error}`} action={<Button size="sm" onClick={() => setAttempt((a) => a + 1)}>Retry</Button>} />}

      {!contacts && !error ? <PageSkeleton /> : contacts && contacts.length === 0 ? (
        <EmptyState icon={<AddressBook size={28} />} title="No contacts yet"
          body="Contacts come from the Excel register's Contacts sheet, or add one by hand."
          action={<span className="flex flex-wrap justify-center gap-2">
            <Button variant="primary" onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" />Add contact</Button>
            <Link to="/" className={`inline-flex items-center rounded-btn border border-line-strong px-3.5 py-2 text-sm font-medium text-ink hover:bg-surface-2 ${interactive} ${focusRing}`}>Upload register</Link>
          </span>} />
      ) : contacts && shown.length === 0 ? (
        <EmptyState title="No contacts match these filters" action={<Button onClick={() => setParams({}, { replace: true })}>Clear filters</Button>} />
      ) : contacts && (
        <Panel className="overflow-clip">
          <div role="region" aria-label={`Contacts, ${plural(shown.length, "contact")}`} tabIndex={0} className={`relative overflow-x-auto ${focusRing}`}>
            <table className="w-full min-w-[1080px] text-sm">
              <thead className="bg-surface-2 text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">Name</th>
                  <th scope="col" className="px-2 py-2 font-medium">Organisation</th>
                  <th scope="col" className="whitespace-nowrap px-2 py-2 font-medium">Party type</th>
                  <th scope="col" className="px-2 py-2 font-medium">Email</th>
                  <th scope="col" className="px-2 py-2 font-medium">Escalation contact</th>
                  <th scope="col" className="px-2 py-2 font-medium">Escalation email</th>
                  <th scope="col" className="px-2 py-2 font-medium">Overdue</th>
                  <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((c) => {
                  const overdue = overdueBy.get(c.name) ?? 0;
                  const editing = editingId === c.id;
                  return (
                    <Fragment key={c.id}>
                      <tr className={`align-top transition-[background-color] duration-150 ${editing ? "bg-surface-2/60" : "hover:bg-surface-2/60"}`}>
                        <td className="px-4 py-3">
                          <span className="block font-medium text-ink">{c.name}</span>
                          <SourceTag source={c.source} />
                        </td>
                        <td className="break-words px-2 py-3 text-ink-2">{c.organisation ?? <Muted>None</Muted>}</td>
                        <td className="px-2 py-3 text-ink-2">{c.party_type ?? <Muted>None</Muted>}</td>
                        <td className="px-2 py-3 text-ink-2">{c.email ? <Mono>{c.email}</Mono> : <Warn>Missing email</Warn>}</td>
                        <td className="px-2 py-3 text-ink-2">
                          {c.escalation_contact_name ?? (c.escalation_contact_email ? <Muted>No name</Muted> : <Warn>No escalation contact</Warn>)}
                        </td>
                        <td className="px-2 py-3 text-ink-2">
                          {c.escalation_contact_email ? <Mono>{c.escalation_contact_email}</Mono>
                            : <Warn>{c.escalation_contact_name ? "No escalation email" : "No escalation contact"}</Warn>}
                        </td>
                        <td className="whitespace-nowrap px-2 py-3">
                          {overdue > 0 ? (
                            <Link to={`/overdue?group=person&open=${encodeURIComponent(c.name)}`}
                              className={`group inline-flex items-center gap-1 rounded-btn px-1.5 py-0.5 font-medium text-ink hover:bg-surface-2 ${interactive} ${focusRing}`}
                              aria-label={`${c.name}: ${plural(overdue, "overdue item")}, open on the Overdue page`}>
                              {plural(overdue, "item")}
                              <ArrowRight size={14} aria-hidden="true" className="transition-[translate] duration-150 motion-safe:group-hover:translate-x-0.5" />
                            </Link>
                          ) : <Muted>None</Muted>}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          {!editing && (
                            <Button size="sm" onClick={() => { setEditingId(c.id); setAdding(false); setNotice(null); }} aria-label={`Edit ${c.name}`}>
                              <PencilSimple size={14} aria-hidden="true" />Edit
                            </Button>
                          )}
                        </td>
                      </tr>
                      {editing && (
                        <tr className="bg-surface-2/60">
                          <td colSpan={8} className="px-4 pb-4">
                            <ContactForm fields={EDIT_FIELDS} submitLabel="Save" label={`Edit ${c.name}`}
                              onSubmit={(v) => saveEdit(c, v)} onCancel={() => setEditingId(null)}
                              initial={{ ...EMPTY_FORM, email: c.email ?? "", escalation_contact_name: c.escalation_contact_name ?? "", escalation_contact_email: c.escalation_contact_email ?? "" }} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}

function ContactForm({ fields, initial, requireName = false, submitLabel, onSubmit, onCancel, label }: {
  fields: (keyof ContactFields)[]; initial: FormValues; requireName?: boolean; submitLabel: string;
  onSubmit: (values: FormValues) => Promise<void>; onCancel: () => void; label: string;
}) {
  const [values, setValues] = useState<FormValues>(initial);
  const [errors, setErrors] = useState<Partial<Record<keyof ContactFields, string>>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs = validate(values, requireName);
    setErrors(errs);
    const first = Object.keys(errs)[0];
    if (first) { document.getElementById(`${id}-${first}`)?.focus(); return; }
    setBusy(true); setServerError(null);
    try { await onSubmit(values); } catch (err) { setServerError((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <form onSubmit={(e) => void submit(e)} aria-label={label} noValidate className="space-y-3 pt-1">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {fields.map((f) => {
          const isEmail = f === "email" || f === "escalation_contact_email";
          return (
            <div key={f} className="space-y-1">
              <label htmlFor={`${id}-${f}`} className="text-xs font-medium text-ink">
                {LABEL[f]}{f === "name" && requireName ? " (required)" : ""}
              </label>
              <input id={`${id}-${f}`} name={f} type={isEmail ? "email" : "text"} value={values[f]} spellCheck={false} autoComplete="off"
                onChange={(e) => { setValues((v) => ({ ...v, [f]: e.target.value })); if (errors[f]) setErrors((x) => ({ ...x, [f]: undefined })); }}
                aria-invalid={errors[f] ? true : undefined} aria-describedby={errors[f] ? `${id}-${f}-err` : undefined}
                placeholder={isEmail ? "name@company.example…" : ""}
                className={`w-full rounded-input border bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent ${errors[f] ? "border-danger" : "border-line-strong"}`} />
              {errors[f] && <p id={`${id}-${f}-err`} className="text-xs text-danger">{errors[f]}</p>}
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted">Leave a field blank to clear it.</p>
      {serverError && <InlineError message={serverError} onDismiss={() => setServerError(null)} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" size="sm" disabled={busy}>{busy ? "Saving…" : submitLabel}</Button>
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}><X size={14} aria-hidden="true" />Cancel</Button>
      </div>
    </form>
  );
}

function SourceTag({ source }: { source: Contact["source"] }) {
  return (
    <span className={`mt-1 inline-flex rounded-badge px-1.5 py-0.5 text-[0.6875rem] font-medium ${source === "manual" ? "bg-accent-soft text-accent" : "bg-surface-2 text-muted"}`}>
      {source === "manual" ? "Manual" : "Excel"}
    </span>
  );
}
const Muted = ({ children }: { children: React.ReactNode }) => <span className="text-xs text-muted">{children}</span>;
const Mono = ({ children }: { children: React.ReactNode }) => <span className="block break-all font-mono text-xs">{children}</span>;
const Warn = ({ children }: { children: React.ReactNode }) => (
  <span className="inline-flex whitespace-nowrap rounded-badge bg-warn-soft px-1.5 py-0.5 text-xs font-medium text-warn">{children}</span>
);

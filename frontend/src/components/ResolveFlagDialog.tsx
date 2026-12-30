import { WarningCircle } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { api, type Contact, type Flag, type FlagAction, type Item, type ResolveFlagPayload, type ResolveFlagResult } from "../api";
import { FLAG_LABEL, fmtDate } from "../lib/format";
import { useData } from "../state/data";
import { Button, FlagBadge, InlineError } from "./ui";

// Same check the backend applies (CONTRACT.md: ^[^@\s]+@[^@\s]+\.[^@\s]+$).
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

type Field = "email" | "name" | "due_date" | "requested_date" | "note";
type Values = Record<Field, string>;
type Errors = Partial<Record<Field, string>>;

const INPUT = "w-full rounded-input border bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60";

/** Accessible name for a flag's Resolve button, e.g. "Resolve missing email for OI-019 (Felix Arsenault)". */
export function resolveLabel(f: Flag) {
  const what = FLAG_LABEL[f.type].toLowerCase();
  return f.item_id ? `Resolve ${what} for ${f.item_id} (${f.person})` : `Resolve ${what} for ${f.person}`;
}

/** Optional fields go in only when filled: the backend rejects empty strings. */
const opt = (v: string) => (v.trim() ? v.trim() : undefined);

/**
 * Resolve one flag with Human 1's own correction (POST /api/flags/{flag_id}/resolve).
 * Prefills only values already known from the item or contact; never a guessed email,
 * date or escalation contact. On an error the dialog stays open with every typed
 * value kept. Native <dialog> + showModal(): focus moves in, Escape cancels (unless
 * saving), the page behind is inert, and focus returns to the Resolve button.
 */
export function ResolveFlagDialog({ flag, item, onClose, onResolved }: {
  flag: Flag | null; item?: Item; onClose: () => void; onResolved: (res: ResolveFlagResult) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (flag && !d.open) { opener.current = document.activeElement as HTMLElement | null; d.showModal(); }
    if (!flag && d.open) {
      d.close();
      // After a successful resolve the Resolve button is gone with its flag: move focus
      // to the next Resolve button, else the page heading, never to <body>.
      const back = opener.current;
      window.requestAnimationFrame(() => {
        if (back?.isConnected) { back.focus(); return; }
        const next = document.querySelector<HTMLElement>("main button[aria-label^='Resolve ']")
          ?? document.querySelector<HTMLElement>("main h1");
        if (next && next.tagName === "H1") next.tabIndex = -1;
        next?.focus();
      });
    }
  }, [flag]);

  return (
    <dialog ref={ref} aria-labelledby={titleId} aria-modal="true"
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(34rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-card border border-line bg-surface p-0 text-ink shadow-float backdrop:bg-[rgb(20_20_19/0.45)]">
      {flag && <ResolveForm key={flag.id} flag={flag} item={item} titleId={titleId} dialog={ref} onClose={onClose} onResolved={onResolved} />}
    </dialog>
  );
}

function ResolveForm({ flag, item, titleId, dialog, onClose, onResolved }: {
  flag: Flag; item?: Item; titleId: string; dialog: React.RefObject<HTMLDialogElement | null>;
  onClose: () => void; onResolved: (res: ResolveFlagResult) => void;
}) {
  const { resolveFlag, people } = useData();
  const id = useId();
  const person = people.find((p) => p.name === flag.person);
  const can = (a: FlagAction) => flag.allowed_actions.includes(a);
  const [contact, setContact] = useState<Contact | null>(null);
  const [values, setValues] = useState<Values>({
    email: "", name: "", note: "",
    // Inconsistent dates: start from the item's current (known) dates.
    requested_date: flag.type === "inconsistent_dates" ? item?.date_requested ?? "" : "",
    due_date: flag.type === "inconsistent_dates" ? item?.due_date ?? "" : "",
  });
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState<FlagAction | null>(null);

  // Escape / backdrop close, except while a request is in flight.
  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    const onCancel = (e: Event) => { e.preventDefault(); if (!busy) onClose(); };
    d.addEventListener("cancel", onCancel);
    return () => d.removeEventListener("cancel", onCancel);
  }, [dialog, busy, onClose]);

  // Missing escalation: show (and prefill) a known escalation contact name, if the contact has one.
  useEffect(() => {
    if (flag.type !== "missing_escalation") return;
    let live = true;
    api.contacts().then((r) => {
      if (!live) return;
      const c = r.contacts.find((x) => x.name === flag.person) ?? null;
      setContact(c);
      if (c?.escalation_contact_name) setValues((v) => (v.name ? v : { ...v, name: c.escalation_contact_name ?? "" }));
    }).catch(() => {});
    return () => { live = false; };
  }, [flag.type, flag.person]);

  const set = (f: Field) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const v = e.target.value;
    setValues((x) => ({ ...x, [f]: v }));
    if (errors[f]) setErrors((x) => ({ ...x, [f]: undefined }));
  };

  function validate(action: FlagAction): Errors {
    const e: Errors = {};
    const email = values.email.trim();
    if (action === "set_recipient_email" || action === "set_escalation_contact") {
      if (!email) e.email = values.name.trim() && action === "set_escalation_contact"
        ? "An escalation contact needs an email address too." : "Enter an email address.";
      else if (!EMAIL_RE.test(email)) e.email = "Enter a valid email address, like name@company.example.";
    }
    if (action === "set_due_date") {
      if (!values.due_date) e.due_date = "Choose a due date.";
      else if (!DATE_RE.test(values.due_date)) e.due_date = "Use a full date (YYYY-MM-DD).";
      else if (item?.date_requested && values.due_date < item.date_requested)
        e.due_date = `Due date can't be before the requested date (${fmtDate(item.date_requested)}).`;
    }
    if (action === "correct_dates") {
      const { requested_date: r, due_date: d } = values;
      if (!r && !d) e.due_date = "Enter at least one date.";
      if (r && !DATE_RE.test(r)) e.requested_date = "Use a full date (YYYY-MM-DD).";
      if (d && !DATE_RE.test(d)) e.due_date = "Use a full date (YYYY-MM-DD).";
      const reqFinal = r || item?.date_requested; const dueFinal = d || item?.due_date;
      if (!e.requested_date && !e.due_date && reqFinal && dueFinal && dueFinal < reqFinal)
        e.due_date = "Due date is still before the requested date. Change a date, or use \"Dates are correct\" below.";
    }
    return e;
  }

  function payloadFor(action: FlagAction): ResolveFlagPayload {
    const note = opt(values.note);
    switch (action) {
      case "set_recipient_email": return { action, email: values.email.trim(), note };
      case "set_escalation_contact": return { action, email: values.email.trim(), name: opt(values.name), note };
      case "set_due_date": return { action, due_date: values.due_date, note };
      case "correct_dates": return { action, requested_date: values.requested_date || undefined, due_date: values.due_date || undefined, note };
      case "confirm_dates": return { action, note };
    }
  }

  async function submit(action: FlagAction) {
    const errs = validate(action);
    setErrors(errs);
    const first = (Object.keys(errs) as Field[])[0];
    if (first) { document.getElementById(`${id}-${first}`)?.focus(); return; }
    setBusy(action); setServerError(null);
    try {
      const res = await resolveFlag(flag.id, payloadFor(action));
      onResolved(res);
    } catch (err) {
      setServerError((err as Error).message); // values stay as typed
    } finally {
      setBusy(null);
    }
  }

  // The primary action for this flag (the confirm action has its own button).
  const primary: FlagAction | undefined = flag.allowed_actions.find((a) => a !== "confirm_dates");

  const field = (f: Field, label: string, input: ReactNode, hint?: string) => (
    <div className="space-y-1">
      <label htmlFor={`${id}-${f}`} className="text-xs font-medium text-ink">{label}</label>
      {input}
      {hint && !errors[f] && <p id={`${id}-${f}-hint`} className="text-xs text-muted">{hint}</p>}
      {errors[f] && <p id={`${id}-${f}-err`} className="text-xs text-danger">{errors[f]}</p>}
    </div>
  );
  const aria = (f: Field, hint = false) => ({
    id: `${id}-${f}`, name: f, "aria-invalid": errors[f] ? true : undefined,
    "aria-describedby": errors[f] ? `${id}-${f}-err` : hint ? `${id}-${f}-hint` : undefined,
    className: `${INPUT} ${errors[f] ? "border-danger" : "border-line-strong"}`,
  });

  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); if (primary) void submit(primary); }} className="space-y-4 p-5">
      <div className="space-y-2">
        <FlagBadge type={flag.type} />
        <h2 id={titleId} className="display text-lg text-ink">Resolve: {FLAG_LABEL[flag.type].toLowerCase()}</h2>
        <p className="text-sm leading-relaxed text-ink-2">{flag.message}</p>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-input border border-line bg-surface-2 px-4 py-3 text-sm">
        <dt className="text-muted">{flag.type === "missing_escalation" ? "Recipient" : "Owed by"}</dt>
        <dd className="text-ink">{flag.person}{person?.organisation ? <span className="text-muted"> · {person.organisation}</span> : null}</dd>
        {flag.item_id && <>
          <dt className="text-muted">Item</dt>
          <dd className="text-ink"><span className="font-mono text-xs text-muted" translate="no">{flag.item_id}</span> {item?.item ?? ""}</dd>
        </>}
        {item?.project && <><dt className="text-muted">Project</dt><dd className="text-ink">{item.project}</dd></>}
        <CurrentValue flag={flag} item={item} personEmail={person?.email ?? null} contact={contact} />
      </dl>

      <fieldset disabled={busy !== null} className="space-y-3">
        <legend className="sr-only">Correction</legend>
        {can("set_recipient_email") && field("email", "Recipient email (required)",
          <input type="email" autoComplete="off" spellCheck={false} placeholder="name@company.example…" value={values.email} onChange={set("email")} {...aria("email", true)} />,
          `Saved to ${flag.person}'s contact. Their actionable items become draftable.`)}

        {can("set_escalation_contact") && <>
          {field("name", "Escalation contact name (optional)",
            <input type="text" autoComplete="off" value={values.name} onChange={set("name")} {...aria("name")} />)}
          {field("email", "Escalation contact email (required)",
            <input type="email" autoComplete="off" spellCheck={false} placeholder="name@company.example…" value={values.email} onChange={set("email")} {...aria("email", true)} />,
            "Copied (CC) on escalation emails to this recipient.")}
        </>}

        {can("set_due_date") && field("due_date", "Due date (required)",
          <input type="date" min={item?.date_requested ?? undefined} value={values.due_date} onChange={set("due_date")} {...aria("due_date", true)} />,
          item?.date_requested ? `Requested ${fmtDate(item.date_requested)}. The due date can't be earlier.` : "The stage is recomputed from this date.")}

        {can("correct_dates") && <>
          <p className="flex items-start gap-2 rounded-input bg-warn-soft px-3 py-2 text-sm text-warn">
            <WarningCircle size={16} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
            The due date is before the requested date. Correct either date, or confirm both are right.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {field("requested_date", "Requested date",
              <input type="date" value={values.requested_date} onChange={set("requested_date")} {...aria("requested_date")} />)}
            {field("due_date", "Due date",
              <input type="date" min={values.requested_date || undefined} value={values.due_date} onChange={set("due_date")} {...aria("due_date")} />)}
          </div>
        </>}

        {field("note", can("confirm_dates") ? "Note (optional, saved with either action)" : "Note (optional)",
          <textarea rows={2} value={values.note} onChange={set("note")} placeholder={can("confirm_dates") ? "e.g. Dates verified with the requester." : ""} {...aria("note")} />)}
      </fieldset>

      {serverError && <InlineError message={serverError} onDismiss={() => setServerError(null)} />}

      {can("confirm_dates") && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-input border border-line px-4 py-3">
          <p className="text-sm text-ink-2"><span className="font-medium text-ink">Dates are correct?</span> Keep both dates as they are and clear the flag.</p>
          <Button size="sm" onClick={() => void submit("confirm_dates")} disabled={busy !== null} aria-busy={busy === "confirm_dates"}>
            {busy === "confirm_dates" ? "Confirming…" : "Dates are correct"}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
        <p className="mr-auto text-xs text-muted">Nothing is sent.</p>
        <Button variant="ghost" onClick={onClose} disabled={busy !== null}>Cancel</Button>
        {primary && (
          <Button type="submit" variant="primary" disabled={busy !== null} aria-busy={busy === primary}>
            {busy === primary ? "Saving…" : "Save resolution"}
          </Button>
        )}
      </div>
    </form>
  );
}

/** The bad or missing value, shown as-is. */
function CurrentValue({ flag, item, personEmail, contact }: { flag: Flag; item?: Item; personEmail: string | null; contact: Contact | null }) {
  const missing = <span className="font-medium text-danger">Missing</span>;
  switch (flag.type) {
    case "missing_email":
      return <><dt className="text-muted">Current email</dt><dd>{item?.email ?? personEmail ?? missing}</dd></>;
    case "missing_escalation":
      return <>
        <dt className="text-muted">Escalation contact</dt>
        <dd>{contact?.escalation_contact_name ? <>{contact.escalation_contact_name} · {contact.escalation_contact_email ?? missing}</> : missing}</dd>
      </>;
    case "missing_due_date":
      return <>
        <dt className="text-muted">Requested</dt><dd className="tnum">{fmtDate(item?.date_requested ?? null)}</dd>
        <dt className="text-muted">Due</dt><dd>{item?.due_date ? fmtDate(item.due_date) : missing}</dd>
      </>;
    case "inconsistent_dates":
      return <>
        <dt className="text-muted">Current dates</dt>
        <dd className="tnum">Requested {fmtDate(item?.date_requested ?? null)} / Due <span className="font-medium text-danger">{fmtDate(item?.due_date ?? null)}</span></dd>
      </>;
    default:
      return null;
  }
}

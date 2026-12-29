import { useEffect, useState } from "react";
import { api, type Draft, type Item, type Person } from "../api";
import { Button, Card, FlagBadge, SourceBadge, StageBadge } from "./ui";

export function DraftCard({ draft, person, items, onChange, onError }: {
  draft: Draft; person?: Person; items: Item[];
  onChange: (d: Draft) => void; onError: (msg: string) => void;
}) {
  const [subject, setSubject] = useState(draft.subject);
  const [body, setBody] = useState(draft.body);
  const [to, setTo] = useState(draft.to ?? "");
  const [busy, setBusy] = useState<string | null>(null);

  // Server text changed (saved or regenerated): reset local edits. Keyed on content, not object
  // identity, so a background refresh does not wipe what the PM is typing in another card.
  useEffect(() => { setSubject(draft.subject); setBody(draft.body); setTo(draft.to ?? ""); }, [draft.subject, draft.body, draft.to]);

  const dirty = subject !== draft.subject || body !== draft.body || to !== (draft.to ?? "");
  const locked = draft.status !== "draft";
  const internal = (person?.party_type ?? "").toLowerCase() === "internal";

  async function run(label: string, fn: () => Promise<Draft>) {
    setBusy(label);
    try { onChange(await fn()); } catch (e) { onError((e as Error).message); } finally { setBusy(null); }
  }
  const save = () => api.editDraft(draft.id, { subject, body, ...(to && to !== draft.to ? { to } : {}) });

  return (
    <Card className={`flex flex-col ${draft.status === "approved" ? "ring-2 ring-emerald-400" : ""} ${draft.status === "skipped" ? "opacity-60" : ""}`}>
      <div className="space-y-1.5 border-b border-stone-100 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-semibold text-stone-900">{draft.person}</h3>
          <StageBadge stage={draft.stage} />
          {internal && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-xs font-medium text-violet-800">Internal</span>}
          <span className="ml-auto"><SourceBadge source={draft.source} provider={draft.provider} /></span>
        </div>
        <dl className="grid grid-cols-[3.5rem_1fr] gap-x-2 gap-y-0.5 text-sm">
          <dt className="text-stone-500">From</dt><dd>{draft.from_name}</dd>
          <dt className="text-stone-500">To</dt>
          <dd>
            {draft.to || locked ? draft.to : (
              <input value={to} onChange={(e) => setTo(e.target.value)} placeholder="No email on file. Add the recipient's address"
                className="w-full rounded border border-amber-400 bg-amber-50 px-2 py-0.5 text-sm" />
            )}
          </dd>
          <dt className="text-stone-500">CC</dt>
          <dd>{draft.cc.length ? draft.cc.join(", ") : <span className="text-stone-400">none</span>}</dd>
        </dl>
        {person && person.flags.length > 0 && (
          <div className="space-y-1 pt-1">
            {person.flags.map((f, n) => (
              <div key={n} className="flex items-start gap-2 text-xs text-amber-900">
                <FlagBadge type={f.type} /><span className="pt-0.5">{f.item_id ? `${f.item_id}: ` : ""}{f.message}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2 px-4 py-3">
        <input value={subject} onChange={(e) => setSubject(e.target.value)} disabled={locked}
          className="rounded border border-stone-300 px-2 py-1 text-sm font-medium disabled:bg-stone-50" />
        <textarea value={body} onChange={(e) => setBody(e.target.value)} disabled={locked} rows={Math.min(18, body.split("\n").length + 2)}
          className="flex-1 rounded border border-stone-300 px-2 py-1.5 font-mono text-[13px] leading-relaxed disabled:bg-stone-50" />
        <div className="text-xs text-stone-500">
          Items: {draft.item_ids.map((id) => {
            const it = items.find((i) => i.id === id);
            return <span key={id} className="mr-2 font-mono" title={it?.item}>{id}</span>;
          })}
        </div>

        {draft.validation.ok ? (
          <div className="rounded bg-emerald-50 px-2 py-1 text-xs text-emerald-800">
            ✓ Checks passed: right person, items, projects, due dates{draft.stage === "escalate" ? ", blocking, CC" : ""}; no invented dates or legal language.
          </div>
        ) : (
          <ul className="list-inside list-disc rounded bg-red-50 px-2 py-1 text-xs text-red-800">
            {draft.validation.errors.map((e) => <li key={e}>{e}</li>)}
          </ul>
        )}
        {draft.generation_notes.length > 0 && (
          <details className="text-xs text-orange-800">
            <summary className="cursor-pointer">Why the AI text was replaced ({draft.generation_notes.length})</summary>
            <ul className="mt-1 list-inside list-disc">{draft.generation_notes.map((n) => <li key={n}>{n}</li>)}</ul>
          </details>
        )}
      </div>

      <div className="flex items-center gap-2 border-t border-stone-100 px-4 py-2.5">
        {locked ? (
          <span className={`text-sm font-semibold ${draft.status === "approved" ? "text-emerald-700" : "text-stone-500"}`}>
            {draft.status === "approved" ? "✓ Approved. Saved as a draft; nothing was sent." : "Skipped"}
          </span>
        ) : (
          <>
            <Button variant="primary" disabled={busy !== null || (!dirty && !draft.validation.ok)}
              title={!draft.validation.ok && !dirty ? "Fix the issues above first" : undefined}
              onClick={() => run("approve", async () => { if (dirty) await save(); return api.approve(draft.id); })}>
              {busy === "approve" ? "Approving…" : dirty ? "Save & approve" : "Approve"}
            </Button>
            <Button disabled={!dirty || busy !== null} onClick={() => run("save", save)}>
              {busy === "save" ? "Checking…" : "Save edits"}
            </Button>
            <Button variant="ghost" disabled={busy !== null} onClick={() => run("skip", () => api.skip(draft.id))}>Skip</Button>
            {draft.edited && <span className="ml-auto text-xs text-stone-400">edited by PM</span>}
          </>
        )}
      </div>
    </Card>
  );
}

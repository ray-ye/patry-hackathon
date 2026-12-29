import { useState } from "react";
import type { Draft, Item, Person } from "../api";
import { DraftCard } from "./DraftCard";
import { Button, Empty, STAGE_LABEL } from "./ui";

// Pick a friendly draft (prefer internal, e.g. Tara) and a firm one (prefer escalation with CC, e.g. Avery).
function defaults(drafts: Draft[], people: Person[]) {
  const internal = new Set(people.filter((p) => p.party_type?.toLowerCase() === "internal").map((p) => p.name));
  const friendly = drafts.find((d) => d.stage === "reminder_1" && internal.has(d.person)) ?? drafts.find((d) => d.stage === "reminder_1");
  const firm = drafts.find((d) => d.stage === "escalate" && d.cc.length) ?? drafts.find((d) => d.stage !== "reminder_1");
  return [friendly?.id ?? "", firm?.id ?? ""];
}

export function DraftsView({ drafts, people, items, generating, onGenerate, onChange, onError }: {
  drafts: Draft[]; people: Person[]; items: Item[]; generating: boolean;
  onGenerate: () => void; onChange: (d: Draft) => void; onError: (m: string) => void;
}) {
  const [pick, setPick] = useState<string[] | null>(null);
  const [left, right] = pick ?? defaults(drafts, people);
  const byName = new Map(people.map((p) => [p.name, p]));
  const card = (d: Draft | undefined) =>
    d ? <DraftCard key={d.id} draft={d} person={byName.get(d.person)} items={items} onChange={onChange} onError={onError} /> : <Empty>Pick a draft</Empty>;

  if (!drafts.length) {
    return (
      <Empty>
        <p className="mb-3">No drafts yet. One email per person with something to chase now.</p>
        <Button variant="primary" onClick={onGenerate} disabled={generating}>{generating ? "Writing drafts…" : "Generate drafts"}</Button>
      </Empty>
    );
  }

  const counts = (["escalate", "reminder_2", "reminder_1"] as const).map((s) => `${drafts.filter((d) => d.stage === s).length} ${STAGE_LABEL[s].split(" ·")[0].toLowerCase()}`);
  const select = (value: string, side: 0 | 1) => (
    <select value={value} onChange={(e) => { const next = [left, right]; next[side] = e.target.value; setPick(next); }}
      className="rounded border border-stone-300 bg-white px-2 py-1 text-sm">
      {drafts.map((d) => <option key={d.id} value={d.id}>{d.person} ({STAGE_LABEL[d.stage]})</option>)}
    </select>
  );

  return (
    <div className="space-y-6">
      <section>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold">Friendly vs firm</h2>
          <span className="text-sm text-stone-500">Left {select(left, 0)} &nbsp; Right {select(right, 1)}</span>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {card(drafts.find((d) => d.id === left))}
          {card(drafts.find((d) => d.id === right))}
        </div>
      </section>

      <section>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold">All drafts ({drafts.length})</h2>
          <span className="text-sm text-stone-500">{counts.join(" · ")}</span>
          <span className="ml-auto"><Button onClick={onGenerate} disabled={generating}>{generating ? "Rewriting…" : "Regenerate unapproved"}</Button></span>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">{drafts.filter((d) => d.id !== left && d.id !== right).map(card)}</div>
      </section>
    </div>
  );
}

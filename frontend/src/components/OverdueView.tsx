import { useState } from "react";
import { OVERDUE, type Item, type Person } from "../api";
import { Button, Card, Empty, FlagBadge, StageBadge, fmtDate } from "./ui";

const RANK: Record<string, number> = { escalate: 0, reminder_2: 1, reminder_1: 2, wait: 3 };

function groupBy(items: Item[], key: (i: Item) => string) {
  const map = new Map<string, Item[]>();
  for (const i of items) map.set(key(i), [...(map.get(key(i)) ?? []), i]);
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export function OverdueView({ items, people, busyId, onReceived }: {
  items: Item[]; people: Person[]; busyId: string | null; onReceived: (id: string) => void;
}) {
  const [mode, setMode] = useState<"project" | "person">("project");
  const overdue = items
    .filter((i) => OVERDUE.includes(i.stage))
    .sort((a, b) => RANK[a.stage] - RANK[b.stage] || (b.days_overdue ?? 0) - (a.days_overdue ?? 0));
  const groups = groupBy(overdue, (i) => (mode === "project" ? i.project : i.owed_by));
  const personStage = new Map(people.map((p) => [p.name, p]));

  if (!overdue.length) return <Empty>Nothing is overdue.</Empty>;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="inline-flex rounded-md bg-stone-200 p-0.5">
          {(["project", "person"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)}
              className={`rounded px-3 py-1 text-sm font-medium ${mode === m ? "bg-white shadow-sm" : "text-stone-600"}`}>
              By {m}
            </button>
          ))}
        </div>
        <span className="text-sm text-stone-500">
          {overdue.length} overdue items across {new Set(overdue.map((i) => i.owed_by)).size} people
        </span>
      </div>

      {groups.map(([name, rows]) => {
        const p = mode === "person" ? personStage.get(name) : undefined;
        return (
          <Card key={name}>
            <div className="flex flex-wrap items-center gap-2 border-b border-stone-100 px-4 py-2.5">
              <h3 className="font-semibold text-stone-900">{name}</h3>
              <span className="text-sm text-stone-500">{rows.length} overdue</span>
              {mode === "person" && (
                <span className="ml-auto flex items-center gap-2 text-xs text-stone-500">
                  {p ? <>Email stage <StageBadge stage={p.stage} /></> : <>No email now (waiting)</>}
                </span>
              )}
            </div>
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-stone-500">
                <tr>
                  <th className="px-4 py-1.5 font-medium">Item</th>
                  <th className="px-2 py-1.5 font-medium">{mode === "project" ? "Owed by" : "Project"}</th>
                  <th className="px-2 py-1.5 font-medium">Due</th>
                  <th className="px-2 py-1.5 font-medium">Late</th>
                  <th className="px-2 py-1.5 font-medium">Reminders</th>
                  <th className="px-2 py-1.5 font-medium">Stage</th>
                  <th className="px-4 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.id} className="border-t border-stone-100 align-top">
                    <td className="px-4 py-2">
                      <div className="font-medium text-stone-900"><span className="font-mono text-xs text-stone-500">{i.id}</span> {i.item}</div>
                      {i.blocking && <div className="text-xs text-stone-500">Blocking: {i.blocking}</div>}
                      {i.flags.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">{i.flags.map((f) => <FlagBadge key={f.type} type={f.type} />)}</div>
                      )}
                    </td>
                    <td className="px-2 py-2 text-stone-700">{mode === "project" ? i.owed_by : i.project}</td>
                    <td className="whitespace-nowrap px-2 py-2 text-stone-700">{fmtDate(i.due_date)}</td>
                    <td className="whitespace-nowrap px-2 py-2 font-medium text-red-700">{i.days_overdue}d</td>
                    <td className="whitespace-nowrap px-2 py-2 text-stone-600">
                      {i.reminders_sent}{i.last_reminder && <span className="text-xs text-stone-400"> · last {fmtDate(i.last_reminder)}</span>}
                    </td>
                    <td className="px-2 py-2"><StageBadge stage={i.stage} /></td>
                    <td className="px-4 py-2 text-right">
                      <Button onClick={() => onReceived(i.id)} disabled={busyId !== null}>
                        {busyId === i.id ? "Saving…" : "Mark received"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        );
      })}
    </div>
  );
}

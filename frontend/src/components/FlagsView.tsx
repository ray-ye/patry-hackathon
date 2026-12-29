import type { Flag } from "../api";
import { Button, Card, Empty, FlagBadge } from "./ui";

export function FlagsView({ flags, busyId, onConfirmDates }: {
  flags: Flag[]; busyId: string | null; onConfirmDates: (id: string) => void;
}) {
  if (!flags.length) return <Empty>No data-quality issues found.</Empty>;
  return (
    <Card>
      <div className="border-b border-stone-100 px-4 py-2.5 text-sm text-stone-600">
        These were flagged, not guessed. The tool never invents an email, CC or date.
      </div>
      <ul className="divide-y divide-stone-100">
        {flags.map((f, n) => (
          <li key={n} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
            <FlagBadge type={f.type} />
            <span className="font-medium">{f.person}</span>
            {f.item_id && <span className="font-mono text-xs text-stone-500">{f.item_id}</span>}
            <span className="text-stone-700">{f.message}</span>
            {f.type === "inconsistent_dates" && f.item_id && f.message.includes("Held out") && (
              <span className="ml-auto">
                <Button onClick={() => onConfirmDates(f.item_id!)} disabled={busyId !== null}>
                  {busyId === f.item_id ? "Saving…" : "Dates are correct, include in draft"}
                </Button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

import { fmtNum } from "../lib/format";

// Small dependency-free charts. Each is a single series, so every bar uses the
// one chart color (validated per skin against its surface). Bars carry a value
// label, a hover tooltip, and a screen-reader table with the same numbers.

export interface Datum { label: string; value: number; detail?: string }

function SrTable({ caption, data, unit }: { caption: string; data: Datum[]; unit: string }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead><tr><th scope="col">Category</th><th scope="col">{unit}</th></tr></thead>
      <tbody>{data.map((d) => <tr key={d.label}><th scope="row">{d.label}</th><td>{d.value}</td></tr>)}</tbody>
    </table>
  );
}

function Tip({ d, unit }: { d: Datum; unit: string }) {
  return (
    <span role="tooltip"
      className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden -translate-x-1/2 whitespace-nowrap rounded-btn bg-ink px-2 py-1 text-xs text-canvas shadow-float group-hover:block">
      <span className="font-semibold">{d.label}</span>: {fmtNum(d.value)} {unit}{d.detail ? `. ${d.detail}` : ""}
    </span>
  );
}

/** Horizontal bars: label left, bar, value right. Good for named categories with long labels. */
export function HBarChart({ data, caption, unit }: { data: Datum[]; caption: string; unit: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div>
      <SrTable caption={caption} data={data} unit={unit} />
      <ul aria-hidden="true" className="space-y-2.5">
        {data.map((d) => (
          <li key={d.label} className="group relative grid grid-cols-[8.5rem_1fr_2.25rem] items-center gap-3">
            <span className="truncate text-sm text-ink-2">{d.label}</span>
            <span className="relative h-3 border-l border-line-strong">
              <span className="absolute inset-y-0 left-0 rounded-r-[4px] bg-chart transition-[transform] duration-500 ease-out origin-left"
                style={{ width: `${(d.value / max) * 100}%` }} />
              <Tip d={d} unit={unit} />
            </span>
            <span className="tnum text-right text-sm font-medium text-ink">{fmtNum(d.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Vertical columns anchored to a baseline, with hairline gridlines. Good for ordered buckets. */
export function ColumnChart({ data, caption, unit, height = 168 }: { data: Datum[]; caption: string; unit: string; height?: number }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const step = max <= 5 ? 1 : Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  return (
    <div>
      <SrTable caption={caption} data={data} unit={unit} />
      <div aria-hidden="true" className="mt-7 grid grid-cols-[1.75rem_1fr] gap-2">
        <div className="relative" style={{ height }}>
          {ticks.map((t) => (
            <span key={t} className="tnum absolute right-0 -translate-y-1/2 text-[11px] text-muted" style={{ bottom: `${(t / top) * 100}%` }}>{t}</span>
          ))}
        </div>
        <div>
          <div className="relative" style={{ height }}>
            {ticks.map((t) => (
              <span key={t} className={`absolute inset-x-0 border-t ${t === 0 ? "border-line-strong" : "border-line"}`} style={{ bottom: `${(t / top) * 100}%` }} />
            ))}
            <div className="absolute inset-0 flex items-end gap-[2px] px-1">
              {data.map((d) => (
                <div key={d.label} className="group relative flex h-full flex-1 items-end justify-center">
                  <span className="tnum absolute text-xs font-medium text-ink" style={{ bottom: `calc(${(d.value / top) * 100}% + 4px)` }}>
                    {d.value > 0 ? fmtNum(d.value) : ""}
                  </span>
                  <span className="w-full max-w-10 rounded-t-[4px] bg-chart" style={{ height: `${(d.value / top) * 100}%` }} />
                  <Tip d={d} unit={unit} />
                </div>
              ))}
            </div>
          </div>
          <div className="mt-2 flex gap-[2px] px-1">
            {data.map((d) => <span key={d.label} className="flex-1 truncate text-center text-xs text-muted">{d.label}</span>)}
          </div>
        </div>
      </div>
    </div>
  );
}

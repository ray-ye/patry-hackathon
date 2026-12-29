import { useState } from "react";
import { fmtNum } from "../lib/format";

// Small dependency-free charts. Each datum can carry its own color (a CSS variable
// from index.css, checked for contrast in both modes), so a chart can encode
// urgency or category. Every chart has a hover tooltip and a screen-reader table
// with the same numbers.

export interface Datum {
  label: string;
  value: number;
  detail?: string;
  /** CSS color, normally var(--chart-...). Falls back to the theme's muted ink. */
  color?: string;
}

const FALLBACK = "var(--muted)";
const pctFmt = new Intl.NumberFormat("en-CA", { style: "percent", maximumFractionDigits: 0 });

function SrTable({ caption, data, unit, share }: { caption: string; data: Datum[]; unit: string; share?: boolean }) {
  const total = data.reduce((n, d) => n + d.value, 0);
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead><tr><th scope="col">Category</th><th scope="col">{unit}</th>{share && <th scope="col">Share</th>}</tr></thead>
      <tbody>{data.map((d) => (
        <tr key={d.label}>
          <th scope="row">{d.detail ?? d.label}</th><td>{d.value}</td>
          {share && <td>{total ? pctFmt.format(d.value / total) : "0%"}</td>}
        </tr>
      ))}</tbody>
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
            <span className="flex min-w-0 items-center gap-2 text-sm text-ink-2">
              <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: d.color ?? FALLBACK }} />
              <span className="truncate">{d.label}</span>
            </span>
            <span className="relative h-3 border-l border-line-strong">
              <span className="absolute inset-y-0 left-0 rounded-r-[4px] transition-[opacity] duration-150 group-hover:opacity-80"
                style={{ width: `${(d.value / max) * 100}%`, background: d.color ?? FALLBACK }} />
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
                  <span className="w-full max-w-10 rounded-t-[4px] transition-[opacity] duration-150 group-hover:opacity-80"
                    style={{ height: `${(d.value / top) * 100}%`, background: d.color ?? FALLBACK }} />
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

// Donut geometry in a 200 x 200 viewBox. Slices are dashed strokes on one circle,
// which also draws a single 100% slice as a full ring with no special path math.
const R = 72;
const C = 2 * Math.PI * R;
const STROKE = 30;
const STROKE_ACTIVE = 38;
const GAP = 1.5;

/**
 * Donut pie with the total in the middle. Hovering a slice or its legend row
 * highlights both, dims the rest, and shows name, count and share.
 */
export function PieChart({ data, caption, unit, totalLabel = "total" }:
  { data: Datum[]; caption: string; unit: string; totalLabel?: string }) {
  const [active, setActive] = useState<number | null>(null);
  const slices = data.filter((d) => d.value > 0);
  const total = slices.reduce((n, d) => n + d.value, 0);
  const gap = slices.length > 1 ? GAP : 0;

  let offset = 0;
  const arcs = slices.map((d) => {
    const len = (d.value / Math.max(1, total)) * C;
    const start = offset;
    offset += len;
    return { d, len, start };
  });
  const hot = active !== null ? arcs[active] : null;

  return (
    <div>
      <SrTable caption={caption} data={slices} unit={unit} share />
      <div aria-hidden="true" className="grid items-center gap-6 sm:grid-cols-[minmax(9rem,11rem)_1fr]">
        {/* mt-9 reserves the strip above the ring where the tooltip appears, so it never covers data. */}
        <div className="relative mx-auto mt-9 aspect-square w-full max-w-[11rem]" onMouseLeave={() => setActive(null)}>
          <svg viewBox="0 0 200 200" className="size-full -rotate-90 overflow-visible">
            <circle cx="100" cy="100" r={R} fill="none" stroke="var(--line)" strokeWidth={STROKE} />
            {arcs.map((a, i) => (
              <circle key={a.d.label} cx="100" cy="100" r={R} fill="none"
                stroke={a.d.color ?? FALLBACK}
                strokeWidth={active === i ? STROKE_ACTIVE : STROKE}
                strokeDasharray={`${Math.max(0.5, a.len - gap)} ${C}`}
                strokeDashoffset={-a.start}
                onMouseEnter={() => setActive(i)}
                className="transition-[stroke-width,opacity] duration-150 ease-out"
                style={{ opacity: active === null || active === i ? 1 : 0.35 }} />
            ))}
          </svg>
          <div className="pointer-events-none absolute inset-0 grid place-items-center text-center">
            <div className="max-w-[6.5rem]">
              {hot && <p className="mb-1 truncate text-xs font-medium text-ink-2">{hot.d.label}</p>}
              <p className="display tnum text-3xl leading-none text-ink">{fmtNum(hot ? hot.d.value : total)}</p>
              <p className="mt-1 truncate text-xs text-muted">{hot ? pctFmt.format(hot.d.value / total) : totalLabel}</p>
            </div>
          </div>
          {hot && (
            <span role="tooltip"
              className="pointer-events-none absolute -top-2 left-1/2 z-10 w-max max-w-[15rem] -translate-x-1/2 -translate-y-full rounded-btn bg-ink px-2 py-1 text-center text-xs text-canvas shadow-float">
              <span className="font-semibold">{hot.d.detail ?? hot.d.label}</span>: {fmtNum(hot.d.value)} {unit}, {pctFmt.format(hot.d.value / total)}
            </span>
          )}
        </div>

        {total === 0 ? (
          <p className="text-sm text-muted">Nothing overdue in any project.</p>
        ) : (
          <ul className="space-y-1" onMouseLeave={() => setActive(null)}>
            {arcs.map((a, i) => (
              <li key={a.d.label} onMouseEnter={() => setActive(i)}
                className={`grid cursor-default grid-cols-[0.75rem_1fr_auto_2.75rem] items-center gap-2.5 rounded-btn px-2 py-1.5 text-sm transition-[background-color,opacity] duration-150 ${
                  active === i ? "bg-surface-2" : ""} ${active !== null && active !== i ? "opacity-55" : ""}`}>
                <span className="size-3 rounded-[3px]" style={{ background: a.d.color ?? FALLBACK }} />
                <span className="min-w-0 truncate text-ink-2" title={a.d.detail ?? a.d.label}>{a.d.label}</span>
                <span className="tnum text-right font-medium text-ink">{fmtNum(a.d.value)}</span>
                <span className="tnum text-right text-muted">{pctFmt.format(a.d.value / total)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

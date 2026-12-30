import { useState } from "react";
import { Link } from "react-router-dom";
import { fmtNum, natCmp } from "../lib/format";
import { focusRing, interactive, ScrollArea } from "./ui";

// Small dependency-free charts. Colors come from CSS variables in index.css,
// checked for contrast in both modes. Every chart has a screen-reader table with
// the same numbers as the picture.

export interface Datum {
  label: string;
  value: number;
  /** Longer name for tooltips and the screen-reader table. */
  detail?: string;
  /** CSS color, normally var(--stage-...) or var(--chart-...). */
  color?: string;
  /** Optional link target (donut legend rows). */
  href?: string;
}

const FALLBACK = "var(--muted)";
const pctFmt = new Intl.NumberFormat("en-CA", { style: "percent", maximumFractionDigits: 0 });
const pct = (part: number, total: number) => (total ? pctFmt.format(part / total) : pctFmt.format(0));

function SrTable({ caption, data, unit, share }: { caption: string; data: Datum[]; unit: string; share?: boolean }) {
  const total = data.reduce((n, d) => n + d.value, 0);
  return (
    // The wrapper is what hides it: a table ignores width, so sr-only on the table itself can widen the page.
    <div className="sr-only">
    <table>
      <caption>{caption}</caption>
      <thead><tr><th scope="col">Category</th><th scope="col">{unit}</th>{share && <th scope="col">Share</th>}</tr></thead>
      <tbody>{data.map((d) => (
        <tr key={d.label}>
          <th scope="row">{d.detail ?? d.label}</th><td>{d.value}</td>
          {share && <td>{pct(d.value, total)}</td>}
        </tr>
      ))}</tbody>
    </table>
    </div>
  );
}

/**
 * Horizontal bars: color swatch and name left, bar, value right. Rows spread out
 * to fill the card's height, so the chart can sit next to a taller card.
 */
export function HBarChart({ data, caption, unit }: { data: Datum[]; caption: string; unit: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="flex flex-1 flex-col">
      <SrTable caption={caption} data={data} unit={unit} />
      <ul aria-hidden="true" className="flex flex-1 flex-col justify-around gap-3">
        {data.map((d) => (
          <li key={d.label} className="grid grid-cols-[8.5rem_1fr_2.25rem] items-center gap-3">
            <span className="flex min-w-0 items-center gap-2 text-sm text-ink-2">
              <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: d.color ?? FALLBACK }} />
              <span className="truncate">{d.label}</span>
            </span>
            <span className="relative h-4 border-l border-line-strong">
              <span className="absolute inset-y-0 left-0 rounded-r-[4px]" style={{ width: `${(d.value / max) * 100}%`, background: d.color ?? FALLBACK }} />
            </span>
            <span className="tnum text-right text-sm font-medium text-ink">{fmtNum(d.value)}</span>
          </li>
        ))}
      </ul>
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
const TOP_N = 6; // the six largest projects get their own slice; the rest share "All other projects"
const SLICE_COLORS = Array.from({ length: TOP_N }, (_, i) => `var(--chart-cat-${i + 1})`);
const OTHER_COLOR = "var(--chart-other)";
const OTHER_LABEL = "All other projects";
/** Legend row height; the legend shows exactly LEGEND_ROWS rows, then scrolls. */
const ROW_REM = 2.25;
const LEGEND_ROWS = 7;

interface Slice { key: string; label: string; value: number; color: string }
interface Active { slice: number; row: string | null }

/**
 * Donut with the total in the middle. The TOP_N largest categories get their own
 * slice; the rest share one "All other projects" slice. The legend lists every
 * category (largest first, ties A-Z) and scrolls after LEGEND_ROWS rows, so the
 * card is the same height with 5 or 30 categories. Hover or focus on a slice or a
 * legend row highlights the match and shows name, count and share.
 */
export function DonutChart({ data, caption, unit, totalLabel = "total" }:
  { data: Datum[]; caption: string; unit: string; totalLabel?: string }) {
  const [active, setActive] = useState<Active | null>(null);
  const rows = data.filter((d) => d.value > 0).sort((a, b) => b.value - a.value || natCmp(a.label, b.label));
  const total = rows.reduce((n, d) => n + d.value, 0);
  const top = rows.slice(0, TOP_N);
  const rest = rows.slice(TOP_N);
  const slices: Slice[] = top.map((d, i) => ({ key: d.label, label: d.detail ?? d.label, value: d.value, color: SLICE_COLORS[i] }));
  if (rest.length) slices.push({ key: OTHER_LABEL, label: `${OTHER_LABEL} (${rest.length})`, value: rest.reduce((n, d) => n + d.value, 0), color: OTHER_COLOR });
  const sliceOfRow = (i: number) => Math.min(i, TOP_N);
  const gap = slices.length > 1 ? GAP : 0;

  let offset = 0;
  const arcs = slices.map((s) => {
    const len = (s.value / Math.max(1, total)) * C;
    const start = offset;
    offset += len;
    return { ...s, len, start };
  });

  // What the tooltip and center describe: a legend row when one is active, else the slice.
  const activeRow = active?.row ? rows.find((d) => d.label === active.row) : undefined;
  const shown = active === null || !arcs[active.slice] ? null
    : activeRow ? { label: activeRow.detail ?? activeRow.label, value: activeRow.value }
    : { label: arcs[active.slice].label, value: arcs[active.slice].value };
  const dim = (i: number) => active !== null && active.slice !== i;
  const clear = () => setActive(null);

  return (
    <div>
      <SrTable caption={caption} data={rows} unit={unit} share />
      <div className="grid items-start gap-6 sm:grid-cols-[minmax(9rem,11rem)_1fr]">
        {/* mt-9 reserves the strip above the ring where the tooltip appears, so it never covers data. */}
        <div className="relative mx-auto mt-9 aspect-square w-full max-w-[11rem]" onMouseLeave={clear}>
          <svg viewBox="0 0 200 200" role="group" aria-label={`${caption}: slices`} className="size-full -rotate-90 overflow-visible">
            <circle cx="100" cy="100" r={R} fill="none" stroke="var(--line)" strokeWidth={STROKE} aria-hidden="true" />
            {arcs.map((a, i) => (
              <circle key={a.key} cx="100" cy="100" r={R} fill="none"
                role="img" tabIndex={0} aria-label={`${a.label}: ${fmtNum(a.value)} ${unit}, ${pct(a.value, total)}`}
                stroke={a.color}
                strokeWidth={active?.slice === i ? STROKE_ACTIVE : STROKE}
                strokeDasharray={`${Math.max(0.5, a.len - gap)} ${C}`}
                strokeDashoffset={-a.start}
                onMouseEnter={() => setActive({ slice: i, row: null })}
                onFocus={() => setActive({ slice: i, row: null })}
                onBlur={clear}
                // Focus shows as the thicker stroke, dimmed neighbours and the tooltip.
                // Hovered slice brightens slightly; the others dim to 40%.
                className="outline-none transition-[stroke-width,opacity,filter] duration-150 ease-out"
                style={{ opacity: dim(i) ? 0.4 : 1, filter: active?.slice === i ? "brightness(1.12)" : undefined }} />
            ))}
          </svg>
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 grid place-items-center text-center">
            {/* Same two lines at rest and on hover, so the number never moves. The name is in the tooltip. */}
            <div className="max-w-[6.5rem]">
              <p className="display tnum text-3xl leading-none text-ink">{fmtNum(shown ? shown.value : total)}</p>
              <p className="tnum mt-1.5 truncate text-xs text-muted">{shown ? `${unit} · ${pct(shown.value, total)}` : totalLabel}</p>
            </div>
          </div>
          {shown && (
            <span role="tooltip"
              className="pointer-events-none absolute -top-2 left-1/2 z-10 w-max max-w-[15rem] -translate-x-1/2 -translate-y-full rounded-btn bg-ink px-2 py-1 text-center text-xs text-canvas shadow-float">
              <span className="font-semibold">{shown.label}</span>: {fmtNum(shown.value)} {unit}, {pct(shown.value, total)}
            </span>
          )}
        </div>

        <div className="min-w-0" onMouseLeave={clear}>
          {total === 0 ? (
            <div className="grid place-items-center text-sm text-muted" style={{ height: `${ROW_REM * LEGEND_ROWS}rem` }}>
              Nothing overdue in any project.
            </div>
          ) : (
            <ScrollArea label={`${caption}: legend, ${rows.length} rows`} maxHeight={`${ROW_REM * LEGEND_ROWS}rem`} className="rounded-btn">
              <ul style={{ minHeight: `${ROW_REM * LEGEND_ROWS}rem` }}>
                {rows.map((d, i) => {
                  const s = sliceOfRow(i);
                  const on = active?.row === d.label || (active !== null && active.row === null && active.slice === s);
                  const set = () => setActive({ slice: s, row: d.label });
                  const name = d.detail ?? d.label;
                  return (
                    <li key={d.label} style={{ height: `${ROW_REM}rem` }}>
                      <Link to={d.href ?? "#"} onMouseEnter={set} onFocus={set} onBlur={clear}
                        aria-label={`${name}: ${fmtNum(d.value)} ${unit}, ${pct(d.value, total)}${i >= TOP_N ? `, part of ${OTHER_LABEL}` : ""}`}
                        className={`grid h-full grid-cols-[0.75rem_1fr_auto_2.75rem] items-center gap-2.5 rounded-btn px-2 text-sm hover:bg-surface-2 ${interactive} ${focusRing} ${
                          on ? "bg-surface-2" : ""} ${active !== null && !on ? "opacity-40" : ""}`}>
                        <span aria-hidden="true" className="size-3 rounded-[3px]" style={{ background: arcs[s]?.color ?? OTHER_COLOR }} />
                        <span className="min-w-0 truncate text-ink-2" title={name}>{d.label}</span>
                        <span className="tnum text-right font-medium text-ink">{fmtNum(d.value)}</span>
                        <span className="tnum text-right text-muted">{pct(d.value, total)}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </ScrollArea>
          )}
        </div>
      </div>
    </div>
  );
}

import Link from "next/link";

// Chart pieces for the Admin dashboard. Plain HTML + Tailwind, rendered on the server.
// Hover/focus tooltips are CSS-only; every value is also printed as a label or in a list,
// so nothing depends on hovering.

const SERIES = "#2E75B6"; // ERAM blue: single-series bars
const GRID = "#e5e7eb";

/** Small hover/focus tooltip; the trigger must have `group relative` and tabIndex. */
function Tip({ children }: { children: React.ReactNode }) {
  return (
    <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs text-white shadow-lg group-hover:block group-focus:block">
      {children}
    </span>
  );
}

export function KpiTile({ label, value, note, delta, href }: { label: string; value: number; note?: React.ReactNode; delta?: { value: number; vs: string }; href?: string }) {
  const body = (
    <div className="card h-full p-4 transition hover:border-brand/40">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-3xl font-bold text-navy">{value.toLocaleString("en-GB")}</div>
      {delta && (
        <div className="mt-1 text-xs text-slate-500">
          <span className={delta.value > 0 ? "font-semibold text-emerald-700" : delta.value < 0 ? "font-semibold text-red-700" : "font-semibold"}>
            {delta.value > 0 ? "▲ " : delta.value < 0 ? "▼ " : ""}
            {delta.value > 0 ? "+" : ""}
            {delta.value}
          </span>{" "}
          vs {delta.vs}
        </div>
      )}
      {note && <div className="mt-1 text-xs text-slate-500">{note}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

/** Column chart: one series, one bar per month, value on the cap, current month marked. */
export function MonthColumns({ points, currentKey }: { points: { key: string; label: string; held: number }[]; currentKey: string }) {
  const max = Math.max(1, ...points.map((p) => p.held));
  const step = max <= 4 ? 1 : Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  return (
    <div className="pt-5">
      <div className="flex gap-2">
        {/* y-axis ticks */}
        <div className="relative h-44 w-6 shrink-0 text-right text-[11px] tabular-nums text-slate-400">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${(t / top) * 100}%` }}>
              {t}
            </span>
          ))}
        </div>
        <div className="relative h-44 flex-1">
          {ticks.map((t) => (
            <div key={t} className="absolute inset-x-0 border-t" style={{ bottom: `${(t / top) * 100}%`, borderColor: t === 0 ? "#cbd5e1" : GRID }} />
          ))}
          <div className="absolute inset-0 flex items-end">
            {points.map((p) => (
              <div key={p.key} tabIndex={0} className="group relative flex h-full flex-1 items-end justify-center px-px outline-none focus-visible:bg-brand-50">
                <Tip>
                  {p.label} {p.key.slice(0, 4)}: {p.held} meeting{p.held === 1 ? "" : "s"} held{p.key === currentKey ? " (so far)" : ""}
                </Tip>
                <div className="relative w-full max-w-[24px]" style={{ height: `${(p.held / top) * 100}%` }}>
                  {p.held > 0 && <span className="absolute bottom-full left-1/2 mb-0.5 -translate-x-1/2 text-[11px] font-semibold text-slate-600">{p.held}</span>}
                  <div className="h-full w-full rounded-t-[4px] transition-opacity group-hover:opacity-80" style={{ background: SERIES }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {/* x-axis labels */}
      <div className="ml-8 flex">
        {points.map((p) => (
          <div key={p.key} className={`flex-1 pt-1.5 text-center text-[11px] ${p.key === currentKey ? "font-semibold text-navy" : "text-slate-500"}`}>
            {p.label}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Part-to-whole: one stacked bar (2px gaps) with a legend that lists every count and links through. */
export function StackedShare({ items, total }: { items: { key: string; label: string; n: number; color: string; href: string }[]; total: number }) {
  return (
    <div>
      <div className="flex h-4 w-full gap-[2px] overflow-hidden rounded-[4px] bg-slate-100">
        {items
          .filter((i) => i.n > 0)
          .map((i) => (
            <Link key={i.key} href={i.href} tabIndex={0} className="group relative h-full outline-none" style={{ width: `${(i.n / Math.max(1, total)) * 100}%`, background: i.color }}>
              <Tip>
                {i.label}: {i.n} ({Math.round((i.n / Math.max(1, total)) * 100)}%)
              </Tip>
            </Link>
          ))}
      </div>
      <ul className="mt-4 divide-y divide-slate-100 text-sm">
        {items.map((i) => (
          <li key={i.key}>
            <Link href={i.href} className="flex items-center gap-3 py-1.5 hover:bg-slate-50">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: i.color }} aria-hidden />
              <span className="flex-1 text-slate-700">{i.label}</span>
              <span className="w-10 text-right font-semibold tabular-nums text-navy">{i.n}</span>
              <span className="w-10 text-right text-xs tabular-nums text-slate-400">{total ? Math.round((i.n / total) * 100) : 0}%</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Horizontal bars for an ordered scale (the BD funnel): one blue hue, lighter → darker by stage. */
export function OrderedBars({ items }: { items: { key: string; label: string; n: number; href: string }[] }) {
  const RAMP = ["#86b6ef", "#5598e7", "#2a78d6", "#1c5cab", "#104281"]; // validated ordinal ramp
  const max = Math.max(1, ...items.map((i) => i.n));
  return (
    <ul className="space-y-2.5 text-sm">
      {items.map((i, idx) => (
        <li key={i.key}>
          <Link href={i.href} tabIndex={0} className="group relative grid grid-cols-[7rem_1fr] items-center gap-3 outline-none">
            <span className="truncate text-slate-700 group-hover:underline">{i.label}</span>
            <span className="flex items-center gap-2">
              <span
                className="h-4 rounded-r-[4px] transition-opacity group-hover:opacity-80"
                style={{ width: `${(i.n / max) * 85}%`, minWidth: i.n ? 3 : 0, background: RAMP[Math.min(idx, RAMP.length - 1)] }}
              />
              <span className="font-semibold tabular-nums text-navy">{i.n}</span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Table with an inline bar per measure; each column is scaled to its own maximum. */
export function BuTable({ rows }: { rows: { id: number | null; name: string; users: number; held: number; clients: number; href?: string }[] }) {
  const max = {
    users: Math.max(1, ...rows.map((r) => r.users)),
    held: Math.max(1, ...rows.map((r) => r.held)),
    clients: Math.max(1, ...rows.map((r) => r.clients)),
  };
  const cols = [
    { key: "users", label: "Active users", color: "#2E75B6" },
    { key: "held", label: "Meetings held · 12 mo", color: "#1F3864" },
    { key: "clients", label: "Clients", color: "#7ba7d1" },
  ] as const;
  if (!rows.length) return <p className="text-sm text-slate-500">No business units set up yet. Add them under Admin → Masters.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[36rem] text-sm">
        <thead>
          <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="py-2 pr-4">Business unit</th>
            {cols.map((c) => (
              <th key={c.key} className="py-2 pr-4">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full" style={{ background: c.color }} aria-hidden />
                  {c.label}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.id ?? "none"} className={r.id === null ? "text-slate-500" : ""}>
              <td className="py-2 pr-4 font-medium text-slate-700">
                {r.href ? (
                  <Link href={r.href} className="link">
                    {r.name}
                  </Link>
                ) : (
                  r.name
                )}
              </td>
              {cols.map((c) => (
                <td key={c.key} className="w-1/4 py-2 pr-4">
                  <div className="flex items-center gap-2">
                    <div className="h-2.5 flex-1 rounded-full bg-slate-100">
                      <div className="h-full rounded-full" style={{ width: `${(r[c.key] / max[c.key]) * 100}%`, background: c.color }} />
                    </div>
                    <span className="w-8 text-right font-semibold tabular-nums text-navy">{r[c.key]}</span>
                  </div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Part-to-whole donut for a handful of states (≤ 4 slices), total in the middle, legend beside it with every
 * count and percentage, so nothing relies on colour or hover. Slices are separated by a 2px surface gap.
 */
export function Donut({
  items,
  total,
  centerLabel = "total",
  format = String,
  large = false,
}: {
  items: { key: string; label: string; n: number; color: string; href: string; note?: string }[];
  total: number;
  centerLabel?: string;
  /** How amounts show (e.g. usdShort for money); counts by default. */
  format?: (n: number) => string;
  /** A bigger ring, for a card the donut has to itself. */
  large?: boolean;
}) {
  const R = 40; // radius of the ring's centre line, in a 100×100 viewBox
  const C = 2 * Math.PI * R;
  const shown = items.filter((i) => i.n > 0);
  const gap = shown.length > 1 ? 1.2 : 0; // ≈2px at the rendered size
  let offset = 0;
  return (
    <div className="flex items-center gap-4">
      <svg viewBox="0 0 100 100" className={`${large ? "h-40 w-40" : "h-32 w-32"} shrink-0 -rotate-90`} role="img" aria-label={items.map((i) => `${i.label} ${i.n}`).join(", ")}>
        <circle cx="50" cy="50" r={R} fill="none" stroke="#f1f5f9" strokeWidth="14" />
        {shown.map((i) => {
          const len = (i.n / Math.max(1, total)) * C;
          const el = (
            <a key={i.key} href={i.href}>
              <circle
                cx="50"
                cy="50"
                r={R}
                fill="none"
                stroke={i.color}
                strokeWidth="14"
                strokeDasharray={`${Math.max(0.01, len - gap)} ${C}`}
                strokeDashoffset={-offset}
                className="transition-opacity hover:opacity-80"
              >
                {/* One string: React 19 can't hydrate a <title> with several children */}
                <title>{`${i.label}: ${format(i.n)} (${Math.round((i.n / Math.max(1, total)) * 100)}%)${i.note ? ` · ${i.note}` : ""}`}</title>
              </circle>
            </a>
          );
          offset += len;
          return el;
        })}
        <g className="rotate-90" style={{ transformOrigin: "50px 50px" }}>
          <text x="50" y="50" textAnchor="middle" className={`fill-navy font-bold ${format(total).length > 4 ? "text-[15px]" : "text-[20px]"}`}>
            {format(total)}
          </text>
          <text x="50" y="63" textAnchor="middle" className="fill-slate-500 text-[9px]">
            {centerLabel}
          </text>
        </g>
      </svg>
      <ul className="min-w-0 flex-1 divide-y divide-slate-100 text-sm">
        {items.map((i) => (
          <li key={i.key}>
            <Link href={i.href} className="flex items-center gap-2 py-1.5 hover:bg-slate-50">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: i.color }} aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block leading-tight text-slate-700">{i.label}</span>
                {i.note && <span className="block truncate text-xs text-slate-400">{i.note}</span>}
              </span>
              <span className={`${format === String ? "w-8" : "w-14"} text-right font-semibold tabular-nums text-navy`}>{format(i.n)}</span>
              <span className="w-9 text-right text-xs tabular-nums text-slate-400">{total ? Math.round((i.n / total) * 100) : 0}%</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Column chart for a money series (one bar per period), the value printed on each bar. `extra` columns
 * (e.g. "Overdue", "Later") sit after the months in a muted colour, as they aren't part of the timeline.
 */
export function ValueColumns({
  points,
  extra = [],
  format,
  unit,
}: {
  points: { key: string; label: string; value: number; count: number }[];
  extra?: { key: string; label: string; value: number; count: number }[];
  format: (n: number) => string;
  unit: string;
}) {
  const all = [...points.map((p) => ({ ...p, muted: false })), ...extra.map((p) => ({ ...p, muted: true }))];
  const max = Math.max(1, ...all.map((p) => p.value));
  return (
    <div className="pt-5">
      <div className="relative flex h-40 items-end gap-2 border-b border-slate-300">
        {all.map((p) => (
          <div key={p.key} tabIndex={0} className="group relative flex h-full flex-1 items-end justify-center outline-none focus-visible:bg-brand-50">
            <Tip>
              {p.label}: {format(p.value)} {unit} · {p.count} bid{p.count === 1 ? "" : "s"}
            </Tip>
            <div className="relative w-full max-w-[36px]" style={{ height: `${(p.value / max) * 100}%` }}>
              {p.value > 0 && <span className="absolute bottom-full left-1/2 mb-0.5 -translate-x-1/2 whitespace-nowrap text-[11px] font-semibold text-slate-600">{format(p.value)}</span>}
              <div className="h-full w-full rounded-t-[4px] transition-opacity group-hover:opacity-80" style={{ background: p.muted ? "#b8c4d4" : SERIES }} />
            </div>
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        {all.map((p) => (
          <div key={p.key} className={`flex-1 pt-1.5 text-center text-[11px] ${p.muted ? "italic text-slate-400" : "text-slate-500"}`}>
            {p.label}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * A count matrix (people × stages) as a table whose cells are shaded by their count: one blue, lighter → darker,
 * every count printed, so nothing depends on telling shades apart. The Total column carries a small bar.
 * Rows scroll inside the card.
 */
export function HeatTable({
  columns,
  rows,
  cellHref,
  extra,
  maxHeight = "22rem",
}: {
  columns: { key: string; label: string; title?: string }[];
  rows: { key: string; label: string; href?: string; muted?: boolean; counts: Record<string, number> }[];
  cellHref?: (rowKey: string, colKey: string) => string | undefined;
  /** Columns after Total that aren't shaded, e.g. Overdue or Pipeline: a value and an optional tone. */
  extra?: { label: string; value: (rowKey: string) => { text: string; tone?: string } | null }[];
  maxHeight?: string;
}) {
  const totals = new Map(rows.map((r) => [r.key, columns.reduce((n, c) => n + (r.counts[c.key] ?? 0), 0)]));
  const maxCell = Math.max(1, ...rows.flatMap((r) => columns.map((c) => r.counts[c.key] ?? 0)));
  const maxTotal = Math.max(1, ...totals.values());
  return (
    <div className="overflow-auto" style={{ maxHeight }}>
      <table className="w-full min-w-[36rem] border-separate border-spacing-[2px] text-sm">
        <thead className="sticky top-0 z-[1] bg-white">
          <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="py-1.5 pr-2" />
            {columns.map((c) => (
              <th key={c.key} className="px-1 py-1.5 text-center" title={c.title ?? c.label}>
                {c.label}
              </th>
            ))}
            <th className="px-1 py-1.5 text-right">Total</th>
            {extra?.map((e) => (
              <th key={e.label} className="px-1 py-1.5 text-right">
                {e.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const total = totals.get(r.key) ?? 0;
            return (
              <tr key={r.key} className="hover:bg-slate-50">
                <td className={`max-w-[12rem] truncate py-1 pr-2 ${r.muted ? "text-slate-500" : "text-slate-700"}`} title={r.label}>
                  {r.href ? (
                    <Link href={r.href} className="hover:underline">
                      {r.label}
                    </Link>
                  ) : (
                    r.label
                  )}
                </td>
                {columns.map((c) => {
                  const n = r.counts[c.key] ?? 0;
                  const href = n ? cellHref?.(r.key, c.key) : undefined;
                  const style = n ? { background: `rgba(46, 117, 182, ${(0.1 + 0.45 * (n / maxCell)).toFixed(2)})` } : undefined;
                  const label = `${r.label} · ${c.title ?? c.label}: ${n}`;
                  return (
                    <td key={c.key} className="h-7 w-16 rounded-[4px] text-center tabular-nums" style={style} title={label}>
                      {!n ? (
                        <span className="text-slate-300">·</span>
                      ) : href ? (
                        <Link href={href} className="block font-semibold text-navy hover:underline" aria-label={label}>
                          {n}
                        </Link>
                      ) : (
                        <span className="font-semibold text-navy">{n}</span>
                      )}
                    </td>
                  );
                })}
                <td className="px-1 text-right">
                  <span className="flex items-center justify-end gap-2">
                    <span className="h-2 rounded-r-[4px]" style={{ width: `${(total / maxTotal) * 3}rem`, minWidth: total ? 3 : 0, background: SERIES }} aria-hidden />
                    <span className="w-8 font-semibold tabular-nums text-navy">{total}</span>
                  </span>
                </td>
                {extra?.map((e) => {
                  const v = e.value(r.key);
                  return (
                    <td key={e.label} className={`px-1 text-right tabular-nums ${v ? (v.tone ?? "text-slate-700") : "text-slate-300"}`}>
                      {v ? v.text : "·"}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Revenue against target, one column per month: revenue as a bar, the month's target as a dashed tick across
 * it. Months not yet over are muted. Each column's values are in its tooltip and in the table under the chart.
 */
export function TargetColumns({
  points,
  format,
  targetLabel = "Monthly target",
}: {
  points: { key: string; label: string; revenue: number | null; target: number; muted?: boolean }[];
  format: (n: number) => string;
  targetLabel?: string;
}) {
  const max = Math.max(1, ...points.map((p) => Math.max(p.revenue ?? 0, p.target)));
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-4 text-xs text-slate-600">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-sm" style={{ background: SERIES }} aria-hidden />
          Revenue
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-4 border-t-2 border-dashed border-slate-700" aria-hidden />
          {targetLabel}
        </span>
      </div>
      <div className="relative flex h-44 items-end gap-2 border-b border-slate-300 pt-5">
        {points.map((p) => {
          const hit = p.revenue != null && p.target > 0 ? Math.round((p.revenue / p.target) * 100) : null;
          return (
            <div key={p.key} tabIndex={0} className="group relative flex h-full flex-1 items-end justify-center outline-none focus-visible:bg-brand-50">
              <Tip>
                {p.label}: {p.revenue == null ? "not entered" : format(p.revenue)} · target {format(p.target)}
                {hit != null ? ` · ${hit}%` : ""}
              </Tip>
              {p.revenue != null && p.revenue > 0 && (
                <div className={`relative w-full ${points.length <= 4 ? "max-w-[72px]" : "max-w-[36px]"}`} style={{ height: `${(p.revenue / max) * 100}%` }}>
                  <span className="absolute bottom-full left-1/2 mb-0.5 -translate-x-1/2 whitespace-nowrap text-[11px] font-semibold text-slate-600">{format(p.revenue)}</span>
                  <div className="h-full w-full rounded-t-[4px] transition-opacity group-hover:opacity-80" style={{ background: p.muted ? "#b8c4d4" : SERIES }} />
                </div>
              )}
              {p.target > 0 && <div className="pointer-events-none absolute left-0 right-0 border-t-2 border-dashed border-slate-700" style={{ bottom: `${(p.target / max) * 100}%` }} aria-hidden />}
            </div>
          );
        })}
      </div>
      <div className="flex gap-2">
        {points.map((p) => (
          <div key={p.key} className={`flex-1 pt-1.5 text-center text-[11px] ${p.muted ? "italic text-slate-400" : "text-slate-500"}`}>
            {p.label}
          </div>
        ))}
      </div>
    </div>
  );
}

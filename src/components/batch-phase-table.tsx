"use client";

import Link from "next/link";
import { useState } from "react";

type Counts = { counts: Record<string, number>; open: number; pipeline: string };
export type OwnerRow = Counts & {
  key: string;
  label: string;
  muted?: boolean;
  /** Clients list per phase for this owner in this batch; empty when the list can't filter them (no owner). */
  hrefs: Record<string, string>;
};
export type BatchRow = Counts & {
  key: string;
  label: string;
  muted?: boolean;
  /** Clients list for each phase of this batch (and "all" for the whole batch). */
  hrefs: Record<string, string>;
  /** Clients overview narrowed to this batch. */
  onlyHref: string;
  owners: OwnerRow[];
};

const UNDER_WAY = ["INTRODUCTION", "QUALIFIED", "TENDERING", "AWARDED"];

/**
 * Clients by target batch and BD phase, shaded like the other heat tables. Clicking a batch opens its account
 * owners right under it, in the same phase columns, each with a progress bar (share of their clients in
 * Phase 1–4). No page change; several batches can be open at once.
 */
export function BatchPhaseTable({ columns, rows }: { columns: { key: string; label: string; title: string }[]; rows: BatchRow[] }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const total = (r: Counts) => columns.reduce((n, c) => n + (r.counts[c.key] ?? 0), 0);
  const maxCell = Math.max(1, ...rows.flatMap((r) => columns.map((c) => r.counts[c.key] ?? 0)));
  const maxTotal = Math.max(1, ...rows.map(total));

  const cells = (r: Counts, label: string, hrefs: Record<string, string>, sub?: boolean) => {
    const t = total(r);
    const pct = t ? Math.round((100 * UNDER_WAY.reduce((n, k) => n + (r.counts[k] ?? 0), 0)) / t) : 0;
    return (
      <>
        {columns.map((c) => {
          const n = r.counts[c.key] ?? 0;
          const tip = `${label} · ${c.title}: ${n}`;
          return (
            <td
              key={c.key}
              className={`${sub ? "h-6 text-xs" : "h-7"} w-16 rounded-[4px] text-center tabular-nums`}
              style={n ? { background: `rgba(46, 117, 182, ${(0.1 + 0.45 * (n / maxCell)).toFixed(2)})` } : undefined}
              title={tip}
            >
              {!n ? (
                <span className="text-slate-300">·</span>
              ) : hrefs[c.key] ? (
                <Link href={hrefs[c.key]} className="block font-semibold text-navy hover:underline" aria-label={tip}>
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
            <span className="h-2 rounded-r-[4px]" style={{ width: `${(t / maxTotal) * 3}rem`, minWidth: t ? 3 : 0, background: "#2E75B6" }} aria-hidden />
            <span className={`w-8 tabular-nums text-navy ${sub ? "text-xs" : "font-semibold"}`}>{t}</span>
          </span>
        </td>
        <td className="px-1" title={`${pct}% of ${t} client${t === 1 ? "" : "s"} in Phase 1–4`}>
          <span className="flex items-center gap-2">
            <span className="h-2 w-16 overflow-hidden rounded-[4px] bg-slate-100" aria-hidden>
              <span className="block h-full rounded-[4px]" style={{ width: `${pct}%`, background: "#1c5cab" }} />
            </span>
            <span className="w-9 text-right text-xs tabular-nums text-slate-600">{pct}%</span>
          </span>
        </td>
        <td className={`px-1 text-right tabular-nums ${sub ? "text-xs" : ""} ${r.open ? "text-slate-700" : "text-slate-300"}`}>{r.open || "·"}</td>
        <td className={`px-1 text-right tabular-nums ${sub ? "text-xs" : ""} ${r.pipeline ? "text-slate-700" : "text-slate-300"}`}>{r.pipeline || "·"}</td>
      </>
    );
  };

  return (
    <div className="overflow-auto" style={{ maxHeight: "32rem" }}>
      <table className="w-full min-w-[40rem] border-separate border-spacing-[2px] text-sm">
        <thead className="sticky top-0 z-[1] bg-white">
          <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <th className="py-1.5 pr-2" />
            {columns.map((c) => (
              <th key={c.key} className="px-1 py-1.5 text-center" title={c.title}>
                {c.label}
              </th>
            ))}
            <th className="px-1 py-1.5 text-right">Total</th>
            <th className="px-1 py-1.5" title="Share of clients in Phase 1–4">
              Under way
            </th>
            <th className="px-1 py-1.5 text-right">Open bids</th>
            <th className="px-1 py-1.5 text-right">Pipeline</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const isOpen = open.has(r.key);
            return [
              <tr key={r.key} className={isOpen ? "bg-slate-50" : "hover:bg-slate-50"}>
                <td className="max-w-[14rem] py-1 pr-2">
                  <button
                    type="button"
                    onClick={() => toggle(r.key)}
                    aria-expanded={isOpen}
                    className={`flex w-full items-center gap-1.5 truncate text-left font-medium hover:underline ${r.muted ? "text-slate-500" : "text-slate-700"}`}
                    title={isOpen ? "Hide account owners" : "Show account owners and their progress"}
                  >
                    <span className={`inline-block text-[10px] text-slate-400 transition-transform ${isOpen ? "rotate-90" : ""}`} aria-hidden>
                      ▶
                    </span>
                    {r.label}
                  </button>
                </td>
                {cells(r, r.label, r.hrefs)}
              </tr>,
              ...(isOpen
                ? [
                    ...r.owners.map((o) => (
                      <tr key={`${r.key}:${o.key}`} className="bg-slate-50/60 hover:bg-slate-100/60">
                        <td className={`max-w-[14rem] truncate py-0.5 pl-6 pr-2 text-xs ${o.muted ? "text-slate-400" : "text-slate-600"}`} title={o.label}>
                          {o.muted ? (
                            o.label
                          ) : (
                            <Link href={`/people/${o.key}`} className="hover:underline">
                              {o.label}
                            </Link>
                          )}
                        </td>
                        {cells(o, `${r.label} · ${o.label}`, o.hrefs, true)}
                      </tr>
                    )),
                    <tr key={`${r.key}:links`} className="bg-slate-50/60">
                      <td colSpan={columns.length + 5} className="py-1 pl-6 text-xs">
                        <Link href={r.hrefs.all} className="link">
                          {r.label} client list
                        </Link>
                        <span className="px-2 text-slate-300">·</span>
                        <Link href={r.onlyHref} className="link">
                          Whole overview for {r.label} →
                        </Link>
                      </td>
                    </tr>,
                  ]
                : []),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

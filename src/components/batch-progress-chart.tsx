"use client";

import Link from "next/link";
import { useState } from "react";

export type PhaseKey = { key: string; label: string; title: string; color: string };
type Part = { key: string; label: string; counts: Record<string, number> };
export type ProgressBatch = Part & { owners: (Part & { linkable: boolean })[] };

const UNDER_WAY = ["INTRODUCTION", "QUALIFIED", "TENDERING", "AWARDED"];

/**
 * Target batches as stacked bars split by BD phase (bar length = clients, so batches compare by size).
 * Clicking a batch opens its account owners' bars under it. On paper (Export PDF) every batch prints open.
 * `href(params)` gives the report filtered to a batch / owner / phase.
 */
export function BatchProgressChart({ phases, batches, base }: { phases: PhaseKey[]; batches: ProgressBatch[]; base: string }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });
  const href = (p: Record<string, string>) => {
    const q = new URLSearchParams(base);
    for (const [k, v] of Object.entries(p)) q.set(k, v);
    q.delete("page");
    q.delete("all");
    return `/reports/client-status?${q}`;
  };
  const total = (p: Part) => phases.reduce((n, ph) => n + (p.counts[ph.key] ?? 0), 0);
  const max = Math.max(1, ...batches.map(total));
  const allOpen = batches.length > 0 && batches.every((b) => open.has(b.key));

  const bar = (p: Part, label: string, filter: Record<string, string> | null, small?: boolean) => {
    const t = total(p);
    const pct = t ? Math.round((100 * UNDER_WAY.reduce((n, k) => n + (p.counts[k] ?? 0), 0)) / t) : 0;
    return (
      <>
        <div className={`flex ${small ? "h-3" : "h-4"} gap-[2px] overflow-hidden rounded-[4px]`} style={{ width: `${Math.max(2, (t / max) * 100)}%` }}>
          {phases
            .filter((ph) => (p.counts[ph.key] ?? 0) > 0)
            .map((ph) => {
              const n = p.counts[ph.key];
              const tip = `${label} · ${ph.title}: ${n} (${Math.round((100 * n) / t)}%)`;
              const style = { width: `${(n / t) * 100}%`, background: ph.color };
              return filter ? (
                <Link key={ph.key} href={href({ ...filter, stage: ph.key })} title={tip} aria-label={tip} className="h-full hover:opacity-80" style={style} />
              ) : (
                <span key={ph.key} title={tip} className="h-full" style={style} />
              );
            })}
        </div>
        <span className={`text-right tabular-nums text-navy ${small ? "text-xs" : "font-semibold"}`}>{t}</span>
        <span className="text-right text-xs tabular-nums text-slate-600" title={`${pct}% in Phase 1–4`}>
          {pct}%
        </span>
      </>
    );
  };

  const grid = "grid grid-cols-[minmax(8rem,14rem)_1fr_2.5rem_3rem] items-center gap-x-3";
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
        {phases.map((ph) => (
          <span key={ph.key} className="flex items-center gap-1.5" title={ph.title}>
            <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: ph.color }} aria-hidden />
            {ph.label}
          </span>
        ))}
        <button type="button" onClick={() => setOpen(allOpen ? new Set() : new Set(batches.map((b) => b.key)))} className="link ml-auto print:hidden">
          {allOpen ? "Collapse all" : "Expand all"}
        </button>
      </div>
      <div className={`${grid} border-b border-slate-100 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500`}>
        <span>Batch / account owner</span>
        <span>Clients by BD phase</span>
        <span className="text-right">Clients</span>
        <span className="text-right" title="Share of clients in Phase 1–4">
          Under way
        </span>
      </div>
      <ul className="divide-y divide-slate-100">
        {batches.map((b) => {
          const isOpen = open.has(b.key);
          return (
            <li key={b.key} className="py-1.5">
              <div className={grid}>
                <button
                  type="button"
                  onClick={() => toggle(b.key)}
                  aria-expanded={isOpen}
                  className="flex items-center gap-1.5 truncate text-left text-sm font-medium text-slate-700 hover:underline"
                  title={isOpen ? "Hide account owners" : "Show account owners and their progress"}
                >
                  <span className={`inline-block text-[10px] text-slate-400 transition-transform print:hidden ${isOpen ? "rotate-90" : ""}`} aria-hidden>
                    ▶
                  </span>
                  {b.label}
                </button>
                {bar(b, b.label, { batch: b.key })}
              </div>
              {b.owners.map((o) => (
                <div key={o.key} className={`${grid} mt-1 ${isOpen ? "" : "hidden print:grid"}`}>
                  <span className={`truncate pl-5 text-xs ${o.linkable ? "text-slate-600" : "text-slate-400"}`} title={o.label}>
                    {o.label}
                  </span>
                  {bar(o, `${b.label} · ${o.label}`, o.linkable ? { batch: b.key, owner: o.key } : null, true)}
                </div>
              ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

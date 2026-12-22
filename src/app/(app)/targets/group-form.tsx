"use client";
// Add or change a target group: name, annual total, and each unit's share. Shows each unit's annual and monthly
// target as you type, and whether the shares add up to 100%.
import { useActionState, useEffect, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/components/action-form";

type Unit = { id: number; name: string; code: string; active: boolean; takenBy: string | null };

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
const round2 = (n: number) => Math.round(n * 100) / 100;

function Save({ ok }: { ok: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary" disabled={pending || !ok}>
      {pending ? "Saving…" : "Save group"}
    </button>
  );
}

export function GroupForm({
  action,
  units,
  initial,
}: {
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  units: Unit[];
  initial?: { name: string; target: number; notes: string | null; shares: Record<number, number> };
}) {
  const [state, formAction] = useActionState(action, undefined);
  const [name, setName] = useState(initial?.name ?? "");
  const [target, setTarget] = useState(initial ? String(initial.target) : "");
  const [shares, setShares] = useState<Record<number, string>>(() => Object.fromEntries(Object.entries(initial?.shares ?? {}).map(([k, v]) => [k, String(v)])));
  const [picked, setPicked] = useState<number[]>(() => Object.keys(initial?.shares ?? {}).map(Number));

  // A new group starts empty again after saving.
  useEffect(() => {
    if (state?.ok && !initial) {
      setName("");
      setTarget("");
      setShares({});
      setPicked([]);
    }
  }, [state, initial]);

  const total = Number(target.replace(/[$,\s]/g, "")) || 0;
  const sum = useMemo(() => round2(picked.reduce((a, id) => a + (Number(shares[id]) || 0), 0)), [picked, shares]);
  const sumOk = picked.length > 0 && Math.abs(sum - 100) <= 0.01;

  const toggle = (id: number, on: boolean) => {
    setPicked((p) => (on ? [...p, id] : p.filter((x) => x !== id)));
    if (!on) setShares((s) => ({ ...s, [id]: "" }));
  };
  // Equal shares to two decimals; the first unit takes the rounding difference so they add up to exactly 100.
  const splitEqually = () => {
    if (!picked.length) return;
    const each = Math.floor((100 / picked.length) * 100) / 100;
    const first = round2(100 - each * (picked.length - 1));
    setShares((s) => ({ ...s, ...Object.fromEntries(picked.map((id, i) => [id, String(i === 0 ? first : each)])) }));
  };

  return (
    <form action={formAction} className="space-y-3">
      {state?.error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{state.error}</div>}
      {state?.ok && <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{state.ok}</div>}
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label">Group name *</span>
          <input name="name" className="input" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Africa" />
        </label>
        <label className="block">
          <span className="label">Annual target (USD) *</span>
          <input name="target" className="input" required inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="e.g. 1200000" />
          <span className="mt-1 block text-xs text-slate-500">{total > 0 ? `${usd(total)} a year · ${usd(total / 12)} a month` : "Monthly target = annual ÷ 12"}</span>
        </label>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <span className="label mb-0">Business units and their share</span>
          <button type="button" className="text-xs font-medium text-brand hover:underline disabled:text-slate-400 disabled:no-underline" onClick={splitEqually} disabled={!picked.length}>
            Split equally
          </button>
        </div>
        <div className="max-h-72 overflow-y-auto rounded-md border border-slate-200">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-slate-50 text-left text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-1.5">Unit</th>
                <th className="w-24 px-2 py-1.5">Share %</th>
                <th className="px-2 py-1.5 text-right">Annual</th>
                <th className="px-3 py-1.5 text-right">Monthly</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {units.map((u) => {
                const on = picked.includes(u.id);
                const pct = Number(shares[u.id]) || 0;
                return (
                  <tr key={u.id} className={u.takenBy ? "text-slate-400" : ""}>
                    <td className="px-3 py-1.5">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={on} disabled={!!u.takenBy} onChange={(e) => toggle(u.id, e.target.checked)} />
                        <span>
                          {u.name} <span className="text-xs text-slate-400">{u.code}</span>
                          {!u.active && <span className="ml-1 text-xs text-amber-700">(inactive)</span>}
                          {u.takenBy && <span className="block text-xs">In {u.takenBy}</span>}
                        </span>
                      </label>
                    </td>
                    <td className="px-2 py-1">
                      {on && (
                        <input
                          name={`share_${u.id}`}
                          className="input py-1"
                          inputMode="decimal"
                          required
                          value={shares[u.id] ?? ""}
                          onChange={(e) => setShares((s) => ({ ...s, [u.id]: e.target.value }))}
                          aria-label={`${u.name} share %`}
                        />
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{on && total > 0 ? usd((total * pct) / 100) : ""}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{on && total > 0 ? usd((total * pct) / 100 / 12) : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className={`mt-1 text-xs font-medium ${sumOk ? "text-emerald-700" : picked.length ? "text-red-700" : "text-slate-500"}`} aria-live="polite">
          {picked.length ? `Shares add up to ${sum}%${sumOk ? "" : ": they must add up to 100%"}` : "Tick the units in this group."}
        </div>
      </div>

      <label className="block">
        <span className="label">Notes</span>
        <textarea name="notes" className="input" rows={2} maxLength={1000} defaultValue={initial?.notes ?? ""} />
      </label>
      <div className="flex justify-end">
        <Save ok={sumOk && total > 0 && !!name.trim()} />
      </div>
    </form>
  );
}

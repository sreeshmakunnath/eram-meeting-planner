"use client";
import Link from "next/link";
import { useState } from "react";
import { ActionForm, type ActionState } from "@/components/action-form";
import { ConfirmSubmitButton } from "@/components/confirm-submit";

export type HandoverGroup = {
  type: string;
  title: string;
  one: string;
  many: string;
  hint: string;
  items: { id: number; label: string; sub: string | null; href: string | null; unitId: number | null }[];
  hidden: number;
  /** The receiver must belong to each item's unit: the page can warn before saving. */
  unitBased: boolean;
};
type Person = { id: number; name: string; buIds: number[] };

const SHOWN = 5;
const count = (g: HandoverGroup, n: number) => `${n} ${n === 1 ? g.one : g.many}`;

export function HandoverForm({
  action,
  name,
  groups,
  candidates,
  docsHiddenNote,
}: {
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  name: string;
  groups: HandoverGroup[];
  candidates: Person[];
  docsHiddenNote: boolean;
}) {
  const [all, setAll] = useState("");
  const [picks, setPicks] = useState<Record<string, string>>({});
  const byId = new Map(candidates.map((p) => [String(p.id), p]));
  const receiver = (type: string) => {
    const v = picks[type] ?? "";
    return v === "keep" ? null : (byId.get(v || all) ?? null);
  };
  const movable = groups.filter((g) => g.items.length);
  const bids = groups.find((g) => g.type === "bids" && g.items.length);
  const bidsTo = bids ? receiver("bids") : null;
  const bidsBlocked = !!bids && (!bidsTo || bids.items.some((x) => x.unitId != null && !bidsTo.buIds.includes(x.unitId)));

  return (
    <ActionForm action={action} className="space-y-4">
      <div className="card flex flex-wrap items-end gap-4 p-4">
        <label className="block min-w-[16rem] flex-1">
          <span className="label">Give everything to</span>
          <select name="toUserId" className="input" value={all} onChange={(e) => setAll(e.target.value)}>
            <option value="">Select a person…</option>
            {candidates.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <p className="flex-[2] text-sm text-slate-600">
          {movable.length
            ? `${name} has ${movable.map((g) => count(g, g.items.length)).join(", ")} you can hand over. Pick one person for all of it, then change any type below.`
            : `${name} has nothing open that you can hand over.`}
        </p>
      </div>

      {groups.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {groups.map((g) => {
            const to = receiver(g.type);
            const misfit = g.unitBased && to ? g.items.filter((x) => x.unitId != null && !to.buIds.includes(x.unitId)).length : 0;
            const required = g.type === "bids";
            return (
              <section key={g.type} className={`card p-4 ${required ? "ring-1 ring-amber-300" : ""}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <h2 className="font-semibold text-navy">{g.title}</h2>
                  <span className="text-sm font-semibold tabular-nums text-slate-600">{g.items.length}</span>
                </div>
                <p className="mt-1 text-xs text-slate-500">{g.hint}</p>
                {g.items.length > 0 && (
                  <>
                    <label className="mt-3 block">
                      <span className="sr-only">Who takes the {g.many}</span>
                      <select name={`to_${g.type}`} className="input" value={picks[g.type] ?? ""} onChange={(e) => setPicks({ ...picks, [g.type]: e.target.value })}>
                        <option value="">{all ? `Same as above (${byId.get(all)?.name})` : "Same as above"}</option>
                        {!required && <option value="keep">Leave with {name}</option>}
                        {candidates.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {required && !to && <p className="mt-1 text-xs font-medium text-amber-700">Pick who takes these: open bids can&apos;t be left without an owner.</p>}
                    {misfit > 0 && to && (
                      <p className={`mt-1 text-xs font-medium ${required ? "text-red-700" : "text-amber-700"}`}>
                        {to.name} isn&apos;t in the business unit of {misfit} of these.{" "}
                        {required ? "Pick someone else for open bids." : `Those stay with ${name}; the rest move.`}
                      </p>
                    )}
                    <ul className="mt-3 divide-y divide-slate-100 text-sm">
                      {g.items.slice(0, SHOWN).map((x) => (
                        <Row key={x.id} x={x} />
                      ))}
                    </ul>
                    {g.items.length > SHOWN && (
                      <details className="text-sm">
                        <summary className="cursor-pointer py-1 text-xs text-brand hover:underline">Show {g.items.length - SHOWN} more</summary>
                        <ul className="divide-y divide-slate-100">
                          {g.items.slice(SHOWN).map((x) => (
                            <Row key={x.id} x={x} />
                          ))}
                        </ul>
                      </details>
                    )}
                  </>
                )}
                {g.hidden > 0 && (
                  <p className="mt-2 text-xs text-slate-500">
                    {g.type === "approvals" && docsHiddenNote
                      ? `${count(g, g.hidden)} waiting for their signature. Documents are private: a Super Admin or the document's owner can change the approver. Super Admins are told when you deactivate.`
                      : `${g.items.length ? "Also " : ""}${count(g, g.hidden)} you can't manage. Their unit's Admins and the Super Admins are told when you deactivate.`}
                  </p>
                )}
              </section>
            );
          })}
        </div>
      )}

      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-sm text-slate-600">
          {name} can&apos;t sign in after this. Their history stays. You can activate the account again later, but what was handed over stays with the new people.
        </p>
        <div className="flex items-center gap-2">
          {bidsBlocked ? (
            <button type="button" className="btn-primary" disabled title="Pick who takes the open bids first">
              Reassign and deactivate
            </button>
          ) : (
            <ConfirmSubmitButton
              title={`Deactivate ${name}?`}
              body={<p>Their open work moves as chosen on this page and the account is deactivated. This happens in one step.</p>}
              confirm="Reassign and deactivate"
            >
              Reassign and deactivate
            </ConfirmSubmitButton>
          )}
        </div>
      </div>
    </ActionForm>
  );
}

function Row({ x }: { x: HandoverGroup["items"][number] }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-2 py-1">
      {x.href ? (
        <Link href={x.href} className="link truncate" target="_blank">
          {x.label}
        </Link>
      ) : (
        <span className="truncate">{x.label}</span>
      )}
      {x.sub && <span className="text-xs text-slate-500">{x.sub}</span>}
    </li>
  );
}

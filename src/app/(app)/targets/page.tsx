import Link from "next/link";
import { asc, eq, sql } from "drizzle-orm";
import { AutoSubmitSelect } from "@/components/auto-submit-select";
import { ConfirmSubmitButton } from "@/components/confirm-submit";
import { Badge, Empty, PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import { copyLastYear, deleteTargetGroup, saveTargetGroup } from "@/lib/actions/targets";
import { requireSuperAdmin } from "@/lib/auth";
import { usd } from "@/lib/bids";
import { pickYear, targetGroups, yearOptions } from "@/lib/targets";
import { GroupForm } from "./group-form";

export const dynamic = "force-dynamic";

/** Super Admin: each year's target groups, their totals and how they split between business units. */
export default async function TargetsPage(props: { searchParams: Promise<{ year?: string; edit?: string }> }) {
  await requireSuperAdmin();
  const sp = await props.searchParams;
  const year = pickYear(sp.year);
  const groups = await targetGroups(year);
  const editing = groups.find((g) => g.id === Number(sp.edit)) ?? null;

  const bu = schema.businessUnits;
  const allUnits = await db.select({ id: bu.id, name: bu.name, code: bu.code, active: bu.active }).from(bu).orderBy(asc(bu.name));
  const groupOf = new Map(groups.flatMap((g) => g.units.map((u) => [u.buId, g] as const)));
  // On the form: active units, plus inactive ones already in the group being edited.
  const formUnits = allUnits
    .filter((u) => u.active || (editing && groupOf.get(u.id)?.id === editing.id))
    .map((u) => {
      const g = groupOf.get(u.id);
      return { ...u, takenBy: g && g.id !== editing?.id ? g.name : null };
    });
  const noTarget = allUnits.filter((u) => u.active && !groupOf.has(u.id));
  const total = groups.reduce((a, g) => a + g.targetUsd, 0);
  const [{ n: lastYearGroups }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.targetGroups)
    .where(eq(schema.targetGroups.year, year - 1));

  return (
    <div>
      <PageHeader
        title="Targets"
        subtitle="Set each year's revenue target for a group of business units and split it between them. Monthly target = annual ÷ 12."
        actions={
          <>
            <Link href={`/targets/analysis?year=${year}`} className="btn-secondary">
              Analysis
            </Link>
            <form>
              <AutoSubmitSelect name="year" defaultValue={String(year)} className="input w-auto" aria-label="Year">
                {yearOptions().map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </AutoSubmitSelect>
            </form>
          </>
        }
      />

      <div className="grid gap-4 xl:grid-cols-[1fr_28rem]">
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="card p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{year} target, all groups</div>
              <div className="mt-1 text-2xl font-bold text-navy">{usd(total)}</div>
              <div className="text-xs text-slate-500">{usd(total / 12)} a month</div>
            </div>
            <div className="card p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Groups</div>
              <div className="mt-1 text-2xl font-bold text-navy">{groups.length}</div>
              <div className="text-xs text-slate-500">{groups.reduce((a, g) => a + g.units.length, 0)} business units with a target</div>
            </div>
            <div className="card p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Units without a target</div>
              <div className={`mt-1 text-2xl font-bold ${noTarget.length ? "text-amber-700" : "text-navy"}`}>{noTarget.length}</div>
              <div className="truncate text-xs text-slate-500" title={noTarget.map((u) => u.name).join(", ")}>
                {noTarget.length ? noTarget.map((u) => u.name).join(", ") : "Every active unit has one"}
              </div>
            </div>
          </div>

          {groups.length === 0 ? (
            <div className="card">
              <Empty>
                No targets for {year} yet. Add a group on the right
                {lastYearGroups > 0 && " or copy last year's groups"}.
                {lastYearGroups > 0 && (
                  <form action={copyLastYear.bind(null, year)} className="mt-3">
                    <button className="btn-secondary">
                      Copy {year - 1}&apos;s {lastYearGroups} group{lastYearGroups === 1 ? "" : "s"}
                    </button>
                    <span className="mt-1 block text-xs">Same units and shares, with {year - 1}&apos;s totals to start from. Update the totals after.</span>
                  </form>
                )}
              </Empty>
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {groups.map((g) => (
                <div key={g.id} className={`card p-4 ${editing?.id === g.id ? "ring-2 ring-brand" : ""}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="font-semibold text-navy">{g.name}</h2>
                      <div className="text-sm text-slate-600">
                        <b>{usd(g.targetUsd)}</b> a year · {usd(g.targetUsd / 12)} a month
                      </div>
                    </div>
                    <Link href={`/targets?year=${year}&edit=${g.id}`} className="text-sm font-medium text-brand hover:underline">
                      Edit
                    </Link>
                  </div>
                  <table className="mt-3 w-full text-sm">
                    <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="py-1">Unit</th>
                        <th className="py-1 text-right">Share</th>
                        <th className="py-1 text-right">Annual</th>
                        <th className="py-1 text-right">Monthly</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {g.units.map((u) => (
                        <tr key={u.buId}>
                          <td className="py-1.5">
                            <Link href={`/revenue?bu=${u.buId}&year=${year}`} className="hover:underline">
                              {u.name}
                            </Link>
                            {!u.active && (
                              <span className="ml-1">
                                <Badge tone="amber">inactive</Badge>
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 text-right tabular-nums">{u.sharePct}%</td>
                          <td className="py-1.5 text-right tabular-nums">{usd(u.annual)}</td>
                          <td className="py-1.5 text-right tabular-nums">{usd(u.annual / 12)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {g.notes && <p className="mt-2 whitespace-pre-line text-xs text-slate-500">{g.notes}</p>}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card h-fit p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold text-navy">{editing ? `Edit ${editing.name}` : `Add a group for ${year}`}</h2>
            {editing && (
              <Link href={`/targets?year=${year}`} className="text-sm text-slate-500 hover:underline">
                Cancel
              </Link>
            )}
          </div>
          <GroupForm
            key={editing?.id ?? "new"}
            action={saveTargetGroup.bind(null, editing?.id ?? null, year)}
            units={formUnits}
            initial={editing ? { name: editing.name, target: editing.targetUsd, notes: editing.notes, shares: Object.fromEntries(editing.units.map((u) => [u.buId, u.sharePct])) } : undefined}
          />
          {editing && (
            <form action={deleteTargetGroup.bind(null, editing.id)} className="mt-4 border-t border-slate-100 pt-3">
              <ConfirmSubmitButton
                variant="secondary"
                title={`Delete ${editing.name}?`}
                body={<p>Its {editing.units.length} unit{editing.units.length === 1 ? "" : "s"} will have no {year} target until you add them to a group again. Revenue already entered is kept.</p>}
                confirm="Delete group"
              >
                Delete group
              </ConfirmSubmitButton>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

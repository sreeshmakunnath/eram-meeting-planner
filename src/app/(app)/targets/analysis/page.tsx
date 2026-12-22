import Link from "next/link";
import { AutoSubmitSelect } from "@/components/auto-submit-select";
import { TargetColumns } from "@/components/dashboard-charts";
import { Badge, Empty, PageHeader, Tabs } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth";
import { usd, usdShort } from "@/lib/bids";
import { MONTH_NAMES, MONTHS } from "@/lib/revenue-labels";
import { pctText, pctTone, pickYear, revenueAnalysis, targetGroups, yearOptions } from "@/lib/targets";

export const dynamic = "force-dynamic";

const gapText = (n: number) => `${n >= 0 ? "+" : "−"}${usd(Math.abs(n))}`;

function Tile({ label, value, note, tone }: { label: string; value: string; note?: React.ReactNode; tone?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${tone ?? "text-navy"}`}>{value}</div>
      {note && <div className="text-xs text-slate-500">{note}</div>}
    </div>
  );
}

const toneText = (p: number | null) => (p == null ? "" : p >= 100 ? "text-emerald-700" : p >= 80 ? "text-amber-700" : "text-red-700");

/** Super Admin: revenue against target across groups and units, by month, with the units that haven't reported. */
export default async function RevenueAnalysisPage(props: { searchParams: Promise<{ year?: string; group?: string; tab?: string }> }) {
  await requireSuperAdmin();
  const sp = await props.searchParams;
  const year = pickYear(sp.year);
  const allGroups = await targetGroups(year);
  const groupId = allGroups.some((g) => g.id === Number(sp.group)) ? Number(sp.group) : null;
  const a = await revenueAnalysis(year, groupId);
  const t = a.total;
  const tab = sp.tab === "months" ? "months" : "overview";
  const base = `/targets/analysis?year=${year}${groupId ? `&group=${groupId}` : ""}`;
  const period = a.done ? `January–${MONTH_NAMES[a.done - 1]}` : "no month completed yet";
  const units = a.groups.flatMap((g) => g.units.map((u) => ({ ...u, group: g.name })));
  const missingLast = a.done ? units.filter((u) => u.months[a.done - 1] == null) : [];

  return (
    <div>
      <PageHeader
        title="Revenue analysis"
        subtitle={`Revenue against target, ${year}. Year-to-date figures count completed months (${period}).`}
        actions={
          <>
            <a href={`/api/targets/export?year=${year}${groupId ? `&group=${groupId}` : ""}`} className="btn-secondary">
              Export to Excel
            </a>
            <form className="flex gap-2">
              <AutoSubmitSelect name="group" defaultValue={groupId ? String(groupId) : ""} className="input w-auto" aria-label="Group">
                <option value="">All groups</option>
                {allGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </AutoSubmitSelect>
              <AutoSubmitSelect name="year" defaultValue={String(year)} className="input w-auto" aria-label="Year">
                {yearOptions().map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </AutoSubmitSelect>
              {tab === "months" && <input type="hidden" name="tab" value="months" />}
            </form>
          </>
        }
      />

      {a.groups.length === 0 ? (
        <div className="card">
          <Empty>
            No targets for {year} yet.{" "}
            <Link href={`/targets?year=${year}`} className="text-brand hover:underline">
              Set targets
            </Link>
          </Empty>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Tile label={`${year} target`} value={usd(t.annual)} note={`${usd(t.monthly)} a month`} />
            <Tile label="Target to date" value={usd(t.ytdTarget)} note={period} />
            <Tile label="Revenue to date" value={usd(t.ytdRevenue)} note={a.done ? `${gapText(t.gap)} against target` : undefined} tone={a.done ? (t.gap >= 0 ? "text-emerald-700" : "text-red-700") : undefined} />
            <Tile label="Achieved" value={pctText(t.pct)} tone={toneText(t.pct)} note={missingLast.length ? `${missingLast.length} unit${missingLast.length === 1 ? "" : "s"} yet to report ${MONTH_NAMES[a.done - 1]}` : a.done ? "Every unit has reported" : undefined} />
            <Tile label="Projected full year" value={t.projected == null ? "—" : usd(t.projected)} note={t.projected != null && t.annual ? `${pctText((t.projected / t.annual) * 100)} of target (average so far × 12)` : "Average so far × 12"} />
          </div>

          <Tabs
            items={[
              { href: base, label: "Overview" },
              { href: `${base}&tab=months`, label: "Units by month" },
            ]}
            active={tab === "months" ? `${base}&tab=months` : base}
          />

          {tab === "overview" ? (
            <>
              <div className="grid gap-4 xl:grid-cols-[1fr_22rem]">
                <div className="card p-4">
                  <h2 className="mb-2 font-semibold text-navy">Revenue by month{groupId ? ` · ${a.groups[0].name}` : ""}</h2>
                  <TargetColumns format={usdShort} points={MONTHS.map((m, i) => ({ key: m, label: m, revenue: i < a.done || t.months[i] > 0 ? t.months[i] : null, target: t.monthly, muted: i >= a.done }))} />
                </div>
                <div className="card p-4">
                  <h2 className="font-semibold text-navy">Not reported yet</h2>
                  <p className="mb-2 text-xs text-slate-500">{a.done ? `Units with no revenue entered for ${MONTH_NAMES[a.done - 1]} ${year}.` : "Nothing is due until January is over."}</p>
                  {missingLast.length === 0 ? (
                    <p className="py-4 text-center text-sm text-slate-500">{a.done ? "Every unit has reported." : "—"}</p>
                  ) : (
                    <ul className="divide-y divide-slate-100 text-sm">
                      {missingLast.map((u) => (
                        <li key={u.buId} className="flex items-center justify-between py-1.5">
                          <Link href={`/revenue?bu=${u.buId}&year=${year}`} className="hover:underline">
                            {u.name}
                          </Link>
                          <span className="text-xs text-slate-500">
                            {u.missing} month{u.missing === 1 ? "" : "s"} missing
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="card overflow-x-auto p-4">
                <h2 className="mb-2 font-semibold text-navy">By group and unit</h2>
                <table className="w-full min-w-[56rem] text-sm">
                  <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                    <tr className="border-b border-slate-200">
                      <th className="py-2 pr-2">Group / unit</th>
                      <th className="px-2 py-2 text-right">Share</th>
                      <th className="px-2 py-2 text-right">Annual target</th>
                      <th className="px-2 py-2 text-right">Target to date</th>
                      <th className="px-2 py-2 text-right">Revenue to date</th>
                      <th className="px-2 py-2 text-right">Gap</th>
                      <th className="px-2 py-2 text-right">Achieved</th>
                      <th className="px-2 py-2 text-right">Projected</th>
                      <th className="py-2 pl-2 text-right">Missing</th>
                    </tr>
                  </thead>
                  {a.groups.map((g) => (
                    <tbody key={g.id} className="border-b border-slate-200">
                      <tr className="bg-slate-50 font-semibold">
                        <td className="py-2 pr-2">
                          <Link href={`/targets/analysis?year=${year}&group=${g.id}`} className="text-navy hover:underline">
                            {g.name}
                          </Link>
                        </td>
                        <td className="px-2 py-2 text-right">100%</td>
                        <td className="px-2 py-2 text-right tabular-nums">{usd(g.annual)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{usd(g.ytdTarget)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{usd(g.ytdRevenue)}</td>
                        <td className={`px-2 py-2 text-right tabular-nums ${a.done ? (g.gap >= 0 ? "text-emerald-700" : "text-red-700") : ""}`}>{a.done ? gapText(g.gap) : "—"}</td>
                        <td className="px-2 py-2 text-right">{g.pct != null && <Badge tone={pctTone(g.pct)}>{pctText(g.pct)}</Badge>}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{g.projected == null ? "—" : usd(g.projected)}</td>
                        <td className="py-2 pl-2 text-right">{g.missing || ""}</td>
                      </tr>
                      {g.units.map((u) => (
                        <tr key={u.buId} className="border-t border-slate-100">
                          <td className="py-1.5 pl-4 pr-2">
                            <Link href={`/revenue?bu=${u.buId}&year=${year}`} className="hover:underline">
                              {u.name}
                            </Link>
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{u.sharePct}%</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{usd(u.annual)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{usd(u.ytdTarget)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{usd(u.ytdRevenue)}</td>
                          <td className={`px-2 py-1.5 text-right tabular-nums ${a.done ? (u.gap >= 0 ? "text-emerald-700" : "text-red-700") : ""}`}>{a.done ? gapText(u.gap) : "—"}</td>
                          <td className="px-2 py-1.5 text-right">{u.pct != null && <Badge tone={pctTone(u.pct)}>{pctText(u.pct)}</Badge>}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{u.projected == null ? "—" : usd(u.projected)}</td>
                          <td className={`py-1.5 pl-2 text-right ${u.missing ? "font-medium text-amber-700" : ""}`}>{u.missing || ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  ))}
                  {a.groups.length > 1 && (
                    <tfoot className="font-bold">
                      <tr>
                        <td className="py-2 pr-2">All groups</td>
                        <td />
                        <td className="px-2 py-2 text-right tabular-nums">{usd(t.annual)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{usd(t.ytdTarget)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{usd(t.ytdRevenue)}</td>
                        <td className={`px-2 py-2 text-right tabular-nums ${a.done ? (t.gap >= 0 ? "text-emerald-700" : "text-red-700") : ""}`}>{a.done ? gapText(t.gap) : "—"}</td>
                        <td className="px-2 py-2 text-right">{t.pct != null && <Badge tone={pctTone(t.pct)}>{pctText(t.pct)}</Badge>}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{t.projected == null ? "—" : usd(t.projected)}</td>
                        <td />
                      </tr>
                    </tfoot>
                  )}
                </table>
                {a.untargeted.length > 0 && (
                  <p className="mt-3 text-xs text-slate-500">
                    Not counted above (no {year} target): {a.untargeted.map((u) => `${u.name} ${usd(u.revenue)}`).join(", ")}.
                  </p>
                )}
              </div>
            </>
          ) : (
            <div className="card overflow-x-auto p-4">
              <p className="mb-2 text-xs text-slate-500">
                Revenue per month. Green: the month&apos;s target was reached; red: below target; <span className="font-medium text-amber-700">not entered</span> for completed months with no figure.
              </p>
              <table className="w-full min-w-[64rem] text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <tr className="border-b border-slate-200">
                    <th className="py-2 pr-2">Unit</th>
                    <th className="px-1 py-2 text-right">Monthly target</th>
                    {MONTHS.map((m) => (
                      <th key={m} className="px-1 py-2 text-right">
                        {m}
                      </th>
                    ))}
                    <th className="py-2 pl-2 text-right">Year so far</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {a.groups.map((g) => [
                    <tr key={`g${g.id}`} className="bg-slate-50 font-semibold">
                      <td className="py-1.5 pr-2">{g.name}</td>
                      <td className="px-1 py-1.5 text-right tabular-nums">{usdShort(g.monthly)}</td>
                      {g.months.map((v, i) => (
                        <td key={i} className={`px-1 py-1.5 text-right tabular-nums ${i < a.done ? (v >= g.monthly ? "text-emerald-700" : "text-red-700") : "text-slate-400"}`}>
                          {i < a.done || v > 0 ? usdShort(v) : ""}
                        </td>
                      ))}
                      <td className="py-1.5 pl-2 text-right tabular-nums">{usdShort(g.fullRevenue)}</td>
                    </tr>,
                    ...g.units.map((u) => (
                      <tr key={u.buId}>
                        <td className="py-1.5 pl-4 pr-2">
                          <Link href={`/revenue?bu=${u.buId}&year=${year}`} className="hover:underline">
                            {u.name}
                          </Link>
                        </td>
                        <td className="px-1 py-1.5 text-right tabular-nums">{usdShort(u.monthly)}</td>
                        {u.months.map((v, i) => (
                          <td key={i} className={`px-1 py-1.5 text-right tabular-nums ${v == null ? "" : i < a.done ? (v >= u.monthly ? "text-emerald-700" : "text-red-700") : "text-slate-400"}`}>
                            {v != null ? usdShort(v) : i < a.done ? <span className="text-xs font-medium text-amber-700">not entered</span> : ""}
                          </td>
                        ))}
                        <td className="py-1.5 pl-2 text-right tabular-nums">{usdShort(u.fullRevenue)}</td>
                      </tr>
                    )),
                  ])}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

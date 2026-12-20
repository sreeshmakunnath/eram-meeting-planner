import Link from "next/link";
import { countActive, FilterBar, FilterField } from "@/components/filters";
import { PdfButton } from "@/components/pdf-export";
import { Badge, Empty, fmtDateTime, PageHeader } from "@/components/ui";
import { selectableBus, teamIds } from "@/lib/access";
import { isAdmin, isSuperAdmin, requireUser } from "@/lib/auth";
import { usdShort } from "@/lib/bids";
import { fmtMinutes } from "@/lib/daily-log";
import { fmtPlainDate } from "@/lib/meetings";
import { PeriodPicker } from "@/components/period-picker";
import { peopleReport, periodOf, periodParams } from "@/lib/people";

type Search = { q?: string; bu?: string; status?: string; period?: string; from?: string; to?: string };

export default async function PeoplePage(props: { searchParams: Promise<Search> }) {
  const f = await props.searchParams;
  const me = await requireUser();
  const p = periodOf(f);
  const [rows, units, team] = await Promise.all([peopleReport(me, f, p), selectableBus(me), teamIds(me.id)]);
  const keep = new URLSearchParams(periodParams(p)).toString();
  const total = (k: keyof (typeof rows)[number]) => rows.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const scope = isSuperAdmin(me)
    ? "Everyone in the organisation."
    : isAdmin(me)
      ? `The people of your business units${team.length ? " and your reportees" : ""}.`
      : team.length
        ? "You and the people who report to you."
        : "Your own profile. Managers see their reportees here, Admins their business units.";

  return (
    <>
      <PageHeader
        title="People"
        subtitle={`${scope} Figures cover ${p.label === "Custom" ? "" : `${p.label}, `}${fmtPlainDate(p.from)} – ${fmtPlainDate(p.to)}; owned clients, open bids and open tasks are as of today.`}
        actions={<PdfButton title="People report" orientation="landscape" />}
      />
      <div className="mb-3">
        <PeriodPicker period={p} keep={{ q: f.q, bu: f.bu, status: f.status }} />
      </div>
      <FilterBar clearHref={`/people?${keep}`} active={countActive(f as Record<string, string | undefined>, ["q", "bu", "status"])} keep={periodParams(p)}>
        <FilterField label="Search">
          <input name="q" defaultValue={f.q} placeholder="Name, designation or email" className="input" />
        </FilterField>
        {units.length > 1 && (
          <FilterField label="Business unit">
            <select name="bu" defaultValue={f.bu ?? ""} className="input">
              <option value="">All</option>
              {units.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </FilterField>
        )}
        <FilterField label="Status" size="sm">
          <select name="status" defaultValue={f.status ?? ""} className="input">
            <option value="">Active</option>
            <option value="INACTIVE">Inactive</option>
          </select>
        </FilterField>
      </FilterBar>

      <div className="card overflow-x-auto">
        {rows.length === 0 ? (
          <Empty>Nobody matches these filters.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Person</th>
                <th>Business units</th>
                <th className="text-right">Clients owned</th>
                <th className="text-right">Open bids</th>
                <th className="text-right">Won</th>
                <th className="text-right">Meetings</th>
                <th className="text-right">Open tasks</th>
                <th className="text-right">Overdue</th>
                <th className="text-right">Follow-ups</th>
                <th className="text-right">Tasks done</th>
                <th className="text-right">Log entries</th>
                <th>Last sign-in</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td>
                    <Link href={`/people/${r.id}?${keep}`} className="link">
                      {r.fullName}
                    </Link>
                    {r.id === me.id && <span className="ml-1 text-xs text-slate-400">(you)</span>}
                    <div className="text-xs text-slate-500">
                      {[r.designation, r.role === "SUPER_ADMIN" ? "Super Admin" : r.role === "ADMIN" ? "Admin" : null].filter(Boolean).join(" · ")}
                    </div>
                  </td>
                  <td className="max-w-[14rem] text-xs text-slate-600">{r.units || "—"}</td>
                  <td className="text-right">{r.clients || <span className="text-slate-300">0</span>}</td>
                  <td className="text-right">
                    {r.openBids || <span className="text-slate-300">0</span>}
                    {r.openBidValue > 0 && <div className="text-xs text-slate-500">{usdShort(r.openBidValue)}</div>}
                  </td>
                  <td className="text-right">
                    {r.won || <span className="text-slate-300">0</span>}
                    {r.wonValue > 0 && <div className="text-xs text-slate-500">{usdShort(r.wonValue)}</div>}
                  </td>
                  <td className="text-right">
                    {r.meetings || <span className="text-slate-300">0</span>}
                    {r.meetings > 0 && <div className="text-xs text-slate-500">{r.meetingsHeld} held</div>}
                  </td>
                  <td className="text-right">{r.openTasks || <span className="text-slate-300">0</span>}</td>
                  <td className="text-right">{r.overdue ? <Badge tone="red">{r.overdue}</Badge> : <span className="text-slate-300">0</span>}</td>
                  <td className="text-right">{r.followUps || <span className="text-slate-300">0</span>}</td>
                  <td className="text-right">{r.tasksDone || <span className="text-slate-300">0</span>}</td>
                  <td className="text-right">
                    {r.logEntries || <span className="text-slate-300">0</span>}
                    {r.minutes > 0 && <div className="text-xs text-slate-500">{fmtMinutes(r.minutes)}</div>}
                  </td>
                  <td className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(r.lastLoginAt)}</td>
                </tr>
              ))}
            </tbody>
            {rows.length > 1 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 font-semibold">
                  <td colSpan={2}>Total ({rows.length} people)</td>
                  <td className="text-right">{total("clients")}</td>
                  <td className="text-right">
                    {total("openBids")}
                    <div className="text-xs font-normal text-slate-500">{usdShort(total("openBidValue"))}</div>
                  </td>
                  <td className="text-right">
                    {total("won")}
                    <div className="text-xs font-normal text-slate-500">{usdShort(total("wonValue"))}</div>
                  </td>
                  <td className="text-right">{total("meetings")}</td>
                  <td className="text-right">{total("openTasks")}</td>
                  <td className="text-right">{total("overdue")}</td>
                  <td className="text-right">{total("followUps")}</td>
                  <td className="text-right">{total("tasksDone")}</td>
                  <td className="text-right">{total("logEntries")}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        )}
      </div>
      <p className="mt-2 text-xs text-slate-500">
        Each figure only counts records you can open yourself. Meetings: organised or attended in the period (cancelled left out). Follow-ups: open follow-up tasks, including a meeting&apos;s
        next action. Won: bids closed as won in the period. Totals of meetings can count a meeting twice when two people attended it.
      </p>
    </>
  );
}

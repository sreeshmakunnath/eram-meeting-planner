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
import { peopleReport, periodOf, periodParams, previousPeriod } from "@/lib/people";
import { FLAGS, LEVELS, withInsights, type FlagKey } from "@/lib/people-insights";

type Search = { q?: string; bu?: string; status?: string; period?: string; from?: string; to?: string; level?: string; flag?: string; sort?: string };

export default async function PeoplePage(props: { searchParams: Promise<Search> }) {
  const f = await props.searchParams;
  const me = await requireUser();
  const p = periodOf(f);
  const prev = previousPeriod(p);
  const [current, before, units, team] = await Promise.all([peopleReport(me, f, p), peopleReport(me, f, prev), selectableBus(me), teamIds(me.id)]);
  // Scores are for assessors: nobody sees their own
  const all = withInsights(current, before, p, prev).map((r) => ({ ...r, scored: r.id !== me.id }));
  const scored = all.filter((r) => r.scored);
  let rows = all.filter((r) => (!f.level || (r.scored && r.level.key === f.level)) && (!f.flag || (r.scored && r.flags.includes(f.flag as FlagKey))));
  if (f.sort === "score") rows = [...rows].sort((a, b) => (b.scored ? b.score : -1) - (a.scored ? a.score : -1));
  const keep = new URLSearchParams(periodParams(p)).toString();
  const base = { ...periodParams(p), ...(f.q ? { q: f.q } : {}), ...(f.bu ? { bu: f.bu } : {}), ...(f.status ? { status: f.status } : {}) };
  const link = (extra: Record<string, string>) => `/people?${new URLSearchParams({ ...base, ...extra })}`;
  const avg = scored.length ? Math.round(scored.reduce((a, r) => a + r.score, 0) / scored.length) : 0;
  const avgPrev = scored.filter((r) => r.previous !== null);
  const avgBefore = avgPrev.length ? Math.round(avgPrev.reduce((a, r) => a + (r.previous ?? 0), 0) / avgPrev.length) : null;
  const flagCounts = (Object.keys(FLAGS) as FlagKey[]).map((k) => ({ k, n: scored.filter((r) => r.flags.includes(k)).length })).filter((x) => x.n);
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
      <FilterBar clearHref={`/people?${keep}`} active={countActive(f as Record<string, string | undefined>, ["q", "bu", "status", "level", "flag"])} keep={periodParams(p)}>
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
        {scored.length > 0 && (
          <>
            <FilterField label="Activity level" size="sm">
              <select name="level" defaultValue={f.level ?? ""} className="input">
                <option value="">Any</option>
                {LEVELS.map((l) => (
                  <option key={l.key} value={l.key}>
                    {l.label}
                  </option>
                ))}
              </select>
            </FilterField>
            <FilterField label="Flag">
              <select name="flag" defaultValue={f.flag ?? ""} className="input">
                <option value="">Any</option>
                {(Object.keys(FLAGS) as FlagKey[]).map((k) => (
                  <option key={k} value={k}>
                    {FLAGS[k]}
                  </option>
                ))}
              </select>
            </FilterField>
            <FilterField label="Sort" size="sm">
              <select name="sort" defaultValue={f.sort ?? ""} className="input">
                <option value="">Name</option>
                <option value="score">Activity score</option>
              </select>
            </FilterField>
          </>
        )}
      </FilterBar>

      {scored.length > 0 && (
        <section className="card mb-4 flex flex-wrap items-stretch gap-x-8 gap-y-3 p-4 text-sm">
          <div>
            <div className="text-xs uppercase tracking-wide text-slate-500">Team activity score</div>
            <div className="text-2xl font-semibold text-navy">
              {avg}
              <span className="text-sm font-normal text-slate-400"> / 100</span>
              <Trend now={avg} before={avgBefore} />
            </div>
            <div className="text-xs text-slate-500">Average of {scored.length} people</div>
          </div>
          <div>
            <div className="mb-1 text-xs uppercase tracking-wide text-slate-500">Levels</div>
            <div className="flex flex-wrap gap-1.5">
              {LEVELS.map((l) => (
                <Link key={l.key} href={link({ level: l.key, sort: "score" })} className={f.level === l.key ? "opacity-100" : "opacity-90 hover:opacity-100"}>
                  <Badge tone={l.tone}>
                    {l.label}: {scored.filter((r) => r.level.key === l.key).length}
                  </Badge>
                </Link>
              ))}
            </div>
          </div>
          <div className="min-w-[16rem] flex-1">
            <div className="mb-1 text-xs uppercase tracking-wide text-slate-500">Needs attention</div>
            {flagCounts.length === 0 ? (
              <p className="text-slate-500">Nothing flagged in this period.</p>
            ) : (
              <ul className="flex flex-wrap gap-x-4 gap-y-1">
                {flagCounts.map((x) => (
                  <li key={x.k}>
                    <Link href={link({ flag: x.k })} className="link">
                      {x.n} {x.n === 1 ? "person" : "people"}: {FLAGS[x.k].charAt(0).toLowerCase() + FLAGS[x.k].slice(1)}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      <div className="card overflow-x-auto">
        {rows.length === 0 ? (
          <Empty>Nobody matches these filters.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Person</th>
                {scored.length > 0 && <th>Activity</th>}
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
                <th className="text-right">Active days</th>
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
                  {scored.length > 0 && (
                    <td className="whitespace-nowrap">
                      {r.scored ? (
                        <>
                          <span title={r.parts.map((x) => `${x.label}: ${x.points}/20 (${x.detail})`).join("\n")}>
                            <Badge tone={r.level.tone}>
                              {r.score} · {r.level.label}
                            </Badge>
                          </span>
                          <Trend now={r.score} before={r.previous} />
                          {r.flags.length > 0 && (
                            <div className="mt-1 flex max-w-[14rem] flex-wrap gap-1 whitespace-normal">
                              {r.flags.map((k) => (
                                <span key={k} className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] leading-tight text-amber-800">
                                  {FLAGS[k]}
                                </span>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                  )}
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
                  <td className="text-right">
                    {r.activeDays || <span className="text-slate-300">0</span>}
                    <div className="text-xs text-slate-500">{r.signIns} sign-ins</div>
                  </td>
                  <td className="whitespace-nowrap text-xs text-slate-500">{fmtDateTime(r.lastLoginAt)}</td>
                </tr>
              ))}
            </tbody>
            {rows.length > 1 && (
              <tfoot>
                <tr className="border-t-2 border-slate-200 font-semibold">
                  <td colSpan={scored.length > 0 ? 3 : 2}>Total ({rows.length} people)</td>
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
                  <td className="text-right">{total("activeDays")}</td>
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
        {scored.length > 0 && (
          <>
            {" "}
            Activity score (0–100, not shown for yourself): five parts of 20 points – days active in the app, meetings held, daily log written, tasks done against overdue, and
            client / bid updates and wins – each against a target for the period&apos;s length. ▲▼ compares with the same number of days before ({fmtPlainDate(prev.from)} – {fmtPlainDate(prev.to)}). Hover a score for its parts.
          </>
        )}
      </p>
    </>
  );
}

function Trend({ now, before }: { now: number; before: number | null }) {
  if (before === null) return null;
  const d = now - before;
  if (d === 0) return <span className="ml-1 text-xs text-slate-400">=</span>;
  return (
    <span className={`ml-1 text-xs ${d > 0 ? "text-emerald-600" : "text-red-600"}`} title={`Previous period: ${before}`}>
      {d > 0 ? "▲" : "▼"}
      {Math.abs(d)}
    </span>
  );
}

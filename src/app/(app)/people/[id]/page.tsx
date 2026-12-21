import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { KpiTile } from "@/components/dashboard-charts";
import { PdfButton } from "@/components/pdf-export";
import { Badge, Empty, fmtDate, fmtDateTime, labelize, PageHeader, statusTone, Tabs } from "@/components/ui";
import { canManageUser } from "@/lib/access";
import { auditNames, RECORD_HREF } from "@/lib/audit-names";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { BID_STAGE_GROUPS, BID_STAGE_LABEL, BID_STAGE_TONE, isOpenStage, usd, usdShort, weighted } from "@/lib/bids";
import { ACTIVITY_LABEL, fmtMinutes } from "@/lib/daily-log";
import { fmtDay, fmtPlainDate, fmtTime, STATUS_LABEL, STATUS_TONE, TYPE_LABEL } from "@/lib/meetings";
import { BD_STAGE_LABELS } from "@/lib/queries";
import { PeriodPicker } from "@/components/period-picker";
import { canAssessUser, monthLabel, monthsOf, personAudit, personBids, personClients, personDetails, personLog, personMeetings, personTasks, peopleReport, periodOf, periodParams, previousPeriod, type Period } from "@/lib/people";
import { FLAGS, withInsights } from "@/lib/people-insights";
import { CATEGORY_LABEL, TASK_STATUS_LABEL, TASK_STATUS_TONE } from "@/lib/tasks";

type Search = { tab?: string; period?: string; from?: string; to?: string };
const TABS = ["overview", "clients", "bids", "meetings", "followups", "tasks", "log", "activity"] as const;

export default async function PersonPage(props: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const [{ id: raw }, f] = await Promise.all([props.params, props.searchParams]);
  const me = await requireUser();
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) notFound();
  if (!(await canAssessUser(me, id))) redirect("/people");
  const person = await personDetails(id);
  if (!person) notFound();
  const p = periodOf(f);
  const superAdmin = isSuperAdmin(me);
  const tab = (TABS as readonly string[]).includes(f.tab ?? "") && (f.tab !== "activity" || superAdmin) ? f.tab! : "overview";

  const [clients, bids, meetings, tasks, log, manage] = await Promise.all([
    personClients(me, id),
    personBids(me, id),
    personMeetings(me, id, p),
    personTasks(me, id, p),
    personLog(me, id, p),
    canManageUser(me, id),
  ]);
  const audit = tab === "activity" ? await personAudit(id, p) : [];
  // Activity score: for assessors only, never on your own profile
  const assess = me.id !== id && tab === "overview";
  const insight = assess ? await scoreFor(me, id, p) : null;
  const monthScores = assess && monthsOf(p).length > 1 && monthsOf(p).length <= 13 ? await Promise.all(monthsOf(p).map((ym) => scoreFor(me, id, clip(p, ym), false))) : null;
  const names = tab === "activity" ? await auditNames(audit.map((a) => ({ entity: a.entity, entityId: a.entityId, details: null }))) : null;

  const period = new URLSearchParams(periodParams(p)).toString();
  const href = (t: string) => `/people/${id}?${new URLSearchParams({ ...(t === "overview" ? {} : { tab: t }), ...periodParams(p) })}`;
  const owned = clients.filter((c) => c.owned);
  const ownBids = bids.filter((b) => b.role !== "ORIGINATOR"); // owner or bid team
  const openBids = ownBids.filter((b) => isOpenStage(b.stage));
  const wonInPeriod = ownBids.filter((b) => b.stage === "WON" && b.closedAt && inPeriod(b.closedAt, p));
  const handed = bids.filter((b) => b.handedOver);
  const held = meetings.filter((m) => m.status === "COMPLETED");
  const toSchedule = meetings.filter((m) => m.status === "TO_BE_SCHEDULED" || m.status === "POSTPONED");
  const openTasks = tasks.filter((t) => t.status !== "COMPLETED");
  const overdue = openTasks.filter((t) => t.overdue);
  const followUps = openTasks.filter((t) => t.followUp);
  const done = tasks.filter((t) => t.status === "COMPLETED");
  const onTime = done.filter((t) => t.dueDate && t.completedAt && t.completedAt.toISOString().slice(0, 10) <= t.dueDate.slice(0, 10)).length;
  const minutes = log.reduce((a, r) => a + (r.minutes ?? 0), 0);
  const months = monthsOf(p).map((ym) => {
    const inMonth = (d: Date | null) => !!d && riyadhDay(d).startsWith(ym);
    const logs = log.filter((r) => r.logDate.startsWith(ym));
    return {
      ym,
      held: held.filter((m) => inMonth(m.startAt)).length,
      won: ownBids.filter((b) => b.stage === "WON" && inMonth(b.closedAt)),
      done: done.filter((t) => inMonth(t.completedAt)).length,
      log: logs.length,
      minutes: logs.reduce((a, r) => a + (r.minutes ?? 0), 0),
    };
  });
  const briefsMissing = held.filter((m) => m.briefStatus !== "SUBMITTED" && m.organiser).length;

  return (
    <>
      <PageHeader
        title={person.fullName}
        subtitle={`${[person.designation, person.branch].filter(Boolean).join(" · ")}${person.designation || person.branch ? " · " : ""}${p.label === "Custom" ? "" : `${p.label}: `}${fmtPlainDate(p.from)} – ${fmtPlainDate(p.to)}`}
        actions={
          <>
            <PeriodPicker period={p} keep={{ tab: tab === "overview" ? undefined : tab }} />
            <PdfButton title={`${person.fullName} – profile`} orientation="landscape" />
            <Link href={`/people?${period}`} className="btn-secondary">
              All people
            </Link>
          </>
        }
      />

      <div className="mb-4 grid gap-4 lg:grid-cols-4">
        <section className="card p-4 text-sm lg:col-span-1">
          <div className="mb-2 flex flex-wrap gap-1">
            <Badge tone={person.status === "ACTIVE" ? "green" : "gray"}>{person.status === "ACTIVE" ? "Active" : "Inactive"}</Badge>
            {person.role === "SUPER_ADMIN" ? <Badge tone="navy">Super Admin</Badge> : person.role === "ADMIN" ? <Badge tone="blue">Admin</Badge> : <Badge>User</Badge>}
          </div>
          <dl className="space-y-1.5">
            <Row label="Email">{person.email}</Row>
            {person.mobile && <Row label="Mobile">{person.mobile}</Row>}
            {person.employeeId && <Row label="Employee ID">{person.employeeId}</Row>}
            <Row label="Business units">
              {person.units.map((b, i) => (
                <span key={b.id}>
                  {i > 0 && ", "}
                  {b.name}
                  {b.id === person.primaryUnitId && <span className="text-xs text-slate-400"> (home)</span>}
                  {!b.active && <span className="text-xs text-slate-400"> (inactive)</span>}
                </span>
              ))}
            </Row>
            <Row label="Reports to">{person.managers.map((m) => m.fullName).join(", ") || "—"}</Row>
            {person.reportees.length > 0 && (
              <Row label="Reportees">
                {person.reportees.map((r, i) => (
                  <span key={r.id}>
                    {i > 0 && ", "}
                    <Link href={`/people/${r.id}?${period}`} className="link">
                      {r.fullName}
                    </Link>
                  </span>
                ))}
              </Row>
            )}
            {person.groups.length > 0 && <Row label="Groups">{person.groups.map((g) => g.name).join(", ")}</Row>}
            <Row label="Last sign-in">{fmtDateTime(person.lastLoginAt)}</Row>
            <Row label="User since">{fmtDate(person.createdAt)}</Row>
          </dl>
          {manage && (
            <Link href={`/admin/users/${id}`} className="link mt-3 inline-block text-xs">
              Manage account
            </Link>
          )}
        </section>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:col-span-3">
          <KpiTile label="Clients owned" value={owned.length} note={clients.length > owned.length ? `+ ${clients.length - owned.length} added, no owner` : undefined} href={href("clients")} />
          <KpiTile label="Open bids" value={openBids.length} note={`${usdShort(sum(openBids))} · weighted ${usdShort(openBids.reduce((a, b) => a + weighted(b.value, b.band), 0))}`} href={href("bids")} />
          <KpiTile label="Bids won" value={wonInPeriod.length} note={`${usdShort(sum(wonInPeriod))} in the period`} href={href("bids")} />
          <KpiTile label="Handed over" value={handed.length} note="Leads passed to other units" href={href("bids")} />
          <KpiTile label="Meetings" value={meetings.length - toSchedule.length} note={`${held.length} held · ${toSchedule.length} to schedule`} href={href("meetings")} />
          <KpiTile label="Follow-ups open" value={followUps.length} note={`${followUps.filter((t) => t.overdue).length} overdue`} href={href("followups")} />
          <KpiTile label="Open tasks" value={openTasks.length} note={`${overdue.length} overdue · ${done.length} done, ${onTime} on time`} href={href("tasks")} />
          <KpiTile label="Log entries" value={log.length} note={minutes ? `${fmtMinutes(minutes)} logged` : "No time logged"} href={href("log")} />
        </div>
      </div>

      <Tabs
        active={href(tab)}
        items={[
          { href: href("overview"), label: "Overview" },
          { href: href("clients"), label: `Clients (${clients.length})` },
          { href: href("bids"), label: `Bids (${bids.length})` },
          { href: href("meetings"), label: `Meetings (${meetings.length})` },
          { href: href("followups"), label: `Follow-ups (${followUps.length})` },
          { href: href("tasks"), label: `Tasks (${tasks.length})` },
          { href: href("log"), label: `Daily log (${log.length})` },
          ...(superAdmin ? [{ href: href("activity"), label: "Activity trail" }] : []),
        ]}
      />

      {insight && (
        <section className="card mb-4 grid gap-4 p-4 text-sm lg:grid-cols-3">
          <div>
            <div className="text-xs uppercase tracking-wide text-slate-500">Activity score</div>
            <div className="flex items-baseline gap-2">
              <span className="text-3xl font-semibold text-navy">{insight.score}</span>
              <span className="text-slate-400">/ 100</span>
              <Badge tone={insight.level.tone}>{insight.level.label}</Badge>
              {insight.previous !== null && insight.previous !== insight.score && (
                <span className={`text-xs ${insight.score > insight.previous ? "text-emerald-600" : "text-red-600"}`}>
                  {insight.score > insight.previous ? "▲" : "▼"}
                  {Math.abs(insight.score - insight.previous)} vs previous {insight.previous}
                </span>
              )}
            </div>
            <p className="mt-2 text-slate-600">
              Signed in {insight.signIns} {insight.signIns === 1 ? "time" : "times"}, active on {insight.activeDays} {insight.activeDays === 1 ? "day" : "days"}, {insight.actions} updates
              in the app.
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              {insight.flags.length === 0 ? (
                <span className="text-xs text-slate-500">Nothing flagged.</span>
              ) : (
                insight.flags.map((k) => (
                  <span key={k} className="rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-800">
                    {FLAGS[k]}
                  </span>
                ))
              )}
            </div>
          </div>
          <ul className="space-y-2 lg:col-span-2">
            {insight.parts.map((x) => (
              <li key={x.key} className="grid grid-cols-[8rem_1fr_3rem] items-center gap-3">
                <span className="text-slate-700">{x.label}</span>
                <span>
                  <span className="block h-2 rounded-full bg-slate-100">
                    <span className={`block h-2 rounded-full ${x.points >= 14 ? "bg-emerald-500" : x.points >= 8 ? "bg-amber-400" : "bg-red-400"}`} style={{ width: `${x.points * 5}%` }} />
                  </span>
                  <span className="text-xs text-slate-500">{x.detail}</span>
                </span>
                <span className="text-right tabular-nums text-slate-600">{x.points}/20</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "overview" && months.length > 1 && (
        <section className="card mb-4 overflow-x-auto">
          <h3 className="border-b border-slate-200 px-4 py-3 font-semibold text-navy">Month by month</h3>
          <table className="table">
            <thead>
              <tr>
                <th>Month</th>
                {monthScores && <th className="text-right">Activity score</th>}
                {monthScores && <th className="text-right">Active days</th>}
                <th className="text-right">Meetings held</th>
                <th className="text-right">Bids won</th>
                <th className="text-right">Won value</th>
                <th className="text-right">Tasks done</th>
                <th className="text-right">Log entries</th>
                <th className="text-right">Time logged</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {months.map((r, i) => (
                <tr key={r.ym}>
                  <td>{monthLabel(r.ym)}</td>
                  {monthScores && (
                    <td className="text-right">
                      <Badge tone={monthScores[i].level.tone}>{monthScores[i].score}</Badge>
                    </td>
                  )}
                  {monthScores && <td className="text-right">{monthScores[i].activeDays || <span className="text-slate-300">0</span>}</td>}
                  <td className="text-right">{r.held || <span className="text-slate-300">0</span>}</td>
                  <td className="text-right">{r.won.length || <span className="text-slate-300">0</span>}</td>
                  <td className="text-right">{r.won.length ? usdShort(sum(r.won)) : <span className="text-slate-300">—</span>}</td>
                  <td className="text-right">{r.done || <span className="text-slate-300">0</span>}</td>
                  <td className="text-right">{r.log || <span className="text-slate-300">0</span>}</td>
                  <td className="text-right">{r.minutes ? fmtMinutes(r.minutes) : <span className="text-slate-300">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {tab === "overview" && (
        <div className="grid gap-4 lg:grid-cols-3">
          <section className="card p-4">
            <h3 className="mb-3 font-semibold text-navy">Bids by stage</h3>
            {ownBids.length === 0 ? (
              <p className="text-sm text-slate-500">No bids owned or worked on.</p>
            ) : (
              <ul className="space-y-1.5 text-sm">
                {BID_STAGE_GROUPS.map((g) => {
                  const list = ownBids.filter((b) => g.stages.includes(b.stage));
                  return (
                    <li key={g.key} className="flex items-center justify-between">
                      <span className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ background: g.color }} />
                        {g.label}
                      </span>
                      <span>
                        <b>{list.length}</b> <span className="text-xs text-slate-500">{usdShort(sum(list))}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {briefsMissing > 0 && (
              <p className="mt-4 rounded bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {briefsMissing} held meeting{briefsMissing === 1 ? "" : "s"} they organised without a submitted brief.
              </p>
            )}
          </section>
          <section className="card p-4">
            <h3 className="mb-3 font-semibold text-navy">Overdue and due follow-ups</h3>
            {followUps.length + overdue.length === 0 ? (
              <p className="text-sm text-slate-500">Nothing overdue.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {[...new Map([...overdue, ...followUps].map((t) => [t.id, t])).values()].slice(0, 8).map((t) => (
                  <li key={t.id} className="py-1.5">
                    <Link href={`/tasks/${t.id}`} className="link">
                      {t.title}
                    </Link>
                    <div className="text-xs text-slate-500">
                      {t.client ? `${t.client} · ` : ""}due {fmtPlainDate(t.dueDate)} {t.overdue && <span className="font-semibold text-red-700">overdue</span>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card p-4">
            <h3 className="mb-3 font-semibold text-navy">Latest log entries</h3>
            {log.length === 0 ? (
              <p className="text-sm text-slate-500">Nothing logged in the period.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {log.slice(0, 6).map((r) => (
                  <li key={r.id} className="py-1.5">
                    <div className="text-xs text-slate-500">
                      {fmtPlainDate(r.logDate)} · {ACTIVITY_LABEL[r.type]}
                      {r.client ? ` · ${r.client}` : ""}
                    </div>
                    <p className="line-clamp-2">{r.description}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {tab === "clients" && (
        <Table empty="No clients owned or added." head={["Client", "Unit", "Type", "BD stage", "Status", "Open bids", "Last meeting held"]}>
          {clients.map((c) => (
            <tr key={c.id}>
              <td>
                <Link href={`/clients/${c.id}`} className="link">
                  {c.name}
                </Link>
                <div className="text-xs text-slate-500">
                  {c.code} · {c.country}
                  {!c.owned && " · added by them, no account owner"}
                </div>
              </td>
              <td>{c.unit}</td>
              <td>{labelize(c.type)}</td>
              <td>{c.bdStage ? BD_STAGE_LABELS[c.bdStage] : "—"}</td>
              <td>
                <Badge tone={statusTone(c.status)}>{labelize(c.status)}</Badge>
              </td>
              <td className="text-right">{c.openBids || "—"}</td>
              <td className="whitespace-nowrap">{c.lastMeeting ? fmtDate(c.lastMeeting) : "—"}</td>
            </tr>
          ))}
        </Table>
      )}

      {tab === "bids" && (
        <Table empty="No bids you can see." head={["Bid", "Client", "Unit", "Their part", "Stage", "Value", "Closing"]}>
          {bids.map((b) => (
            <tr key={b.id}>
              <td>
                <Link href={`/bids/${b.id}`} className="link">
                  {b.title}
                </Link>
              </td>
              <td>{b.client}</td>
              <td>{b.unit}</td>
              <td>
                {b.role === "OWNER" ? "Owner" : b.role === "TEAM" ? "Bid team" : "Found the lead"}
                {b.handedOver && <div className="text-xs text-slate-500">Handed over</div>}
              </td>
              <td>
                <Badge tone={BID_STAGE_TONE[b.stage]}>{BID_STAGE_LABEL[b.stage]}</Badge>
              </td>
              <td className="whitespace-nowrap text-right">{usd(b.value)}</td>
              <td className="whitespace-nowrap">{fmtPlainDate(b.closingDate)}</td>
            </tr>
          ))}
        </Table>
      )}

      {tab === "meetings" && (
        <Table empty="No meetings in the period." head={["When", "Meeting", "Client", "Type", "Their part", "Status", "Brief"]}>
          {meetings.map((m) => (
            <tr key={m.id}>
              <td className="whitespace-nowrap">{m.startAt ? `${fmtDay(m.startAt)} ${fmtTime(m.startAt)}` : <span className="text-slate-400">Not scheduled</span>}</td>
              <td>
                <Link href={`/meetings/${m.id}`} className="link">
                  {m.title}
                </Link>
              </td>
              <td>{m.client ?? "—"}</td>
              <td>{TYPE_LABEL[m.type]}</td>
              <td>{m.organiser ? "Organiser" : "Attendee"}</td>
              <td>
                <Badge tone={STATUS_TONE[m.status]}>{STATUS_LABEL[m.status]}</Badge>
              </td>
              <td>{m.briefStatus ? labelize(m.briefStatus) : m.status === "COMPLETED" ? <span className="text-amber-700">None</span> : "—"}</td>
            </tr>
          ))}
        </Table>
      )}

      {tab === "followups" && (
        <Table empty="No open follow-ups." head={["Follow-up", "Client", "From", "Due", "Status"]}>
          {followUps.map((t) => (
            <TaskRow key={t.id} t={t} cols="followups" />
          ))}
        </Table>
      )}

      {tab === "tasks" && (
        <Table empty="No open tasks, and nothing completed in the period." head={["Task", "Client", "Category", "Due", "Status"]}>
          {tasks.map((t) => (
            <TaskRow key={t.id} t={t} cols="tasks" />
          ))}
        </Table>
      )}

      {tab === "log" && (
        <Table empty="Nothing logged in the period." head={["Date", "Type", "Entry", "Linked to", "Time"]}>
          {log.map((r) => (
            <tr key={r.id}>
              <td className="whitespace-nowrap">{fmtPlainDate(r.logDate)}</td>
              <td>
                {ACTIVITY_LABEL[r.type]}
                {r.system && <div className="text-xs text-slate-500">System</div>}
              </td>
              <td className="whitespace-pre-wrap">{r.description}</td>
              <td className="text-xs">
                {r.client && (
                  <Link href={`/clients/${r.clientId}`} className="link block">
                    {r.client}
                  </Link>
                )}
                {r.meeting && (
                  <Link href={`/meetings/${r.meetingId}`} className="link block">
                    {r.meeting}
                  </Link>
                )}
                {r.task && (
                  <Link href={`/tasks/${r.taskId}`} className="link block">
                    {r.task}
                  </Link>
                )}
              </td>
              <td className="whitespace-nowrap">{fmtMinutes(r.minutes)}</td>
            </tr>
          ))}
        </Table>
      )}

      {tab === "activity" && names && (
        <Table empty="No recorded actions in the period." head={["When", "Action", "Record"]}>
          {audit.map((a) => {
            const name = a.entityId ? names.name(a.entity, a.entityId) : null;
            const link = name && a.entityId ? RECORD_HREF[a.entity]?.(a.entityId) : undefined;
            return (
              <tr key={a.id}>
                <td className="whitespace-nowrap">{fmtDateTime(a.createdAt)}</td>
                <td className="font-mono text-xs">{a.action}</td>
                <td>
                  {labelize(a.entity)}
                  {name && ": "}
                  {name && (link ? (
                    <Link href={link} className="link">
                      {name}
                    </Link>
                  ) : (
                    name
                  ))}
                </td>
              </tr>
            );
          })}
        </Table>
      )}
    </>
  );
}

type PTask = Awaited<ReturnType<typeof personTasks>>[number];

function TaskRow({ t, cols }: { t: PTask; cols: "tasks" | "followups" }) {
  return (
    <tr>
      <td>
        <Link href={`/tasks/${t.id}`} className="link">
          {t.title}
        </Link>
      </td>
      <td>{t.client ?? "—"}</td>
      <td>
        {cols === "tasks" ? (
          CATEGORY_LABEL[t.category]
        ) : t.meetingId ? (
          <Link href={`/meetings/${t.meetingId}`} className="link">
            Meeting
          </Link>
        ) : (
          CATEGORY_LABEL[t.category]
        )}
      </td>
      <td className="whitespace-nowrap">
        {fmtPlainDate(t.dueDate)}
        {t.overdue && <div className="text-xs font-semibold text-red-700">Overdue</div>}
      </td>
      <td>
        <Badge tone={TASK_STATUS_TONE[t.status]}>{TASK_STATUS_LABEL[t.status]}</Badge>
        {t.status !== "COMPLETED" && t.percent > 0 && <span className="ml-1 text-xs text-slate-500">{t.percent}%</span>}
        {t.status === "COMPLETED" && t.completedAt && <div className="text-xs text-slate-500">{fmtDate(t.completedAt)}</div>}
      </td>
    </tr>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="text-slate-800">{children}</dd>
    </div>
  );
}

function Table({ head, empty, children }: { head: string[]; empty: string; children: React.ReactNode[] }) {
  return (
    <div className="card overflow-x-auto">
      {children.length === 0 ? (
        <Empty>{empty}</Empty>
      ) : (
        <table className="table">
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">{children}</tbody>
        </table>
      )}
    </div>
  );
}

const sum = (list: { value: number | null }[]) => list.reduce((a, b) => a + (b.value ?? 0), 0);

/** A timestamp within the period's Riyadh days. */
const riyadhDay = (d: Date) => new Date(d.getTime() + 3 * 3600_000).toISOString().slice(0, 10);
function inPeriod(d: Date, p: { from: string; to: string }) {
  const day = riyadhDay(d);
  return day >= p.from && day <= p.to;
}

/** One person's activity score for a period, with the previous period for the trend. */
async function scoreFor(me: Parameters<typeof peopleReport>[0], id: number, p: Period, trend = true) {
  const prev = previousPeriod(p);
  const [now, before] = await Promise.all([peopleReport(me, { id }, p), trend ? peopleReport(me, { id }, prev) : []]);
  return withInsights(now, before, p, prev)[0];
}

/** One calendar month of the period (cut to the period's own ends). */
function clip(p: Period, ym: string): Period {
  const first = `${ym}-01`;
  const end = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return { key: ym, label: monthLabel(ym), from: first < p.from ? p.from : first, to: end > p.to ? p.to : end };
}

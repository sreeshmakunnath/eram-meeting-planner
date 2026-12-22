// People profiles: one person's clients, bids, meetings, follow-ups, tasks and daily log, for the people who may
// assess them. Super Admins: everyone. Admins: the people of their business units. Managers: their reportees at
// any depth. Everyone: themselves. Every figure is also limited to what the viewer could open anyway (the usual
// client, bid, meeting, task and log rules), so a profile never shows a bid or client the viewer can't see.
import { and, asc, desc, eq, gte, inArray, isNotNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { bidVisibleTo, clientVisibleTo, reportBidsVisibleTo, teamOf, userInMyBus } from "./access";
import { isAdmin, isSuperAdmin, type SessionUser } from "./auth";
import { ACTIVE_BID_STAGES, OPEN_BID_STAGES } from "./bids";
import { listLogs, logVisibleTo } from "./daily-log";
import { involves, riyadh, todayRiyadh, visibleTo } from "./meetings";
import { OPEN_STATUSES, taskVisibleTo } from "./tasks";

const u = schema.users;

/** People this viewer may assess (users id column): themselves, their reportees, and for Admins their units' people. */
export function peopleVisibleTo(me: SessionUser): SQL | undefined {
  if (isSuperAdmin(me)) return undefined;
  return or(
    eq(u.id, me.id),
    sql`${u.id} in ${teamOf(me.id)}`,
    // An Admin assesses the people of their units, but not Super Admins
    isAdmin(me) && me.buIds.length ? and(userInMyBus(me, u.id), ne(u.role, "SUPER_ADMIN")) : undefined,
  );
}

export async function canAssessUser(me: SessionUser, userId: number) {
  const [row] = await db.select({ id: u.id }).from(u).where(and(eq(u.id, userId), peopleVisibleTo(me)));
  return !!row;
}

// ---------- period ----------
/** A reporting period: whole Riyadh days, from and to inclusive. `key` is the picker's choice. */
export type Period = { from: string; to: string; key: string; label: string };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const monthEnd = (ym: string) => addDays(`${addMonths(ym, 1)}-01`, -1);
const addMonths = (ym: string, n: number) => {
  const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};
export const monthLabel = (ym: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${ym}-01T00:00:00Z`));

export const PERIOD_PRESETS = [
  ["month", "This month"],
  ["lastmonth", "Last month"],
  ["quarter", "This quarter"],
  ["lastquarter", "Last quarter"],
  ["year", "This year"],
  ["lastyear", "Last year"],
  ["30d", "Last 30 days"],
  ["90d", "Last 90 days"],
  ["12m", "Last 12 months"],
] as const;

/** The last 24 months (newest first), for picking one month. */
export function recentMonths(n = 24) {
  const now = todayRiyadh().slice(0, 7);
  return Array.from({ length: n }, (_, i) => addMonths(now, -i)).map((ym) => ({ key: ym, label: monthLabel(ym) }));
}

/** The period from the page's search params (`period`, or `from`/`to` for a custom range); this month by default. */
export function periodOf(f: { period?: string; from?: string; to?: string }): Period {
  const today = todayRiyadh();
  const ym = today.slice(0, 7);
  const y = Number(today.slice(0, 4));
  const q = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1; // first month of this quarter
  const qStart = `${y}-${String(q).padStart(2, "0")}`;
  const key = f.period ?? (f.from || f.to ? "custom" : "month");
  const preset = (k: string, from: string, to: string): Period => ({ key: k, from, to, label: PERIOD_PRESETS.find((x) => x[0] === k)?.[1] ?? k });
  switch (key) {
    case "lastmonth":
      return preset(key, `${addMonths(ym, -1)}-01`, monthEnd(addMonths(ym, -1)));
    case "quarter":
      return preset(key, `${qStart}-01`, today);
    case "lastquarter":
      return preset(key, `${addMonths(qStart, -3)}-01`, monthEnd(addMonths(qStart, -1)));
    case "year":
      return preset(key, `${y}-01-01`, today);
    case "lastyear":
      return preset(key, `${y - 1}-01-01`, `${y - 1}-12-31`);
    case "30d":
      return preset(key, addDays(today, -29), today);
    case "90d":
      return preset(key, addDays(today, -89), today);
    case "12m":
      return preset(key, `${addMonths(ym, -11)}-01`, today);
    case "custom": {
      const to = f.to && DAY.test(f.to) ? f.to : today;
      const from = f.from && DAY.test(f.from) && f.from <= to ? f.from : addDays(to, -29);
      return { key, from, to, label: "Custom" };
    }
  }
  if (MONTH.test(key)) return { key, from: `${key}-01`, to: monthEnd(key), label: monthLabel(key) };
  return preset("month", `${ym}-01`, today);
}

/** The period of the same length just before this one, for trends. */
export function previousPeriod(p: Period): Period {
  const days = Math.round((Date.parse(`${p.to}T00:00:00Z`) - Date.parse(`${p.from}T00:00:00Z`)) / 86400_000) + 1;
  const to = addDays(p.from, -1);
  return { key: "custom", from: addDays(to, -(days - 1)), to, label: "Previous period" };
}

/** Search params that keep the period on links. */
export const periodParams = (p: Period): Record<string, string> => (p.key === "custom" ? { period: "custom", from: p.from, to: p.to } : { period: p.key });

/** The calendar months the period touches (oldest first), for month-by-month figures. */
export function monthsOf(p: Period) {
  const out: string[] = [];
  for (let m = p.from.slice(0, 7); m <= p.to.slice(0, 7) && out.length < 36; m = addMonths(m, 1)) out.push(m);
  return out;
}

const startOf = (p: Period) => riyadh(p.from, "00:00");
const endOf = (p: Period) => new Date(riyadh(p.to, "00:00").getTime() + 86400_000);

// ---------- the people list (collective report) ----------
/** An open bid not updated for this many days counts as stale. */
export const STALE_BID_DAYS = 30;
/** Audit actions that aren't the person working (sign-in attempts, lockouts). */
const NOT_ACTIONS = ["LOGIN", "LOGIN_FAILED", "ACCOUNT_LOCKED", "APPROVE_PASSWORD_FAILED"];
const num = (v: unknown) => Number(v ?? 0);
const byUser = (rows: Record<string, unknown>[], key = "n") => new Map(rows.map((r) => [Number(r.user_id), num(r[key])]));

/** People the viewer may assess, with their figures (each limited to what the viewer can see). */
export async function peopleReport(me: SessionUser, f: { q?: string; bu?: string; status?: string; id?: number }, p: Period) {
  const where = [peopleVisibleTo(me)];
  if (f.id) where.push(eq(u.id, f.id));
  if (f.q) where.push(or(sql`${u.fullName} ilike ${`%${f.q}%`}`, sql`${u.designation} ilike ${`%${f.q}%`}`, sql`${u.email} ilike ${`%${f.q}%`}`));
  if (f.bu) where.push(sql`exists (select 1 from user_business_units ub where ub.user_id = ${u.id} and ub.business_unit_id = ${Number(f.bu)})`);
  if (!f.id) where.push(eq(u.status, f.status === "INACTIVE" ? "INACTIVE" : "ACTIVE"));
  const people = await db
    .select({
      id: u.id,
      fullName: u.fullName,
      designation: u.designation,
      role: u.role,
      lastLoginAt: u.lastLoginAt,
      units: sql<string>`(select string_agg(b.name, ', ' order by b.name) from user_business_units ub join business_units b on b.id = ub.business_unit_id where ub.user_id = ${u.id})`.mapWith(String),
      managers: sql<string>`(select string_agg(m.full_name, ', ' order by m.full_name) from user_managers um join users m on m.id = um.manager_id where um.user_id = ${u.id})`.mapWith(String),
    })
    .from(u)
    .where(and(...where))
    .orderBy(asc(u.fullName));
  if (!people.length) return [];
  const ids = sql.join(
    people.map((x) => sql`${x.id}`),
    sql`, `,
  );
  const from = startOf(p);
  const to = endOf(p);
  const today = todayRiyadh();

  const [clients, bids, meetings, tasks, logs, usage, active] = await Promise.all([
    db.execute(sql`select ${schema.clients.accountOwnerId} as user_id, count(*)::int as n from ${schema.clients}
      where ${schema.clients.accountOwnerId} in (${ids}) and ${schema.clients.status} <> 'INACTIVE' and ${clientVisibleTo(me) ?? sql`true`}
      group by 1`),
    db.execute(sql`select ${schema.bids.ownerId} as user_id,
        count(*) filter (where ${inArray(schema.bids.stage, OPEN_BID_STAGES)})::int as open,
        coalesce(sum(${schema.bids.bidValue}) filter (where ${inArray(schema.bids.stage, OPEN_BID_STAGES)}), 0)::float as open_value,
        count(*) filter (where ${schema.bids.stage} = 'WON' and ${schema.bids.closedAt} >= ${from} and ${schema.bids.closedAt} < ${to})::int as won,
        coalesce(sum(${schema.bids.bidValue}) filter (where ${schema.bids.stage} = 'WON' and ${schema.bids.closedAt} >= ${from} and ${schema.bids.closedAt} < ${to}), 0)::float as won_value,
        count(*) filter (where ${inArray(schema.bids.stage, ACTIVE_BID_STAGES)} and ${schema.bids.updatedAt} < now() - interval '${sql.raw(String(STALE_BID_DAYS))} days')::int as stale
      from ${schema.bids} where ${schema.bids.ownerId} in (${ids}) and ${reportBidsVisibleTo(me)} group by 1`),
    db.execute(sql`select p.user_id, count(distinct ${schema.meetings.id})::int as n,
        count(distinct ${schema.meetings.id}) filter (where ${schema.meetings.status} = 'COMPLETED')::int as held
      from ${schema.meetings}
      join (select id as meeting_id, organiser_id as user_id from meetings union select meeting_id, user_id from meeting_attendees) p on p.meeting_id = ${schema.meetings.id}
      where p.user_id in (${ids}) and ${schema.meetings.status} <> 'CANCELLED' and ${schema.meetings.startAt} >= ${from} and ${schema.meetings.startAt} < ${to}
        and ${visibleTo(me) ?? sql`true`}
      group by 1`),
    db.execute(sql`select ta.user_id,
        count(*) filter (where ${inArray(schema.tasks.status, OPEN_STATUSES)})::int as open,
        count(*) filter (where ${inArray(schema.tasks.status, OPEN_STATUSES)} and ${schema.tasks.dueDate}::date < ${today}::date)::int as overdue,
        count(*) filter (where ${inArray(schema.tasks.status, OPEN_STATUSES)} and (${schema.tasks.fromMeetingFollowUp} or ${schema.tasks.category} = 'FOLLOW_UP'))::int as follow_ups,
        count(*) filter (where ${schema.tasks.status} = 'COMPLETED' and ${schema.tasks.completedAt} >= ${from} and ${schema.tasks.completedAt} < ${to})::int as done
      from ${schema.tasks} join task_assignees ta on ta.task_id = ${schema.tasks.id}
      where ta.user_id in (${ids}) and ${taskVisibleTo(me) ?? sql`true`} group by 1`),
    db.execute(sql`select ${schema.dailyLogs.userId} as user_id, count(*)::int as n, count(*) filter (where not ${schema.dailyLogs.system})::int as written,
        count(distinct ${schema.dailyLogs.logDate}) filter (where not ${schema.dailyLogs.system})::int as log_days,
        coalesce(sum(${schema.dailyLogs.minutes}), 0)::int as minutes
      from ${schema.dailyLogs}
      where ${schema.dailyLogs.userId} in (${ids}) and ${schema.dailyLogs.logDate} >= ${p.from} and ${schema.dailyLogs.logDate} <= ${p.to}
        and ${logVisibleTo(me) ?? sql`true`}
      group by 1`),
    // Usage: the person's own actions in the app (audit trail). Only counts are shown, so no record filter applies.
    db.execute(sql`select user_id,
        count(*) filter (where action = 'LOGIN')::int as sign_ins,
        count(*) filter (where action not in (${sql.join(NOT_ACTIONS.map((a) => sql`${a}`), sql`, `)}))::int as actions,
        count(*) filter (where entity in ('bid', 'client') and action not in (${sql.join(NOT_ACTIONS.map((a) => sql`${a}`), sql`, `)}))::int as business
      from audit_logs where user_id in (${ids}) and created_at >= ${from} and created_at < ${to} group by 1`),
    // Active days: Riyadh dates with any action in the app or a written daily log
    db.execute(sql`select user_id, count(distinct d)::int as n from (
        select user_id, (created_at at time zone 'Asia/Riyadh')::date as d from audit_logs
          where user_id in (${ids}) and created_at >= ${from} and created_at < ${to} and action not in ('LOGIN_FAILED', 'ACCOUNT_LOCKED')
        union all
        select user_id, log_date as d from daily_logs
          where user_id in (${ids}) and not system and log_date >= ${p.from} and log_date <= ${p.to}
      ) x group by 1`),
  ]);
  const c = byUser(clients.rows);
  const bidRows = new Map(bids.rows.map((r) => [Number(r.user_id), r]));
  const meet = new Map(meetings.rows.map((r) => [Number(r.user_id), r]));
  const task = new Map(tasks.rows.map((r) => [Number(r.user_id), r]));
  const log = new Map(logs.rows.map((r) => [Number(r.user_id), r]));
  const use = new Map(usage.rows.map((r) => [Number(r.user_id), r]));
  const act = byUser(active.rows);
  return people.map((x) => {
    const b = bidRows.get(x.id);
    const m = meet.get(x.id);
    const t = task.get(x.id);
    const l = log.get(x.id);
    const us = use.get(x.id);
    return {
      ...x,
      clients: c.get(x.id) ?? 0,
      openBids: num(b?.open),
      openBidValue: num(b?.open_value),
      won: num(b?.won),
      wonValue: num(b?.won_value),
      meetings: num(m?.n),
      meetingsHeld: num(m?.held),
      openTasks: num(t?.open),
      overdue: num(t?.overdue),
      followUps: num(t?.follow_ups),
      tasksDone: num(t?.done),
      logEntries: num(l?.n),
      written: num(l?.written),
      minutes: num(l?.minutes),
      logDays: num(l?.log_days),
      staleBids: num(b?.stale),
      signIns: num(us?.sign_ins),
      actions: num(us?.actions),
      businessActions: num(us?.business),
      activeDays: act.get(x.id) ?? 0,
    };
  });
}
export type PersonRow = Awaited<ReturnType<typeof peopleReport>>[number];

// ---------- one person's profile ----------
export async function personDetails(userId: number) {
  const [person] = await db
    .select({
      id: u.id,
      fullName: u.fullName,
      email: u.email,
      username: u.username,
      employeeId: u.employeeId,
      designation: u.designation,
      mobile: u.mobile,
      role: u.role,
      status: u.status,
      lastLoginAt: u.lastLoginAt,
      createdAt: u.createdAt,
      branch: schema.branches.name,
      primaryUnitId: u.businessUnitId,
    })
    .from(u)
    .innerJoin(schema.branches, eq(u.branchId, schema.branches.id))
    .where(eq(u.id, userId));
  if (!person) return null;
  const mgr = schema.userManagers;
  const [units, managers, reportees, groups] = await Promise.all([
    db
      .select({ id: schema.businessUnits.id, name: schema.businessUnits.name, active: schema.businessUnits.active })
      .from(schema.userBusinessUnits)
      .innerJoin(schema.businessUnits, eq(schema.userBusinessUnits.businessUnitId, schema.businessUnits.id))
      .where(eq(schema.userBusinessUnits.userId, userId))
      .orderBy(asc(schema.businessUnits.name)),
    db.select({ id: u.id, fullName: u.fullName }).from(mgr).innerJoin(u, eq(mgr.managerId, u.id)).where(eq(mgr.userId, userId)).orderBy(asc(u.fullName)),
    db.select({ id: u.id, fullName: u.fullName, status: u.status }).from(mgr).innerJoin(u, eq(mgr.userId, u.id)).where(eq(mgr.managerId, userId)).orderBy(asc(u.fullName)),
    db
      .select({ id: schema.groups.id, name: schema.groups.name })
      .from(schema.groupMembers)
      .innerJoin(schema.groups, eq(schema.groupMembers.groupId, schema.groups.id))
      .where(eq(schema.groupMembers.userId, userId))
      .orderBy(asc(schema.groups.name)),
  ]);
  return { ...person, units, managers, reportees, groups };
}

/** Clients the person owns as account owner, or added (and nobody owns yet). */
export function personClients(me: SessionUser, userId: number) {
  const c = schema.clients;
  return db
    .select({
      id: c.id,
      name: c.name,
      code: c.clientCode,
      type: c.type,
      status: c.status,
      bdStage: c.bdStage,
      country: c.country,
      unit: schema.businessUnits.name,
      owned: sql<boolean>`${c.accountOwnerId} = ${userId}`,
      // Only bids the viewer may see (confidential ones stay out for everyone else)
      openBids: sql<number>`(select count(*) from ${schema.bids} where ${schema.bids.clientId} = ${c.id} and ${inArray(schema.bids.stage, OPEN_BID_STAGES)} and ${reportBidsVisibleTo(me)})`.mapWith(Number),
      lastMeeting: sql<string | null>`(select max(m.start_at) from meetings m where m.client_id = ${c.id} and m.status = 'COMPLETED')`,
      createdAt: c.createdAt,
    })
    .from(c)
    .innerJoin(schema.businessUnits, eq(c.businessUnitId, schema.businessUnits.id))
    .where(and(or(eq(c.accountOwnerId, userId), and(eq(c.createdById, userId), sql`${c.accountOwnerId} is null`)), clientVisibleTo(me)))
    .orderBy(asc(c.name));
}

/** Bids the person owns, works on (bid team) or originated (BD credit), as far as the viewer may see them. */
export function personBids(me: SessionUser, userId: number) {
  const b = schema.bids;
  const onTeam = sql`exists (select 1 from bid_team bt where bt.bid_id = ${b.id} and bt.user_id = ${userId})`;
  return db
    .select({
      id: b.id,
      title: b.title,
      client: schema.clients.name,
      unit: schema.businessUnits.name,
      stage: b.stage,
      band: b.probabilityBand,
      value: b.bidValue,
      closingDate: b.closingDate,
      closedAt: b.closedAt,
      issueDate: b.issueDate,
      role: sql<"OWNER" | "TEAM" | "ORIGINATOR">`case when ${b.ownerId} = ${userId} then 'OWNER' when ${onTeam} then 'TEAM' else 'ORIGINATOR' end`,
      handedOver: sql<boolean>`${b.originatedById} = ${userId} and ${b.originBuId} is distinct from ${b.businessUnitId}`,
    })
    .from(b)
    .innerJoin(schema.clients, eq(b.clientId, schema.clients.id))
    .innerJoin(schema.businessUnits, eq(b.businessUnitId, schema.businessUnits.id))
    // A profile is a report: confidential bids only on the person's own profile
    .where(and(or(eq(b.ownerId, userId), onTeam, eq(b.originatedById, userId)), me.id === userId ? bidVisibleTo(me) : reportBidsVisibleTo(me)))
    .orderBy(sql`case when ${inArray(b.stage, OPEN_BID_STAGES)} then 0 else 1 end`, asc(b.closingDate));
}

/** Meetings the person was involved in during the period, plus everything still to be scheduled. */
export function personMeetings(me: SessionUser, userId: number, p: Period) {
  const m = schema.meetings;
  return db
    .select({
      id: m.id,
      title: m.title,
      client: schema.clients.name,
      clientId: m.clientId,
      type: m.type,
      status: m.status,
      startAt: m.startAt,
      followUpDate: m.followUpDate,
      nextAction: m.nextAction,
      organiser: sql<boolean>`${m.organiserId} = ${userId}`,
      briefStatus: sql<string | null>`(select b.status from meeting_briefs b where b.meeting_id = ${m.id})`,
    })
    .from(m)
    .leftJoin(schema.clients, eq(m.clientId, schema.clients.id))
    .where(
      and(
        involves(userId),
        visibleTo(me),
        or(and(gte(m.startAt, startOf(p)), lt(m.startAt, endOf(p))), inArray(m.status, ["TO_BE_SCHEDULED", "POSTPONED"])),
      ),
    )
    .orderBy(sql`${m.startAt} desc nulls first`)
    .limit(500);
}

/** Tasks assigned to the person: everything open, plus what they completed in the period. */
export function personTasks(me: SessionUser, userId: number, p: Period) {
  const t = schema.tasks;
  const today = todayRiyadh();
  return db
    .select({
      id: t.id,
      title: t.title,
      category: t.category,
      status: t.status,
      priority: t.priority,
      percent: t.percent,
      dueDate: t.dueDate,
      completedAt: t.completedAt,
      client: schema.clients.name,
      clientId: t.clientId,
      meetingId: t.meetingId,
      followUp: sql<boolean>`(${t.fromMeetingFollowUp} or ${t.category} = 'FOLLOW_UP')`,
      overdue: sql<boolean>`(${t.dueDate}::date < ${today}::date and ${inArray(t.status, OPEN_STATUSES)})`,
    })
    .from(t)
    .leftJoin(schema.clients, eq(t.clientId, schema.clients.id))
    .where(
      and(
        sql`exists (select 1 from task_assignees ta where ta.task_id = ${t.id} and ta.user_id = ${userId})`,
        taskVisibleTo(me),
        or(inArray(t.status, OPEN_STATUSES), and(eq(t.status, "COMPLETED"), isNotNull(t.completedAt), gte(t.completedAt, startOf(p)), lt(t.completedAt, endOf(p)))),
      ),
    )
    .orderBy(sql`${t.dueDate} asc nulls last`, asc(t.id))
    .limit(500);
}

/** The person's daily log in the period, as far as the viewer may see it. */
export const personLog = (me: SessionUser, userId: number, p: Period) =>
  listLogs(and(logVisibleTo(me), eq(schema.dailyLogs.userId, userId), gte(schema.dailyLogs.logDate, p.from), lte(schema.dailyLogs.logDate, p.to)), 500);

/** Their recent actions in the audit trail (clients, bids, approvals…), Super Admins only. */
export function personAudit(userId: number, p: Period) {
  const a = schema.auditLogs;
  return db
    .select({ id: a.id, action: a.action, entity: a.entity, entityId: a.entityId, createdAt: a.createdAt })
    .from(a)
    .where(and(eq(a.userId, userId), gte(a.createdAt, startOf(p)), lt(a.createdAt, endOf(p))))
    .orderBy(desc(a.createdAt))
    .limit(200);
}

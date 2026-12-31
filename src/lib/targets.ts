// Targets & revenue. The Super Admin sets a yearly target per group of business units and splits it between the
// units by share; a unit's monthly target is its annual target ÷ 12. Unit Admins enter one revenue figure per
// month. Targets are worked out here from the groups, never stored per unit, so changing a total or a share
// updates every figure. Years run January–December; amounts are USD.
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { isAdmin, isSuperAdmin, type SessionUser } from "@/lib/auth";
import { todayRiyadh } from "@/lib/meetings";

import { QUARTERS } from "@/lib/revenue-labels";

export { MONTHS, MONTH_NAMES, QUARTERS, UNIT_DOC_KIND_LABEL, type UnitDocKind } from "@/lib/revenue-labels";

/** The year and month (1–12) today, in Riyadh. */
export function thisMonth() {
  const [y, m] = todayRiyadh().split("-").map(Number);
  return { year: y, month: m };
}

/** Completed months of a year: they count towards year-to-date figures (12 for a past year, 0 for a future one). */
export function monthsDone(year: number) {
  const now = thisMonth();
  return year < now.year ? 12 : year > now.year ? 0 : now.month - 1;
}

/** The last month revenue can be entered for (the current month at most); 0 when the whole year is ahead. */
export function lastOpenMonth(year: number) {
  const now = thisMonth();
  return year < now.year ? 12 : year > now.year ? 0 : now.month;
}

/** Years offered in the pickers, oldest first: 2025 up to 2030 (or next year, once that is later). */
export function yearOptions() {
  const now = thisMonth().year;
  const out: number[] = [];
  for (let y = Math.min(2025, now); y <= Math.max(2030, now + 1); y++) out.push(y);
  return out;
}

export const pickYear = (raw: string | undefined) => {
  const y = Number(raw);
  return yearOptions().includes(y) ? y : thisMonth().year;
};

/** Enter revenue and upload documents for a unit: Super Admins for any unit, Admins for their own. */
export const canEnterRevenue = (me: SessionUser, buId: number) => isSuperAdmin(me) || (isAdmin(me) && me.buIds.includes(buId));

/** Units this person can open on the Revenue page: every active unit for a Super Admin, their own for an Admin. */
export async function revenueUnits(me: SessionUser) {
  const bu = schema.businessUnits;
  if (!isAdmin(me)) return [];
  return db
    .select({ id: bu.id, name: bu.name, code: bu.code })
    .from(bu)
    .where(isSuperAdmin(me) ? eq(bu.active, true) : and(eq(bu.active, true), inArray(bu.id, me.buIds.length ? me.buIds : [0])))
    .orderBy(asc(bu.name));
}

export type GroupUnit = { buId: number; name: string; code: string; active: boolean; sharePct: number; annual: number };
export type TargetGroup = { id: number; year: number; name: string; targetUsd: number; notes: string | null; units: GroupUnit[] };

/**
 * Splits a group total by shares, to the cent. Rounding leftovers go to the largest shares, so the units' targets
 * always add up to the group total exactly.
 */
export function splitTarget(total: number, shares: number[]) {
  const cents = Math.round(total * 100);
  const raw = shares.map((s) => (cents * s) / 100);
  const out = raw.map(Math.floor);
  let left = cents - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r), s: shares[i] })).sort((a, b) => b.frac - a.frac || b.s - a.s);
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) out[order[k].i]++;
  return out.map((c) => c / 100);
}

/** The year's target groups with their units and each unit's annual target. */
export async function targetGroups(year: number): Promise<TargetGroup[]> {
  const g = schema.targetGroups;
  const gu = schema.targetGroupUnits;
  const bu = schema.businessUnits;
  const groups = await db.select().from(g).where(eq(g.year, year)).orderBy(asc(g.name));
  if (!groups.length) return [];
  const units = await db
    .select({ groupId: gu.groupId, buId: gu.businessUnitId, sharePct: gu.sharePct, name: bu.name, code: bu.code, active: bu.active })
    .from(gu)
    .innerJoin(bu, eq(bu.id, gu.businessUnitId))
    .where(eq(gu.year, year))
    .orderBy(asc(bu.name));
  return groups.map((x) => {
    const mine = units.filter((u) => u.groupId === x.id).sort((a, b) => b.sharePct - a.sharePct || a.name.localeCompare(b.name));
    const split = splitTarget(x.targetUsd, mine.map((u) => u.sharePct));
    return {
      id: x.id,
      year: x.year,
      name: x.name,
      targetUsd: x.targetUsd,
      notes: x.notes,
      units: mine.map((u, i) => ({ buId: u.buId, name: u.name, code: u.code, active: u.active, sharePct: u.sharePct, annual: split[i] })),
    };
  });
}

export type UnitTarget = { groupId: number; groupName: string; sharePct: number; annual: number };

/** Each unit's target for the year, by unit id. Units without a target aren't in the map. */
export async function unitTargets(year: number) {
  const map = new Map<number, UnitTarget>();
  for (const grp of await targetGroups(year)) for (const u of grp.units) map.set(u.buId, { groupId: grp.id, groupName: grp.name, sharePct: u.sharePct, annual: u.annual });
  return map;
}

/** Revenue entered for these units in the year: unit id → 12 entries (null where nothing was entered). */
export async function revenueByUnit(buIds: number[], year: number) {
  const r = schema.unitRevenue;
  const map = new Map<number, (number | null)[]>(buIds.map((id) => [id, Array(12).fill(null)]));
  if (!buIds.length) return map;
  const rows = await db.select({ buId: r.businessUnitId, month: r.month, usd: r.revenueUsd }).from(r).where(and(eq(r.year, year), inArray(r.businessUnitId, buIds)));
  for (const x of rows) map.get(x.buId)![x.month - 1] = x.usd;
  return map;
}

/** A unit's year in figures: targets and revenue to date, and how much of the target was reached. */
export function unitYearFigures(annual: number, months: (number | null)[], done: number) {
  const monthly = annual / 12;
  const ytdTarget = monthly * done;
  const ytdRevenue = months.slice(0, done).reduce<number>((a, v) => a + (v ?? 0), 0);
  const fullRevenue = months.reduce<number>((a, v) => a + (v ?? 0), 0);
  const missing = months.slice(0, done).filter((v) => v == null).length;
  return {
    annual,
    monthly,
    ytdTarget,
    ytdRevenue,
    fullRevenue,
    gap: ytdRevenue - ytdTarget,
    pct: ytdTarget > 0 ? (ytdRevenue / ytdTarget) * 100 : null,
    /** Year-to-date average × 12. */
    projected: done > 0 ? (ytdRevenue / done) * 12 : null,
    missing,
  };
}

/**
 * The year by calendar quarter, from the monthly figures. A quarter's target is three monthly targets. While a
 * quarter is under way it is judged on its completed months only (`targetToDate`), like the year-to-date figures.
 */
export function quarterFigures(monthly: number, months: (number | null)[], done: number, open: number) {
  return QUARTERS.map(({ q, label, months: span }) => {
    const idx = [0, 1, 2].map((k) => (q - 1) * 3 + k);
    const doneIn = idx.filter((i) => i < done).length;
    const revenue = idx.reduce<number>((a, i) => a + (months[i] ?? 0), 0);
    const revenueToDate = idx.filter((i) => i < done).reduce<number>((a, i) => a + (months[i] ?? 0), 0);
    const targetToDate = monthly * doneIn;
    return {
      q,
      label,
      span,
      target: monthly * 3,
      revenue,
      doneIn,
      /** "done": all three months over; "current": under way; "ahead": not started. */
      state: (doneIn === 3 ? "done" : idx[0] < open ? "current" : "ahead") as "done" | "current" | "ahead",
      targetToDate,
      revenueToDate,
      gap: revenueToDate - targetToDate,
      pct: targetToDate > 0 ? (revenueToDate / targetToDate) * 100 : null,
      missing: idx.filter((i) => i < done && months[i] == null).length,
      entered: idx.some((i) => months[i] != null),
    };
  });
}
export type QuarterRow = ReturnType<typeof quarterFigures>[number];

export const pctText = (p: number | null | undefined) => (p == null ? "—" : `${p >= 100 ? Math.round(p) : p.toFixed(1)}%`);
/** Green from 100%, amber from 80%, red below. */
export const pctTone = (p: number | null | undefined) => (p == null ? "gray" : p >= 100 ? "green" : p >= 80 ? "amber" : "red") as "gray" | "green" | "amber" | "red";

export type UnitRow = { buId: number; name: string; sharePct: number; months: (number | null)[] } & ReturnType<typeof unitYearFigures>;
export type GroupRow = { id: number; name: string; units: UnitRow[]; months: number[]; missingLast: number } & ReturnType<typeof unitYearFigures>;

/**
 * Everything the analysis page and its Excel export show: each group with its units' figures, the totals, and
 * the revenue of units that have no target that year (kept apart, so it doesn't inflate anyone's achievement).
 */
export async function revenueAnalysis(year: number, groupId?: number | null, buId?: number | null) {
  const done = monthsDone(year);
  // One unit picked: its group with only that unit, the group's figures then being the unit's own (a unit is in one group a year).
  const groups = (await targetGroups(year))
    .filter((g) => !groupId || g.id === groupId)
    .map((g) => (buId ? { ...g, units: g.units.filter((u) => u.buId === buId), targetUsd: g.units.find((u) => u.buId === buId)?.annual ?? 0 } : g))
    .filter((g) => !buId || g.units.length > 0);
  const inGroups = groups.flatMap((g) => g.units.map((u) => u.buId));
  const revenue = await revenueByUnit(inGroups, year);
  const sumMonths = (rows: { months: (number | null)[] }[]) => Array.from({ length: 12 }, (_, i) => rows.reduce((a, r) => a + (r.months[i] ?? 0), 0));

  const rows: GroupRow[] = groups.map((g) => {
    const units: UnitRow[] = g.units.map((u) => {
      const months = revenue.get(u.buId)!;
      return { buId: u.buId, name: u.name, sharePct: u.sharePct, months, ...unitYearFigures(u.annual, months, done) };
    });
    const months = sumMonths(units);
    const figures = unitYearFigures(g.targetUsd, months, done);
    return { id: g.id, name: g.name, units, months, ...figures, missing: units.reduce((a, u) => a + u.missing, 0), missingLast: done ? units.filter((u) => u.months[done - 1] == null).length : 0 };
  });
  const months = sumMonths(rows);
  const total = { ...unitYearFigures(rows.reduce((a, g) => a + g.annual, 0), months, done), months };

  // Revenue entered by active units that have no target this year (only when looking at all groups).
  let untargeted: { buId: number; name: string; revenue: number }[] = [];
  if (!groupId) {
    const r = schema.unitRevenue;
    const bu = schema.businessUnits;
    const all = await db.select({ buId: r.businessUnitId, name: bu.name, usd: r.revenueUsd }).from(r).innerJoin(bu, eq(bu.id, r.businessUnitId)).where(eq(r.year, year));
    const map = new Map<number, { buId: number; name: string; revenue: number }>();
    for (const x of all) {
      if (inGroups.includes(x.buId) || (buId && x.buId !== buId)) continue;
      const e = map.get(x.buId) ?? { buId: x.buId, name: x.name, revenue: 0 };
      e.revenue += x.usd;
      map.set(x.buId, e);
    }
    untargeted = [...map.values()].sort((a, b) => b.revenue - a.revenue);
  }
  return { year, done, groups: rows, total, untargeted };
}

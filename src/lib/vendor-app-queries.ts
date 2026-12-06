// Lists and reports of vendor applications, shared by the page and the Excel export. Always scoped with
// vendorAppScope, so nobody gets rows they can't see however the filters are set.
import { and, desc, eq, exists, gte, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import type { SessionUser } from "./auth";
import { vendorAppScope } from "./vendor-app-access";
import { possibleDuplicateSql } from "./vendor-app-duplicates";
import type { VendorAppStatus } from "./vendor-app-labels";

const a = schema.vendorApplications;

export const VA_TABS = [
  { key: "new", label: "New", statuses: ["SUBMITTED"] },
  { key: "review", label: "Under review", statuses: ["UNDER_REVIEW"] },
  { key: "info", label: "Info requested", statuses: ["INFO_REQUESTED"] },
  { key: "approved", label: "Approved", statuses: ["APPROVED"] },
  { key: "rejected", label: "Rejected", statuses: ["REJECTED"] },
  { key: "all", label: "All", statuses: ["SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED", "APPROVED", "REJECTED"] },
] as const satisfies readonly { key: string; label: string; statuses: VendorAppStatus[] }[];
export type VaTab = (typeof VA_TABS)[number]["key"];

export type VaFilters = { tab?: string; bu?: string; country?: string; category?: string; assignee?: string; q?: string; period?: string };
export const VA_FILTER_KEYS = ["bu", "country", "category", "assignee", "q", "period"];

/** Start date for a reporting period (submitted on or after). */
export function periodStart(period: string | undefined) {
  const now = new Date();
  if (period === "30d") return new Date(now.getTime() - 30 * 86400_000);
  if (period === "quarter") return new Date(now.getTime() - 91 * 86400_000);
  if (period === "ytd") return new Date(now.getFullYear(), 0, 1);
  return null;
}

const appCat = alias(schema.vendorAppCategories, "f_app_cat");

/** WHERE for the filters (not the tab). */
export function vaFilterWhere(me: SessionUser, f: VaFilters): SQL {
  const conds: SQL[] = [vendorAppScope(me)];
  const bu = Number(f.bu);
  if (Number.isInteger(bu) && bu > 0) conds.push(eq(a.businessUnitId, bu));
  if (f.country && /^[A-Z]{2}$/.test(f.country)) conds.push(eq(a.country, f.country));
  const cat = Number(f.category);
  if (Number.isInteger(cat) && cat > 0)
    conds.push(exists(db.select({ one: sql`1` }).from(appCat).where(and(eq(appCat.applicationId, a.id), eq(appCat.categoryId, cat)))));
  if (f.assignee === "none") conds.push(sql`${a.assignedToId} is null`);
  else if (f.assignee === "me") conds.push(eq(a.assignedToId, me.id));
  else if (Number(f.assignee) > 0) conds.push(eq(a.assignedToId, Number(f.assignee)));
  if (f.q?.trim()) {
    const q = `%${f.q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    conds.push(or(ilike(a.legalName, q), ilike(a.reference, q), ilike(a.registrationNumber, q), ilike(a.primaryEmail, q), ilike(a.tradingName, q))!);
  }
  const from = periodStart(f.period);
  if (from) conds.push(gte(a.submittedAt, from));
  return and(...conds)!;
}

export const tabStatuses = (tab: string | undefined) => (VA_TABS.find((t) => t.key === tab) ?? VA_TABS[0]).statuses as readonly VendorAppStatus[];

const assignee = alias(schema.users, "assignee");

export async function listVendorApps(me: SessionUser, f: VaFilters, limit = 500) {
  return db
    .select({
      id: a.id,
      reference: a.reference,
      legalName: a.legalName,
      country: a.country,
      status: a.status,
      unit: schema.businessUnits.name,
      assignee: assignee.fullName,
      submittedAt: a.submittedAt,
      statusChangedAt: a.statusChangedAt,
      recommendation: a.recommendation,
      email: a.primaryEmail,
      registrationNumber: a.registrationNumber,
      decidedAt: a.decidedAt,
      possibleDuplicate: possibleDuplicateSql(),
      categories: sql<string>`(select string_agg(vc.name, ', ' order by vc.sort_order) from vendor_app_categories vac join vendor_categories vc on vc.id = vac.category_id where vac.application_id = ${a.id})`,
    })
    .from(a)
    .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, a.businessUnitId))
    .leftJoin(assignee, eq(assignee.id, a.assignedToId))
    .where(and(vaFilterWhere(me, f), inArray(a.status, [...tabStatuses(f.tab)])))
    .orderBy(desc(a.submittedAt))
    .limit(limit);
}

/** Counts per status (for the tabs and KPI tiles), with the filters applied. */
export async function vendorAppCounts(me: SessionUser, f: VaFilters) {
  const rows = await db.select({ status: a.status, n: sql<number>`count(*)::int` }).from(a).where(vaFilterWhere(me, f)).groupBy(a.status);
  const by = Object.fromEntries(rows.map((r) => [r.status, r.n])) as Partial<Record<VendorAppStatus, number>>;
  return { ...by, total: rows.reduce((s, r) => s + r.n, 0) };
}

/** Country × status table for the report tab. */
export async function vendorAppsByCountry(me: SessionUser, f: VaFilters) {
  return db
    .select({ country: a.country, status: a.status, n: sql<number>`count(*)::int` })
    .from(a)
    .where(vaFilterWhere(me, f))
    .groupBy(a.country, a.status);
}

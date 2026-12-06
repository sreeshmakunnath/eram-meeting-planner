// Who sees and does what with vendor applications.
// - Super Admins: everything.
// - Admins: applications of their business units (assign, evaluate, request info, decide, configure).
// - Anyone assigned: that application (evaluate, comment, recommend), while it's assigned to them.
// Drafts are never shown to staff.
import { and, asc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { isAdmin, isSuperAdmin, type SessionUser } from "./auth";

const a = schema.vendorApplications;
type AppRow = { businessUnitId: number; assignedToId: number | null; status: string };

/** SQL condition for the applications this person may see (drafts excluded). */
export function vendorAppScope(me: SessionUser): SQL {
  const notDraft = ne(a.status, "DRAFT");
  if (isSuperAdmin(me)) return notDraft;
  const mine = eq(a.assignedToId, me.id);
  if (isAdmin(me) && me.buIds.length) return and(notDraft, or(inArray(a.businessUnitId, me.buIds), mine))!;
  return and(notDraft, mine)!;
}

/** Admin of this unit (or Super Admin): assigns, requests information, approves, rejects, configures. */
export const canManageUnit = (me: SessionUser, buId: number) => isSuperAdmin(me) || (isAdmin(me) && me.buIds.includes(buId));

export const canSeeVendorApp = (me: SessionUser, app: AppRow) =>
  app.status !== "DRAFT" && (canManageUnit(me, app.businessUnitId) || app.assignedToId === me.id);

/** Section checks, document review, comments and the recommendation. */
export const canEvaluate = (me: SessionUser, app: AppRow) => canSeeVendorApp(me, app) && ["SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED"].includes(app.status);

export const canDecide = (me: SessionUser, app: AppRow) => canManageUnit(me, app.businessUnitId) && ["SUBMITTED", "UNDER_REVIEW"].includes(app.status);

/** Units whose configuration this person manages. */
export async function managedUnits(me: SessionUser) {
  const bu = schema.businessUnits;
  if (!isAdmin(me)) return [];
  return db
    .select({ id: bu.id, name: bu.name, code: bu.code })
    .from(bu)
    .where(isSuperAdmin(me) ? eq(bu.active, true) : and(eq(bu.active, true), inArray(bu.id, me.buIds.length ? me.buIds : [0])))
    .orderBy(asc(bu.name));
}

/** People an application can be assigned to: active users of its business unit. */
export async function assignableUsers(buId: number) {
  const u = schema.users;
  return db
    .select({ id: u.id, name: u.fullName, role: u.role })
    .from(u)
    .innerJoin(schema.userBusinessUnits, and(eq(schema.userBusinessUnits.userId, u.id), eq(schema.userBusinessUnits.businessUnitId, buId)))
    .where(eq(u.status, "ACTIVE"))
    .orderBy(asc(u.fullName));
}

/** Active Admins of the unit; if it has none, the active Super Admins. Used for the "new application" alert. */
export async function unitAdmins(buId: number) {
  const u = schema.users;
  const admins = await db
    .select({ id: u.id, email: u.email, name: u.fullName })
    .from(u)
    .innerJoin(schema.userBusinessUnits, and(eq(schema.userBusinessUnits.userId, u.id), eq(schema.userBusinessUnits.businessUnitId, buId)))
    .where(and(eq(u.status, "ACTIVE"), eq(u.role, "ADMIN")));
  if (admins.length) return admins;
  return db.select({ id: u.id, email: u.email, name: u.fullName }).from(u).where(and(eq(u.status, "ACTIVE"), eq(u.role, "SUPER_ADMIN")));
}

/** Sidebar count: new applications in my units (Admins) plus open ones assigned to me. */
export async function vendorAppTodo(me: SessionUser) {
  const open = inArray(a.status, ["SUBMITTED", "UNDER_REVIEW"]);
  const conds: SQL[] = [and(eq(a.assignedToId, me.id), open)!];
  if (isSuperAdmin(me)) conds.push(eq(a.status, "SUBMITTED"));
  else if (isAdmin(me) && me.buIds.length) conds.push(and(eq(a.status, "SUBMITTED"), inArray(a.businessUnitId, me.buIds))!);
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(a).where(or(...conds));
  return row?.n ?? 0;
}

/** Approved vendors: seen by everyone in the vendor's business unit (all for a Super Admin). */
export const vendorScope = (me: SessionUser): SQL | undefined =>
  isSuperAdmin(me) ? undefined : inArray(schema.vendors.businessUnitId, me.buIds.length ? me.buIds : [0]);
export const canSeeVendor = (me: SessionUser, v: { businessUnitId: number }) => isSuperAdmin(me) || me.buIds.includes(v.businessUnitId);

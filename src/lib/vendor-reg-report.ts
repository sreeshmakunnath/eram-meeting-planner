import { and, asc, eq, exists, ilike, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { clientVisibleTo, selectableBus, teamOf, teamIds } from "./access";
import { isAdmin, isSuperAdmin, type SessionUser } from "./auth";
import { todayRiyadh } from "./meetings";
import { stageOf, VENDOR_REG_OPEN, VENDOR_REG_STAGES, VENDOR_REG_STATUSES, type VendorRegStage, type VendorRegStatus } from "./vendor-reg";

/** The client vendor registrations report's filters, from the address bar (the page and its Excel export). */
export type VendorRegSearch = { scope?: string; status?: string; stage?: string; bu?: string; mine?: string; q?: string; assignee?: string };
export type VendorRegScope = "mine" | "team" | "all";

const accountOwner = alias(schema.users, "account_owner");
const creator = alias(schema.users, "reg_creator");

/**
 * The registrations the report shows: the scopes the person may pick (with me / my team / all in my units),
 * then the unit, text search, assignee, status and stage filters. `loaded` is before the assignee, status and
 * stage filters (the page counts from it); `shown` is after all of them.
 */
export async function vendorRegReport(me: SessionUser, sp: VendorRegSearch) {
  const admin = isAdmin(me);
  const vr = schema.vendorRegistrations;
  const [team, units] = await Promise.all([teamIds(me.id), selectableBus(me)]);

  const scopes: { key: VendorRegScope; label: string }[] = [
    { key: "mine", label: "With me" },
    ...(team.length ? [{ key: "team" as const, label: "My team" }] : []),
    ...(admin ? [{ key: "all" as const, label: isSuperAdmin(me) ? "All business units" : "All in my business units" }] : []),
  ];
  const asked = (sp.mine === "1" ? "mine" : sp.scope) as VendorRegScope | undefined;
  const scope: VendorRegScope = scopes.some((s) => s.key === asked) ? asked! : admin ? "all" : "mine";
  // "OPEN" = everything not completed
  const status = sp.status === "OPEN" || VENDOR_REG_STATUSES.includes(sp.status as VendorRegStatus) ? sp.status! : null;
  const stage = VENDOR_REG_STAGES.some((g) => g.key === sp.stage) ? (sp.stage as VendorRegStage) : null;
  const bu = units.find((u) => u.id === Number(sp.bu)) ?? null;
  // One person ("none" = unassigned). Applied after loading, so the per-person table still shows everyone.
  const assignee: number | "none" | null = scope === "mine" ? null : sp.assignee === "none" ? "none" : Number(sp.assignee) > 0 ? Number(sp.assignee) : null;

  const search = sp.q?.trim().slice(0, 100) || null;
  const where: (SQL | undefined)[] = [clientVisibleTo(me)];
  // Text search: the registration status in words, or the client
  if (search) {
    const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(vr.registrationStatus, like), ilike(schema.clients.name, like), ilike(schema.clients.clientCode, like)));
  }
  if (scope === "mine") where.push(eq(vr.assigneeId, me.id));
  if (scope === "team") where.push(sql`${vr.assigneeId} in ${teamOf(me.id)}`);
  if (bu)
    where.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(schema.clients)
          .where(and(eq(schema.clients.id, vr.clientId), eq(schema.clients.businessUnitId, bu.id))),
      ),
    );
  const loaded = await db
    .select({
      id: vr.id,
      clientId: vr.clientId,
      buId: schema.clients.businessUnitId,
      assigneeId: vr.assigneeId,
      client: schema.clients.name,
      title: vr.title,
      status: vr.status,
      registrationStatus: vr.registrationStatus,
      dueDate: vr.dueDate,
      updatedAt: vr.updatedAt,
      vendorCode: vr.vendorCode,
      assignee: schema.users.fullName,
      clientCode: schema.clients.clientCode,
      clientCountry: schema.clients.country,
      industry: schema.clients.industry,
      clientCity: schema.clients.city,
      unit: schema.businessUnits.name,
      accountOwner: accountOwner.fullName,
      createdBy: creator.fullName,
      portalUrl: vr.portalUrl,
      notes: vr.notes,
      completedAt: vr.completedAt,
      createdAt: vr.createdAt,
      documents: sql<number>`(select count(*) from vendor_reg_documents d where d.registration_id = ${vr.id})`.mapWith(Number),
    })
    .from(vr)
    .innerJoin(schema.clients, eq(vr.clientId, schema.clients.id))
    .leftJoin(schema.users, eq(vr.assigneeId, schema.users.id))
    .leftJoin(schema.businessUnits, eq(schema.clients.businessUnitId, schema.businessUnits.id))
    .leftJoin(accountOwner, eq(schema.clients.accountOwnerId, accountOwner.id))
    .leftJoin(creator, eq(vr.createdById, creator.id))
    .where(and(...where))
    .orderBy(sql`${vr.dueDate} asc nulls last`, asc(schema.clients.name));

  const rows = assignee == null ? loaded : loaded.filter((r) => (assignee === "none" ? r.assigneeId == null : r.assigneeId === assignee));
  const assigneeName = assignee === "none" ? "Unassigned" : assignee ? (loaded.find((r) => r.assigneeId === assignee)?.assignee ?? null) : null;

  const today = todayRiyadh();
  const overdue = (r: (typeof rows)[number]) => !!r.dueDate && r.status !== "COMPLETED" && r.dueDate < today;
  const isOpen = (s: VendorRegStatus) => VENDOR_REG_OPEN.includes(s);
  const shown = rows.filter((r) => (status === "OPEN" ? isOpen(r.status) : !status || r.status === status) && (!stage || stageOf(r.status) === stage));
  return { admin, scopes, scope, status, stage, bu, units, assignee, assigneeName, search, loaded, rows, shown, today, overdue, isOpen };
}

import { and, asc, eq, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientVisibleTo } from "./access";
import type { SessionUser } from "./auth";

export const activeBranches = () =>
  db.select().from(schema.branches).where(eq(schema.branches.active, true)).orderBy(asc(schema.branches.name));
export const activeBusinessUnits = () =>
  db.select().from(schema.businessUnits).where(eq(schema.businessUnits.active, true)).orderBy(asc(schema.businessUnits.name));
export const activeUsers = () =>
  db
    .select({
      id: schema.users.id,
      fullName: schema.users.fullName,
      email: schema.users.email,
      buIds: sql<number[]>`coalesce((select array_agg(ub.business_unit_id) from user_business_units ub where ub.user_id = ${schema.users.id}), '{}')`,
    })
    .from(schema.users)
    .where(eq(schema.users.status, "ACTIVE"))
    .orderBy(asc(schema.users.fullName));
/** Client dropdowns: active and pending clients the user can see (plus `includeId`, the record's current client). */
export const clientOptions = (me: SessionUser, includeId?: number | null) =>
  db
    .select({ id: schema.clients.id, name: schema.clients.name })
    .from(schema.clients)
    .where(and(ne(schema.clients.status, "INACTIVE"), includeId ? or(clientVisibleTo(me), eq(schema.clients.id, includeId)) : clientVisibleTo(me)))
    .orderBy(asc(schema.clients.name));
/** Territories already used on clients the person can see (one spelling each), for suggestions and filters. */
export async function territoryOptions(me: SessionUser) {
  const t = schema.clients.territory;
  const rows = await db
    .select({ name: sql<string>`min(trim(${t}))` })
    .from(schema.clients)
    .where(and(sql`coalesce(trim(${t}), '') <> ''`, clientVisibleTo(me)))
    .groupBy(sql`lower(trim(${t}))`)
    .orderBy(sql`lower(trim(${t}))`);
  return rows.map((r) => r.name);
}
/**
 * The upload (client_imports id) added or changed the client, or added or changed one of its vendor registrations
 * or contacts. Both arguments are SQL (columns or values).
 */
export const uploadTouchesClient = (importId: SQL | number, clientId: SQL | number) => sql`(
  exists (select 1 from clients c0 where c0.id = ${clientId} and c0.import_id = ${importId})
  or exists (select 1 from client_import_changes x where x.import_id = ${importId} and x.client_id = ${clientId})
  or exists (select 1 from vendor_registrations v where v.client_id = ${clientId} and v.import_id = ${importId})
  or exists (select 1 from client_contacts k where k.client_id = ${clientId} and k.import_id = ${importId})
  or exists (select 1 from import_changes x join vendor_registrations v on x.entity = 'vendor_reg' and v.id = x.record_id where x.import_id = ${importId} and v.client_id = ${clientId})
  or exists (select 1 from import_changes x join client_contacts k on x.entity = 'contact' and k.id = x.record_id where x.import_id = ${importId} and k.client_id = ${clientId}))`;

export const UPLOAD_KIND_LABEL: Record<string, string> = { CLIENTS: "Clients", VENDOR_REGS: "Vendor registrations", CONTACTS: "Contacts" };

/** Bulk uploads that touched a client the viewer can see, newest first (for the clients list's Upload filter). */
export async function importOptions(me: SessionUser) {
  const c = schema.clients;
  const i = schema.clientImports;
  const touched = uploadTouchesClient(sql`${i.id}`, sql`${c.id}`);
  return db
    .select({ id: i.id, kind: i.kind, fileName: i.fileName, createdAt: i.createdAt })
    .from(i)
    .where(sql`exists (select 1 from ${c} where ${touched} and ${clientVisibleTo(me) ?? sql`true`})`)
    .orderBy(sql`${i.id} desc`)
    .limit(50);
}
export const activeGroups = () =>
  db
    .select({ id: schema.groups.id, name: schema.groups.name })
    .from(schema.groups)
    .where(eq(schema.groups.status, "ACTIVE"))
    .orderBy(asc(schema.groups.name));

export const GROUP_TYPES = ["DEPARTMENT", "BRANCH", "PROJECT", "CLIENT_ACCOUNT", "OTHER"] as const;
export const CLIENT_TYPES = ["CLIENT", "PROSPECT", "PARTNER", "VENDOR"] as const;
export const CLIENT_STATUSES = ["ACTIVE", "INACTIVE", "PENDING_REVIEW"] as const;
export const BD_STAGES = ["NOT_STARTED", "INTRODUCTION", "QUALIFIED", "TENDERING", "AWARDED", "LOST_ON_HOLD"] as const;
export type BdStage = (typeof BD_STAGES)[number];
export const BD_STAGE_LABELS: Record<string, string> = {
  NOT_STARTED: "Not started",
  INTRODUCTION: "Phase 1 – Intro & PreQualification",
  QUALIFIED: "Phase 2 – Qualified pipeline",
  TENDERING: "Phase 3 – Tendering / RFQ",
  AWARDED: "Phase 4 – Awarded",
  LOST_ON_HOLD: "Lost / On hold",
  // The stages used before December 2026, still named in older history entries
  RESEARCH: "Research",
  MIR: "MIR",
  APPROACH: "Approach",
  FOLLOW_UP: "Follow-up",
  ACTIVE_CLIENT: "Active client",
};
/** What each BD stage means. */
export const BD_STAGE_HINTS: Record<BdStage, string> = {
  NOT_STARTED: "No contact made yet",
  INTRODUCTION: "Company introduced (intro email, call or capability presentation) and pre-qualification under way",
  QUALIFIED: "Interest confirmed: pre-qualified, vendor registration in progress or approved",
  TENDERING: "RFQ or tender received, bid being prepared or submitted",
  AWARDED: "PO or contract awarded to ERAM",
  LOST_ON_HOLD: "Bid lost or on hold",
};
/** A BD stage written in a spreadsheet: the full label, or just "Phase 2", "Tendering", "RFQ", "On hold"… */
const STAGE_WORDS: [RegExp, BdStage][] = [
  [/phase\s*1|intro|pre-?\s*qualif|\bpq\b/i, "INTRODUCTION"],
  [/phase\s*2|qualif|pipeline/i, "QUALIFIED"],
  [/phase\s*3|tender|rfq/i, "TENDERING"],
  [/phase\s*4|award/i, "AWARDED"],
  [/lost|hold/i, "LOST_ON_HOLD"],
  [/not\s*started|no\s*contact/i, "NOT_STARTED"],
];
export const parseBdStage = (s: string): BdStage | undefined =>
  BD_STAGES.find((v) => v.toLowerCase() === s.trim().toLowerCase()) ?? STAGE_WORDS.find(([re]) => re.test(s))?.[1];
export { INDUSTRIES } from "./industries";

/**
 * Clients a bid can be for: active or pending clients the person can see that are in at least one of their
 * business units (any unit for a Super Admin), each with its units. `includeId` keeps a bid's current client.
 */
export async function bidClientOptions(me: SessionUser, includeId?: number | null) {
  const c = schema.clients;
  const rows = await db
    .select({
      id: c.id,
      name: c.name,
      code: c.clientCode,
      buIds: sql<number[]>`array[${c.businessUnitId}]`,
    })
    .from(c)
    .where(and(ne(c.status, "INACTIVE"), includeId ? or(clientVisibleTo(me), eq(c.id, includeId)) : clientVisibleTo(me)))
    .orderBy(asc(c.name));
  const mine = (ids: number[]) => me.role === "SUPER_ADMIN" || ids.some((id) => me.buIds.includes(id));
  return rows.map((r) => ({ ...r, buIds: r.buIds.map(Number) })).filter((r) => r.buIds.length && (mine(r.buIds) || r.id === includeId));
}

/** Projects of these clients, for the bid form's project picker. */
export const projectOptions = (clientIds: number[]) =>
  clientIds.length
    ? db
        .select({ id: schema.clientProjects.id, clientId: schema.clientProjects.clientId, name: schema.clientProjects.name })
        .from(schema.clientProjects)
        .where(inArray(schema.clientProjects.clientId, clientIds))
        .orderBy(asc(schema.clientProjects.name))
    : Promise.resolve([]);

/** Vendors that can be a bid's partner: the active ones of these units, plus the bid's current partner (even if inactive). */
export const partnerOptions = (buIds: number[], currentId?: number | null) => {
  const v = schema.vendors;
  return db
    .select({ id: v.id, name: v.legalName, code: v.code, buId: v.businessUnitId, active: sql<boolean>`${v.status} = 'ACTIVE'` })
    .from(v)
    .where(or(and(inArray(v.businessUnitId, buIds.length ? buIds : [0]), eq(v.status, "ACTIVE")), currentId ? eq(v.id, currentId) : undefined))
    .orderBy(asc(v.legalName));
};

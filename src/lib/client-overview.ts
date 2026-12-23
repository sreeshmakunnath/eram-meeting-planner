// Clients overview for the Admin dashboard: every current client (not inactive) the viewer can see, with the
// bids the viewer can see on it (open pipeline and won), grouped by business unit, sector, territory and phase.
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { clientVisibleTo, reportBidsVisibleTo } from "./access";
import type { SessionUser } from "./auth";
import { OPEN_BID_STAGES } from "./bids";
import { lastActivitySql } from "./client-tags";

const inList = (list: readonly string[]) =>
  sql.join(
    list.map((s) => sql`${s}`),
    sql`, `,
  );

export async function clientOverview(viewer: SessionUser) {
  const c = schema.clients;
  const b = schema.bids;
  const open = sql`${b.stage} in (${inList(OPEN_BID_STAGES)})`;
  const bidsByClient = db
    .select({
      clientId: b.clientId,
      open: sql<number>`count(*) filter (where ${open})`.as("open"),
      openValue: sql<number>`coalesce(sum(${b.bidValue}) filter (where ${open}), 0)`.as("open_value"),
      won: sql<number>`count(*) filter (where ${b.stage} = 'WON')`.as("won"),
      wonValue: sql<number>`coalesce(sum(${b.bidValue}) filter (where ${b.stage} = 'WON'), 0)`.as("won_value"),
      lost: sql<number>`count(*) filter (where ${b.stage} = 'LOST')`.as("lost"),
    })
    .from(b)
    .where(reportBidsVisibleTo(viewer))
    .groupBy(b.clientId)
    .as("client_bids");
  const rows = await db
    .select({
      id: c.id,
      name: c.name,
      code: c.clientCode,
      status: c.status,
      unitId: c.businessUnitId,
      unit: schema.businessUnits.name,
      industry: c.industry,
      territory: sql<string | null>`nullif(trim(${c.territory}), '')`,
      stage: c.bdStage,
      batch: sql<string | null>`nullif(trim(${c.targetBatch}), '')`,
      ownerId: c.accountOwnerId,
      owner: schema.users.fullName,
      open: sql<number>`coalesce(${bidsByClient.open}, 0)`.mapWith(Number),
      openValue: sql<number>`coalesce(${bidsByClient.openValue}, 0)`.mapWith(Number),
      won: sql<number>`coalesce(${bidsByClient.won}, 0)`.mapWith(Number),
      wonValue: sql<number>`coalesce(${bidsByClient.wonValue}, 0)`.mapWith(Number),
      lost: sql<number>`coalesce(${bidsByClient.lost}, 0)`.mapWith(Number),
      lastActivity: lastActivitySql(),
    })
    .from(c)
    .innerJoin(schema.businessUnits, eq(c.businessUnitId, schema.businessUnits.id))
    .leftJoin(schema.users, eq(c.accountOwnerId, schema.users.id))
    .leftJoin(bidsByClient, eq(bidsByClient.clientId, c.id))
    .where(and(ne(c.status, "INACTIVE"), clientVisibleTo(viewer)))
    .orderBy(asc(c.name));
  return rows;
}
export type OverviewClient = Awaited<ReturnType<typeof clientOverview>>[number];

export type Group = { key: string; label: string; clients: number; withOpen: number; open: number; openValue: number; won: number; wonValue: number; lost: number };

/** Clients grouped by a key (null = "Not set"); `label` gives the shown name (first spelling wins for free text). */
export function groupClients(rows: OverviewClient[], keyOf: (r: OverviewClient) => string | null, order?: readonly string[]): Group[] {
  const map = new Map<string, Group>();
  for (const r of rows) {
    const raw = keyOf(r);
    const key = raw ? raw.toLowerCase() : "-";
    const g = map.get(key) ?? { key: raw ?? "-", label: raw ?? "Not set", clients: 0, withOpen: 0, open: 0, openValue: 0, won: 0, wonValue: 0, lost: 0 };
    g.clients++;
    if (r.open) g.withOpen++;
    g.open += r.open;
    g.openValue += r.openValue;
    g.won += r.won;
    g.wonValue += r.wonValue;
    g.lost += r.lost;
    map.set(key, g);
  }
  const list = [...map.values()];
  const rank = (g: Group) => (g.key === "-" ? 1e9 : order ? (order.indexOf(g.key) + 1 || 1e8) : 0);
  return list.sort((a, b) => rank(a) - rank(b) || (order ? 0 : b.clients - a.clients || a.label.localeCompare(b.label)));
}

/**
 * Vendor registrations at the current clients the viewer can see (same clients as the overview), with the
 * person assigned, for the stage donut and the by-person table.
 */
export async function vendorRegOverview(viewer: SessionUser) {
  const vr = schema.vendorRegistrations;
  const c = schema.clients;
  return db
    .select({ id: vr.id, clientId: vr.clientId, status: vr.status, dueDate: vr.dueDate, assigneeId: vr.assigneeId, assignee: schema.users.fullName })
    .from(vr)
    .innerJoin(c, eq(vr.clientId, c.id))
    .leftJoin(schema.users, eq(vr.assigneeId, schema.users.id))
    .where(and(ne(c.status, "INACTIVE"), clientVisibleTo(viewer)));
}

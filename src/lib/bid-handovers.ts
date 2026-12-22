// Bid handovers between business units: server-only queries for the pages (the actions are in actions/bid-handovers.ts).
import { and, asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { bidVisibleTo, reportBidsVisibleTo } from "@/lib/access";
import { isAdmin, isSuperAdmin, type SessionUser } from "@/lib/auth";
import { clientNameMatches } from "@/lib/client-names";
import { sendMail } from "@/lib/mail";

const h = schema.bidHandovers;
const fromBu = alias(schema.businessUnits, "from_bu");
const toBu = alias(schema.businessUnits, "to_bu");
const requester = alias(schema.users, "requester");
const decider = alias(schema.users, "decider");
const newOwner = alias(schema.users, "new_owner");
const oldOwner = alias(schema.users, "old_owner");

const columns = {
  id: h.id,
  bidId: h.bidId,
  bidTitle: sql<string>`(select b.title from bids b where b.id = ${h.bidId})`,
  status: h.status,
  fromBuId: h.fromBuId,
  toBuId: h.toBuId,
  fromUnit: fromBu.name,
  toUnit: toBu.name,
  fromOwner: oldOwner.fullName,
  toOwner: newOwner.fullName,
  note: h.note,
  decisionNote: h.decisionNote,
  requestedById: h.requestedById,
  requestedBy: requester.fullName,
  decidedBy: decider.fullName,
  createdAt: h.createdAt,
  decidedAt: h.decidedAt,
};

const base = () =>
  db
    .select(columns)
    .from(h)
    .innerJoin(fromBu, eq(fromBu.id, h.fromBuId))
    .innerJoin(toBu, eq(toBu.id, h.toBuId))
    .leftJoin(requester, eq(requester.id, h.requestedById))
    .leftJoin(decider, eq(decider.id, h.decidedById))
    .leftJoin(newOwner, eq(newOwner.id, h.toOwnerId))
    .leftJoin(oldOwner, eq(oldOwner.id, h.fromOwnerId));

export type HandoverRow = Awaited<ReturnType<typeof handoverLog>>[number];

/** Every handover of a bid, newest first (the page has already checked the person can see the bid). */
export const handoverLog = (bidId: number) => base().where(eq(h.bidId, bidId)).orderBy(desc(h.createdAt));

/** Units a person decides handovers for: all for a Super Admin, their own for an Admin, none otherwise. */
const decidesFor = (me: SessionUser): SQL | undefined =>
  isSuperAdmin(me) ? undefined : isAdmin(me) && me.buIds.length ? inArray(h.toBuId, me.buIds) : sql`false`;

export const canDecideHandover = (me: SessionUser, toBuId: number) => isSuperAdmin(me) || (isAdmin(me) && me.buIds.includes(toBuId));

/** Waiting handovers into the person's units, with what the accept form needs. */
export async function incomingHandovers(me: SessionUser) {
  const rows = await base()
    .innerJoin(schema.bids, eq(schema.bids.id, h.bidId))
    .innerJoin(schema.clients, eq(schema.clients.id, schema.bids.clientId))
    .where(and(eq(h.status, "PENDING"), decidesFor(me)))
    .orderBy(asc(h.createdAt));
  if (!rows.length) return [];
  const bids = await db
    .select({
      id: schema.bids.id,
      title: schema.bids.title,
      stage: schema.bids.stage,
      value: schema.bids.bidValue,
      closingDate: schema.bids.closingDate,
      client: schema.clients.name,
      country: schema.clients.country,
    })
    .from(schema.bids)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.bids.clientId))
    .where(
      inArray(
        schema.bids.id,
        rows.map((r) => r.bidId),
      ),
    );
  const units = [...new Set(rows.map((r) => r.toBuId))];
  const [clients, members] = await Promise.all([
    db
      .select({ id: schema.clients.id, name: schema.clients.name, buId: schema.clients.businessUnitId })
      .from(schema.clients)
      .where(inArray(schema.clients.businessUnitId, units))
      .orderBy(asc(schema.clients.name)),
    db
      .select({ id: schema.users.id, name: schema.users.fullName, buId: schema.userBusinessUnits.businessUnitId })
      .from(schema.userBusinessUnits)
      .innerJoin(schema.users, eq(schema.users.id, schema.userBusinessUnits.userId))
      .where(and(inArray(schema.userBusinessUnits.businessUnitId, units), eq(schema.users.status, "ACTIVE")))
      .orderBy(asc(schema.users.fullName)),
  ]);
  return Promise.all(
    rows.map(async (r) => {
      const bid = bids.find((b) => b.id === r.bidId)!;
      const matches = await clientNameMatches(bid.client, r.toBuId);
      return {
        ...r,
        bid,
        matches,
        clients: clients.filter((c) => c.buId === r.toBuId),
        members: members.filter((m) => m.buId === r.toBuId),
      };
    }),
  );
}

/** Waiting handovers the person sent, or out of bids they control (their units' for an Admin). */
export function outgoingHandovers(me: SessionUser) {
  return base()
    .innerJoin(schema.bids, eq(schema.bids.id, h.bidId))
    .where(
      and(
        eq(h.status, "PENDING"),
        or(
          eq(h.requestedById, me.id),
          eq(schema.bids.ownerId, me.id),
          isAdmin(me) && me.buIds.length ? inArray(h.fromBuId, me.buIds) : undefined,
          isSuperAdmin(me) ? sql`true` : undefined,
        ),
      ),
    )
    .orderBy(asc(h.createdAt));
}

export async function incomingCount(me: SessionUser) {
  if (!isAdmin(me)) return 0;
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(h)
    .where(and(eq(h.status, "PENDING"), decidesFor(me)));
  return r?.n ?? 0;
}

/**
 * BD credit: for each person who found leads that were handed to another unit, among the bids the viewer can
 * see. Raised = all bids they originated; the rest counts handed-over bids only.
 */
export async function creditReport(me: SessionUser) {
  const b = schema.bids;
  const origin = alias(schema.businessUnits, "origin_bu");
  const accepted = sql<boolean>`exists (select 1 from bid_handovers x where x.bid_id = ${b.id} and x.status = 'ACCEPTED')`;
  const pending = sql<boolean>`exists (select 1 from bid_handovers x where x.bid_id = ${b.id} and x.status = 'PENDING')`;
  const rows = await db
    .select({
      personId: b.originatedById,
      person: schema.users.fullName,
      unit: origin.name,
      raised: sql<number>`count(*)::int`,
      pending: sql<number>`count(*) filter (where ${pending})::int`,
      handed: sql<number>`count(*) filter (where ${accepted})::int`,
      won: sql<number>`count(*) filter (where ${accepted} and ${b.stage} = 'WON')::int`,
      lost: sql<number>`count(*) filter (where ${accepted} and ${b.stage} in ('LOST','CANCELLED','DECLINED'))::int`,
      wonValue: sql<number>`coalesce(sum(${b.bidValue}) filter (where ${accepted} and ${b.stage} = 'WON'), 0)::float`,
      openValue: sql<number>`coalesce(sum(${b.bidValue}) filter (where ${accepted} and ${b.stage} in ('ENQUIRY','PRE_BID','SUBMITTED','UNDER_EVALUATION','NEGOTIATION','ON_HOLD')), 0)::float`,
    })
    .from(b)
    .innerJoin(schema.users, eq(schema.users.id, b.originatedById))
    .leftJoin(origin, eq(origin.id, b.originBuId))
    .where(reportBidsVisibleTo(me))
    .groupBy(b.originatedById, schema.users.fullName, origin.name)
    .orderBy(asc(schema.users.fullName));
  // Only people with handover activity: everyone else is simply working their own unit's bids
  return rows.filter((r) => r.handed > 0 || r.pending > 0);
}

/** Handed-over bids that started under this client record (shown on the sending client's Bids tab). */
export function bidsHandedFromClient(me: SessionUser, clientId: number) {
  return db
    .select({ id: schema.bids.id, title: schema.bids.title, stage: schema.bids.stage, value: schema.bids.bidValue, toUnit: toBu.name, at: h.decidedAt })
    .from(h)
    .innerJoin(schema.bids, eq(schema.bids.id, h.bidId))
    .innerJoin(toBu, eq(toBu.id, h.toBuId))
    .where(and(eq(h.fromClientId, clientId), eq(h.status, "ACCEPTED"), sql`${schema.bids.clientId} <> ${clientId}`, bidVisibleTo(me)))
    .orderBy(desc(h.decidedAt));
}

/** Who decides a handover into a unit: its active Admins, or the Super Admins while the unit has no Admin. */
export async function handoverDeciders(toBuId: number) {
  const u = schema.users;
  const admins = await db
    .selectDistinct({ id: u.id, email: u.email, fullName: u.fullName })
    .from(u)
    .innerJoin(schema.userBusinessUnits, eq(schema.userBusinessUnits.userId, u.id))
    .where(and(eq(schema.userBusinessUnits.businessUnitId, toBuId), eq(u.role, "ADMIN"), eq(u.status, "ACTIVE")));
  if (admins.length) return admins;
  return db.select({ id: u.id, email: u.email, fullName: u.fullName }).from(u).where(and(eq(u.role, "SUPER_ADMIN"), eq(u.status, "ACTIVE")));
}

/** Emails each active person (one message each, addressed by name). Never fails the action. */
export async function mailHandover(userIds: (number | null | undefined)[], subject: string, title: string, body: (name: string) => string, skip?: number) {
  const ids = [...new Set(userIds.filter((x): x is number => !!x && x !== skip))];
  if (!ids.length) return;
  try {
    const people = await db
      .select({ email: schema.users.email, fullName: schema.users.fullName })
      .from(schema.users)
      .where(and(inArray(schema.users.id, ids), eq(schema.users.status, "ACTIVE")));
    for (const p of people) await sendMail(p.email, subject, title, body(p.fullName));
  } catch (e) {
    console.error("handover mail failed", subject, e);
  }
}

/** Waiting handovers the person can accept, for the dashboard's My work tab. */
export const handoversToDecide = (me: SessionUser) =>
  isAdmin(me) ? base().where(and(eq(h.status, "PENDING"), decidesFor(me))).orderBy(asc(h.createdAt)).limit(50) : Promise.resolve([]);

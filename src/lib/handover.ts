// Handover when a user is deactivated: what they still hold, who may take each piece, and the move itself.
// Only items the deactivating Admin may already edit are listed and moved; the rest is counted, never shown,
// and reported to the Admins of those units and the Super Admins. Used by deactivateWithHandover in
// src/lib/actions/users.ts and the page at /admin/users/[id]/deactivate. Not a "use server" file.
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { canControlBid, canManageUser, isActiveMemberOf, teamIds, userBuIds, usersWhoCanSeeClient } from "@/lib/access";
import { approverCandidates } from "@/lib/approval-queries";
import { isSuperAdmin, type SessionUser } from "@/lib/auth";
import { OPEN_BID_STAGES } from "@/lib/bids";
import { assignableUsers, canManageUnit } from "@/lib/vendor-app-access";

export const HANDOVER_TYPES = ["bids", "bidTeams", "tasks", "clients", "vendorRegs", "vendorApps", "reports", "groups", "approvals"] as const;
export type HandoverType = (typeof HANDOVER_TYPES)[number];

export const HANDOVER_LABEL: Record<HandoverType, { title: string; one: string; many: string; hint: string }> = {
  bids: { title: "Open bids", one: "open bid", many: "open bids", hint: "Required: open bids always need an owner. The new owner must be an active member of each bid's business unit." },
  bidTeams: { title: "Bid-team places", one: "bid-team place", many: "bid-team places", hint: "Bids they help on. The new person joins those teams (active members of the bid's unit only)." },
  tasks: { title: "Open tasks", one: "open task", many: "open tasks", hint: "Tasks they're assigned to that aren't completed or cancelled." },
  clients: { title: "Clients they own", one: "client", many: "clients", hint: "Account owner. The new owner must be an active member of the client's business unit." },
  vendorRegs: { title: "Client vendor registrations", one: "vendor registration", many: "vendor registrations", hint: "Open registrations assigned to them. The new person must be able to see the client." },
  vendorApps: { title: "Supplier applications", one: "supplier application", many: "supplier applications", hint: "Applications they're reviewing. The new reviewer must be an active member of the application's unit." },
  reports: { title: "Direct reports", one: "direct report", many: "direct reports", hint: "People who report to them get the new person as their manager instead." },
  groups: { title: "Groups they lead", one: "group", many: "groups", hint: "The new person becomes the group's lead (and a member)." },
  approvals: { title: "Documents to sign", one: "document to sign", many: "documents to sign", hint: "Their signature boxes on documents still being approved go to the new approver." },
};

export type HandoverItem = {
  id: number;
  label: string;
  sub?: string | null;
  href?: string | null;
  /** The business unit the item belongs to, for the page's hints (null when it has none). */
  unitId?: number | null;
  // What the moves and checks need:
  bidId?: number;
  ownerId?: number | null;
  clientId?: number | null;
  version?: number;
  docId?: number;
  docTitle?: string;
  ownerName?: string | null;
  pending?: boolean;
};
export type Hidden = { unitId: number | null; confidential?: boolean };
export type HandoverPlan = Record<HandoverType, { items: HandoverItem[]; hidden: Hidden[] }>;

const OPEN_TASK = ["NOT_STARTED", "STARTED", "IN_PROGRESS", "ON_HOLD"] as const;
const OPEN_APP = ["SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED"] as const;
const inUnits = (me: SessionUser, unitId: number | null | undefined) => isSuperAdmin(me) || (unitId != null && me.buIds.includes(unitId));

/** Everything the user still holds, split into what `me` may move and what is only counted. */
export async function handoverItems(me: SessionUser, userId: number): Promise<HandoverPlan> {
  const plan = Object.fromEntries(HANDOVER_TYPES.map((t) => [t, { items: [], hidden: [] }])) as unknown as HandoverPlan;
  const put = (type: HandoverType, visible: boolean, item: HandoverItem, hidden: Hidden) => (visible ? plan[type].items.push(item) : plan[type].hidden.push(hidden));
  const b = schema.bids;
  const c = schema.clients;

  const [bids, team, tasks, clients, regs, apps, reports, groups, steps] = await Promise.all([
    db
      .select({ id: b.id, title: b.title, businessUnitId: b.businessUnitId, ownerId: b.ownerId, confidential: b.confidential, createdById: b.createdById, client: c.name, closingDate: b.closingDate })
      .from(b)
      .leftJoin(c, eq(c.id, b.clientId))
      .where(and(eq(b.ownerId, userId), inArray(b.stage, OPEN_BID_STAGES))),
    db
      .select({ id: b.id, title: b.title, businessUnitId: b.businessUnitId, ownerId: b.ownerId, confidential: b.confidential, createdById: b.createdById })
      .from(schema.bidTeam)
      .innerJoin(b, eq(b.id, schema.bidTeam.bidId))
      .where(and(eq(schema.bidTeam.userId, userId), inArray(b.stage, OPEN_BID_STAGES), ne(b.ownerId, userId))),
    db
      .select({ id: schema.tasks.id, title: schema.tasks.title, unitId: schema.tasks.businessUnitId, dueDate: schema.tasks.dueDate })
      .from(schema.taskAssignees)
      .innerJoin(schema.tasks, eq(schema.tasks.id, schema.taskAssignees.taskId))
      .where(and(eq(schema.taskAssignees.userId, userId), inArray(schema.tasks.status, [...OPEN_TASK]))),
    db.select({ id: c.id, name: c.name, unitId: c.businessUnitId }).from(c).where(eq(c.accountOwnerId, userId)),
    db
      .select({ id: schema.vendorRegistrations.id, title: schema.vendorRegistrations.title, clientId: c.id, client: c.name, unitId: c.businessUnitId })
      .from(schema.vendorRegistrations)
      .innerJoin(c, eq(c.id, schema.vendorRegistrations.clientId))
      .where(and(eq(schema.vendorRegistrations.assigneeId, userId), ne(schema.vendorRegistrations.status, "COMPLETED"))),
    db
      .select({ id: schema.vendorApplications.id, name: schema.vendorApplications.legalName, ref: schema.vendorApplications.reference, unitId: schema.vendorApplications.businessUnitId, version: schema.vendorApplications.version })
      .from(schema.vendorApplications)
      .where(and(eq(schema.vendorApplications.assignedToId, userId), inArray(schema.vendorApplications.status, [...OPEN_APP]))),
    db
      .select({ id: schema.users.id, name: schema.users.fullName })
      .from(schema.userManagers)
      .innerJoin(schema.users, eq(schema.users.id, schema.userManagers.userId))
      .where(and(eq(schema.userManagers.managerId, userId), eq(schema.users.status, "ACTIVE"))),
    db.select({ id: schema.groups.id, name: schema.groups.name }).from(schema.groups).where(and(eq(schema.groups.leadUserId, userId), eq(schema.groups.status, "ACTIVE"))),
    db
      .select({ id: schema.approvalSteps.id, status: schema.approvalSteps.status, docId: schema.approvalDocuments.id, title: schema.approvalDocuments.title, ownerId: schema.approvalDocuments.ownerId, unitId: schema.approvalDocuments.businessUnitId, ownerName: schema.users.fullName })
      .from(schema.approvalSteps)
      .innerJoin(schema.approvalDocuments, eq(schema.approvalDocuments.id, schema.approvalSteps.documentId))
      .leftJoin(schema.users, eq(schema.users.id, schema.approvalDocuments.ownerId))
      .where(and(eq(schema.approvalSteps.approverId, userId), inArray(schema.approvalSteps.status, ["WAITING", "PENDING"]), eq(schema.approvalDocuments.status, "IN_PROGRESS"))),
  ]);

  for (const x of bids) put("bids", await canControlBid(me, x), { id: x.id, label: x.title, sub: [x.client, `closes ${x.closingDate}`].filter(Boolean).join(" · "), href: `/bids/${x.id}`, unitId: x.businessUnitId }, { unitId: x.businessUnitId, confidential: x.confidential });
  for (const x of team) put("bidTeams", await canControlBid(me, x), { id: x.id, bidId: x.id, label: x.title, href: `/bids/${x.id}`, unitId: x.businessUnitId, ownerId: x.ownerId }, { unitId: x.businessUnitId, confidential: x.confidential });
  for (const x of tasks) put("tasks", inUnits(me, x.unitId), { id: x.id, label: x.title, sub: x.dueDate ? `due ${x.dueDate}` : null, href: `/tasks/${x.id}`, unitId: x.unitId }, { unitId: x.unitId });
  for (const x of clients) put("clients", inUnits(me, x.unitId), { id: x.id, label: x.name, href: `/clients/${x.id}`, unitId: x.unitId }, { unitId: x.unitId });
  for (const x of regs) put("vendorRegs", inUnits(me, x.unitId), { id: x.id, label: x.title, sub: x.client, href: `/clients/${x.clientId}?tab=vendor`, unitId: x.unitId, clientId: x.clientId }, { unitId: x.unitId });
  for (const x of apps) put("vendorApps", canManageUnit(me, x.unitId), { id: x.id, label: x.name, sub: x.ref, href: `/vendor-applications/${x.id}`, unitId: x.unitId, version: x.version }, { unitId: x.unitId });
  for (const x of reports) put("reports", await canManageUser(me, x.id), { id: x.id, label: x.name, href: `/admin/users/${x.id}` }, { unitId: null });
  for (const x of groups) put("groups", true, { id: x.id, label: x.name, href: `/groups/${x.id}` }, { unitId: null });
  // Documents are private to their owner and approvers: only a Super Admin sees them here.
  for (const x of steps)
    put("approvals", isSuperAdmin(me), { id: x.id, label: x.title, sub: `owner ${x.ownerName ?? "—"}${x.status === "PENDING" ? " · their turn now" : ""}`, href: `/approvals/${x.docId}`, unitId: x.unitId, docId: x.docId, docTitle: x.title, ownerId: x.ownerId, ownerName: x.ownerName, pending: x.status === "PENDING" }, { unitId: null });
  return plan;
}

/**
 * Whether `toId` may take each item of one type: the same rules the app uses when the item is assigned by hand.
 * Returns the items that can move and those that can't. `toId` is an active user other than the one leaving.
 */
export async function splitEligible(me: SessionUser, type: HandoverType, items: HandoverItem[], toId: number) {
  const ok: HandoverItem[] = [];
  const no: HandoverItem[] = [];
  const memo = new Map<string, Promise<boolean>>();
  const once = (key: string, f: () => Promise<boolean>) => {
    if (!memo.has(key)) memo.set(key, f());
    return memo.get(key)!;
  };
  for (const item of items) {
    let can = true;
    if (type === "bids" || type === "clients") can = item.unitId != null && (await once(`u${item.unitId}`, () => isActiveMemberOf(toId, item.unitId!)));
    else if (type === "bidTeams") can = item.ownerId !== toId && item.unitId != null && (await once(`u${item.unitId}`, () => isActiveMemberOf(toId, item.unitId!)));
    else if (type === "vendorRegs") can = await once(`c${item.clientId}`, async () => (await usersWhoCanSeeClient(item.clientId!)).some((u) => Number(u.id) === toId));
    else if (type === "vendorApps") can = await once(`a${item.unitId}`, async () => (await assignableUsers(item.unitId!)).some((u) => u.id === toId));
    else if (type === "reports") {
      const below = await teamIds(item.id);
      can = item.id !== toId && !below.includes(toId);
      // An Admin may only make someone a manager who shares one of the report's units.
      if (can && !isSuperAdmin(me)) {
        const [mine, theirs] = await Promise.all([userBuIds(item.id), userBuIds(toId)]);
        can = mine.some((u) => theirs.includes(u));
      }
    } else if (type === "approvals") {
      const [cands, already] = await Promise.all([
        once(`p${item.ownerId}-${item.unitId}`, async () => (await approverCandidates(item.ownerId!, item.unitId!)).people.some((p) => p.id === toId)),
        db.select({ id: schema.approvalSteps.id }).from(schema.approvalSteps).where(and(eq(schema.approvalSteps.documentId, item.docId!), eq(schema.approvalSteps.approverId, toId))),
      ]);
      can = cands && !already.length;
    }
    (can ? ok : no).push(item);
  }
  return { ok, no };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Moves one type's items from `fromId` to `toId`, inside the caller's transaction. */
export async function moveItems(tx: Tx, me: SessionUser, type: HandoverType, items: HandoverItem[], fromId: number, toId: number) {
  if (!items.length) return;
  const ids = items.map((x) => x.id);
  switch (type) {
    case "bids":
      await tx.update(schema.bids).set({ ownerId: toId }).where(and(inArray(schema.bids.id, ids), eq(schema.bids.ownerId, fromId)));
      await tx.delete(schema.bidTeam).where(and(eq(schema.bidTeam.userId, toId), inArray(schema.bidTeam.bidId, ids)));
      break;
    case "bidTeams":
      await tx.insert(schema.bidTeam).values(ids.map((bidId) => ({ bidId, userId: toId, addedById: me.id }))).onConflictDoNothing();
      break;
    case "tasks":
      await tx.delete(schema.taskAssignees).where(and(eq(schema.taskAssignees.userId, fromId), inArray(schema.taskAssignees.taskId, ids)));
      await tx.insert(schema.taskAssignees).values(ids.map((taskId) => ({ taskId, userId: toId, viaGroupId: null }))).onConflictDoNothing();
      break;
    case "clients":
      await tx.update(schema.clients).set({ accountOwnerId: toId }).where(and(inArray(schema.clients.id, ids), eq(schema.clients.accountOwnerId, fromId)));
      break;
    case "vendorRegs":
      await tx.update(schema.vendorRegistrations).set({ assigneeId: toId }).where(and(inArray(schema.vendorRegistrations.id, ids), eq(schema.vendorRegistrations.assigneeId, fromId)));
      break;
    case "vendorApps": {
      const a = schema.vendorApplications;
      const now = new Date();
      await tx.update(a).set({ assignedToId: toId, version: sql`${a.version} + 1` }).where(and(inArray(a.id, ids), eq(a.assignedToId, fromId)));
      await tx.update(schema.vendorAppAssignments).set({ endedAt: now }).where(and(inArray(schema.vendorAppAssignments.applicationId, ids), isNull(schema.vendorAppAssignments.endedAt)));
      await tx.insert(schema.vendorAppAssignments).values(ids.map((applicationId) => ({ applicationId, assignedToId: toId, assignedById: me.id, assignedAt: now })));
      break;
    }
    case "reports":
      await tx.delete(schema.userManagers).where(and(eq(schema.userManagers.managerId, fromId), inArray(schema.userManagers.userId, ids)));
      await tx.insert(schema.userManagers).values(ids.map((userId) => ({ userId, managerId: toId }))).onConflictDoNothing();
      break;
    case "groups":
      await tx.update(schema.groups).set({ leadUserId: toId }).where(and(inArray(schema.groups.id, ids), eq(schema.groups.leadUserId, fromId)));
      await tx.insert(schema.groupMembers).values(ids.map((groupId) => ({ groupId, userId: toId }))).onConflictDoNothing();
      break;
    case "approvals":
      await tx
        .update(schema.approvalSteps)
        .set({ approverId: toId })
        .where(and(inArray(schema.approvalSteps.id, ids), eq(schema.approvalSteps.approverId, fromId), inArray(schema.approvalSteps.status, ["WAITING", "PENDING"])));
      break;
  }
}

/** Where a recipient is sent to see what they were handed. */
export function handoverHref(type: HandoverType, items: HandoverItem[], toId: number) {
  if (items.length === 1 && items[0].href) return items[0].href;
  switch (type) {
    case "bids":
      return `/bids?owner=${toId}`;
    case "bidTeams":
      return "/bids";
    case "tasks":
      return "/tasks";
    case "clients":
      return "/clients";
    case "vendorRegs":
      return "/reports/vendor-registrations";
    case "vendorApps":
      return "/vendor-applications";
    case "reports":
      return "/people";
    case "groups":
      return "/groups";
    case "approvals":
      return "/approvals?tab=waiting";
  }
}

export const countText = (type: HandoverType, n: number) => `${n} ${n === 1 ? HANDOVER_LABEL[type].one : HANDOVER_LABEL[type].many}`;


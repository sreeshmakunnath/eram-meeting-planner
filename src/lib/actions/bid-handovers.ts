"use server";
import { and, eq, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { db, schema } from "@/db";
import { canControlBid, isActiveMemberOf } from "@/lib/access";
import { audit } from "@/lib/audit";
import { isAdmin, isSuperAdmin, requireUser, type SessionUser } from "@/lib/auth";
import { isOpenStage } from "@/lib/bids";
import { assertClientName } from "@/lib/client-names";
import { FormError, int, str, toFormError } from "@/lib/form";
import { handoverDeciders, mailHandover } from "@/lib/bid-handovers";
import { appUrl, button, esc } from "@/lib/mail";
import { notify } from "@/lib/notifications";
import { systemLogClientAdded } from "@/lib/system-log";

const h = schema.bidHandovers;

/** Receiving side: Super Admin, or an Admin of the unit the bid is handed to. */
const canDecide = (me: SessionUser, toBuId: number) => isSuperAdmin(me) || (isAdmin(me) && me.buIds.includes(toBuId));

async function unitName(id: number) {
  const [u] = await db.select({ name: schema.businessUnits.name }).from(schema.businessUnits).where(eq(schema.businessUnits.id, id));
  return u?.name ?? "another unit";
}

async function pendingFor(id: number) {
  const [row] = await db.select().from(h).where(eq(h.id, id));
  if (!row) throw new FormError("Handover not found.");
  if (row.status !== "PENDING") throw new FormError("This handover has already been dealt with.");
  return row;
}

function refresh(bidId: number) {
  revalidatePath(`/bids/${bidId}`);
  revalidatePath("/bids");
  revalidatePath("/bids/handovers");
}

/**
 * The owner side asks to hand an open bid to another business unit. The bid stays where it is until an Admin of
 * that unit accepts. The requester picks only the unit: other units' clients are confidential, so the receiving
 * Admin matches the client record.
 */
export async function requestHandover(bidId: number, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const me = await requireUser();
    const [bid] = await db.select().from(schema.bids).where(eq(schema.bids.id, bidId));
    if (!bid) throw new FormError("Bid not found.");
    if (!(await canControlBid(me, bid))) throw new FormError("Only the bid owner, the owner's managers and the unit's Admins can hand a bid over.");
    if (!isOpenStage(bid.stage)) throw new FormError("Only open bids can be handed over.");
    // The receiving unit's Admins would see it
    if (bid.confidential) throw new FormError("A confidential bid can't be handed over. Untick Confidential first.");
    const toBuId = int(fd, "toBuId");
    if (!toBuId || toBuId === bid.businessUnitId) throw new FormError("Pick the business unit to hand the bid to.");
    const [unit] = await db
      .select({ name: schema.businessUnits.name })
      .from(schema.businessUnits)
      .where(and(eq(schema.businessUnits.id, toBuId), eq(schema.businessUnits.active, true)));
    if (!unit) throw new FormError("Pick an active business unit.");
    const [open] = await db
      .select({ id: h.id })
      .from(h)
      .where(and(eq(h.bidId, bidId), eq(h.status, "PENDING")));
    if (open) throw new FormError("This bid already has a handover waiting.");
    const note = str(fd, "note");
    const [row] = await db
      .insert(h)
      .values({ bidId, fromBuId: bid.businessUnitId, fromOwnerId: bid.ownerId, fromClientId: bid.clientId, toBuId, note, requestedById: me.id })
      .returning({ id: h.id });
    await audit(me.id, "BID_HANDOVER_REQUESTED", "bid", bidId, {
      title: bid.title,
      from: await unitName(bid.businessUnitId),
      to: unit.name,
      handoverId: row.id,
    });
    // The unit's Admins (the Super Admins while it has none): in-app notice, email, and the dashboard's My work
    const deciders = await handoverDeciders(toBuId);
    const [client] = await db.select({ name: schema.clients.name }).from(schema.clients).where(eq(schema.clients.id, bid.clientId));
    await notify(
      deciders.map((a) => a.id),
      {
        kind: "BID_HANDOVER",
        title: `Bid handover: ${bid.title}`,
        body: `${me.name} wants to hand this bid to ${unit.name}.${note ? ` Note: ${note}` : ""}`,
        href: "/bids/handovers",
        actorId: me.id,
      },
    );
    await mailHandover(
      deciders.map((a) => a.id),
      `Bid handover to ${unit.name}: ${bid.title}`,
      "Bid handover waiting for you",
      (name) =>
        `<p>Hello ${esc(name)},</p><p>${esc(me.name)} wants to hand the bid <b>${esc(bid.title)}</b>${client ? ` (client: ${esc(client.name)})` : ""} to <b>${esc(unit.name)}</b>.</p>${
          note ? `<p>Note: ${esc(note)}</p>` : ""
        }<p>Accept it to choose the client record in your unit and the new owner, or decline it with a reason.</p>${button(appUrl("/bids/handovers"), "Review handover")}`,
      me.id,
    );
    refresh(bidId);
    return { ok: `Sent to ${unit.name}. The bid stays with you until one of its Admins accepts.` };
  } catch (e) {
    return toFormError(e);
  }
}

/** The owner side (or whoever asked) withdraws a waiting handover. */
export async function cancelHandover(id: number): Promise<void> {
  const me = await requireUser();
  const row = await pendingFor(id).catch(() => null);
  if (!row) return;
  const [bid] = await db.select().from(schema.bids).where(eq(schema.bids.id, row.bidId));
  if (!bid || (row.requestedById !== me.id && !(await canControlBid(me, bid)))) return;
  await db
    .update(h)
    .set({ status: "CANCELLED", decidedById: me.id, decidedAt: new Date() })
    .where(and(eq(h.id, id), eq(h.status, "PENDING")));
  await audit(me.id, "BID_HANDOVER_CANCELLED", "bid", row.bidId, { title: bid.title, to: await unitName(row.toBuId) });
  refresh(row.bidId);
}

/** The receiving unit says no; the bid stays where it is. A reason is required. */
export async function declineHandover(id: number, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const me = await requireUser();
    const row = await pendingFor(id);
    if (!canDecide(me, row.toBuId)) throw new FormError("Only Admins of the receiving unit can decide on this handover.");
    const reason = str(fd, "reason");
    if (!reason) throw new FormError("Say why the handover is declined.");
    const [bid] = await db.select({ title: schema.bids.title }).from(schema.bids).where(eq(schema.bids.id, row.bidId));
    await db.update(h).set({ status: "DECLINED", decisionNote: reason, decidedById: me.id, decidedAt: new Date() }).where(eq(h.id, id));
    const to = await unitName(row.toBuId);
    await audit(me.id, "BID_HANDOVER_DECLINED", "bid", row.bidId, { title: bid?.title, to, reason });
    await notify(
      [row.requestedById, row.fromOwnerId].filter((x): x is number => !!x),
      {
        kind: "BID_HANDOVER",
        title: `Handover declined: ${bid?.title ?? "bid"}`,
        body: `${me.name} (${to}) declined it: ${reason}`,
        href: `/bids/${row.bidId}`,
        actorId: me.id,
      },
    );
    await mailHandover(
      [row.requestedById, row.fromOwnerId],
      `Handover declined: ${bid?.title ?? "bid"}`,
      "Bid handover declined",
      (name) =>
        `<p>Hello ${esc(name)},</p><p>${esc(me.name)} (${esc(to)}) declined the handover of <b>${esc(bid?.title ?? "the bid")}</b>.</p><p>Reason: ${esc(reason)}</p><p>The bid stays with your unit.</p>${button(appUrl(`/bids/${row.bidId}`), "Open bid")}`,
      me.id,
    );
    refresh(row.bidId);
    return { ok: "Declined. The bid stays with its unit." };
  } catch (e) {
    return toFormError(e);
  }
}

/**
 * The receiving unit takes the bid. In one transaction: the client record in the receiving unit (picked, or a
 * copy of the sender's made now), the bid's contact and project copied there when missing, then the bid moves
 * with its new owner. The sending unit's client record is left as it is.
 */
export async function acceptHandover(id: number, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const me = await requireUser();
    const row = await pendingFor(id);
    if (!canDecide(me, row.toBuId)) throw new FormError("Only Admins of the receiving unit can decide on this handover.");
    const [bid] = await db.select().from(schema.bids).where(eq(schema.bids.id, row.bidId));
    if (!bid) throw new FormError("Bid not found.");
    if (!isOpenStage(bid.stage)) throw new FormError("The bid has closed since the handover was asked for. It can't be accepted now.");
    if (bid.businessUnitId !== row.fromBuId || bid.clientId !== row.fromClientId)
      throw new FormError("The bid's client or unit has changed since the handover was asked for. Ask the sender to send it again.");

    const ownerId = int(fd, "ownerId");
    if (!ownerId || !(await isActiveMemberOf(ownerId, row.toBuId))) throw new FormError("Pick the new owner: an active member of your unit.");

    const choice = str(fd, "clientId"); // a client id of the receiving unit, or "new"
    const [from] = await db.select().from(schema.clients).where(eq(schema.clients.id, bid.clientId));
    if (!from) throw new FormError("The bid's client is missing.");
    let toClientId: number | null = null;
    if (choice && choice !== "new") {
      const [c] = await db
        .select({ id: schema.clients.id })
        .from(schema.clients)
        .where(and(eq(schema.clients.id, Number(choice)), eq(schema.clients.businessUnitId, row.toBuId)));
      if (!c) throw new FormError("Pick one of your unit's clients, or create a new one.");
      toClientId = c.id;
    } else if (choice !== "new") throw new FormError("Pick the client record in your unit, or create a new one.");
    // A new record: refused if the name exists in the unit; a near match needs confirming
    const newName = toClientId ? null : await assertClientName(from.name, { buId: row.toBuId, confirmed: fd.get("confirmDifferent") === "on" });

    const [toUnit, fromUnit] = await Promise.all([unitName(row.toBuId), unitName(row.fromBuId)]);
    const result = await db.transaction(async (tx) => {
      let clientId = toClientId;
      if (!clientId) {
        const [c] = await tx
          .insert(schema.clients)
          .values({
            name: newName!,
            shortCode: from.shortCode,
            businessUnitId: row.toBuId,
            type: from.type,
            industry: from.industry,
            country: from.country,
            city: from.city,
            website: from.website,
            status: "ACTIVE",
            createdById: me.id,
          })
          .returning({ id: schema.clients.id });
        clientId = c.id;
      }
      // The bid's contact: the same email already in the receiving client, or a copy
      let contactId: number | null = null;
      if (bid.contactId) {
        const [ct] = await tx.select().from(schema.clientContacts).where(eq(schema.clientContacts.id, bid.contactId));
        if (ct) {
          const [same] = ct.email
            ? await tx
                .select({ id: schema.clientContacts.id })
                .from(schema.clientContacts)
                .where(
                  and(
                    eq(schema.clientContacts.clientId, clientId),
                    sql`lower(${schema.clientContacts.email}) = lower(${ct.email})`,
                    isNull(schema.clientContacts.deletedAt),
                  ),
                )
            : [];
          contactId =
            same?.id ??
            (
              await tx
                .insert(schema.clientContacts)
                .values({ clientId, name: ct.name, designation: ct.designation, email: ct.email, phone: ct.phone, ownerId, shared: true })
                .returning({ id: schema.clientContacts.id })
            )[0].id;
        }
      }
      // The bid's project: the receiving client's project of the same name, or a new one
      let projectId: number | null = null;
      if (bid.projectId) {
        const [p] = await tx.select().from(schema.clientProjects).where(eq(schema.clientProjects.id, bid.projectId));
        if (p) {
          const [same] = await tx
            .select({ id: schema.clientProjects.id })
            .from(schema.clientProjects)
            .where(and(eq(schema.clientProjects.clientId, clientId), sql`lower(${schema.clientProjects.name}) = lower(${p.name})`));
          projectId =
            same?.id ??
            (
              await tx
                .insert(schema.clientProjects)
                .values({ clientId, name: p.name, location: p.location, description: p.description, createdById: me.id })
                .returning({ id: schema.clientProjects.id })
            )[0].id;
        }
      }
      await tx.update(schema.bids).set({ clientId, businessUnitId: row.toBuId, ownerId, contactId, projectId }).where(eq(schema.bids.id, bid.id));
      // Team members outside the receiving unit would lose access anyway; the new owner needs no team place
      await tx
        .delete(schema.bidTeam)
        .where(
          and(
            eq(schema.bidTeam.bidId, bid.id),
            sql`(${schema.bidTeam.userId} = ${ownerId} or ${schema.bidTeam.userId} not in (select user_id from user_business_units where business_unit_id = ${row.toBuId}))`,
          ),
        );
      await tx
        .update(h)
        .set({ status: "ACCEPTED", toClientId: clientId, toOwnerId: ownerId, decisionNote: str(fd, "note"), decidedById: me.id, decidedAt: new Date() })
        .where(eq(h.id, id));
      return { clientId, created: !toClientId };
    });

    if (result.created) {
      await audit(me.id, "CLIENT_CREATED", "client", result.clientId, { name: newName, status: "ACTIVE", fromHandover: { bidId: bid.id, clientId: from.id } });
      await systemLogClientAdded(result.clientId, me.id, newName!, `bid handover from ${fromUnit}`);
    }
    const details = { title: bid.title, from: fromUnit, to: toUnit, clientFrom: from.id, clientTo: result.clientId, ownerFrom: bid.ownerId, ownerTo: ownerId };
    await audit(me.id, "BID_HANDED_OVER", "bid", bid.id, details);
    await audit(me.id, "BID_HANDED_OVER", "client", from.id, details);
    if (result.clientId !== from.id) await audit(me.id, "BID_RECEIVED", "client", result.clientId, details);
    await notify(
      [row.requestedById, row.fromOwnerId, bid.originatedById].filter((x): x is number => !!x),
      {
        kind: "BID_HANDOVER",
        title: `Handover accepted: ${bid.title}`,
        body: `${me.name} accepted it into ${toUnit}. You can still follow the bid (read only).`,
        href: `/bids/${bid.id}`,
        actorId: me.id,
      },
    );
    await notify([ownerId], {
      kind: "BID_ASSIGNED",
      title: `Bid: ${bid.title}`,
      body: `${me.name} took this bid over from ${fromUnit} and made you its owner.`,
      href: `/bids/${bid.id}`,
      actorId: me.id,
    });
    const link = button(appUrl(`/bids/${bid.id}`), "Open bid");
    await mailHandover(
      [row.requestedById, row.fromOwnerId, bid.originatedById],
      `Handover accepted: ${bid.title}`,
      "Bid handover accepted",
      (name) =>
        `<p>Hello ${esc(name)},</p><p>${esc(me.name)} accepted <b>${esc(bid.title)}</b> into <b>${esc(toUnit)}</b>.</p><p>The lead stays credited to you, and you can still follow the bid (read only).</p>${link}`,
      me.id,
    );
    await mailHandover(
      [ownerId],
      `Bid assigned to you: ${bid.title}`,
      "New bid for you",
      (name) => `<p>Hello ${esc(name)},</p><p>${esc(me.name)} took <b>${esc(bid.title)}</b> over from ${esc(fromUnit)} and made you its owner.</p>${link}`,
      me.id,
    );
    refresh(bid.id);
    revalidatePath(`/clients/${from.id}`);
    revalidatePath(`/clients/${result.clientId}`);
    return { ok: `Accepted. The bid is now in ${toUnit}${result.created ? ", with a new client record" : ""}.` };
  } catch (e) {
    return toFormError(e);
  }
}

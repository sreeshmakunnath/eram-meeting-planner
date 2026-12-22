// Who sees and edits a contract: exactly the people who see and edit its bid (bidVisibleTo / canEditBid /
// canControlBid in access.ts). Every contract query joins its bid and applies bidVisibleTo.
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { bidVisibleTo, canControlBid, canEditBid } from "@/lib/access";
import type { SessionUser } from "@/lib/auth";

/** A contract with what pages need from its bid, or null when it doesn't exist or the person can't see it. */
export async function loadContract(me: SessionUser, id: number) {
  if (!Number.isInteger(id)) return null;
  const c = schema.contracts;
  const b = schema.bids;
  const [row] = await db
    .select({
      contract: c,
      bid: { id: b.id, title: b.title, stage: b.stage, businessUnitId: b.businessUnitId, ownerId: b.ownerId, confidential: b.confidential, createdById: b.createdById, clientId: b.clientId, endClientId: b.endClientId, bidValue: b.bidValue },
      clientName: schema.clients.name,
      clientCode: schema.clients.clientCode,
      unitName: schema.businessUnits.name,
      ownerName: schema.users.fullName,
    })
    .from(c)
    .innerJoin(b, eq(b.id, c.bidId))
    .innerJoin(schema.clients, eq(schema.clients.id, b.clientId))
    .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, b.businessUnitId))
    .leftJoin(schema.users, eq(schema.users.id, b.ownerId))
    .where(and(eq(c.id, id), bidVisibleTo(me)));
  return row ?? null;
}
export type LoadedContract = NonNullable<Awaited<ReturnType<typeof loadContract>>>;

/** Edit the contract and its documents: whoever may edit the bid (owner side or bid team). */
export const canEditContract = (me: SessionUser, x: LoadedContract) => canEditBid(me, x.bid);
/** Delete the contract: the owner side of the bid only. */
export const canDeleteContract = (me: SessionUser, x: LoadedContract) => canControlBid(me, x.bid);

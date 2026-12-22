// Who may do what with a client's vendor registrations (shared by the actions and the document upload routes):
// - see them (status, portal link, username, documents): anyone who can see the client;
// - work on one (status, portal details, password, documents): its assignee or whoever manages the client;
// - create, reassign or delete: whoever manages the client (account owner, its BU Admins, managers, Super Admin).
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { canManageClient, canSeeClient } from "@/lib/access";
import type { SessionUser } from "@/lib/auth";
import { FormError } from "@/lib/form";

export async function vendorRegAccess(me: SessionUser, client: { id: number; accountOwnerId: number | null }, reg?: { assigneeId: number | null }) {
  const manage = await canManageClient(me, client);
  return { manage, work: manage || (!!reg && reg.assigneeId === me.id) };
}

/** The client (and registration), with what the person may do; throws when they can't see the client. */
export async function loadVendorReg(me: SessionUser, clientId: number, regId?: number) {
  const [client] = await db.select().from(schema.clients).where(eq(schema.clients.id, clientId));
  if (!client || !(await canSeeClient(me, clientId))) throw new FormError("You don't have access to this client.");
  const [reg] = regId
    ? await db
        .select()
        .from(schema.vendorRegistrations)
        .where(and(eq(schema.vendorRegistrations.id, regId), eq(schema.vendorRegistrations.clientId, clientId)))
    : [];
  if (regId && !reg) throw new FormError("Registration not found.");
  return { client, reg, ...(await vendorRegAccess(me, client, reg)) };
}

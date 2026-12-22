import { eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { authOptions, type SessionUser } from "@/lib/auth";
import { MAX_UNIT_DOC_BYTES, UNIT_DOC_TYPES, unitDocExt, unitUploadScope } from "@/lib/revenue-labels";
import { canEnterRevenue } from "@/lib/targets";
import { readTicketRequest, ticketFor, UploadRefused } from "@/lib/upload-request";

export const dynamic = "force-dynamic";

/** Permission to upload one unit document (revenue sheet, report…), for the unit's Admins and Super Admins. */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const me = session.user as SessionUser;
  const body = await readTicketRequest(req);
  const buId = Number(body?.buId);
  if (!body || !Number.isInteger(buId)) return Response.json({ error: "Bad request" }, { status: 400 });
  const [bu] = await db.select({ id: schema.businessUnits.id }).from(schema.businessUnits).where(eq(schema.businessUnits.id, buId));
  if (!bu || !canEnterRevenue(me, buId)) return Response.json({ error: "You can't add documents for this business unit." }, { status: 403 });
  try {
    return Response.json(await ticketFor(unitUploadScope(buId), body, UNIT_DOC_TYPES, unitDocExt, MAX_UNIT_DOC_BYTES));
  } catch (e) {
    if (e instanceof UploadRefused) return Response.json({ error: e.message }, { status: 400 });
    console.error("unit document upload permission failed", e);
    return Response.json({ error: "The upload couldn't be started. Please try again." }, { status: 500 });
  }
}

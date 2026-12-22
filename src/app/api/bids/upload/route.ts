import { eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { canEditBid } from "@/lib/access";
import { authOptions, type SessionUser } from "@/lib/auth";
import { CONTRACT_FILE_TYPES, contractFileExt, MAX_CONTRACT_FILE_BYTES } from "@/lib/contracts";
import { bidUploadScope } from "@/lib/storage-paths";
import { readTicketRequest, ticketFor, UploadRefused } from "@/lib/upload-request";

export const dynamic = "force-dynamic";

/** Permission to upload one bid document, for people who can edit the bid (into the bid's incoming folder). */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const me = session.user as SessionUser;
  const body = await readTicketRequest(req);
  const bidId = Number(body?.bidId);
  if (!body || !Number.isInteger(bidId)) return Response.json({ error: "Bad request" }, { status: 400 });
  const [bid] = await db.select().from(schema.bids).where(eq(schema.bids.id, bidId));
  if (!bid || !(await canEditBid(me, bid))) return Response.json({ error: "You can't add documents to this bid." }, { status: 403 });
  try {
    return Response.json(await ticketFor(bidUploadScope(bidId), body, CONTRACT_FILE_TYPES, contractFileExt, MAX_CONTRACT_FILE_BYTES));
  } catch (e) {
    if (e instanceof UploadRefused) return Response.json({ error: e.message }, { status: 400 });
    console.error("bid upload permission failed", e);
    return Response.json({ error: "The upload couldn't be started. Please try again." }, { status: 500 });
  }
}

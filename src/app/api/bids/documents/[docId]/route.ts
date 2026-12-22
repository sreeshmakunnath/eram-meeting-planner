import { eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { canSeeBid } from "@/lib/access";
import { authOptions, type SessionUser } from "@/lib/auth";
import { fileResponse } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** An uploaded bid document, for people who can see the bid (confidential bids included). `?download=1` saves it. */
export async function GET(req: Request, ctx: RouteContext<"/api/bids/documents/[docId]">) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const me = session.user as SessionUser;
  const docId = Number((await ctx.params).docId);
  if (!Number.isInteger(docId)) return new Response("Not found", { status: 404 });
  const [doc] = await db.select().from(schema.bidDocuments).where(eq(schema.bidDocuments.id, docId));
  if (!doc?.storageKey || !(await canSeeBid(me, doc.bidId))) return new Response("Not found", { status: 404 });
  const mimeType = doc.mimeType ?? "application/octet-stream";
  const inline = !new URL(req.url).searchParams.get("download") && /^(application\/pdf|image\/)/.test(mimeType);
  return fileResponse(doc.storageKey, { fileName: doc.fileName ?? doc.name, mimeType, inline });
}

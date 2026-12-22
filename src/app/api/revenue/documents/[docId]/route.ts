import { eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { authOptions, type SessionUser } from "@/lib/auth";
import { fileResponse } from "@/lib/storage";
import { canEnterRevenue } from "@/lib/targets";

export const dynamic = "force-dynamic";

/** A unit document, for the unit's Admins and Super Admins. `?download=1` saves it instead of opening it. */
export async function GET(req: Request, ctx: RouteContext<"/api/revenue/documents/[docId]">) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const me = session.user as SessionUser;
  const docId = Number((await ctx.params).docId);
  if (!Number.isInteger(docId)) return new Response("Not found", { status: 404 });
  const [doc] = await db.select().from(schema.unitDocuments).where(eq(schema.unitDocuments.id, docId));
  if (!doc || !canEnterRevenue(me, doc.businessUnitId)) return new Response("Not found", { status: 404 });
  const inline = !new URL(req.url).searchParams.get("download") && /^(application\/pdf|image\/)/.test(doc.mimeType);
  return fileResponse(doc.storageKey, { fileName: doc.fileName, mimeType: doc.mimeType, inline });
}

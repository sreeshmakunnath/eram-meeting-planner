import { eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { canSeeClient } from "@/lib/access";
import { authOptions, type SessionUser } from "@/lib/auth";
import { fileResponse } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** An uploaded vendor registration document, for anyone who can see the client. `?download=1` saves it. */
export async function GET(req: Request, ctx: RouteContext<"/api/vendor-registrations/documents/[docId]">) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const me = session.user as SessionUser;
  const docId = Number((await ctx.params).docId);
  if (!Number.isInteger(docId)) return new Response("Not found", { status: 404 });
  const d = schema.vendorRegDocuments;
  const [doc] = await db
    .select({ doc: d, clientId: schema.vendorRegistrations.clientId })
    .from(d)
    .innerJoin(schema.vendorRegistrations, eq(schema.vendorRegistrations.id, d.registrationId))
    .where(eq(d.id, docId));
  if (!doc?.doc.storageKey || !(await canSeeClient(me, doc.clientId))) return new Response("Not found", { status: 404 });
  const mimeType = doc.doc.mimeType ?? "application/octet-stream";
  const inline = !new URL(req.url).searchParams.get("download") && /^(application\/pdf|image\/)/.test(mimeType);
  return fileResponse(doc.doc.storageKey, { fileName: doc.doc.fileName ?? doc.doc.name, mimeType, inline });
}

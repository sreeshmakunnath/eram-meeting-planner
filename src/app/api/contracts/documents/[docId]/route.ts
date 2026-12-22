import { eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { authOptions, type SessionUser } from "@/lib/auth";
import { loadContract } from "@/lib/contract-access";
import { fileResponse } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** A contract document, for people who can see the contract (so its bid). `?download=1` saves it instead of opening it. */
export async function GET(req: Request, ctx: RouteContext<"/api/contracts/documents/[docId]">) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const me = session.user as SessionUser;
  const docId = Number((await ctx.params).docId);
  if (!Number.isInteger(docId)) return new Response("Not found", { status: 404 });
  const [doc] = await db.select().from(schema.contractDocuments).where(eq(schema.contractDocuments.id, docId));
  if (!doc || !(await loadContract(me, doc.contractId))) return new Response("Not found", { status: 404 });
  // Only PDFs and images open in the browser; Word and Excel files always download.
  const inline = !new URL(req.url).searchParams.get("download") && /^(application\/pdf|image\/)/.test(doc.mimeType);
  return fileResponse(doc.storageKey, { fileName: doc.fileName, mimeType: doc.mimeType, inline });
}

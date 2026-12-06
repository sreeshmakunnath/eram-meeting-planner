import { eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { authOptions, type SessionUser } from "@/lib/auth";
import { readFileBytes } from "@/lib/storage";
import { canSeeVendorApp } from "@/lib/vendor-app-access";

export const dynamic = "force-dynamic";

/** A vendor document, after the access check; every opening is logged. `?download=1` saves it instead. */
export async function GET(req: Request, ctx: RouteContext<"/api/vendor-applications/doc/[docId]">) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const me = session.user as SessionUser;
  const id = Number((await ctx.params).docId);
  const d = schema.vendorAppDocuments;
  const [doc] = Number.isInteger(id)
    ? await db
        .select({ doc: d, app: { businessUnitId: schema.vendorApplications.businessUnitId, assignedToId: schema.vendorApplications.assignedToId, status: schema.vendorApplications.status } })
        .from(d)
        .innerJoin(schema.vendorApplications, eq(schema.vendorApplications.id, d.applicationId))
        .where(eq(d.id, id))
    : [];
  if (!doc || !canSeeVendorApp(me, doc.app)) return new Response("Not found", { status: 404 });
  const bytes = await readFileBytes(doc.doc.storageKey);
  if (!bytes) return new Response("File missing", { status: 404 });

  const download = !!new URL(req.url).searchParams.get("download");
  await audit(me.id, "VENDOR_APP_DOC_VIEWED", "vendor_app", doc.doc.applicationId, { document: doc.doc.label, file: doc.doc.originalName, download: download || undefined });
  const name = doc.doc.originalName.replace(/[^\w .()-]+/g, "_") || "document";
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": doc.doc.mimeType,
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

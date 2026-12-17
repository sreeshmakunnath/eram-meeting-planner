import { getServerSession } from "next-auth";
import { canSeeApprovalDoc, loadApprovalDoc } from "@/lib/approvals";
import { docApprovalsEnabled } from "@/lib/features";
import { authOptions, type SessionUser } from "@/lib/auth";
import { readFileBytes } from "@/lib/storage";

export const dynamic = "force-dynamic";

/**
 * A document's PDF, after the access check: `?v=original` (as uploaded), `?v=signed` (with the signatures so
 * far), or by default the latest copy (signed if anyone has signed, else the original). `&download=1` saves it.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/approvals/[id]/file">) {
  if (!docApprovalsEnabled()) return new Response("Not found", { status: 404 });
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const me = session.user as SessionUser;
  const id = Number((await ctx.params).id);
  const doc = Number.isInteger(id) ? await loadApprovalDoc(id) : null;
  if (!doc || !canSeeApprovalDoc(me, doc)) return new Response("Not found", { status: 404 });

  const url = new URL(req.url);
  const v = url.searchParams.get("v");
  const key = v === "original" ? doc.fileKey : v === "signed" ? doc.signedKey : (doc.signedKey ?? doc.fileKey);
  if (!key) return new Response("Not found", { status: 404 });
  const bytes = await readFileBytes(key);
  if (!bytes) return new Response("File missing", { status: 404 });

  const base = doc.fileName.replace(/\.pdf$/i, "").replace(/[^\w .()-]+/g, "_") || "document";
  const name = key === doc.signedKey ? `${base} (signed).pdf` : `${base}.pdf`;
  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${url.searchParams.get("download") ? "attachment" : "inline"}; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

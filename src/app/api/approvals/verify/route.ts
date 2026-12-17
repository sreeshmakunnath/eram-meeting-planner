import { getServerSession } from "next-auth";
import { MAX_PDF_BYTES, formatVerifyCode } from "@/lib/approval-labels";
import { canSeeApprovalDoc, checkUploadedPdf } from "@/lib/approvals";
import { docApprovalsEnabled } from "@/lib/features";
import { authOptions, type SessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Checks a PDF someone has: is it a copy on record (by its exact bytes), and is its Eram seal intact? The file
 * isn't stored. Anyone signed in may check; the record shown is the summary printed on the document anyway.
 */
export async function POST(req: Request) {
  if (!docApprovalsEnabled()) return new Response("Not found", { status: 404 });
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return Response.json({ error: "Sign in again." }, { status: 401 });
  const me = session.user as SessionUser;
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_PDF_BYTES + 64 * 1024) return Response.json({ error: "That file is too large (25 MB at most)." }, { status: 413 });
  let file: File | null = null;
  try {
    const fd = await req.formData();
    const f = fd.get("file");
    file = f instanceof File ? f : null;
  } catch {
    file = null;
  }
  if (!file || !file.size) return Response.json({ error: "Choose a PDF file." }, { status: 400 });
  if (file.size > MAX_PDF_BYTES) return Response.json({ error: "That file is too large (25 MB at most)." }, { status: 413 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") return Response.json({ error: "That file isn't a PDF." }, { status: 400 });

  const r = await checkUploadedPdf(bytes);
  const doc = r.doc;
  return Response.json(
    {
      verdict: r.verdict,
      hash: r.hash,
      seal: r.seal.state === "valid" || r.seal.state === "altered" ? { state: r.seal.state, signer: r.seal.signer, ours: r.seal.ours, at: "at" in r.seal ? r.seal.at : null } : { state: r.seal.state },
      throughStep: r.throughStep,
      doc: doc
        ? {
            code: doc.verifyCode ? formatVerifyCode(doc.verifyCode) : null,
            href: doc.verifyCode ? `/verify/${doc.verifyCode}` : null,
            canOpen: canSeeApprovalDoc(me, doc),
            id: doc.id,
            title: doc.title,
            status: doc.status,
            sealed: doc.sealed,
            approvers: doc.steps.length,
            approved: doc.steps.filter((x) => x.status === "APPROVED").length,
          }
        : null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

import { getServerSession } from "next-auth";
import { approvalUploadScope, MAX_PDF_BYTES } from "@/lib/approval-labels";
import { authOptions } from "@/lib/auth";
import { docApprovalsEnabled } from "@/lib/features";
import { readTicketRequest, ticketFor, UploadRefused } from "@/lib/upload-request";

export const dynamic = "force-dynamic";

const PDF = { pdf: { mime: "application/pdf" } };
const extOf = (name: string, type: string) => (type === "application/pdf" || name.toLowerCase().endsWith(".pdf") ? "pdf" : null);

/**
 * Permission to upload one PDF for document approvals, into the person's own incoming folder. The browser then
 * sends the file straight to storage; saving the draft checks the PDF and files it under the unit and the
 * uploader's folder, so nothing here is trusted beyond who uploaded it.
 */
export async function POST(req: Request) {
  if (!docApprovalsEnabled()) return new Response("Not found", { status: 404 });
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = await readTicketRequest(req);
  if (!body) return Response.json({ error: "Bad request" }, { status: 400 });
  try {
    return Response.json(await ticketFor(approvalUploadScope(session.user.id), body, PDF, extOf, MAX_PDF_BYTES));
  } catch (e) {
    if (e instanceof UploadRefused) return Response.json({ error: e.message.startsWith("That type") ? "Choose a PDF file." : e.message }, { status: 400 });
    console.error("approval upload permission failed", e);
    return Response.json({ error: "The upload couldn't be started. Please try again." }, { status: 500 });
  }
}

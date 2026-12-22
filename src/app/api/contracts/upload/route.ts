import { getServerSession } from "next-auth";
import { authOptions, type SessionUser } from "@/lib/auth";
import { canEditContract, loadContract } from "@/lib/contract-access";
import { CONTRACT_FILE_TYPES, contractFileExt, contractUploadScope, MAX_CONTRACT_FILE_BYTES } from "@/lib/contracts";
import { readTicketRequest, ticketFor, UploadRefused } from "@/lib/upload-request";

export const dynamic = "force-dynamic";

/**
 * Permission to upload one contract document, for people who can edit the contract. The browser then sends the
 * file straight to storage (no size limit on the way through the app), into the contract's incoming folder; the
 * attach action checks the file's content and files it under the client's folder.
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const me = session.user as SessionUser;
  const body = await readTicketRequest(req);
  const contractId = Number(body?.contractId);
  if (!body || !Number.isInteger(contractId)) return Response.json({ error: "Bad request" }, { status: 400 });
  const x = await loadContract(me, contractId);
  if (!x || !(await canEditContract(me, x))) return Response.json({ error: "You can't add files to this contract." }, { status: 403 });
  try {
    return Response.json(await ticketFor(contractUploadScope(contractId), body, CONTRACT_FILE_TYPES, contractFileExt, MAX_CONTRACT_FILE_BYTES));
  } catch (e) {
    if (e instanceof UploadRefused) return Response.json({ error: e.message }, { status: 400 });
    console.error("contract upload permission failed", e);
    return Response.json({ error: "The upload couldn't be started. Please try again." }, { status: 500 });
  }
}

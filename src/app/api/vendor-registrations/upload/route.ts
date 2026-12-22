import { getServerSession } from "next-auth";
import { authOptions, type SessionUser } from "@/lib/auth";
import { CONTRACT_FILE_TYPES, contractFileExt, MAX_CONTRACT_FILE_BYTES } from "@/lib/contracts";
import { registrationUploadScope } from "@/lib/storage-paths";
import { readTicketRequest, ticketFor, UploadRefused } from "@/lib/upload-request";
import { loadVendorReg } from "@/lib/vendor-reg-access";

export const dynamic = "force-dynamic";

/** Permission to upload one vendor registration document, for its assignee and whoever manages the client. */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const me = session.user as SessionUser;
  const body = await readTicketRequest(req);
  const clientId = Number(body?.clientId);
  const regId = Number(body?.registrationId);
  if (!body || !Number.isInteger(clientId) || !Number.isInteger(regId)) return Response.json({ error: "Bad request" }, { status: 400 });
  const access = await loadVendorReg(me, clientId, regId).catch(() => null);
  if (!access?.work) return Response.json({ error: "You can't add documents to this registration." }, { status: 403 });
  try {
    return Response.json(await ticketFor(registrationUploadScope(regId), body, CONTRACT_FILE_TYPES, contractFileExt, MAX_CONTRACT_FILE_BYTES));
  } catch (e) {
    if (e instanceof UploadRefused) return Response.json({ error: e.message }, { status: 400 });
    console.error("registration upload permission failed", e);
    return Response.json({ error: "The upload couldn't be started. Please try again." }, { status: 500 });
  }
}

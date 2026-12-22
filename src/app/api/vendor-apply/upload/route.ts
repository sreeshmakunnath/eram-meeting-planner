import { readTicketRequest, ticketFor, UploadRefused } from "@/lib/upload-request";
import { MAX_UPLOAD_BYTES, UPLOAD_TYPES } from "@/lib/vendor-app-labels";
import { currentVendorApp, editableSections, vendorUploadScope } from "@/lib/vendor-app-public";

export const dynamic = "force-dynamic";

const extOf = (name: string, type: string) => {
  const n = name.toLowerCase();
  if (type === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  if (type === "image/png" || n.endsWith(".png")) return "png";
  if (type === "image/jpeg" || /\.jpe?g$/.test(n)) return "jpg";
  return null;
};

/**
 * Permission to upload one document from the public vendor form, only for the application in this browser's
 * private cookie while its documents can be changed. The browser then sends the file straight to storage, into
 * the application's incoming folder; the attach action checks the file's content and files it under the unit.
 */
export async function POST(req: Request) {
  const app = await currentVendorApp();
  if (!app || !editableSections(app).includes("documents")) return Response.json({ error: "Your session has expired. Open the link from your email to continue." }, { status: 401 });
  const body = await readTicketRequest(req);
  if (!body) return Response.json({ error: "Bad request" }, { status: 400 });
  try {
    return Response.json(await ticketFor(vendorUploadScope(app.id), body, UPLOAD_TYPES, extOf, MAX_UPLOAD_BYTES));
  } catch (e) {
    if (e instanceof UploadRefused) return Response.json({ error: e.message }, { status: 400 });
    console.error("vendor upload permission failed", e);
    return Response.json({ error: "The upload couldn't be started. Please try again." }, { status: 500 });
  }
}

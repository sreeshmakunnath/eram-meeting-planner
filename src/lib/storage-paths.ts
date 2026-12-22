// Where each kind of document is filed in storage. Everything sits under this environment's prefix (prod/ or dev/):
//
//   bu/<BU code>/clients/<client folder>/bids/B<id>/…           bid documents
//   bu/<BU code>/clients/<client folder>/contracts/C<id>/…      contract documents
//   bu/<BU code>/clients/<client folder>/registrations/R<id>/…  vendor registration documents
//   bu/<BU code>/vendor-applications/A<id>/…                    supplier applications
//   bu/<BU code>/approvals/<person folder>/D<id>/original|signed/…
//   bu/<BU code>/revenue/<year>/<MM>|general/…                  revenue sheets, monthly reports, other unit documents
//   shared/vendor-mailings/M<id>/…                              bulk email attachments
//   system/signatures/<person folder>/…                         signature images
//   incoming/<scope>/…                                          browser uploads waiting to be checked
//
// A file's folder is decided when it's saved and never changes. The database keeps each file's full key, so
// renaming a client or handing a bid to another unit doesn't move anything. The client and person folder names
// are saved the first time they're used, so a later rename doesn't split them in two.
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { newKey, safeFileStem } from "@/lib/storage";

/** Lowercase, dash-separated, ASCII only: "Acme Oil & Gas Co." → "acme-oil-gas-co". */
function slug(s: string, max: number) {
  return (
    safeFileStem(`${s}.x`)
      .toLowerCase()
      .replace(/[._]+/g, "-")
      .replace(/-{2,}/g, "-")
      .slice(0, max)
      .replace(/-+$/, "") || "x"
  );
}

const codeSafe = (s: string) => s.replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");

async function buFolder(buId: number | null | undefined) {
  if (!buId) return "shared";
  const [bu] = await db.select({ code: schema.businessUnits.code }).from(schema.businessUnits).where(eq(schema.businessUnits.id, buId));
  return bu ? `bu/${codeSafe(bu.code) || `BU${buId}`}` : "shared";
}

/** bu/<code>/clients/<client folder>: the client's unit as it is now, and its folder name (saved on first use). */
async function clientFolder(clientId: number) {
  const c = schema.clients;
  const [row] = await db.select({ name: c.name, code: c.clientCode, folder: c.storageFolder, buId: c.businessUnitId }).from(c).where(eq(c.id, clientId));
  if (!row) throw new Error(`Client ${clientId} not found`);
  let folder = row.folder;
  if (!folder) {
    const want = `${(row.code && codeSafe(row.code)) || `CL-${clientId}`}_${slug(row.name, 40)}`;
    // Another upload may have set it at the same moment: keep whichever was saved first.
    await db.update(c).set({ storageFolder: want }).where(and(eq(c.id, clientId), isNull(c.storageFolder)));
    const [again] = await db.select({ folder: c.storageFolder }).from(c).where(eq(c.id, clientId));
    folder = again?.folder ?? want;
  }
  return `${await buFolder(row.buId)}/clients/${folder}`;
}

/** U<id>_<name>: a person's folder name (saved on first use). The id keeps two people with one name apart. */
export async function personFolder(userId: number) {
  const u = schema.users;
  const [row] = await db.select({ name: u.fullName, folder: u.storageFolder }).from(u).where(eq(u.id, userId));
  if (!row) throw new Error(`User ${userId} not found`);
  if (row.folder) return row.folder;
  const want = `U${userId}_${slug(row.name, 40)}`;
  await db.update(u).set({ storageFolder: want }).where(and(eq(u.id, userId), isNull(u.storageFolder)));
  const [again] = await db.select({ folder: u.storageFolder }).from(u).where(eq(u.id, userId));
  return again?.folder ?? want;
}

async function bidClient(bidId: number) {
  const [b] = await db.select({ clientId: schema.bids.clientId }).from(schema.bids).where(eq(schema.bids.id, bidId));
  if (!b) throw new Error(`Bid ${bidId} not found`);
  return b.clientId;
}

// ---------- one builder per kind of document: each returns a full, fresh key ----------

export async function bidDocKey(bidId: number, fileName: string | null, ext: string) {
  return newKey(`${await clientFolder(await bidClient(bidId))}/bids/B${bidId}`, fileName, ext);
}

export async function contractDocKey(contractId: number, fileName: string | null, ext: string) {
  const [k] = await db.select({ bidId: schema.contracts.bidId }).from(schema.contracts).where(eq(schema.contracts.id, contractId));
  if (!k) throw new Error(`Contract ${contractId} not found`);
  return newKey(`${await clientFolder(await bidClient(k.bidId))}/contracts/C${contractId}`, fileName, ext);
}

export async function registrationDocKey(registrationId: number, fileName: string | null, ext: string) {
  const r = schema.vendorRegistrations;
  const [row] = await db.select({ clientId: r.clientId }).from(r).where(eq(r.id, registrationId));
  if (!row) throw new Error(`Registration ${registrationId} not found`);
  return newKey(`${await clientFolder(row.clientId)}/registrations/R${registrationId}`, fileName, ext);
}

export async function vendorAppDocKey(applicationId: number, fileName: string | null, ext: string) {
  const a = schema.vendorApplications;
  const [row] = await db.select({ buId: a.businessUnitId }).from(a).where(eq(a.id, applicationId));
  if (!row) throw new Error(`Application ${applicationId} not found`);
  return newKey(`${await buFolder(row.buId)}/vendor-applications/A${applicationId}`, fileName, ext);
}

/** Filed under the document's unit and the folder of the person who uploaded it. */
export async function approvalFileKey(doc: { id: number; businessUnitId: number; ownerId: number }, kind: "original" | "signed", fileName: string | null) {
  return newKey(`${await buFolder(doc.businessUnitId)}/approvals/${await personFolder(doc.ownerId)}/D${doc.id}/${kind}`, fileName, "pdf");
}

export async function signatureFileKey(userId: number) {
  return newKey(`system/signatures/${await personFolder(userId)}`, "signature", "png");
}

/** bu/<code>/revenue/<year>/<MM>/…, or …/<year>/general/ for a document that isn't about one month. */
export async function unitDocKey(buId: number, year: number, month: number | null, fileName: string | null, ext: string) {
  return newKey(`${await buFolder(buId)}/revenue/${year}/${month ? String(month).padStart(2, "0") : "general"}`, fileName, ext);
}

export const mailingFileKey = (mailingId: number, fileName: string | null, ext: string) => newKey(`shared/vendor-mailings/M${mailingId}`, fileName, ext);

// ---------- incoming folders (uploads waiting to be attached) ----------
export const bidUploadScope = (bidId: number) => `bids/b${bidId}`;
export const registrationUploadScope = (registrationId: number) => `registrations/r${registrationId}`;

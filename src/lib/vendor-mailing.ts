// Emails to approved vendors, sent in bulk from the Vendors list (e.g. a new requirement or RFQ).
// - Who: Admins, for vendors of their own business units; Super Admins, any vendor.
// - Each vendor gets its own email (no one sees the other recipients); replies go to the sender.
// - Only the primary contact; only ACTIVE vendors.
// Helpers live here, not in the "use server" actions file.
import { and, asc, eq, exists, inArray, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { isAdmin, isSuperAdmin, type SessionUser } from "./auth";
import { esc, sendMail } from "./mail";
import { readFileBytes } from "./storage";

export const MAILING_MAX_RECIPIENTS = 200;
export const MAILING_MAX_FILES = 5;
/** Total attachment size. Vercel accepts at most ~4.5 MB per request, and the files come in with the form. */
export const MAILING_MAX_BYTES = 4 * 1024 * 1024;
export const MAILING_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

const v = schema.vendors;
const m = schema.vendorMailings;
const r = schema.vendorMailingRecipients;

/** Can this person send vendor emails at all? */
export const canMailVendors = (me: SessionUser) => isSuperAdmin(me) || (isAdmin(me) && me.buIds.length > 0);

/** Vendors this person may email: active, and in their units (all units for a Super Admin). */
export function mailableVendorScope(me: SessionUser): SQL {
  const active = eq(v.status, "ACTIVE");
  if (isSuperAdmin(me)) return active;
  return and(active, inArray(v.businessUnitId, isAdmin(me) && me.buIds.length ? me.buIds : [0]))!;
}

/** The chosen vendors this person may email (others are silently left out), with unit names. */
export async function mailableVendors(me: SessionUser, ids: number[]) {
  const clean = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))].slice(0, MAILING_MAX_RECIPIENTS * 2);
  if (!clean.length || !canMailVendors(me)) return [];
  return db
    .select({ id: v.id, code: v.code, legalName: v.legalName, contactName: v.contactName, email: v.contactEmail, country: v.country, unit: schema.businessUnits.name })
    .from(v)
    .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, v.businessUnitId))
    .where(and(mailableVendorScope(me), inArray(v.id, clean)))
    .orderBy(asc(v.legalName));
}

/** Sent emails this person can look at: their own, and (Admins) any that went to a vendor of their units. */
export function mailingScope(me: SessionUser): SQL | undefined {
  if (isSuperAdmin(me)) return undefined;
  const mine = eq(m.sentById, me.id);
  if (!isAdmin(me) || !me.buIds.length) return mine;
  const toMyUnits = exists(
    db
      .select({ one: sql`1` })
      .from(r)
      .innerJoin(v, eq(v.id, r.vendorId))
      .where(and(eq(r.mailingId, m.id), inArray(v.businessUnitId, me.buIds))),
  );
  return or(mine, toMyUnits);
}

/** The message as HTML: paragraphs from blank lines, line breaks kept, everything escaped. */
export const messageHtml = (text: string) =>
  text
    .trim()
    .split(/\n\s*\n/)
    .map((p) => `<p>${esc(p.trim()).replace(/\n/g, "<br>")}</p>`)
    .join("");

/**
 * Sends a mailing to every recipient still PENDING, one email each, recording the result per vendor.
 * Safe to run again (e.g. "Retry"): sent ones are skipped.
 */
export async function deliverMailing(mailingId: number) {
  const [mailing] = await db
    .select({ mailing: m, sender: schema.users.fullName })
    .from(m)
    .leftJoin(schema.users, eq(schema.users.id, m.sentById))
    .where(eq(m.id, mailingId));
  if (!mailing) return;
  const { mailing: ml, sender } = mailing;

  const files: { filename: string; content: Buffer; contentType: string }[] = [];
  for (const f of ml.attachments) {
    const bytes = await readFileBytes(f.key);
    if (bytes) files.push({ filename: f.name, content: Buffer.from(bytes), contentType: f.mime });
    else console.error("vendor mailing: attachment missing", mailingId, f.key);
  }
  const body = messageHtml(ml.message);

  const pending = await db
    .select({ vendorId: r.vendorId, email: r.email, name: v.contactName, legalName: v.legalName, code: v.code, unit: schema.businessUnits.name })
    .from(r)
    .innerJoin(v, eq(v.id, r.vendorId))
    .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, v.businessUnitId))
    .where(and(eq(r.mailingId, mailingId), eq(r.status, "PENDING")));

  for (const p of pending) {
    const html =
      `<p>Dear ${esc(p.name || p.legalName)},</p>${body}` +
      `<p>Kind regards,<br>${esc(sender ?? "ERAM")}<br>${esc(p.unit)}</p>` +
      `<p style="color:#6b7280;font-size:12px">You're receiving this as a registered ERAM supplier (${esc(p.legalName)}, vendor code ${esc(p.code)}). Reply to this email to respond.</p>`;
    const ok = await sendMail(p.email, ml.subject, ml.subject, html, { replyTo: ml.replyTo, files });
    await db
      .update(r)
      .set(ok ? { status: "SENT", sentAt: new Date(), error: null } : { status: "FAILED", error: "The mail server didn't accept it. See the server log." })
      .where(and(eq(r.mailingId, mailingId), eq(r.vendorId, p.vendorId)));
  }
}

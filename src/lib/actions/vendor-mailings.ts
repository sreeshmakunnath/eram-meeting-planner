"use server";
// Bulk emails to approved vendors. Rules and the sending loop are in src/lib/vendor-mailing.ts.
import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import type { ActionState } from "@/components/action-form";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { FormError, str, toFormError } from "@/lib/form";
import { deleteFile, putFile } from "@/lib/storage";
import { mailingFileKey } from "@/lib/storage-paths";
import {
  MAILING_MAX_BYTES,
  MAILING_MAX_FILES,
  MAILING_MAX_RECIPIENTS,
  MAILING_TYPES,
  canMailVendors,
  deliverMailing,
  mailableVendors,
  mailingScope,
} from "@/lib/vendor-mailing";

const m = schema.vendorMailings;
const r = schema.vendorMailingRecipients;

export async function sendVendorMailing(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await requireUser();
  let id: number;
  try {
    if (!canMailVendors(me)) throw new FormError("Only Admins can email vendors.");
    const vendors = await mailableVendors(me, fd.getAll("vendorIds").map(Number));
    if (!vendors.length) throw new FormError("Choose at least one active vendor.");
    if (vendors.length > MAILING_MAX_RECIPIENTS) throw new FormError(`Send to at most ${MAILING_MAX_RECIPIENTS} vendors at a time.`);
    const subject = str(fd, "subject")?.replace(/[\r\n]+/g, " ").slice(0, 200);
    if (!subject) throw new FormError("Enter a subject.");
    const message = str(fd, "message")?.slice(0, 20000);
    if (!message) throw new FormError("Enter the message.");

    const files = fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    if (files.length > MAILING_MAX_FILES) throw new FormError(`Attach at most ${MAILING_MAX_FILES} files.`);
    const total = files.reduce((s, f) => s + f.size, 0);
    if (total > MAILING_MAX_BYTES) throw new FormError("Attachments are larger than 4 MB in total. Share a large document as a link in the message instead.");
    const typed = files.map((f) => {
      const ext = f.name.toLowerCase().split(".").pop() ?? "";
      const mime = MAILING_TYPES[ext];
      if (!mime) throw new FormError(`${f.name}: attach PDF, Word, Excel, PNG or JPG files.`);
      return { file: f, ext: ext === "jpeg" ? "jpg" : ext, mime };
    });

    const [row] = await db
      .insert(m)
      .values({ subject, message, sentById: me.id, replyTo: me.email, recipientCount: vendors.length, attachments: [] })
      .returning({ id: m.id });
    id = row.id;
    const attachments: { key: string; name: string; mime: string; size: number }[] = [];
    try {
      for (const t of typed) {
        const key = mailingFileKey(id, t.file.name, t.ext);
        await putFile(key, new Uint8Array(await t.file.arrayBuffer()), t.mime);
        attachments.push({ key, name: t.file.name.replace(/[\\/\r\n]/g, "_").slice(0, 150), mime: t.mime, size: t.file.size });
      }
      if (attachments.length) await db.update(m).set({ attachments }).where(eq(m.id, id));
      await db.insert(r).values(vendors.map((v) => ({ mailingId: id, vendorId: v.id, email: v.email })));
    } catch (e) {
      // Don't leave a half-made mailing behind.
      await db.delete(m).where(eq(m.id, id));
      for (const f of attachments) await deleteFile(f.key);
      throw e;
    }
    await audit(me.id, "VENDOR_MAILING_SENT", "vendor_mailing", id, { subject, recipients: vendors.length, attachments: typed.length });
    after(() => deliverMailing(id));
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath("/vendors/emails");
  redirect(`/vendors/emails/${id}?sent=1`);
}

/** Tries again for the vendors whose email failed (and any not sent yet). */
export async function retryVendorMailing(mailingId: number): Promise<void> {
  const me = await requireUser();
  if (!canMailVendors(me)) return;
  const [row] = await db.select({ id: m.id }).from(m).where(and(eq(m.id, mailingId), mailingScope(me)));
  if (!row) return;
  await db.update(r).set({ status: "PENDING", error: null }).where(and(eq(r.mailingId, mailingId), inArray(r.status, ["FAILED"])));
  await audit(me.id, "VENDOR_MAILING_RETRIED", "vendor_mailing", mailingId, {});
  after(() => deliverMailing(mailingId));
  revalidatePath(`/vendors/emails/${mailingId}`);
}

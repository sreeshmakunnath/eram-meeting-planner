"use server";
// Monthly revenue and documents of a business unit: its Admins (and Super Admins) enter one USD figure per month
// and upload revenue sheets, monthly reports and other documents.
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import type { ActionState } from "@/components/action-form";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { requireAdmin } from "@/lib/auth";
import { FormError, int, req, str, toFormError } from "@/lib/form";
import { UNIT_DOC_EXTS, UNIT_DOC_KINDS, UNIT_DOC_TYPES, unitUploadScope, type UnitDocExt, type UnitDocKind } from "@/lib/revenue-labels";
import { deleteFile } from "@/lib/storage";
import { unitDocKey } from "@/lib/storage-paths";
import { canEnterRevenue, lastOpenMonth, yearOptions } from "@/lib/targets";
import { fileAway, takeUpload } from "@/lib/upload-request";

async function unitFor(buId: number) {
  const me = await requireAdmin();
  if (!canEnterRevenue(me, buId)) throw new FormError("You can only enter revenue for your own business units.");
  const [bu] = await db.select({ id: schema.businessUnits.id, name: schema.businessUnits.name }).from(schema.businessUnits).where(eq(schema.businessUnits.id, buId));
  if (!bu) throw new FormError("That business unit no longer exists.");
  return { me, bu };
}

/**
 * Saves the month boxes of the revenue grid (rev_<month>, note_<month>) for every month up to the current one.
 * An emptied box removes that month's figure. Each change is audited with the old and new value.
 */
export async function saveRevenue(buId: number, year: number, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { me, bu } = await unitFor(buId);
    if (!yearOptions().includes(year)) throw new FormError("Pick a year from the list.");
    const open = lastOpenMonth(year);
    if (!open) throw new FormError(`${year} hasn't started yet: revenue can be entered once a month begins.`);

    const r = schema.unitRevenue;
    const existing = new Map((await db.select().from(r).where(and(eq(r.businessUnitId, buId), eq(r.year, year)))).map((x) => [x.month, x]));
    const changes: { month: number; from: number | null; to: number | null }[] = [];
    const writes: (() => Promise<unknown>)[] = [];

    for (let m = 1; m <= open; m++) {
      if (!fd.has(`rev_${m}`)) continue;
      const raw = (str(fd, `rev_${m}`) ?? "").replace(/[$,\s]/g, "");
      const note = str(fd, `note_${m}`)?.slice(0, 500) ?? null;
      const old = existing.get(m);
      if (!raw) {
        if (old) {
          changes.push({ month: m, from: old.revenueUsd, to: null });
          writes.push(() => db.delete(r).where(eq(r.id, old.id)));
        }
        continue;
      }
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) throw new FormError(`Month ${m}: enter the revenue in USD (numbers only).`);
      if (n > 999_999_999_999) throw new FormError(`Month ${m}: that amount is too large.`);
      const usd = Math.round(n * 100) / 100;
      if (old && old.revenueUsd === usd && (old.note ?? null) === note) continue;
      if (!old || old.revenueUsd !== usd) changes.push({ month: m, from: old?.revenueUsd ?? null, to: usd });
      writes.push(() =>
        db
          .insert(r)
          .values({ businessUnitId: buId, year, month: m, revenueUsd: usd, note, enteredById: me.id, updatedById: me.id })
          .onConflictDoUpdate({ target: [r.businessUnitId, r.year, r.month], set: { revenueUsd: usd, note, updatedById: me.id, updatedAt: new Date() } }),
      );
    }
    if (!writes.length) return { ok: "Nothing changed." };
    for (const w of writes) await w();
    if (changes.length) await audit(me.id, "REVENUE_UPDATED", "business_unit", buId, { unit: bu.name, year, changes });
    revalidatePath("/revenue");
    revalidatePath("/targets/analysis");
    return { ok: changes.length ? `Saved ${changes.length} month${changes.length === 1 ? "" : "s"} for ${bu.name}.` : "Saved the notes." };
  } catch (e) {
    return toFormError(e);
  }
}

/** Attaches an uploaded file (waiting in the unit's incoming folder) as a revenue sheet, report or other document. */
export async function addUnitDocument(buId: number, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { me, bu } = await unitFor(buId);
    const year = int(fd, "year");
    if (!year || !yearOptions().includes(year)) throw new FormError("Pick the year the document is for.");
    const kind = str(fd, "kind") as UnitDocKind | null;
    if (!kind || !UNIT_DOC_KINDS.includes(kind)) throw new FormError("Pick the type of document.");
    const month = int(fd, "month");
    if (month != null && (month < 1 || month > 12)) throw new FormError("Pick a month from the list.");
    if (!month && kind !== "OTHER") throw new FormError("Pick the month this document is for.");
    const title = req(fd, "title", "Title").slice(0, 200);
    const up = await takeUpload(str(fd, "fileKey"), unitUploadScope(buId), UNIT_DOC_EXTS, (e) => UNIT_DOC_TYPES[e as UnitDocExt]?.label ?? e);
    const fileName = (str(fd, "fileName") ?? "file").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").slice(0, 255) || "file";
    const key = await unitDocKey(buId, year, month, fileName, up.ext);
    const u = schema.unitDocuments;
    const [doc] = await fileAway(up.key, key, () =>
      db
        .insert(u)
        .values({ businessUnitId: buId, year, month, kind, title, storageKey: key, fileName, mimeType: UNIT_DOC_TYPES[up.ext as UnitDocExt].mime, sizeBytes: up.size, sha256: up.sha256, uploadedById: me.id })
        .returning({ id: u.id }),
    );
    await audit(me.id, "UNIT_DOC_ADDED", "business_unit", buId, { unit: bu.name, documentId: doc.id, year, month, kind, title });
    revalidatePath("/revenue");
    return { ok: `Added ${title}.` };
  } catch (e) {
    return toFormError(e);
  }
}

export async function deleteUnitDocument(docId: number) {
  const me = await requireAdmin();
  const u = schema.unitDocuments;
  const [doc] = await db.select().from(u).where(eq(u.id, docId));
  if (!doc || !canEnterRevenue(me, doc.businessUnitId)) return;
  await db.delete(u).where(eq(u.id, docId));
  await deleteFile(doc.storageKey);
  await audit(me.id, "UNIT_DOC_DELETED", "business_unit", doc.businessUnitId, { documentId: doc.id, year: doc.year, month: doc.month, kind: doc.kind, title: doc.title });
  revalidatePath("/revenue");
}

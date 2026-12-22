"use server";
// Document approvals. Only actions are exported from this file (every export is callable from the browser).
import { and, eq, gt, gte, inArray, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { PDFDocument } from "pdf-lib";
import type { ActionState } from "@/components/action-form";
import { db, schema } from "@/db";
import { MAX_APPROVERS, MAX_SIGNATURE_BYTES, type StepSpec } from "@/lib/approval-labels";
import {
  approverCandidates,
  finishApprovedPdf,
  inspectPdf,
  loadApprovalDoc,
  myPendingStep,
  newVerifyCode,
  notifyApprovalOutcome,
  notifyApprovalTurn,
  ownsApprovalDoc,
  stampSignature,
  type LoadedApprovalDoc,
} from "@/lib/approvals";
import { audit } from "@/lib/audit";
import { assertDocApprovals } from "@/lib/features";
import { isSuperAdmin, requireUser, type SessionUser } from "@/lib/auth";
import { FormError, int, req, str, toFormError } from "@/lib/form";
import { verifyPassword } from "@/lib/password";
import { approvalUploadScope } from "@/lib/approval-labels";
import { deleteFile, putFile, readFileBytes, sha256 } from "@/lib/storage";
import { approvalFileKey, signatureFileKey } from "@/lib/storage-paths";
import { fileAway, takeUpload } from "@/lib/upload-request";

const d = schema.approvalDocuments;
const s = schema.approvalSteps;
const ENTITY = "approval_doc";

/** An uploaded PDF the person may attach: in their own incoming folder (each upload can be used once). */
async function claimUpload(me: SessionUser, key: string | null) {
  const up = await takeUpload(key, approvalUploadScope(me.id), ["pdf"]);
  const { pageCount } = await inspectPdf(up.bytes);
  return { key: up.key, size: up.size, pageCount, hash: up.sha256 };
}

const cleanName = (n: string | null) => (n ?? "document.pdf").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").slice(0, 200) || "document.pdf";

async function loadOwnDraft(me: SessionUser, id: number) {
  const doc = await loadApprovalDoc(id);
  if (!doc || !ownsApprovalDoc(me, doc)) throw new FormError("Only the person who uploaded this document can change it.");
  if (doc.status !== "DRAFT") throw new FormError("This document has been sent, so it can't be changed.");
  return doc;
}

/** New draft from an uploaded PDF. With `revisionOf`, copies the approvers and boxes of a rejected or cancelled one. */
export async function createApprovalDraft(_: ActionState, fd: FormData): Promise<ActionState> {
  assertDocApprovals();
  const me = await requireUser();
  let id: number;
  try {
    const title = req(fd, "title", "Title").slice(0, 200);
    const description = str(fd, "description")?.slice(0, 2000) ?? null;
    const buId = int(fd, "businessUnitId");
    const allowed = isSuperAdmin(me) && buId ? true : !!buId && me.buIds.includes(buId);
    if (!buId || !allowed) throw new FormError("Choose one of your business units.");
    const [bu] = await db.select({ id: schema.businessUnits.id }).from(schema.businessUnits).where(and(eq(schema.businessUnits.id, buId), eq(schema.businessUnits.active, true)));
    if (!bu) throw new FormError("Choose one of your business units.");

    const revisionOf = int(fd, "revisionOf");
    let copySteps: (typeof s.$inferSelect)[] = [];
    if (revisionOf) {
      const old = await loadApprovalDoc(revisionOf);
      if (!old || !ownsApprovalDoc(me, old) || !["REJECTED", "CANCELLED"].includes(old.status)) throw new FormError("Only a rejected or cancelled document of yours can be revised.");
      copySteps = old.steps;
    }

    const file = await claimUpload(me, str(fd, "fileKey"));
    const fileName = cleanName(str(fd, "fileName"));
    const [row] = await db
      .insert(d)
      .values({
        title,
        description,
        ownerId: me.id,
        businessUnitId: buId,
        fileKey: file.key,
        fileName,
        fileSize: file.size,
        pageCount: file.pageCount,
        originalSha256: file.hash,
        revisionOfId: revisionOf ?? null,
      })
      .returning({ id: d.id });
    id = row.id;
    // File the PDF under the unit and the uploader's own folder, now that the document has a number.
    const key = await approvalFileKey({ id, businessUnitId: buId, ownerId: me.id }, "original", fileName);
    try {
      await fileAway(file.key, key, () => db.update(d).set({ fileKey: key }).where(eq(d.id, id)));
    } catch (e) {
      await db.delete(d).where(eq(d.id, id));
      throw e;
    }
    if (copySteps.length) {
      // Keep approvers who are still active; keep a box only if its page still exists.
      const active = await db.select({ id: schema.users.id }).from(schema.users).where(and(inArray(schema.users.id, copySteps.map((x) => x.approverId)), eq(schema.users.status, "ACTIVE")));
      const keep = copySteps.filter((x) => active.some((a) => a.id === x.approverId));
      if (keep.length)
        await db.insert(s).values(
          keep.map((x, i) => {
            const fits = x.page != null && x.page <= file.pageCount;
            return { documentId: id, stepOrder: i + 1, approverId: x.approverId, page: fits ? x.page : null, x: fits ? x.x : null, y: fits ? x.y : null, width: fits ? x.width : null, height: fits ? x.height : null };
          }),
        );
    }
    await audit(me.id, "DOC_UPLOADED", ENTITY, id, { title, file: cleanName(str(fd, "fileName")), revisionOf: revisionOf ?? undefined });
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath("/approvals");
  redirect(`/approvals/${id}/setup`);
}

/** Swap the PDF of a draft. Boxes on pages the new file doesn't have are cleared. */
export async function replaceApprovalFile(id: number, _: ActionState, fd: FormData): Promise<ActionState> {
  assertDocApprovals();
  const me = await requireUser();
  try {
    const doc = await loadOwnDraft(me, id);
    const file = await claimUpload(me, str(fd, "fileKey"));
    const fileName = cleanName(str(fd, "fileName"));
    const key = await approvalFileKey(doc, "original", fileName);
    await fileAway(file.key, key, () =>
      db.transaction(async (tx) => {
        await tx.update(d).set({ fileKey: key, fileName, fileSize: file.size, pageCount: file.pageCount, originalSha256: file.hash }).where(eq(d.id, id));
        await tx
          .update(s)
          .set({ page: null, x: null, y: null, width: null, height: null })
          .where(and(eq(s.documentId, id), gt(s.page, file.pageCount)));
      }),
    );
    await deleteFile(doc.fileKey);
    await audit(me.id, "DOC_REPLACED", ENTITY, id, { file: fileName });
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath(`/approvals/${id}`);
  return { ok: "File replaced. Check the signature boxes before sending." };
}

export async function updateApprovalDetails(id: number, _: ActionState, fd: FormData): Promise<ActionState> {
  assertDocApprovals();
  const me = await requireUser();
  try {
    await loadOwnDraft(me, id);
    const title = req(fd, "title", "Title").slice(0, 200);
    const description = str(fd, "description")?.slice(0, 2000) ?? null;
    await db.update(d).set({ title, description }).where(eq(d.id, id));
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath(`/approvals/${id}`);
  return { ok: "Saved." };
}

export async function deleteApprovalDraft(id: number) {
  assertDocApprovals();
  const me = await requireUser();
  const doc = await loadApprovalDoc(id);
  if (!doc || !ownsApprovalDoc(me, doc) || doc.status !== "DRAFT") redirect(`/approvals/${id}?msg=denied`);
  await db.delete(d).where(and(eq(d.id, id), eq(d.status, "DRAFT")));
  await deleteFile(doc.fileKey);
  await audit(me.id, "DOC_DELETED", ENTITY, id, { title: doc.title });
  revalidatePath("/approvals");
  redirect("/approvals?tab=mine&msg=deleted");
}

/** Page sizes (user space, CropBox) so boxes can be checked against the page they sit on. */
async function pageBoxes(doc: LoadedApprovalDoc) {
  const bytes = await readFileBytes(doc.fileKey);
  if (!bytes) throw new FormError("The PDF is missing. Replace the file and try again.");
  if (sha256(bytes) !== doc.originalSha256) throw new FormError("The stored PDF doesn't match what was uploaded. Replace the file and try again.");
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  return pdf.getPages().map((p) => p.getCropBox());
}

/**
 * Saves the approvers (in order) and their boxes from the editor. With `send`, every approver needs a box and the
 * document goes to the first approver.
 */
export async function saveApprovalSetup(id: number, steps: StepSpec[], send: boolean): Promise<{ error?: string; ok?: string; redirect?: string }> {
  assertDocApprovals();
  const me = await requireUser();
  try {
    const doc = await loadOwnDraft(me, id);
    if (!Array.isArray(steps)) throw new FormError("Nothing to save.");
    if (steps.length > MAX_APPROVERS) throw new FormError(`At most ${MAX_APPROVERS} approvers.`);
    if (send && !steps.length) throw new FormError("Add at least one approver.");
    const ids = steps.map((x) => Number(x.approverId));
    if (ids.some((n) => !Number.isInteger(n)) || new Set(ids).size !== ids.length) throw new FormError("Each approver can appear only once.");
    const { people } = await approverCandidates(me.id, doc.businessUnitId);
    if (ids.some((n) => !people.some((p) => p.id === n))) throw new FormError("One of the approvers can't approve documents of this business unit.");

    const pages = steps.some((x) => x.box) ? await pageBoxes(doc) : [];
    const clean = steps.map((st, i) => {
      const b = st.box;
      if (!b) {
        if (send) throw new FormError(`Place a signature box for approver ${i + 1}.`);
        return { approverId: ids[i], page: null, x: null, y: null, width: null, height: null };
      }
      const nums = [b.page, b.x, b.y, b.width, b.height].map(Number);
      if (nums.some((n) => !Number.isFinite(n))) throw new FormError("A signature box is invalid. Place it again.");
      const [page, x, y, w, h] = nums;
      const crop = pages[page - 1];
      if (!Number.isInteger(page) || !crop) throw new FormError("A signature box is on a page that doesn't exist.");
      if (w < 40 || h < 20) throw new FormError(`The box for approver ${i + 1} is too small.`);
      const slack = 1;
      if (x < crop.x - slack || y < crop.y - slack || x + w > crop.x + crop.width + slack || y + h > crop.y + crop.height + slack)
        throw new FormError(`The box for approver ${i + 1} goes off the page.`);
      return { approverId: ids[i], page, x, y, width: w, height: h };
    });

    await db.transaction(async (tx) => {
      // Re-check inside the transaction: the draft may have been sent from another tab.
      const [cur] = await tx.select({ status: d.status }).from(d).where(eq(d.id, id)).for("update");
      if (cur?.status !== "DRAFT") throw new FormError("This document has already been sent.");
      await tx.delete(s).where(eq(s.documentId, id));
      if (clean.length)
        await tx.insert(s).values(clean.map((c, i) => ({ documentId: id, stepOrder: i + 1, ...c, status: send ? (i === 0 ? ("PENDING" as const) : ("WAITING" as const)) : ("WAITING" as const) })));
      if (send) await tx.update(d).set({ status: "IN_PROGRESS", sentAt: new Date(), verifyCode: newVerifyCode() }).where(eq(d.id, id));
      else await tx.update(d).set({ updatedAt: new Date() }).where(eq(d.id, id));
    });

    if (send) {
      await audit(me.id, "DOC_SENT", ENTITY, id, { title: doc.title, approvers: ids });
      await notifyApprovalTurn({ id, title: doc.title, ownerName: doc.ownerName }, ids[0], me.id);
    }
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath("/approvals");
  revalidatePath(`/approvals/${id}`);
  return send ? { ok: "Sent for approval.", redirect: `/approvals/${id}?msg=sent` } : { ok: "Saved." };
}

const PASSWORD_TRIES = 5,
  PASSWORD_WINDOW_MIN = 15;

/** Approving needs the person's password again, so an unlocked, unattended laptop can't be used to sign. */
async function confirmPassword(me: SessionUser, password: string | null) {
  const since = new Date(Date.now() - PASSWORD_WINDOW_MIN * 60_000);
  const [tries] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.auditLogs)
    .where(and(eq(schema.auditLogs.userId, me.id), eq(schema.auditLogs.action, "APPROVE_PASSWORD_FAILED"), gte(schema.auditLogs.createdAt, since)));
  if ((tries?.n ?? 0) >= PASSWORD_TRIES) throw new FormError(`Too many wrong passwords. Try again in ${PASSWORD_WINDOW_MIN} minutes.`);
  if (!password) throw new FormError("Enter your password to approve.");
  const [u] = await db.select({ hash: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, me.id));
  if (!u?.hash) throw new FormError("Set a password for your account first (Forgot password on the sign-in page).");
  if (!(await verifyPassword(password, u.hash))) {
    await audit(me.id, "APPROVE_PASSWORD_FAILED", "user", me.id);
    throw new FormError("That password is wrong.");
  }
}

export async function approveApprovalStep(id: number, _: ActionState, fd: FormData): Promise<ActionState> {
  assertDocApprovals();
  const me = await requireUser();
  let done = false;
  try {
    const doc = await loadApprovalDoc(id);
    const step = doc && myPendingStep(me, doc);
    if (!doc || !step) throw new FormError("This document isn't waiting for your approval.");
    await confirmPassword(me, typeof fd.get("password") === "string" ? (fd.get("password") as string) : null);
    if (step.page == null || step.x == null || step.y == null || step.width == null || step.height == null) throw new FormError("Your signature box is missing. Ask the sender to resend the document.");
    const [u] = await db.select({ key: schema.users.signatureKey, name: schema.users.fullName }).from(schema.users).where(eq(schema.users.id, me.id));
    const sig = u?.key ? await readFileBytes(u.key) : null;
    if (!sig) throw new FormError("Add your signature on your profile first.");
    const remarks = str(fd, "remarks")?.slice(0, 1000) ?? null;

    const prevKey = doc.signedKey;
    const current = await readFileBytes(prevKey ?? doc.fileKey);
    if (!current) throw new FormError("The PDF is missing. Ask the sender to resend it.");
    if (!prevKey && sha256(current) !== doc.originalSha256) throw new FormError("The stored PDF doesn't match what was sent. Ask the sender to resend it.");
    if (prevKey && doc.signedSha256 && sha256(current) !== doc.signedSha256) throw new FormError("The signed PDF doesn't match its record. Contact an Admin.");

    // Documents sent before verify codes existed get one now.
    let verifyCode = doc.verifyCode;
    if (!verifyCode) {
      verifyCode = newVerifyCode();
      const [set] = await db.update(d).set({ verifyCode }).where(and(eq(d.id, id), isNull(d.verifyCode))).returning({ code: d.verifyCode });
      if (!set) verifyCode = (await db.select({ code: d.verifyCode }).from(d).where(eq(d.id, id)))[0]?.code ?? null;
    }

    const at = new Date();
    const next = doc.steps.find((x) => x.stepOrder > step.stepOrder);
    let signed = await stampSignature(current, { page: step.page, x: step.x, y: step.y, width: step.width, height: step.height }, sig, u.name, at, verifyCode);
    let sealed = false;
    if (!next) {
      // Last approver: add the certificate page and Eram's digital seal.
      const approvers = doc.steps.map((x) => ({
        order: x.stepOrder,
        name: x.id === step.id ? u.name : x.approverName,
        email: x.approverEmail,
        at: x.id === step.id ? at : (x.actedAt ?? at),
        remarks: x.id === step.id ? remarks : x.remarks,
      }));
      try {
        ({ bytes: signed, sealed } = await finishApprovedPdf(signed, {
          title: doc.title,
          fileName: doc.fileName,
          pageCount: doc.pageCount,
          originalSha256: doc.originalSha256,
          unitName: doc.unitName,
          ownerName: doc.ownerName,
          sentAt: doc.sentAt,
          completedAt: at,
          verifyCode: verifyCode!,
          approvers,
        }));
      } catch (e) {
        console.error("sealing failed", id, e);
        throw new FormError("The document couldn't be sealed (the seal certificate isn't set up correctly). Nothing was signed. Tell an Admin.");
      }
    }
    const outputSha = sha256(signed);
    const key = await approvalFileKey(doc, "signed", doc.fileName);
    await putFile(key, signed, "application/pdf");

    const ok = await db.transaction(async (tx) => {
      const claimed = await tx
        .update(s)
        .set({ status: "APPROVED", remarks, actedAt: at, outputSha256: outputSha })
        .where(and(eq(s.id, step.id), eq(s.status, "PENDING"), eq(s.approverId, me.id)))
        .returning({ id: s.id });
      if (!claimed.length) return false;
      const moved = await tx
        .update(d)
        .set({ signedKey: key, signedSha256: outputSha, ...(next ? {} : { status: "APPROVED" as const, completedAt: at, sealed }) })
        .where(and(eq(d.id, id), eq(d.status, "IN_PROGRESS"), prevKey ? eq(d.signedKey, prevKey) : isNull(d.signedKey)))
        .returning({ id: d.id });
      if (!moved.length) {
        tx.rollback();
        return false;
      }
      if (next) await tx.update(s).set({ status: "PENDING" }).where(eq(s.id, next.id));
      return true;
    }).catch((e) => {
      if ((e as Error)?.name === "TransactionRollbackError") return false;
      throw e;
    });
    if (!ok) {
      await deleteFile(key);
      throw new FormError("This document changed while you were signing (it may have been cancelled or already signed). Reload the page.");
    }
    if (prevKey) await deleteFile(prevKey); // the new copy has every earlier signature too

    await audit(me.id, "DOC_APPROVED", ENTITY, id, { title: doc.title, step: step.stepOrder, remarks: remarks ?? undefined });
    if (next) await notifyApprovalTurn({ id, title: doc.title, ownerName: doc.ownerName }, next.approverId, me.id);
    else {
      await audit(me.id, "DOC_COMPLETED", ENTITY, id, { title: doc.title, sealed });
      await notifyApprovalOutcome(doc, { id: me.id, name: u.name }, { approved: true });
    }
    done = true;
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath("/approvals");
  revalidatePath(`/approvals/${id}`);
  if (done) redirect(`/approvals/${id}?msg=approved`);
  return undefined;
}

export async function rejectApprovalStep(id: number, _: ActionState, fd: FormData): Promise<ActionState> {
  assertDocApprovals();
  const me = await requireUser();
  try {
    const doc = await loadApprovalDoc(id);
    const step = doc && myPendingStep(me, doc);
    if (!doc || !step) throw new FormError("This document isn't waiting for your approval.");
    const remarks = req(fd, "remarks", "A reason for rejecting").slice(0, 1000);
    const at = new Date();
    const ok = await db.transaction(async (tx) => {
      const claimed = await tx
        .update(s)
        .set({ status: "REJECTED", remarks, actedAt: at })
        .where(and(eq(s.id, step.id), eq(s.status, "PENDING"), eq(s.approverId, me.id)))
        .returning({ id: s.id });
      if (!claimed.length) return false;
      await tx.update(d).set({ status: "REJECTED", completedAt: at }).where(eq(d.id, id));
      return true;
    });
    if (!ok) throw new FormError("This document changed in the meantime. Reload the page.");
    await audit(me.id, "DOC_REJECTED", ENTITY, id, { title: doc.title, step: step.stepOrder, remarks });
    await notifyApprovalOutcome(doc, { id: me.id, name: me.name }, { approved: false, remarks });
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath("/approvals");
  revalidatePath(`/approvals/${id}`);
  redirect(`/approvals/${id}?msg=rejected`);
}

/** The owner stops a document that's in progress. Signatures already given stay in its history. */
export async function cancelApproval(id: number) {
  assertDocApprovals();
  const me = await requireUser();
  const doc = await loadApprovalDoc(id);
  if (!doc || !ownsApprovalDoc(me, doc) || doc.status !== "IN_PROGRESS") redirect(`/approvals/${id}?msg=denied`);
  const at = new Date();
  await db.transaction(async (tx) => {
    await tx.update(d).set({ status: "CANCELLED", completedAt: at }).where(and(eq(d.id, id), eq(d.status, "IN_PROGRESS")));
    await tx.update(s).set({ status: "WAITING" }).where(and(eq(s.documentId, id), eq(s.status, "PENDING")));
  });
  await audit(me.id, "DOC_CANCELLED", ENTITY, id, { title: doc.title });
  revalidatePath("/approvals");
  revalidatePath(`/approvals/${id}`);
  redirect(`/approvals/${id}?msg=cancelled`);
}

/** Saves the person's signature: a PNG data URL drawn or converted in the browser. */
export async function saveSignature(_: ActionState, fd: FormData): Promise<ActionState> {
  assertDocApprovals();
  const me = await requireUser();
  try {
    const data = str(fd, "signature");
    const m = data?.match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
    if (!m) throw new FormError("Draw or upload your signature first.");
    const bytes = new Uint8Array(Buffer.from(m[1], "base64"));
    if (bytes.length > MAX_SIGNATURE_BYTES) throw new FormError("That signature image is too large. Use a smaller image.");
    try {
      const test = await PDFDocument.create();
      await test.embedPng(bytes);
    } catch {
      throw new FormError("That image couldn't be read. Try another one.");
    }
    const key = await signatureFileKey(me.id);
    await putFile(key, bytes, "image/png");
    const [old] = await db.select({ key: schema.users.signatureKey }).from(schema.users).where(eq(schema.users.id, me.id));
    await db.update(schema.users).set({ signatureKey: key }).where(eq(schema.users.id, me.id));
    if (old?.key) await deleteFile(old.key);
    await audit(me.id, "SIGNATURE_SET", "user", me.id);
  } catch (e) {
    return toFormError(e);
  }
  revalidatePath("/profile");
  return { ok: "Signature saved." };
}

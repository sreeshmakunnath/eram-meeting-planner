// Document approvals: who can see a document, lists, approver choices, PDF checks, signature stamping and
// the notices to approvers and owners. A document is seen only by its owner, its approvers and Super Admins.
import { and, asc, desc, eq, exists, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import QRCode from "qrcode";
import { db, schema } from "@/db";
import { formatVerifyCode, VERIFY_ALPHABET, type ApprovalDocStatus } from "./approval-labels";
import { isSuperAdmin, type SessionUser } from "./auth";
import { FormError } from "./form";
import { appUrl, button, esc, sendMail } from "./mail";
import { notify } from "./notifications";
import { addSealPlaceholder, checkSeal, sealConfig, signSealed } from "./seal";
import { sha256 } from "./storage";

const d = schema.approvalDocuments;
const s = schema.approvalSteps;

/** Owner, any approver of it, or a Super Admin. As a filter on approval_documents. */
export function approvalDocVisibleTo(me: SessionUser): SQL | undefined {
  if (isSuperAdmin(me)) return undefined;
  return or(eq(d.ownerId, me.id), exists(db.select({ one: sql`1` }).from(s).where(and(eq(s.documentId, d.id), eq(s.approverId, me.id)))));
}

export async function loadApprovalDoc(id: number) {
  const [doc] = await db
    .select({
      doc: d,
      ownerName: schema.users.fullName,
      unitName: schema.businessUnits.name,
    })
    .from(d)
    .innerJoin(schema.users, eq(schema.users.id, d.ownerId))
    .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, d.businessUnitId))
    .where(eq(d.id, id));
  if (!doc) return null;
  const steps = await db
    .select({
      step: s,
      approverName: schema.users.fullName,
      approverEmail: schema.users.email,
      approverActive: sql<boolean>`${schema.users.status} = 'ACTIVE'`,
      hasSignature: sql<boolean>`${schema.users.signatureKey} is not null`,
    })
    .from(s)
    .innerJoin(schema.users, eq(schema.users.id, s.approverId))
    .where(eq(s.documentId, id))
    .orderBy(asc(s.stepOrder));
  return { ...doc.doc, ownerName: doc.ownerName, unitName: doc.unitName, steps: steps.map((r) => ({ ...r.step, approverName: r.approverName, approverEmail: r.approverEmail, approverActive: r.approverActive, hasSignature: r.hasSignature })) };
}
export type LoadedApprovalDoc = NonNullable<Awaited<ReturnType<typeof loadApprovalDoc>>>;

export const canSeeApprovalDoc = (me: SessionUser, doc: LoadedApprovalDoc) =>
  isSuperAdmin(me) || doc.ownerId === me.id || doc.steps.some((x) => x.approverId === me.id);

/** Only the owner changes a draft, sends it or cancels it. */
export const ownsApprovalDoc = (me: SessionUser, doc: { ownerId: number }) => doc.ownerId === me.id;

/** The step waiting on this person right now, if any. */
export const myPendingStep = (me: SessionUser, doc: LoadedApprovalDoc) =>
  doc.status === "IN_PROGRESS" ? doc.steps.find((x) => x.status === "PENDING" && x.approverId === me.id) ?? null : null;

export type ApprovalTab = "waiting" | "mine" | "done";

/** The list for one tab of /approvals. */
export async function listApprovalDocs(me: SessionUser, tab: ApprovalTab) {
  const pendingOnMe = exists(db.select({ one: sql`1` }).from(s).where(and(eq(s.documentId, d.id), eq(s.approverId, me.id), eq(s.status, "PENDING"))));
  const open: ApprovalDocStatus[] = ["DRAFT", "IN_PROGRESS"];
  const where =
    tab === "waiting"
      ? and(eq(d.status, "IN_PROGRESS"), pendingOnMe)
      : tab === "mine"
        ? and(eq(d.ownerId, me.id), inArray(d.status, open))
        : and(approvalDocVisibleTo(me), inArray(d.status, ["APPROVED", "REJECTED", "CANCELLED"]));
  return db
    .select({
      id: d.id,
      title: d.title,
      status: d.status,
      fileName: d.fileName,
      ownerName: schema.users.fullName,
      createdAt: d.createdAt,
      sentAt: d.sentAt,
      completedAt: d.completedAt,
      steps: sql<number>`(select count(*)::int from approval_steps x where x.document_id = ${d.id})`,
      approved: sql<number>`(select count(*)::int from approval_steps x where x.document_id = ${d.id} and x.status = 'APPROVED')`,
      currentApprover: sql<string | null>`(select u.full_name from approval_steps x join users u on u.id = x.approver_id where x.document_id = ${d.id} and x.status = 'PENDING' limit 1)`,
    })
    .from(d)
    .innerJoin(schema.users, eq(schema.users.id, d.ownerId))
    .where(where)
    .orderBy(desc(tab === "done" ? d.completedAt : d.updatedAt))
    .limit(200);
}

/** How many documents wait on this person (sidebar badge, dashboard). */
export async function approvalsWaitingCount(userId: number) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s)
    .innerJoin(d, eq(d.id, s.documentId))
    .where(and(eq(s.approverId, userId), eq(s.status, "PENDING"), eq(d.status, "IN_PROGRESS")));
  return r?.n ?? 0;
}

/**
 * People the owner may pick as approvers: active members of the document's business unit, the owner's direct
 * managers, and Super Admins. Never the owner. The owner's direct managers come first, as the suggestion.
 */
export async function approverCandidates(ownerId: number, businessUnitId: number) {
  const u = schema.users;
  const managers = await db.select({ id: schema.userManagers.managerId }).from(schema.userManagers).where(eq(schema.userManagers.userId, ownerId));
  const managerIds = managers.map((m) => m.id);
  const rows = await db
    .select({ id: u.id, name: u.fullName, email: u.email, designation: u.designation })
    .from(u)
    .where(
      and(
        eq(u.status, "ACTIVE"),
        ne(u.id, ownerId),
        or(
          eq(u.role, "SUPER_ADMIN"),
          exists(db.select({ one: sql`1` }).from(schema.userBusinessUnits).where(and(eq(schema.userBusinessUnits.userId, u.id), eq(schema.userBusinessUnits.businessUnitId, businessUnitId)))),
          managerIds.length ? inArray(u.id, managerIds) : undefined,
        ),
      ),
    )
    .orderBy(asc(u.fullName));
  return { people: rows, managerIds: managerIds.filter((id) => rows.some((r) => r.id === id)) };
}

// ---------- PDF handling ----------

/** Checks an uploaded file is a PDF we can sign. Returns its page count. */
export async function inspectPdf(bytes: Uint8Array) {
  if (bytes.length < 5 || new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-") throw new FormError("That file isn't a PDF.");
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    throw new FormError("That PDF couldn't be read. Try saving it again as a PDF and re-uploading.");
  }
  if (pdf.isEncrypted) throw new FormError("That PDF is password-protected or locked. Upload an unlocked copy.");
  const pageCount = pdf.getPageCount();
  if (!pageCount) throw new FormError("That PDF has no pages.");
  return { pageCount };
}

/** Helvetica can only draw Latin-1 text; anything else becomes "?". */
const latin = (t: string) =>
  t
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\u2022/g, "*")
    .replace(/[^\x20-\x7e\xa0-\xff]/g, "?");

const fmtStamp = (at: Date) =>
  `${new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh" }).format(at)} (AST)`;

/**
 * The box's frame as the page is shown on screen: origin at its bottom-left, `u` pointing right and `v` up, in
 * user space. A page with /Rotate is shown turned clockwise, so the frame is turned with it.
 */
function screenFrame(page: PDFPage, box: { x: number; y: number; width: number; height: number }) {
  const r = (((page.getRotation().angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const x0 = box.x,
    y0 = box.y,
    x1 = box.x + box.width,
    y1 = box.y + box.height;
  switch (r) {
    case 90:
      return { r, ox: x1, oy: y0, u: [0, 1], v: [-1, 0], W: box.height, H: box.width };
    case 180:
      return { r, ox: x1, oy: y1, u: [-1, 0], v: [0, -1], W: box.width, H: box.height };
    case 270:
      return { r, ox: x0, oy: y1, u: [0, -1], v: [1, 0], W: box.height, H: box.width };
    default:
      return { r: 0, ox: x0, oy: y0, u: [1, 0], v: [0, 1], W: box.width, H: box.height };
  }
}

/** A new random verify code (stored form, no dashes). */
export const newVerifyCode = () => Array.from({ length: 12 }, () => VERIFY_ALPHABET[randomInt(VERIFY_ALPHABET.length)]).join("");
export const verifyUrl = (code: string) => appUrl(`/verify/${code}`);
const qrPng = async (code: string) => new Uint8Array(await QRCode.toBuffer(verifyUrl(code), { type: "png", errorCorrectionLevel: "M", margin: 1, width: 300 }));

/**
 * Stamps a signature into a box: the signature image fitted into the top of the box, then the signer's name and
 * the date and time underneath. With `verifyCode`, the code goes under them and, if the box is wide enough, a QR
 * code linking to the verify page sits on the right. Returns the new PDF bytes.
 */
export async function stampSignature(
  pdfBytes: Uint8Array,
  box: { page: number; x: number; y: number; width: number; height: number },
  signaturePng: Uint8Array,
  signer: string,
  at: Date,
  verifyCode?: string | null,
) {
  const pdf = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const page = pdf.getPage(box.page - 1);
  const f = screenFrame(page, box);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const img = await pdf.embedPng(signaturePng);

  const pad = Math.min(4, f.W * 0.04);
  const size = Math.max(5, Math.min(9, f.H * 0.14));
  const codeSize = Math.max(4.5, size * 0.75);
  const textH = size * 2.3 + (verifyCode ? codeSize * 1.1 : 0); // name, date and time, and the code
  const at2 = (a: number, b: number) => ({ x: f.ox + a * f.u[0] + b * f.v[0], y: f.oy + a * f.u[1] + b * f.v[1] });
  const rotate = degrees(f.r);

  // QR: on the right, the full height of the box, when that leaves room for the rest; in a tall, narrow box,
  // at the top above the signature; otherwise left out (the code text is still there).
  let qrSide = 0,
    qrTop = 0;
  if (verifyCode) {
    if (f.H - 2 * pad >= 36 && f.W - (f.H - 2 * pad) - 3 * pad >= 70) qrSide = f.H - 2 * pad;
    else {
      const side = Math.min(f.W - 2 * pad, (f.H - textH - 3 * pad) * 0.5);
      if (side >= 36) qrTop = side;
    }
  }
  if (verifyCode && (qrSide || qrTop)) {
    const qr = await pdf.embedPng(await qrPng(verifyCode));
    const side = qrSide || qrTop;
    page.drawImage(qr, { ...(qrSide ? at2(f.W - pad - side, pad) : at2((f.W - side) / 2, f.H - pad - side)), width: side, height: side, rotate });
  }
  const contentW = f.W - 2 * pad - (qrSide ? qrSide + pad : 0);

  // Signature image: as large as fits above the text (and below a top QR), keeping its shape, centred.
  const room = { w: contentW, h: Math.max(1, f.H - textH - 2 * pad - (qrTop ? qrTop + pad : 0)) };
  const scale = Math.min(room.w / img.width, room.h / img.height);
  const iw = img.width * scale,
    ih = img.height * scale;
  page.drawImage(img, { ...at2(pad + (room.w - iw) / 2, pad + textH + (room.h - ih) / 2), width: iw, height: ih, rotate });

  /** Text that fits the width: shrunk down to `minRatio` of its size first, then cut with "..." if `cut`. */
  const fit = (t: string, fnt: PDFFont, sz: number, minRatio: number, cut = true) => {
    const full = latin(t);
    const max = contentW;
    const w = fnt.widthOfTextAtSize(full, sz);
    if (w <= max) return { text: full, size: sz };
    const smaller = Math.max(sz * minRatio, (sz * max) / w);
    if (fnt.widthOfTextAtSize(full, smaller) <= max || !cut) return { text: full, size: smaller };
    let out = full;
    while (out.length > 1 && fnt.widthOfTextAtSize(`${out}...`, smaller) > max) out = out.slice(0, -1);
    return { text: `${out}...`, size: smaller };
  };
  const ink = rgb(0.1, 0.15, 0.3);
  const base = verifyCode ? codeSize * 1.1 : 0;
  if (verifyCode) {
    // The code must never be cut: drop the label, then shrink as far as needed.
    const full = fit(`Verify: ${formatVerifyCode(verifyCode)}`, font, codeSize, 0.8);
    const c = full.text.endsWith("...") ? fit(formatVerifyCode(verifyCode), font, codeSize, 0, false) : full;
    page.drawText(c.text, { ...at2(pad, pad), size: c.size, font, color: rgb(0.35, 0.38, 0.45), rotate });
  }
  const name = fit(signer, bold, size, 0.8);
  page.drawText(name.text, { ...at2(pad, pad + base + size * 1.15), size: name.size, font: bold, color: ink, rotate });
  const when = fit(fmtStamp(at), font, size * 0.9, 0.7);
  page.drawText(when.text, { ...at2(pad, pad + base), size: when.size, font, color: ink, rotate });

  return pdf.save({ useObjectStreams: false });
}

/** Splits text into lines that fit `width` (long words are broken). */
function wrap(text: string, font: PDFFont, size: number, width: number) {
  const lines: string[] = [];
  for (const para of latin(text).split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let w = word;
      while (font.widthOfTextAtSize(w, size) > width) {
        let cut = w.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(w.slice(0, cut), size) > width) cut--;
        if (line) lines.push(line);
        lines.push(w.slice(0, cut));
        line = "";
        w = w.slice(cut);
      }
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else {
        lines.push(line);
        line = w;
      }
    }
    lines.push(line);
  }
  return lines;
}

export type CertificateInfo = {
  title: string;
  fileName: string;
  pageCount: number;
  originalSha256: string;
  unitName: string;
  ownerName: string;
  sentAt: Date | null;
  completedAt: Date;
  verifyCode: string;
  approvers: { order: number; name: string; email: string; at: Date; remarks: string | null }[];
};

/**
 * The final step of an approval: appends an "Approval certificate" page (who approved, when, the original file's
 * fingerprint, the verify code) and, when a seal certificate is configured, digitally seals the whole PDF.
 * Nothing may change the file after this, or the seal breaks.
 */
export async function finishApprovedPdf(pdfBytes: Uint8Array, info: CertificateInfo) {
  const seal = sealConfig(); // throws if configured but broken: better to stop than to produce an unsealed copy
  const pdf = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const qr = await pdf.embedPng(await qrPng(info.verifyCode));
  const navy = rgb(0.06, 0.11, 0.29),
    grey = rgb(0.38, 0.42, 0.5),
    line = rgb(0.82, 0.85, 0.9);
  const W = 595.28,
    H = 841.89,
    M = 50,
    footer = 170; // room kept at the bottom of the last page for the verify block

  let page = pdf.addPage([W, H]);
  let y = H - M;
  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = H - M;
    page.drawText("Approval certificate (continued)", { x: M, y: y - 12, size: 11, font: bold, color: navy });
    y -= 30;
  };
  const text = (t: string, x: number, size: number, f = font, color = navy) => page.drawText(latin(t), { x, y, size, font: f, color });

  page.drawText("Approval certificate", { x: M, y: y - 18, size: 20, font: bold, color: navy });
  y -= 36;
  text("Added by Eram Meeting Planner when the last approver signed.", M, 9, font, grey);
  y -= 26;

  const rows: [string, string][] = [
    ["Document", info.title],
    ["File", `${info.fileName} (${info.pageCount} page${info.pageCount === 1 ? "" : "s"} before this certificate)`],
    ["Business unit", info.unitName],
    ["Sent by", `${info.ownerName}${info.sentAt ? `, ${fmtStamp(info.sentAt)}` : ""}`],
    ["Approved", fmtStamp(info.completedAt)],
    ["Original file SHA-256", info.originalSha256],
  ];
  for (const [k, v] of rows) {
    const lines = wrap(v, k.includes("SHA") ? font : bold, k.includes("SHA") ? 8 : 10, W - 2 * M - 130);
    text(k, M, 9, font, grey);
    for (const l of lines) {
      page.drawText(l, { x: M + 130, y, size: k.includes("SHA") ? 8 : 10, font: k.includes("SHA") ? font : bold, color: navy });
      y -= 14;
    }
    y -= 4;
  }

  y -= 10;
  page.drawText("Approvers, in order", { x: M, y, size: 12, font: bold, color: navy });
  y -= 8;
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: line });
  y -= 16;
  const cols = { n: M, who: M + 22, at: M + 250, remarks: M + 370 };
  for (const a of info.approvers) {
    const who = [...wrap(a.name, bold, 10, cols.at - cols.who - 10).map((t) => ({ t, f: bold, s: 10 })), ...wrap(a.email, font, 8, cols.at - cols.who - 10).map((t) => ({ t, f: font, s: 8 }))];
    const rem = a.remarks ? wrap(`"${a.remarks}"`, font, 8.5, W - M - cols.remarks) : [];
    const rowsN = Math.max(who.length, 2, rem.length);
    const h = rowsN * 12 + 14;
    if (y - h < M) newPage();
    const top = y;
    page.drawText(String(a.order), { x: cols.n, y: top, size: 10, font: bold, color: navy });
    who.forEach((w, i) => page.drawText(w.t, { x: cols.who, y: top - i * 12, size: w.s, font: w.f, color: w.s === 10 ? navy : grey }));
    page.drawText("Approved", { x: cols.at, y: top, size: 9, font: bold, color: rgb(0.02, 0.45, 0.25) });
    page.drawText(latin(fmtStamp(a.at)), { x: cols.at, y: top - 12, size: 8.5, font, color: navy });
    rem.forEach((r, i) => page.drawText(r, { x: cols.remarks, y: top - i * 12, size: 8.5, font, color: grey }));
    const bottom = top - (rowsN - 1) * 12 - 6; // just under the last line of the row
    page.drawLine({ start: { x: M, y: bottom }, end: { x: W - M, y: bottom }, thickness: 0.4, color: line });
    y = bottom - 16;
  }

  if (y < M + footer) newPage();
  // Verify block: QR, code and link, and the seal box (the signature field sits on it).
  const by = M;
  page.drawRectangle({ x: M, y: by, width: W - 2 * M, height: footer - 20, borderColor: line, borderWidth: 0.8 });
  page.drawImage(qr, { x: M + 12, y: by + 12, width: 120, height: 120 });
  const tx = M + 146;
  page.drawText("Check this document", { x: tx, y: by + 118, size: 11, font: bold, color: navy });
  page.drawText(`Verify code: ${formatVerifyCode(info.verifyCode)}`, { x: tx, y: by + 102, size: 10, font: bold, color: navy });
  wrap(`Scan the QR code or open ${verifyUrl(info.verifyCode)} to see the approval record, or upload this PDF on the verify page to check it is the signed copy on record.`, font, 8.5, W - M - 12 - tx).forEach((l, i) =>
    page.drawText(l, { x: tx, y: by + 88 - i * 11, size: 8.5, font, color: grey }),
  );
  const sealRect = [tx, by + 12, W - M - 12, by + 46];
  page.drawRectangle({ x: sealRect[0], y: sealRect[1], width: sealRect[2] - sealRect[0], height: sealRect[3] - sealRect[1], color: seal ? rgb(0.93, 0.97, 0.94) : rgb(0.98, 0.96, 0.9) });
  page.drawText(seal ? `Digitally sealed by ${latin(seal.name)}` : "Not digitally sealed", { x: sealRect[0] + 8, y: sealRect[1] + 20, size: 9.5, font: bold, color: navy });
  page.drawText(seal ? "Any change to this file after sealing shows the seal as invalid in Acrobat Reader or Edge." : "No seal certificate was set up when this was approved.", {
    x: sealRect[0] + 8,
    y: sealRect[1] + 8,
    size: 7.5,
    font,
    color: grey,
  });

  if (!seal) return { bytes: await pdf.save({ useObjectStreams: false }), sealed: false };
  addSealPlaceholder(page, sealRect, info.completedAt, seal);
  const unsigned = await pdf.save({ useObjectStreams: false });
  return { bytes: await signSealed(unsigned, info.completedAt, seal), sealed: true };
}

// ---------- Verifying ----------

/** The document a verify code belongs to (only sent documents have one). */
export async function findByVerifyCode(code: string) {
  const [r] = await db.select({ id: d.id }).from(d).where(eq(d.verifyCode, code));
  return r ? loadApprovalDoc(r.id) : null;
}

export type UploadVerdict =
  | "final" // the sealed, fully approved copy on record
  | "partial" // the latest copy of a document that isn't fully approved (in progress, rejected or cancelled)
  | "earlier" // a copy from part-way through; a later signed copy exists
  | "original" // the unsigned file as uploaded
  | "sealed-unknown" // carries a valid Eram seal but isn't on record
  | "added-after" // valid Eram seal, but something was added to the file after sealing
  | "altered" // has a seal or signature that no longer matches the content
  | "foreign" // validly signed, but not by Eram's seal
  | "unknown"; // no record and no signature

/** Checks an uploaded PDF against the records (by its exact bytes) and its embedded seal. */
export async function checkUploadedPdf(bytes: Uint8Array) {
  const hash = sha256(bytes);
  const seal = checkSeal(bytes);
  const pick = async (where: SQL) => {
    const [r] = await db.select({ id: d.id }).from(d).where(and(where, ne(d.status, "DRAFT"))).orderBy(desc(d.id)).limit(1);
    return r ? loadApprovalDoc(r.id) : null;
  };
  let verdict: UploadVerdict;
  let doc = await pick(eq(d.signedSha256, hash));
  let throughStep: number | null = null;
  if (doc) verdict = doc.status === "APPROVED" ? "final" : "partial";
  else {
    const [st] = await db.select({ documentId: s.documentId, order: s.stepOrder }).from(s).where(eq(s.outputSha256, hash)).orderBy(desc(s.id)).limit(1);
    if (st) {
      doc = await loadApprovalDoc(st.documentId);
      throughStep = st.order;
      verdict = "earlier";
    } else if ((doc = await pick(eq(d.originalSha256, hash)))) verdict = "original";
    else if (seal.state === "valid" && seal.ours) verdict = seal.coversAll ? "sealed-unknown" : "added-after";
    else if (seal.state === "altered" || seal.state === "unreadable") verdict = "altered";
    else if (seal.state === "valid") verdict = "foreign";
    else verdict = "unknown";
  }
  return { verdict, hash, seal, throughStep, doc };
}

// ---------- Notices (never fail the action) ----------

async function person(id: number) {
  const [u] = await db.select({ email: schema.users.email, name: schema.users.fullName, status: schema.users.status }).from(schema.users).where(eq(schema.users.id, id));
  return u && u.status === "ACTIVE" ? u : null;
}

/** Tell the approver whose turn it is. */
export async function notifyApprovalTurn(doc: { id: number; title: string; ownerName: string }, approverId: number, actorId: number) {
  try {
    const u = await person(approverId);
    if (!u) return;
    const href = `/approvals/${doc.id}`;
    await notify([approverId], { kind: "DOC_APPROVAL_PENDING", title: `Document to approve: ${doc.title}`, body: `Sent by ${doc.ownerName}`, href, actorId });
    await sendMail(
      u.email,
      `Document waiting for your approval: ${doc.title}`,
      "Document waiting for your approval",
      `<p>Hello ${esc(u.name)},</p><p>${esc(doc.ownerName)} sent <b>${esc(doc.title)}</b> for approval, and it's your turn to sign.</p>${button(appUrl(href), "Review and sign")}`,
    );
  } catch (e) {
    console.error("approval turn notice failed", doc.id, e);
  }
}

/** Tell the owner the document was fully approved, or rejected (with the remarks). */
export async function notifyApprovalOutcome(
  doc: { id: number; title: string; ownerId: number },
  by: { id: number; name: string },
  outcome: { approved: true } | { approved: false; remarks: string },
) {
  try {
    const u = await person(doc.ownerId);
    if (!u) return;
    const href = `/approvals/${doc.id}`;
    const title = outcome.approved ? `Document approved: ${doc.title}` : `Document rejected: ${doc.title}`;
    const body = outcome.approved ? `All approvers signed. Last: ${by.name}` : `Rejected by ${by.name}: "${outcome.remarks}"`;
    await notify([doc.ownerId], { kind: "DOC_APPROVAL_DECIDED", title, body, href, actorId: by.id });
    await sendMail(
      u.email,
      title,
      outcome.approved ? "Document approved" : "Document rejected",
      `<p>Hello ${esc(u.name)},</p><p>${
        outcome.approved
          ? `<b>${esc(doc.title)}</b> has been approved and signed by everyone. The signed PDF is ready to download.`
          : `${esc(by.name)} rejected <b>${esc(doc.title)}</b>.</p><p>Remarks: ${esc(outcome.remarks)}`
      }</p>${button(appUrl(href), "Open document")}`,
    );
  } catch (e) {
    console.error("approval outcome notice failed", doc.id, e);
  }
}

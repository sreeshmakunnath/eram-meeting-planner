// Both ends of a browser upload on the server: the "may I upload this file?" request that
// src/components/upload-file.ts sends to an upload route, and taking the uploaded file when a form attaches it.
import { FormError } from "@/lib/form";
import { deleteFile, isIncomingKey, moveFile, presignIncoming, readFileBytes, sha256 } from "@/lib/storage";

/** Does the file's content match its extension? Office files are zip archives; the rest have their own headers. */
export function contentMatches(ext: string, b: Uint8Array) {
  const head = (sig: number[]) => b.length >= sig.length && sig.every((v, i) => b[i] === v);
  if (ext === "pdf") return head([0x25, 0x50, 0x44, 0x46, 0x2d]);
  if (ext === "png") return head([0x89, 0x50, 0x4e, 0x47]);
  if (ext === "jpg") return head([0xff, 0xd8, 0xff]);
  if (ext === "docx" || ext === "xlsx") return head([0x50, 0x4b, 0x03, 0x04]);
  if (ext === "xls") return head([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]); // old Office (OLE2) file
  return false;
}

/**
 * Takes an upload from the incoming folder for `scope`: it must be there and really the type its name says
 * (a mismatched file is deleted). Returns its bytes so the caller can check more, then file it with `fileAway`.
 */
export async function takeUpload(key: string | null | undefined, scope: string, exts: readonly string[], label: (ext: string) => string = (e) => e.toUpperCase()) {
  if (!isIncomingKey(key, scope, exts)) throw new FormError("Upload the file first.");
  const bytes = await readFileBytes(key);
  if (!bytes) throw new FormError("The upload didn't arrive, or was already used. Please upload the file again.");
  const ext = key.split(".").pop()!;
  if (!contentMatches(ext, bytes)) {
    await deleteFile(key);
    throw new FormError(`That file isn't a valid ${label(ext)} file.`);
  }
  return { key, ext, bytes, size: bytes.length, sha256: sha256(bytes) };
}

/**
 * Moves a taken upload to its permanent key, then runs `save` (the database write). If saving fails, the file
 * is removed again so nothing is left behind without a record.
 */
export async function fileAway<T>(from: string, to: string, save: () => Promise<T>): Promise<T> {
  await moveFile(from, to);
  try {
    return await save();
  } catch (e) {
    await deleteFile(to);
    throw e;
  }
}

export type UploadTicketRequest = { fileName: string; size: number; contentType: string; [k: string]: unknown };

export class UploadRefused extends Error {}

/**
 * Checks the file's declared type and size against what this kind of document allows, then returns permission
 * to put it in the incoming folder. The type is checked again from the file's bytes when it's attached.
 */
export async function ticketFor(
  scope: string,
  body: UploadTicketRequest,
  types: Readonly<Record<string, { mime: string }>>,
  extOf: (name: string, type: string) => string | null,
  maxBytes: number,
) {
  const name = String(body.fileName ?? "").slice(0, 255);
  const size = Number(body.size);
  const ext = extOf(name, String(body.contentType ?? ""));
  if (!ext || !types[ext]) throw new UploadRefused("That type of file can't be uploaded here.");
  if (!Number.isInteger(size) || size <= 0) throw new UploadRefused("That file is empty.");
  if (size > maxBytes) throw new UploadRefused(`That file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
  return presignIncoming(scope, name, ext, types[ext].mime, size);
}

/** The JSON body of an upload request, or null when it isn't one. */
export async function readTicketRequest(req: Request): Promise<UploadTicketRequest | null> {
  try {
    const b = (await req.json()) as UploadTicketRequest;
    return b && typeof b === "object" && typeof b.fileName === "string" ? b : null;
  } catch {
    return null;
  }
}

// ---------- documents that are either an uploaded file or a link (bids, vendor registrations) ----------

const DOC_EXTS = ["pdf", "docx", "xlsx", "jpg", "png"] as const;
const DOC_MIME: Record<(typeof DOC_EXTS)[number], string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  jpg: "image/jpeg",
  png: "image/png",
};
const DOC_LABEL: Record<string, string> = { pdf: "PDF", docx: "Word", xlsx: "Excel", jpg: "JPG", png: "PNG" };

/**
 * Reads the "Add a document" form (src/components/doc-add-form.tsx): an upload waiting in `scope`, checked like
 * any other, or a link (https only).
 */
export async function takeDocInput(fd: FormData, scope: string) {
  const fileKey = fd.get("fileKey");
  if (typeof fileKey === "string" && fileKey) {
    const up = await takeUpload(fileKey, scope, DOC_EXTS, (e) => DOC_LABEL[e] ?? e);
    const raw = fd.get("fileName");
    const fileName = (typeof raw === "string" ? raw : "file").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").slice(0, 255) || "file";
    return { kind: "file" as const, up, fileName, mimeType: DOC_MIME[up.ext as (typeof DOC_EXTS)[number]] };
  }
  const url = typeof fd.get("url") === "string" ? (fd.get("url") as string).trim() : "";
  if (!/^https?:\/\/\S+$/i.test(url) || url.length > 1000) throw new FormError("Upload a file, or paste the link (starting with https://).");
  return { kind: "link" as const, url };
}

// File storage for uploaded documents.
// Files live in an S3-compatible bucket (DigitalOcean Spaces): S3_BUCKET, S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID,
// S3_SECRET_ACCESS_KEY, and S3_PREFIX (the top folder, e.g. prod or dev). Without a bucket (local development
// only) they're kept under .data/files so the flow can be tried with no cloud storage. Files are never linked to
// directly: pages reach them through app routes that check access first.
//
// Keys made before the move to S3 (no S3_PREFIX/ at the front) are still read from Vercel Blob until the one-time
// copy (scripts/migrate-blob-to-s3.ts) has moved them.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { CopyObjectCommand, DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { del as blobDel, get as blobGet, list as blobList } from "@vercel/blob";

// ---------- configuration ----------

export const usesS3 = () => !!process.env.S3_BUCKET;
const usesBlob = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);

/** The top folder for this environment's files, e.g. prod or dev. */
export const storagePrefix = () => (process.env.S3_PREFIX || (process.env.NODE_ENV === "production" ? "prod" : "dev")).replace(/^\/+|\/+$/g, "");

/** A key from before the move to S3, still kept in Vercel Blob (or, locally, on disk under its old path). */
export const isLegacyKey = (key: string) => !key.startsWith(`${storagePrefix()}/`);

let client: S3Client | null = null;
let clientFor = "";
function s3() {
  const { S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
  // Rebuilt when the settings change (the dev server reloads .env without restarting).
  const settings = [S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY, process.env.S3_FORCE_PATH_STYLE].join("\n");
  if (!client || clientFor !== settings) {
    if (!S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) throw new Error("File storage isn't set up: S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are missing.");
    clientFor = settings;
    client = new S3Client({
      endpoint: S3_ENDPOINT || undefined,
      region: S3_REGION || "us-east-1",
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "1",
      credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
      // S3-compatible stores don't all accept the newer default checksums; send them only when required.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }
  return client;
}
const bucket = () => process.env.S3_BUCKET!;

// ---------- local disk (development without a bucket) ----------

const LOCAL_ROOT = path.join(process.cwd(), ".data", "files");

function localPath(key: string) {
  if (process.env.NODE_ENV === "production") throw new Error("File storage isn't set up: S3_BUCKET is missing.");
  if (!KEY_RE.test(key) || key.includes("..")) throw new Error("Bad file key");
  return path.join(LOCAL_ROOT, key);
}

// ---------- keys ----------

/** Characters allowed in a key: letters, digits and / _ . - (file names are cleaned before they get here). */
const KEY_RE = /^[a-z0-9/_.-]+$/i;

/** 32 random hex characters: the unguessable part of a file key. */
export const randomName = () => randomBytes(16).toString("hex");

/** A file name made safe for a key: ASCII letters, digits, dots, dashes and underscores, at most 80 characters. */
export function safeFileStem(fileName: string | null | undefined) {
  const base = (fileName ?? "").replace(/\.[^.]*$/, "");
  const ascii = base.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  return ascii.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-{2,}/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 80) || "file";
}

/** `<random>__<clean name>.<ext>`: unguessable, but still readable when browsing the bucket. */
export const fileSegment = (fileName: string | null | undefined, ext: string) => `${randomName()}__${safeFileStem(fileName)}.${ext}`;

/** A fresh key under a folder (inside this environment's prefix). */
export const newKey = (folder: string, fileName: string | null | undefined, ext: string) => `${storagePrefix()}/${folder}/${fileSegment(fileName, ext)}`;

/** Where browser uploads land until the app has checked them and filed them away (expired by a lifecycle rule). */
export const incomingFolder = (scope: string) => `incoming/${scope}`;

/** Does this key belong to the given upload scope (and look like one of ours)? */
export function isIncomingKey(key: string | null | undefined, scope: string, exts: readonly string[]): key is string {
  if (!key || !KEY_RE.test(key) || key.includes("..")) return false;
  const head = `${storagePrefix()}/${incomingFolder(scope)}/`;
  if (!key.startsWith(head)) return false;
  return new RegExp(`^[a-f0-9]{32}__[A-Za-z0-9._-]{1,80}\\.(${exts.join("|")})$`).test(key.slice(head.length));
}

/** The file part of a key, without the random prefix (e.g. "Signed-contract.pdf"). */
export const keyFileName = (key: string) => (key.split("/").pop() ?? key).replace(/^[a-f0-9]{32}__/, "");

// ---------- reading and writing ----------

export async function putFile(key: string, body: Uint8Array, contentType: string) {
  if (usesS3()) {
    await s3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: contentType }));
    return;
  }
  const p = localPath(key);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, body);
}

/** The file's bytes, or null if it isn't there. */
export async function readFileBytes(key: string): Promise<Uint8Array | null> {
  try {
    if (isLegacyKey(key) && usesBlob()) {
      const res = await blobGet(key, { access: "private", useCache: false });
      if (!res || res.statusCode !== 200) return null;
      return new Uint8Array(await new Response(res.stream).arrayBuffer());
    }
    if (!isLegacyKey(key) && usesS3()) {
      const res = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
      return res.Body ? await res.Body.transformToByteArray() : null;
    }
    return new Uint8Array(await readFile(localPath(key)));
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name !== "NoSuchKey" && name !== "NotFound" && (e as NodeJS.ErrnoException)?.code !== "ENOENT") console.error("file read failed", key, e);
    return null;
  }
}

export async function deleteFile(key: string) {
  try {
    if (isLegacyKey(key) && usesBlob()) await blobDel(key);
    else if (!isLegacyKey(key) && usesS3()) await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
    else await rm(localPath(key), { force: true });
  } catch (e) {
    console.error("file delete failed", key, e);
  }
}

/** Moves a file to its permanent place (server-side copy, then the original is deleted). */
export async function moveFile(from: string, to: string) {
  if (from === to) return;
  if (usesS3()) {
    const source = `${bucket()}/${from}`.split("/").map(encodeURIComponent).join("/");
    await s3().send(new CopyObjectCommand({ Bucket: bucket(), Key: to, CopySource: source }));
    await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: from }));
    return;
  }
  const dest = localPath(to);
  await mkdir(path.dirname(dest), { recursive: true });
  await rename(localPath(from), dest);
}

/** Deletes every file under a folder (a full key prefix, e.g. prod/incoming/vendor-apps/a12). */
export async function deleteFolder(prefix: string) {
  if (!/^[a-z0-9_-]+(\/[a-z0-9_.-]+)+$/i.test(prefix) || prefix.includes("..")) throw new Error("Bad folder");
  try {
    if (isLegacyKey(prefix) && usesBlob()) {
      let cursor: string | undefined;
      do {
        const page = await blobList({ prefix: `${prefix}/`, cursor, limit: 1000 });
        if (page.blobs.length) await blobDel(page.blobs.map((b) => b.url));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
    } else if (!isLegacyKey(prefix) && usesS3()) {
      let token: string | undefined;
      do {
        const page = await s3().send(new ListObjectsV2Command({ Bucket: bucket(), Prefix: `${prefix}/`, ContinuationToken: token }));
        const keys = (page.Contents ?? []).map((o) => ({ Key: o.Key! }));
        if (keys.length) await s3().send(new DeleteObjectsCommand({ Bucket: bucket(), Delete: { Objects: keys, Quiet: true } }));
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    } else await rm(localPath(prefix), { recursive: true, force: true });
  } catch (e) {
    console.error("folder delete failed", prefix, e);
  }
}

type ListedFile = { key: string; size: number; modified: Date };

/** Every file under a key prefix (e.g. "prod/"), with its size and last change. For scripts. */
export async function listFiles(prefix: string): Promise<ListedFile[]> {
  if (!usesS3()) return listLocalFiles(prefix);
  const out: ListedFile[] = [];
  let token: string | undefined;
  do {
    const page = await s3().send(new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix, ContinuationToken: token }));
    for (const o of page.Contents ?? []) out.push({ key: o.Key!, size: o.Size ?? 0, modified: o.LastModified ?? new Date(0) });
    token = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (token);
  return out;
}

/** Every file under a key prefix on local disk (.data/files), whatever storage is configured. For scripts. */
export async function listLocalFiles(prefix: string): Promise<ListedFile[]> {
  const out: ListedFile[] = [];
  const walk = async (dir: string): Promise<void> => {
    let names: string[];
    try {
      names = await readdir(path.join(LOCAL_ROOT, dir));
    } catch {
      return;
    }
    for (const n of names) {
      const rel = dir ? `${dir}/${n}` : n;
      const st = await stat(path.join(LOCAL_ROOT, rel));
      if (st.isDirectory()) await walk(rel);
      else if (rel.startsWith(prefix)) out.push({ key: rel, size: st.size, modified: st.mtime });
    }
  };
  await walk(prefix.includes("/") ? prefix.slice(0, prefix.lastIndexOf("/")) : "");
  return out;
}

/** Reads a file from local disk (.data/files), whatever storage is configured. For scripts. */
export async function readLocalFile(key: string) {
  if (!KEY_RE.test(key) || key.includes("..")) throw new Error("Bad file key");
  return new Uint8Array(await readFile(path.join(LOCAL_ROOT, key)));
}

// ---------- browser uploads ----------

const UPLOAD_MINUTES = 10;
const localSecret = () => process.env.NEXTAUTH_SECRET || "local-dev-only";
const signLocal = (payload: string) => createHmac("sha256", localSecret()).update(payload).digest("base64url");

/**
 * Permission for the browser to upload one file, straight to the bucket: a presigned PUT for exactly this key,
 * content type and size, valid for 10 minutes. Locally it points at /api/storage/local instead.
 */
export async function presignUpload(key: string, contentType: string, size: number): Promise<{ key: string; url: string; headers: Record<string, string> }> {
  if (!KEY_RE.test(key) || key.includes("..")) throw new Error("Bad file key");
  if (usesS3()) {
    const url = await getSignedUrl(s3(), new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType, ContentLength: size }), {
      expiresIn: UPLOAD_MINUTES * 60,
      signableHeaders: new Set(["content-type", "content-length"]),
    });
    return { key, url, headers: { "Content-Type": contentType } };
  }
  const payload = Buffer.from(JSON.stringify({ key, contentType, size, exp: Date.now() + UPLOAD_MINUTES * 60_000 })).toString("base64url");
  return { key, url: `/api/storage/local?t=${payload}.${signLocal(payload)}`, headers: { "Content-Type": contentType } };
}

/**
 * Permission to upload one file into an incoming folder, after the route has checked who may upload there. The
 * key is made here, never by the browser; the action that attaches the file checks it and files it away.
 */
export function presignIncoming(scope: string, fileName: string | null | undefined, ext: string, contentType: string, size: number) {
  return presignUpload(`${storagePrefix()}/${incomingFolder(scope)}/${fileSegment(fileName, ext)}`, contentType, size);
}

/** Checks a local upload permission (development only). */
export function readLocalUploadToken(t: string | null): { key: string; contentType: string; size: number } | null {
  const [payload, sig] = (t ?? "").split(".");
  if (!payload || !sig) return null;
  const want = Buffer.from(signLocal(payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const data = JSON.parse(Buffer.from(payload, "base64url").toString()) as { key: string; contentType: string; size: number; exp: number };
  return data.exp > Date.now() ? data : null;
}

// ---------- downloads ----------

const disposition = (fileName: string, inline: boolean) => {
  const ascii = fileName.replace(/[^\x20-\x7e]+/g, "_").replace(/["\\]/g, "_") || "file";
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
};

/**
 * The response for a file the person may open (call only after the access check). With a bucket, "redirect" sends
 * the browser to a link that works for 60 seconds (no size limit on the way through the app); "stream" passes the
 * bytes through the app, for files that pages fetch themselves (the PDF viewer). Older files are always streamed.
 */
export async function fileResponse(key: string, opts: { fileName: string; mimeType: string; inline: boolean; via?: "redirect" | "stream" }) {
  const contentDisposition = disposition(opts.fileName, opts.inline);
  if (!isLegacyKey(key) && usesS3()) {
    if (opts.via !== "stream") {
      const url = await getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key, ResponseContentDisposition: contentDisposition, ResponseContentType: opts.mimeType }), { expiresIn: 60 });
      return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "private, no-store" } });
    }
    try {
      const res = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
      if (!res.Body) return new Response("File missing", { status: 404 });
      return new Response(res.Body.transformToWebStream(), {
        headers: { "Content-Type": opts.mimeType, "Content-Disposition": contentDisposition, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", ...(res.ContentLength ? { "Content-Length": String(res.ContentLength) } : {}) },
      });
    } catch {
      return new Response("File missing", { status: 404 });
    }
  }
  const bytes = await readFileBytes(key);
  if (!bytes) return new Response("File missing", { status: 404 });
  return new Response(Buffer.from(bytes), {
    headers: { "Content-Type": opts.mimeType, "Content-Disposition": contentDisposition, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

// ---------- setup check ----------

/** Where files go, without secrets: for the storage check page. */
export const storageSummary = () => ({
  kind: usesS3() ? ("bucket" as const) : ("local disk" as const),
  bucket: process.env.S3_BUCKET ?? null,
  endpoint: process.env.S3_ENDPOINT ? new URL(process.env.S3_ENDPOINT).host : null,
  prefix: storagePrefix(),
  blobForOldFiles: usesBlob(),
});

/** Writes a small file, reads it back, makes a download link and deletes the file: each step's result. */
export async function storageCheck() {
  const steps: { step: string; ok: boolean; detail?: string }[] = [];
  const key = `${storagePrefix()}/system/storage-check/${randomName()}.txt`;
  const body = new TextEncoder().encode(`storage check ${new Date().toISOString()}`);
  const run = async (step: string, fn: () => Promise<string | void>) => {
    try {
      const detail = await fn();
      steps.push({ step, ok: true, detail: detail || undefined });
      return true;
    } catch (e) {
      steps.push({ step, ok: false, detail: (e as Error).message?.slice(0, 300) || String(e) });
      return false;
    }
  };
  if (!(await run("Write a test file", () => putFile(key, body, "text/plain")))) return steps;
  await run("Read it back", async () => {
    const back = await readFileBytes(key);
    if (!back || sha256(back) !== sha256(body)) throw new Error("The file read back differently (or not at all).");
  });
  if (usesS3())
    await run("Make a download link and open it", async () => {
      const url = await getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: 60 });
      const res = await fetch(url);
      if (!res.ok) throw new Error(`The link returned HTTP ${res.status}.`);
    });
  await run("Delete it", async () => {
    if (usesS3()) await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
    else await rm(localPath(key));
    if (await readFileBytes(key)) throw new Error("The file is still there after deleting.");
  });
  return steps;
}

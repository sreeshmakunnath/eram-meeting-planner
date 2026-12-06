// File storage for uploaded documents.
// With a Vercel Blob store connected, files live there (private). Without one (local development only),
// they're kept under .data/files so the flow can be tried without a Blob store. Files are never linked to
// directly: pages fetch them through app routes that check access first.
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { del, get, list, put } from "@vercel/blob";

/**
 * How the Blob store is reached. Older stores give the project a read-write token (BLOB_READ_WRITE_TOKEN);
 * newer ones give only BLOB_STORE_ID, and the SDK signs in with the deployment's own identity (Vercel OIDC).
 * Server calls (put/get/del/list) work the same either way; browser uploads differ (see the upload route).
 */
export type BlobMode = "token" | "oidc";
export const blobMode = (): BlobMode | null => (process.env.BLOB_READ_WRITE_TOKEN ? "token" : process.env.BLOB_STORE_ID ? "oidc" : null);
export const usesBlob = () => blobMode() !== null;

const LOCAL_ROOT = path.join(process.cwd(), ".data", "files");

function localPath(key: string) {
  if (process.env.NODE_ENV === "production") throw new Error("File storage isn't set up: connect a Vercel Blob store to this environment.");
  // Keys are made by newKey(); refuse anything that could step outside the folder.
  if (!/^[a-z0-9/_.-]+$/i.test(key) || key.includes("..")) throw new Error("Bad file key");
  return path.join(LOCAL_ROOT, key);
}

/** 32 random hex characters: the unguessable part of a file key. */
export const randomName = () => randomBytes(16).toString("hex");

/** A fresh, unguessable key under a prefix, e.g. vendor-apps/12/3f9c…e1.pdf */
export const newKey = (prefix: string, ext: string) => `${prefix}/${randomName()}.${ext}`;

export async function putFile(key: string, body: Uint8Array, contentType: string) {
  if (usesBlob()) {
    await put(key, Buffer.from(body), { access: "private", contentType, addRandomSuffix: false, allowOverwrite: false });
    return;
  }
  const p = localPath(key);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, body);
}

/** The file's bytes, or null if it isn't there. */
export async function readFileBytes(key: string): Promise<Uint8Array | null> {
  if (usesBlob()) {
    const res = await get(key, { access: "private", useCache: false });
    if (!res || res.statusCode !== 200) return null;
    return new Uint8Array(await new Response(res.stream).arrayBuffer());
  }
  try {
    return new Uint8Array(await readFile(localPath(key)));
  } catch {
    return null;
  }
}

export async function deleteFile(key: string) {
  try {
    if (usesBlob()) await del(key);
    else await rm(localPath(key), { force: true });
  } catch (e) {
    console.error("file delete failed", key, e);
  }
}

/** Deletes every file under a folder (e.g. an abandoned application's uploads, claimed or not). */
export async function deleteFolder(prefix: string) {
  if (!/^[a-z0-9_-]+(\/[a-z0-9_-]+)+$/i.test(prefix)) throw new Error("Bad folder");
  try {
    if (usesBlob()) {
      let cursor: string | undefined;
      do {
        const page = await list({ prefix: `${prefix}/`, cursor, limit: 1000 });
        if (page.blobs.length) await del(page.blobs.map((b) => b.url));
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
    } else await rm(localPath(prefix), { recursive: true, force: true });
  } catch (e) {
    console.error("folder delete failed", prefix, e);
  }
}

export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

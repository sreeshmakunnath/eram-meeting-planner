// One-time copy of every stored file from Vercel Blob (keys from before the move, e.g. contracts/c7/…) to the
// S3 bucket, into its BU / client / person folder (see src/lib/storage-paths.ts). Dry run unless --apply.
//
//   npx tsx --env-file=<env file> scripts/migrate-blob-to-s3.mts [--apply]
//
// The env file needs DATABASE_URL, the S3_* settings of the target bucket, and Blob access to read the old files
// (BLOB_READ_WRITE_TOKEN, or BLOB_STORE_ID plus a VERCEL_OIDC_TOKEN from `vercel env pull`). Without Blob settings
// (local development) the old files are read from .data/files.
//
// For each file: read it, check its sha256 where one was recorded, write it under the new key, then point the
// row at the new key (only if the row still holds the old key). Rows already on new keys are skipped, so the
// script can be run again after a failure. The old Blob files are left alone: delete the Blob store once every
// file opens from the bucket. The dry run changes nothing (folder names aren't saved, so it can't show new keys).
import { eq, sql } from "drizzle-orm";
import { db, schema } from "../src/db/index.ts";
import { deleteFile, isLegacyKey, putFile, readFileBytes, sha256, storagePrefix, usesS3 } from "../src/lib/storage.ts";
import { approvalFileKey, contractDocKey, mailingFileKey, signatureFileKey, vendorAppDocKey } from "../src/lib/storage-paths.ts";

const apply = process.argv.includes("--apply");
const host = (process.env.DATABASE_URL ?? "").match(/@([^/:]+)/)?.[1] ?? "?";
console.log(`${apply ? "APPLYING" : "Dry run"}: database ${host}, files to ${usesS3() ? `bucket ${process.env.S3_BUCKET}` : "local .data/files"} under ${storagePrefix()}/\n`);
if (apply && process.env.NODE_ENV !== "production" && !usesS3()) console.log("(No S3_BUCKET: copying to local disk, as in development.)\n");

type Job = {
  what: string;
  oldKey: string;
  mime: string;
  hash: string | null;
  newKey: () => Promise<string>;
  /** Points the row at the new key if it still holds the old one; false when it changed meanwhile. */
  save: (newKey: string) => Promise<boolean>;
};
const jobs: Job[] = [];
const ext = (key: string) => key.split(".").pop()!.toLowerCase();

// ---- contract documents ----
for (const d of await db.select().from(schema.contractDocuments)) {
  if (!isLegacyKey(d.storageKey)) continue;
  jobs.push({
    what: `contract ${d.contractId} doc ${d.id} (${d.fileName})`,
    oldKey: d.storageKey,
    mime: d.mimeType,
    hash: d.sha256,
    newKey: () => contractDocKey(d.contractId, d.fileName, ext(d.storageKey)),
    save: async (k) => (await db.update(schema.contractDocuments).set({ storageKey: k }).where(sql`${schema.contractDocuments.id} = ${d.id} and ${schema.contractDocuments.storageKey} = ${d.storageKey}`).returning()).length > 0,
  });
}

// ---- supplier application documents ----
for (const d of await db.select().from(schema.vendorAppDocuments)) {
  if (!isLegacyKey(d.storageKey)) continue;
  jobs.push({
    what: `application ${d.applicationId} doc ${d.id} (${d.originalName})`,
    oldKey: d.storageKey,
    mime: d.mimeType,
    hash: d.sha256,
    newKey: () => vendorAppDocKey(d.applicationId, d.originalName, ext(d.storageKey)),
    save: async (k) => (await db.update(schema.vendorAppDocuments).set({ storageKey: k }).where(sql`${schema.vendorAppDocuments.id} = ${d.id} and ${schema.vendorAppDocuments.storageKey} = ${d.storageKey}`).returning()).length > 0,
  });
}

// ---- approval documents: the original and the signed copy ----
const ad = schema.approvalDocuments;
for (const d of await db.select().from(ad)) {
  if (isLegacyKey(d.fileKey))
    jobs.push({
      what: `approval ${d.id} original (${d.fileName})`,
      oldKey: d.fileKey,
      mime: "application/pdf",
      hash: d.originalSha256,
      newKey: () => approvalFileKey(d, "original", d.fileName),
      save: async (k) => (await db.update(ad).set({ fileKey: k }).where(sql`${ad.id} = ${d.id} and ${ad.fileKey} = ${d.fileKey}`).returning()).length > 0,
    });
  if (d.signedKey && isLegacyKey(d.signedKey)) {
    const old = d.signedKey;
    jobs.push({
      what: `approval ${d.id} signed copy`,
      oldKey: old,
      mime: "application/pdf",
      hash: d.signedSha256,
      newKey: () => approvalFileKey(d, "signed", d.fileName),
      save: async (k) => (await db.update(ad).set({ signedKey: k }).where(sql`${ad.id} = ${d.id} and ${ad.signedKey} = ${old}`).returning()).length > 0,
    });
  }
}

// ---- signature images ----
for (const u of await db.select({ id: schema.users.id, name: schema.users.fullName, key: schema.users.signatureKey }).from(schema.users)) {
  if (!u.key || !isLegacyKey(u.key)) continue;
  const old = u.key;
  jobs.push({
    what: `signature of ${u.name} (user ${u.id})`,
    oldKey: old,
    mime: "image/png",
    hash: null,
    newKey: () => signatureFileKey(u.id),
    save: async (k) => (await db.update(schema.users).set({ signatureKey: k }).where(sql`${schema.users.id} = ${u.id} and ${schema.users.signatureKey} = ${old}`).returning()).length > 0,
  });
}

// ---- bulk email attachments (a JSON list on the mailing) ----
for (const m of await db.select({ id: schema.vendorMailings.id, attachments: schema.vendorMailings.attachments }).from(schema.vendorMailings)) {
  m.attachments.forEach((f, i) => {
    if (!isLegacyKey(f.key)) return;
    jobs.push({
      what: `mailing ${m.id} attachment ${i + 1} (${f.name})`,
      oldKey: f.key,
      mime: f.mime,
      hash: null,
      newKey: () => mailingFileKey(m.id, f.name, ext(f.key)),
      save: async (k) => {
        // Re-read the list so a concurrent change isn't overwritten; replace just this one key.
        const [now] = await db.select({ attachments: schema.vendorMailings.attachments }).from(schema.vendorMailings).where(eq(schema.vendorMailings.id, m.id));
        if (!now || now.attachments[i]?.key !== f.key) return false;
        const next = now.attachments.map((a, j) => (j === i ? { ...a, key: k } : a));
        await db.update(schema.vendorMailings).set({ attachments: next }).where(eq(schema.vendorMailings.id, m.id));
        return true;
      },
    });
  });
}

console.log(`${jobs.length} file(s) still on old keys.\n`);
let copied = 0;
let missing = 0;
let mismatched = 0;
let changed = 0;
for (const j of jobs) {
  const bytes = await readFileBytes(j.oldKey);
  if (!bytes) {
    missing++;
    console.log(`MISSING   ${j.what}: ${j.oldKey}`);
    continue;
  }
  if (j.hash && sha256(bytes) !== j.hash) {
    mismatched++;
    console.log(`MISMATCH  ${j.what}: ${j.oldKey} doesn't match its recorded sha256, skipped`);
    continue;
  }
  if (!apply) {
    console.log(`would copy ${j.what} (${Math.ceil(bytes.length / 1024)} KB)`);
    continue;
  }
  const key = await j.newKey();
  await putFile(key, bytes, j.mime);
  const check = await readFileBytes(key);
  if (!check || sha256(check) !== sha256(bytes)) {
    await deleteFile(key);
    mismatched++;
    console.log(`FAILED    ${j.what}: the copy didn't read back the same, left on the old key`);
    continue;
  }
  if (await j.save(key)) {
    copied++;
    console.log(`copied    ${j.what} → ${key}`);
  } else {
    await deleteFile(key);
    changed++;
    console.log(`CHANGED   ${j.what}: the record changed while copying, left as it is (run again)`);
  }
}

console.log(`\n${apply ? "Copied" : "Would copy"} ${apply ? copied : jobs.length - missing - mismatched}; missing ${missing}; hash mismatches ${mismatched}${apply ? `; changed meanwhile ${changed}` : ""}.`);
process.exit(0);

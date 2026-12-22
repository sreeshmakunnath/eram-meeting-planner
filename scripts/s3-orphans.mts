// Files in storage that no record points at: uploads that were started but never attached, or files left behind
// when a record was removed some other way (e.g. a client merged or an upload undone). Report only, unless --delete.
//
//   npx tsx --env-file=<env file> scripts/s3-orphans.mts [--delete]
//
// Looks only under this environment's prefix (S3_PREFIX) and only at files older than 24 hours, so an upload in
// progress is never touched. Files from before the move to S3 (still in Vercel Blob) aren't looked at.
import { sql } from "drizzle-orm";
import { db } from "../src/db/index.ts";
import { deleteFile, listFiles, storagePrefix, usesS3 } from "../src/lib/storage.ts";

const remove = process.argv.includes("--delete");
const host = (process.env.DATABASE_URL ?? "").match(/@([^/:]+)/)?.[1] ?? "?";
const prefix = `${storagePrefix()}/`;
console.log(`${remove ? "DELETING" : "Report"}: database ${host}, ${usesS3() ? `bucket ${process.env.S3_BUCKET}` : "local .data/files"}, under ${prefix}\n`);

// Every key a record holds.
const { rows } = await db.execute(sql`
  select storage_key as k from contract_documents
  union all select storage_key from vendor_app_documents
  union all select storage_key from bid_documents where storage_key is not null
  union all select storage_key from vendor_reg_documents where storage_key is not null
  union all select storage_key from unit_documents
  union all select file_key from approval_documents
  union all select signed_key from approval_documents where signed_key is not null
  union all select signature_key from users where signature_key is not null
  union all select a->>'key' from vendor_mailings, jsonb_array_elements(attachments) a`);
const used = new Set((rows as { k: string }[]).map((r) => r.k));

const cutoff = Date.now() - 24 * 3600_000;
const files = await listFiles(prefix);
const orphans = files.filter((f) => !used.has(f.key) && f.modified.getTime() < cutoff);
const recent = files.filter((f) => !used.has(f.key) && f.modified.getTime() >= cutoff).length;

for (const f of orphans) {
  console.log(`${remove ? "deleted " : ""}${f.key}  (${Math.ceil(f.size / 1024)} KB, ${f.modified.toISOString().slice(0, 10)})`);
  if (remove) await deleteFile(f.key);
}
const kb = Math.ceil(orphans.reduce((n, f) => n + f.size, 0) / 1024);
console.log(`\n${files.length} file(s) in storage, ${used.size} referenced by records. ${orphans.length} unreferenced and older than a day (${kb} KB)${remove ? " deleted" : ""}; ${recent} newer ones left alone.`);
process.exit(0);

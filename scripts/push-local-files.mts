// Uploads the files kept on local disk (.data/files/<prefix>/…) to the S3 bucket under the same keys. For a
// development database whose files were copied or uploaded locally before the dev bucket was set up.
//
//   npx tsx --env-file=.env scripts/push-local-files.mts [--apply]
//
// Needs the S3_* settings. Files already in the bucket are skipped. Dry run unless --apply.
import { listFiles, listLocalFiles, putFile, readLocalFile, storagePrefix, usesS3 } from "../src/lib/storage.ts";

const apply = process.argv.includes("--apply");
if (!usesS3()) {
  console.error("Set the S3_* settings (S3_BUCKET etc.) first: there's no bucket to push to.");
  process.exit(1);
}
const prefix = `${storagePrefix()}/`;
const MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const local = (await listLocalFiles(prefix)).filter((f) => !f.key.startsWith(`${prefix}incoming/`));
const there = new Set((await listFiles(prefix)).map((f) => f.key));
const todo = local.filter((f) => !there.has(f.key));
console.log(`${apply ? "PUSHING" : "Dry run"} to bucket ${process.env.S3_BUCKET}: ${local.length} local file(s) under ${prefix}, ${todo.length} not in the bucket yet.\n`);
for (const f of todo) {
  console.log(`${apply ? "pushed " : "would push "}${f.key}`);
  if (apply) await putFile(f.key, await readLocalFile(f.key), MIME[f.key.split(".").pop()!.toLowerCase()] ?? "application/octet-stream");
}
process.exit(0);

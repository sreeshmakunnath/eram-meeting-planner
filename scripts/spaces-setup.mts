// One-off settings for the storage bucket (DigitalOcean Spaces or any S3-compatible store), then reads them back.
// Shows the current settings unless --apply.
//
//   npx tsx --env-file=<env file> scripts/spaces-setup.mts [--apply] [--origins=https://a.example,https://b.example]
//
// Sets:
//   - versioning: a deleted or overwritten file can be recovered;
//   - lifecycle: unfinished multipart uploads are dropped after 7 days, uploads never attached (the incoming/
//     folder) after 2 days, and old versions after 90 days. A store that refuses a rule gets the others;
//   - CORS: browsers on the app's sites may upload (PUT) and download (GET) with presigned links.
// Needs the S3_* settings with a key that may change the bucket's settings.
import {
  GetBucketCorsCommand,
  GetBucketLifecycleConfigurationCommand,
  GetBucketVersioningCommand,
  PutBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand,
  PutBucketVersioningCommand,
  S3Client,
  type LifecycleRule,
} from "@aws-sdk/client-s3";

const apply = process.argv.includes("--apply");
const { S3_BUCKET: Bucket, S3_ENDPOINT, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
const prefix = (process.env.S3_PREFIX || "dev").replace(/^\/+|\/+$/g, "");
if (!Bucket || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
  console.error("Set S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY (and S3_ENDPOINT for Spaces) first.");
  process.exit(1);
}
const origins = (process.argv.find((a) => a.startsWith("--origins="))?.slice(10) || "https://planner.eramworkforce.com,https://eram-meeting-planner.vercel.app")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const s3 = new S3Client({
  endpoint: S3_ENDPOINT || undefined,
  region: S3_REGION || "us-east-1",
  forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "1",
  credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
  requestChecksumCalculation: "WHEN_REQUIRED",
  responseChecksumValidation: "WHEN_REQUIRED",
});
const err = (e: unknown) => `${(e as { name?: string }).name ?? "Error"}: ${(e as Error).message}`;

console.log(`${apply ? "APPLYING to" : "Current settings of"} bucket ${Bucket} at ${S3_ENDPOINT ?? "AWS"} (prefix ${prefix}/)\n`);

if (apply) {
  try {
    await s3.send(new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: "Enabled" } }));
    console.log("versioning: turned on");
  } catch (e) {
    console.log(`versioning: REFUSED (${err(e)})`);
  }

  const rules: LifecycleRule[] = [
    { ID: "abort-unfinished-uploads", Status: "Enabled", Filter: { Prefix: "" }, AbortIncompleteMultipartUpload: { DaysAfterInitiation: 7 } },
    { ID: "expire-unattached-uploads", Status: "Enabled", Filter: { Prefix: `${prefix}/incoming/` }, Expiration: { Days: 2 } },
    { ID: "expire-old-versions", Status: "Enabled", Filter: { Prefix: "" }, NoncurrentVersionExpiration: { NoncurrentDays: 90 } },
  ];
  // Try all rules; drop any the store refuses, one at a time from the end.
  for (let n = rules.length; n > 0; n--) {
    try {
      await s3.send(new PutBucketLifecycleConfigurationCommand({ Bucket, LifecycleConfiguration: { Rules: rules.slice(0, n) } }));
      console.log(`lifecycle: set ${rules.slice(0, n).map((r) => r.ID).join(", ")}${n < rules.length ? ` (refused: ${rules.slice(n).map((r) => r.ID).join(", ")})` : ""}`);
      break;
    } catch (e) {
      if (n === 1) console.log(`lifecycle: REFUSED (${err(e)})`);
    }
  }

  try {
    await s3.send(
      new PutBucketCorsCommand({
        Bucket,
        CORSConfiguration: { CORSRules: [{ AllowedOrigins: origins, AllowedMethods: ["GET", "PUT"], AllowedHeaders: ["*"], MaxAgeSeconds: 3600 }] },
      }),
    );
    console.log(`CORS: GET and PUT allowed from ${origins.join(", ")}`);
  } catch (e) {
    console.log(`CORS: REFUSED (${err(e)}). Set it in the Spaces panel: Settings → CORS.`);
  }
  console.log("");
}

// Read back what the bucket now has.
try {
  const v = await s3.send(new GetBucketVersioningCommand({ Bucket }));
  console.log(`versioning now: ${v.Status ?? "off"}`);
} catch (e) {
  console.log(`versioning now: couldn't read (${err(e)})`);
}
try {
  const l = await s3.send(new GetBucketLifecycleConfigurationCommand({ Bucket }));
  console.log(`lifecycle now: ${(l.Rules ?? []).map((r) => `${r.ID} (${r.Status})`).join(", ") || "none"}`);
} catch (e) {
  console.log(`lifecycle now: none (${err(e)})`);
}
try {
  const c = await s3.send(new GetBucketCorsCommand({ Bucket }));
  console.log(`CORS now: ${(c.CORSRules ?? []).map((r) => `${r.AllowedMethods?.join("/")} from ${r.AllowedOrigins?.join(", ")}`).join("; ") || "none"}`);
} catch (e) {
  console.log(`CORS now: none (${err(e)})`);
}
process.exit(0);

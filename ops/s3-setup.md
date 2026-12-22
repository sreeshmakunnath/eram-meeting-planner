# Document storage: DigitalOcean Spaces

Every uploaded document (bids, contracts, vendor registrations, supplier applications, document approvals,
signatures, bulk email attachments) is kept in an S3-compatible bucket on DigitalOcean Spaces. The app reaches
files only through routes that check access first. Nothing in the bucket is public.

| | Production | Development and Vercel previews |
|---|---|---|
| Space | `eram-bdm` | `eram-bdm-dev` |
| Top folder (`S3_PREFIX`) | `prod/` | `dev/` |
| Access key | limited to `eram-bdm` | limited to `eram-bdm-dev` |

The two Spaces are kept apart because a Spaces key can be limited to a bucket but not to a folder inside one.
With separate Spaces, a dev or preview build can never touch production files.

## How files are filed

```
<prefix>/
  bu/<BU code>/clients/<client code>_<name>/bids/B<id>/<random>__<file name>
  bu/<BU code>/clients/<client code>_<name>/contracts/C<id>/…
  bu/<BU code>/clients/<client code>_<name>/registrations/R<id>/…
  bu/<BU code>/vendor-applications/A<id>/…
  bu/<BU code>/approvals/U<id>_<name>/D<id>/original/…   (and …/signed/…)
  shared/vendor-mailings/M<id>/…
  system/signatures/U<id>_<name>/…
  incoming/…                     uploads waiting to be checked; removed after 2 days if never attached
```

- **A file's folder is fixed when it's saved.** Renaming a client or a person, or handing a bid to another unit,
  moves nothing. The database keeps each file's full key. Client and person folder names are saved the first
  time they're used, so a rename doesn't split them.
- **Handed-over bids:** files uploaded before the handover stay under the original unit and still open from the
  bid.
- The code is in `src/lib/storage.ts` (the bucket) and `src/lib/storage-paths.ts` (the folders).

## Setting up a Space (once per Space)

1. **Create the Space** (DigitalOcean → Spaces Object Storage → Create): pick the region, name it (`eram-bdm` or
   `eram-bdm-dev`), **File listing: Restricted**, **CDN: off**.
2. **Create an access key** (API → Spaces Keys → Generate New Key → *Limited access*): choose that one Space with
   **Read/Write/Delete**. Copy the secret straight into Vercel or `.env`, because DigitalOcean shows it only once.
   Never paste it into chat or commit it.
3. **Apply the settings** (versioning, cleanup rules, CORS) with the script. It shows the current settings
   without `--apply`:
   ```
   npx tsx --env-file=<env file with that Space's S3_* values> scripts/spaces-setup.mts --apply
   ```
   For the dev Space, also allow your local server:
   `--origins=https://eram-meeting-planner.vercel.app,http://localhost:3000`.
   If the script reports CORS as refused, set it in the panel instead (Space → Settings → CORS: those origins,
   methods GET and PUT, headers `*`, max age 3600). Lifecycle rules DigitalOcean refuses are reported and skipped.
   Encryption at rest is on by default in Spaces.

## Settings

| Name | Value |
|---|---|
| `S3_ENDPOINT` | `https://<region>.digitaloceanspaces.com` (e.g. `fra1`), **without** the Space name |
| `S3_REGION` | `us-east-1` (the SDK needs a value; Spaces routes by the endpoint) |
| `S3_BUCKET` | `eram-bdm` / `eram-bdm-dev` |
| `S3_PREFIX` | `prod` / `dev` |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | the Space's key |

In Vercel (project → Settings → Environment Variables), set the production values for **Production** only and the
dev values for **Preview** only, then redeploy. Locally, put the dev values in `.env`. If `S3_BUCKET` is empty in
local development, files are kept in `.data/files` instead.

**Check it works:** sign in as a Super Admin → Admin → **File storage** → *Run the check*. It writes, reads,
opens and deletes a test file, and shows how many files are still on old (Vercel Blob) keys.

## Moving the old Vercel Blob files (once)

Files uploaded before the move still live in Vercel Blob and are read from there until they're copied.

1. Make an env file with the **production** `DATABASE_URL`, the production `S3_*` values, and Blob access:
   `BLOB_READ_WRITE_TOKEN`, or `vercel env pull` for `BLOB_STORE_ID` plus a `VERCEL_OIDC_TOKEN`, which lasts
   12 hours.
2. Dry run: it lists every file, checks it can be read and that it matches its recorded checksum, and changes
   nothing:
   ```
   npx tsx --env-file=<that file> scripts/migrate-blob-to-s3.mts
   ```
3. Copy: each file is written to its new folder, read back and compared, and only then is the record pointed at
   it. It's safe to run again: files already moved are skipped.
   ```
   npx tsx --env-file=<that file> scripts/migrate-blob-to-s3.mts --apply
   ```
4. Check a few documents of each kind open in the app, and that Admin → File storage shows 0 files on old keys
   (files reported MISSING by the copy were already gone from Blob).
5. After a few quiet days: remove `BLOB_READ_WRITE_TOKEN`/`BLOB_STORE_ID` from Vercel, delete the Blob store, and
   drop the Blob fallback and the `@vercel/blob` package from the code.

**Development database:** files copied or uploaded locally before the dev Space existed are on local disk under
`.data/files/dev/`. Once the dev Space's values are in `.env`, push them up (dry run without `--apply`):
`npx tsx --env-file=.env scripts/push-local-files.mts --apply`.

## Housekeeping

- **Unused files** (uploads never attached, or files left when a record was removed another way, such as a
  merged client): `npx tsx --env-file=<env file> scripts/s3-orphans.mts` reports them, and `--delete` removes
  them. It only looks at files older than a day.
- **Recovering a deleted file:** versioning keeps earlier versions for 90 days, if the Space accepted that
  rule. Restore it with an S3 client (e.g. `aws s3api list-object-versions --endpoint-url https://<region>.digitaloceanspaces.com`).

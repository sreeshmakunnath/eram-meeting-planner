import { sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { db } from "@/db";
import { requireSuperAdmin } from "@/lib/auth";
import { storageCheck, storageSummary } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** Runs the check and shows the result on the page (kept in the URL, so nothing is stored). */
async function runCheck() {
  "use server";
  await requireSuperAdmin();
  const steps = await storageCheck();
  redirect(`/admin/storage?r=${encodeURIComponent(Buffer.from(JSON.stringify(steps)).toString("base64url"))}`);
}

/** Super Admins: where uploaded files are kept, a one-click check that storage works, and files still on old keys. */
export default async function StoragePage(props: { searchParams: Promise<{ r?: string }> }) {
  await requireSuperAdmin();
  const { r } = await props.searchParams;
  let steps: { step: string; ok: boolean; detail?: string }[] | null = null;
  try {
    steps = r ? JSON.parse(Buffer.from(r, "base64url").toString()) : null;
  } catch {}
  const s = storageSummary();
  const prefix = `${s.prefix}/%`;
  const { rows } = await db.execute(sql`
    select count(*)::int as n from (
      select storage_key k from contract_documents union all select storage_key from vendor_app_documents
      union all select file_key from approval_documents union all select signed_key from approval_documents where signed_key is not null
      union all select signature_key from users where signature_key is not null
      union all select a->>'key' from vendor_mailings, jsonb_array_elements(attachments) a
    ) x where k not like ${prefix}`);
  const oldKeys = (rows[0] as { n: number }).n;

  return (
    <div className="space-y-4">
      <PageHeader title="File storage" subtitle="Where uploaded documents are kept, and a check that it works." />
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card space-y-2 p-4 text-sm">
          <h2 className="font-semibold text-navy">Settings</h2>
          <dl className="grid grid-cols-[10rem_1fr] gap-y-1">
            <dt className="text-slate-500">Files kept in</dt>
            <dd>{s.kind === "bucket" ? "S3 bucket" : "Local disk (.data/files): development only"}</dd>
            {s.bucket && (
              <>
                <dt className="text-slate-500">Bucket</dt>
                <dd className="font-mono">{s.bucket}</dd>
                <dt className="text-slate-500">Endpoint</dt>
                <dd className="font-mono">{s.endpoint ?? "AWS default"}</dd>
              </>
            )}
            <dt className="text-slate-500">Top folder</dt>
            <dd className="font-mono">{s.prefix}/</dd>
            <dt className="text-slate-500">Files on old keys</dt>
            <dd>
              {oldKeys}
              {oldKeys > 0 && <span className="text-slate-500"> (read from {s.blobForOldFiles ? "Vercel Blob" : "local disk"} until scripts/migrate-blob-to-s3.mts copies them)</span>}
            </dd>
          </dl>
        </section>
        <section className="card space-y-3 p-4 text-sm">
          <h2 className="font-semibold text-navy">Check</h2>
          <p className="text-slate-600">Writes a small test file, reads it back, opens it through a download link and deletes it.</p>
          <form action={runCheck}>
            <button className="btn-primary">Run the check</button>
          </form>
          {steps && (
            <ul className="space-y-1">
              {steps.map((x) => (
                <li key={x.step} className={x.ok ? "text-emerald-700" : "text-red-700"}>
                  {x.ok ? "✓" : "✗"} {x.step}
                  {x.detail && <span className="block pl-4 text-xs text-slate-600">{x.detail}</span>}
                </li>
              ))}
              {steps.every((x) => x.ok) && <li className="pt-1 font-medium text-emerald-700">Storage is working.</li>}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

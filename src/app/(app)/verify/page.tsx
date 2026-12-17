import { redirect } from "next/navigation";
import { Notice, PageHeader } from "@/components/ui";
import { normalizeVerifyCode } from "@/lib/approval-labels";
import { requireUser } from "@/lib/auth";
import { sealConfig } from "@/lib/seal";
import { CheckFile } from "./check-file";

export const dynamic = "force-dynamic";

export default async function VerifyPage(props: { searchParams: Promise<{ code?: string }> }) {
  await requireUser();
  const sp = await props.searchParams;
  const code = sp.code ? normalizeVerifyCode(sp.code) : null;
  if (code) redirect(`/verify/${code}`);
  let hasRoot = false;
  try {
    hasRoot = !!sealConfig()?.root;
  } catch {
    hasRoot = false;
  }

  return (
    <>
      <PageHeader title="Verify a document" subtitle="Check that an approved document is genuine: by its verify code, or by the PDF file itself." />
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card space-y-3 p-4">
          <h2 className="font-semibold text-navy">By verify code</h2>
          <p className="text-sm text-slate-600">Every signature stamp and the approval certificate page carry a code like ABCD-EFGH-JKMN, and a QR code that opens the record directly.</p>
          {sp.code && <Notice tone="error">That isn&apos;t a valid code. Check it and try again.</Notice>}
          <form action="/verify" className="flex gap-2">
            <input name="code" className="input" placeholder="ABCD-EFGH-JKMN" required maxLength={20} autoComplete="off" />
            <button className="btn-primary">Look up</button>
          </form>
        </section>

        <section className="card space-y-3 p-4">
          <h2 className="font-semibold text-navy">By the PDF file</h2>
          <p className="text-sm text-slate-600">Upload a PDF you received. It is compared, byte for byte, with the copies on record, and its Eram seal is checked. The file isn&apos;t kept.</p>
          <CheckFile />
        </section>

        <section className="card space-y-3 p-4 text-sm text-slate-600">
          <h2 className="font-semibold text-navy">In Acrobat Reader or Edge</h2>
          <p>Approved PDFs are digitally sealed by Eram. Acrobat Reader (free) and Microsoft Edge show the seal and say if the file was changed. Chrome and phone viewers don&apos;t check seals; use this page instead.</p>
          <p>To have them show the seal as <b>valid</b>, your PC must trust Eram&apos;s root certificate once (IT can do this for all PCs):</p>
          <ol className="list-decimal space-y-1 pl-5">
            <li>{hasRoot ? <a href="/api/approvals/root-cert" className="link">Download eram-root-ca.cer</a> : "Get eram-root-ca.cer from IT"}.</li>
            <li>Double-click it → Install Certificate → Local Machine → Place all certificates in: <b>Trusted Root Certification Authorities</b>.</li>
            <li>In Acrobat Reader: Edit → Preferences → Signatures → Verification → More, and tick <b>Validating signatures</b> under Windows Integration. Edge needs nothing more.</li>
          </ol>
          <p className="text-xs text-slate-500">Only trust the certificate if it came from this site or from IT.</p>
        </section>
      </div>
    </>
  );
}

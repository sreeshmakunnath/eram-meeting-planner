import Link from "next/link";
import { Badge, fmtDateTime, PageHeader } from "@/components/ui";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE, formatVerifyCode, normalizeVerifyCode, STEP_STATUS_LABEL } from "@/lib/approval-labels";
import { canSeeApprovalDoc, findByVerifyCode } from "@/lib/approvals";
import { requireUser } from "@/lib/auth";
import { CheckFile } from "../check-file";

export const dynamic = "force-dynamic";

/**
 * The approval record behind a verify code (what the QR on a stamp opens). Shows what the stamps and certificate
 * page already say, so it can be shown to anyone signed in; remarks and the file only to people who can see it.
 */
export default async function VerifyCodePage(props: { params: Promise<{ code: string }> }) {
  const me = await requireUser();
  const code = normalizeVerifyCode(decodeURIComponent((await props.params).code));
  const doc = code ? await findByVerifyCode(code) : null;

  if (!doc || doc.status === "DRAFT") {
    return (
      <>
        <PageHeader title="Verify a document" />
        <div className="card max-w-xl space-y-3 p-4">
          <p className="font-semibold text-red-700">No document has this code.</p>
          <p className="text-sm text-slate-600">Check the code on the stamp or certificate page. A document that shows a code this system doesn&apos;t know is not genuine.</p>
          <Link href="/verify" className="link text-sm">
            Try another code or check a file
          </Link>
        </div>
      </>
    );
  }

  const canSee = canSeeApprovalDoc(me, doc);
  const genuine = doc.status === "APPROVED";
  return (
    <>
      <PageHeader title="Approval record" subtitle={`Verify code ${formatVerifyCode(doc.verifyCode!)}`} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section className="card space-y-4 p-4">
          <div className={`rounded-md border p-3 ${genuine ? "border-emerald-300 bg-emerald-50" : "border-amber-300 bg-amber-50"}`}>
            <p className="font-semibold text-navy">{genuine ? "This code belongs to a genuine, fully approved document." : `This document is ${DOC_STATUS_LABEL[doc.status].toLowerCase()}: it is not fully approved.`}</p>
            <p className="mt-1 text-sm text-slate-700">Compare the title, approvers and dates with your copy. To check a PDF file exactly, upload it on the right.</p>
          </div>
          <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-slate-500">Document</dt>
            <dd className="font-medium">{doc.title}</dd>
            <dt className="text-slate-500">Status</dt>
            <dd>
              <Badge tone={DOC_STATUS_TONE[doc.status]}>{DOC_STATUS_LABEL[doc.status]}</Badge>
              {doc.status === "APPROVED" && <span className="ml-2 text-xs text-slate-500">{doc.sealed ? "Digitally sealed by Eram" : "Not digitally sealed"}</span>}
            </dd>
            <dt className="text-slate-500">File</dt>
            <dd>{doc.fileName}</dd>
            <dt className="text-slate-500">Business unit</dt>
            <dd>{doc.unitName}</dd>
            <dt className="text-slate-500">Sent by</dt>
            <dd>
              {doc.ownerName}
              {doc.sentAt && `, ${fmtDateTime(doc.sentAt)}`}
            </dd>
            {doc.completedAt && (
              <>
                <dt className="text-slate-500">{doc.status === "APPROVED" ? "Approved" : "Closed"}</dt>
                <dd>{fmtDateTime(doc.completedAt)}</dd>
              </>
            )}
          </dl>
          <div>
            <h2 className="mb-2 text-sm font-semibold text-navy">Approvers</h2>
            <ol className="space-y-1.5 text-sm">
              {doc.steps.map((x) => (
                <li key={x.id}>
                  <b>{x.stepOrder}.</b> {x.approverName} ·{" "}
                  <span className={x.status === "APPROVED" ? "text-emerald-700" : x.status === "REJECTED" ? "text-red-700" : "text-slate-500"}>
                    {STEP_STATUS_LABEL[x.status === "PENDING" && doc.status !== "IN_PROGRESS" ? "WAITING" : x.status]}
                  </span>
                  {x.actedAt && <span className="text-slate-500"> · {fmtDateTime(x.actedAt)}</span>}
                  {canSee && x.remarks && <span className="block pl-4 text-xs italic text-slate-600">“{x.remarks}”</span>}
                </li>
              ))}
            </ol>
          </div>
          {canSee && (
            <Link href={`/approvals/${doc.id}`} className="btn-secondary inline-block">
              Open the document
            </Link>
          )}
        </section>
        <aside className="card h-fit space-y-3 p-4">
          <h2 className="font-semibold text-navy">Check a PDF file</h2>
          <p className="text-sm text-slate-600">Upload the PDF you have to confirm it is exactly the copy on record and its seal is intact.</p>
          <CheckFile />
        </aside>
      </div>
    </>
  );
}

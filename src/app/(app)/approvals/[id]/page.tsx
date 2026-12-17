import { and, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { ConfirmSubmitButton } from "@/components/confirm-submit";
import { Badge, Field, fmtDateTime, labelize, Notice, PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import {
  approveApprovalStep,
  cancelApproval,
  deleteApprovalDraft,
  rejectApprovalStep,
  replaceApprovalFile,
  updateApprovalDetails,
} from "@/lib/actions/approvals";
import { APPROVER_COLOURS, DOC_STATUS_LABEL, DOC_STATUS_TONE, formatVerifyCode, STEP_STATUS_LABEL } from "@/lib/approval-labels";
import { canSeeApprovalDoc, loadApprovalDoc, myPendingStep, ownsApprovalDoc } from "@/lib/approvals";
import { requireUser } from "@/lib/auth";
import { blobMode } from "@/lib/storage";
import { PdfUpload } from "../pdf-upload";
import { DocViewer } from "./doc-viewer";

export const dynamic = "force-dynamic";

const MSG: Record<string, { tone: "ok" | "error"; text: string }> = {
  sent: { tone: "ok", text: "Sent. The first approver has been notified." },
  approved: { tone: "ok", text: "You approved and signed this document." },
  rejected: { tone: "ok", text: "You rejected this document. The sender has been told." },
  cancelled: { tone: "ok", text: "Approval cancelled." },
  denied: { tone: "error", text: "You can't do that on this document." },
};

export default async function ApprovalDocPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  const me = await requireUser();
  const id = Number((await props.params).id);
  const sp = await props.searchParams;
  const doc = Number.isInteger(id) ? await loadApprovalDoc(id) : null;
  if (!doc || !canSeeApprovalDoc(me, doc)) notFound();

  const owner = ownsApprovalDoc(me, doc);
  const mine = myPendingStep(me, doc);
  const [sig] = mine ? await db.select({ key: schema.users.signatureKey }).from(schema.users).where(eq(schema.users.id, me.id)) : [];
  const activity = await db
    .select({ id: schema.auditLogs.id, action: schema.auditLogs.action, details: schema.auditLogs.details, at: schema.auditLogs.createdAt, user: schema.users.fullName })
    .from(schema.auditLogs)
    .leftJoin(schema.users, eq(schema.users.id, schema.auditLogs.userId))
    .where(and(eq(schema.auditLogs.entity, "approval_doc"), eq(schema.auditLogs.entityId, id)))
    .orderBy(desc(schema.auditLogs.createdAt))
    .limit(100);

  // Outlines only for boxes not signed yet (signed ones are already in the PDF).
  const boxes =
    doc.status === "DRAFT" || doc.status === "IN_PROGRESS"
      ? doc.steps
          .filter((x) => x.status !== "APPROVED" && x.page != null && x.x != null && x.y != null && x.width != null && x.height != null)
          .map((x) => ({ order: x.stepOrder, name: x.approverName, page: x.page!, x: x.x!, y: x.y!, width: x.width!, height: x.height!, mine: x.id === mine?.id }))
      : [];
  const fileUrl = `/api/approvals/${id}/file`;
  const msg = sp.msg ? MSG[sp.msg] : null;

  return (
    <>
      <PageHeader
        title={doc.title}
        subtitle={`Sent by ${doc.ownerName} · ${doc.unitName} · ${doc.fileName} · ${doc.pageCount} page${doc.pageCount === 1 ? "" : "s"}`}
        actions={
          <>
            <Link href="/approvals" className="btn-secondary">
              All documents
            </Link>
            {doc.signedKey && (
              <a href={`${fileUrl}?v=signed&download=1`} className="btn-secondary">
                Download signed PDF
              </a>
            )}
            <a href={`${fileUrl}?v=original&download=1`} className="btn-secondary">
              Download original
            </a>
          </>
        }
      />
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section className="card min-w-0 p-4">
          <DocViewer url={fileUrl} boxes={boxes} pageCount={doc.pageCount} />
        </section>

        <aside className="space-y-4">
          <section className="card p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-semibold text-navy">Approval</h2>
              <Badge tone={DOC_STATUS_TONE[doc.status]}>{DOC_STATUS_LABEL[doc.status]}</Badge>
            </div>
            {doc.description && <p className="mb-3 whitespace-pre-line text-sm text-slate-600">{doc.description}</p>}
            {doc.steps.length === 0 ? (
              <p className="text-sm text-slate-500">No approvers chosen yet.</p>
            ) : (
              <ol className="space-y-2 text-sm">
                {doc.steps.map((x) => (
                  <li key={x.id} className="flex gap-2">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white" style={{ background: APPROVER_COLOURS[(x.stepOrder - 1) % APPROVER_COLOURS.length] }}>
                      {x.stepOrder}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{x.approverName}</span>
                      {!x.approverActive && <span className="text-xs text-red-700"> (inactive)</span>}
                      <span className="block text-xs text-slate-500">
                        {doc.status === "DRAFT"
                          ? x.page
                            ? `Box on page ${x.page}`
                            : "No box placed yet"
                          : x.status === "PENDING" && doc.status !== "IN_PROGRESS"
                            ? "—"
                            : `${STEP_STATUS_LABEL[x.status]}${x.actedAt ? ` · ${fmtDateTime(x.actedAt)}` : ""}`}
                      </span>
                      {x.remarks && <span className="block text-xs italic text-slate-600">“{x.remarks}”</span>}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {doc.verifyCode && doc.status !== "DRAFT" && (
              <p className="mt-3 text-xs text-slate-600">
                Verify code:{" "}
                <Link href={`/verify/${doc.verifyCode}`} className="link font-mono">
                  {formatVerifyCode(doc.verifyCode)}
                </Link>
                {doc.status === "APPROVED" && <span className="ml-1">· {doc.sealed ? "digitally sealed by Eram" : "not digitally sealed"}</span>}
              </p>
            )}
            {doc.status === "APPROVED" && doc.signedSha256 && (
              <p className="mt-1 break-all text-[11px] text-slate-400" title="SHA-256 fingerprint of the signed PDF. Any change to the file changes it.">
                Signed file fingerprint: {doc.signedSha256}
              </p>
            )}
          </section>

          {mine && (
            <section className="card space-y-4 border-amber-300 p-4">
              <h2 className="font-semibold text-navy">Your approval</h2>
              {!sig?.key ? (
                <Notice tone="info">
                  Add your signature first: <Link href="/profile#signature" className="link">set it up on your profile</Link>, then come back here.
                </Notice>
              ) : (
                <ActionForm action={approveApprovalStep.bind(null, id)} className="space-y-3">
                  <Field label="Remarks (optional)">
                    <textarea name="remarks" className="input min-h-[60px]" maxLength={1000} />
                  </Field>
                  <Field label="Your password *" hint="Confirms it's really you signing.">
                    <input name="password" type="password" className="input" required autoComplete="current-password" />
                  </Field>
                  <p className="text-xs text-slate-500">
                    Approving stamps your signature, name, the date and time and the verify code into your box on page {mine.page}.
                    {!doc.steps.some((x) => x.stepOrder > mine.stepOrder) && " You're the last approver, so an approval certificate page is added and the PDF is digitally sealed."}
                  </p>
                  <SubmitButton>Approve and sign</SubmitButton>
                </ActionForm>
              )}
              <ActionForm action={rejectApprovalStep.bind(null, id)} className="space-y-3 border-t border-slate-200 pt-3">
                <Field label="Reason for rejecting *">
                  <textarea name="remarks" className="input min-h-[60px]" maxLength={1000} required />
                </Field>
                <SubmitButton variant="danger">Reject</SubmitButton>
              </ActionForm>
            </section>
          )}

          {owner && doc.status === "DRAFT" && (
            <section className="card space-y-4 p-4">
              <Link href={`/approvals/${id}/setup`} className="btn-primary block text-center">
                {doc.steps.length ? "Approvers and boxes → send" : "Choose approvers and place boxes"}
              </Link>
              <ActionForm action={updateApprovalDetails.bind(null, id)} className="space-y-3 border-t border-slate-200 pt-3">
                <Field label="Title">
                  <input name="title" className="input" maxLength={200} required defaultValue={doc.title} />
                </Field>
                <Field label="Notes for the approvers">
                  <textarea name="description" className="input min-h-[60px]" maxLength={2000} defaultValue={doc.description ?? ""} />
                </Field>
                <SubmitButton variant="secondary">Save details</SubmitButton>
              </ActionForm>
              <ActionForm action={replaceApprovalFile.bind(null, id)} className="space-y-3 border-t border-slate-200 pt-3">
                <PdfUpload userId={me.id} blob={blobMode()} label="Replace the PDF" />
                <SubmitButton variant="secondary">Replace file</SubmitButton>
              </ActionForm>
              <form action={deleteApprovalDraft.bind(null, id)} className="border-t border-slate-200 pt-3">
                <ConfirmSubmitButton variant="secondary" title="Delete this draft?" body={<p>The draft and its PDF will be removed. This can&apos;t be undone.</p>} confirm="Delete draft">
                  Delete draft
                </ConfirmSubmitButton>
              </form>
            </section>
          )}

          {owner && doc.status === "IN_PROGRESS" && (
            <form action={cancelApproval.bind(null, id)} className="card p-4">
              <p className="mb-3 text-sm text-slate-600">Need to change something? Cancel, then revise and resend it.</p>
              <ConfirmSubmitButton variant="secondary" title="Cancel this approval?" body={<p>Approvers who haven&apos;t signed yet won&apos;t be able to. You can revise and resend it afterwards.</p>} confirm="Cancel approval">
                Cancel approval
              </ConfirmSubmitButton>
            </form>
          )}

          {owner && (doc.status === "REJECTED" || doc.status === "CANCELLED") && (
            <section className="card p-4">
              <p className="mb-3 text-sm text-slate-600">Upload a corrected PDF and send it again. The approvers and boxes are copied over.</p>
              <Link href={`/approvals/new?from=${id}`} className="btn-primary">
                Revise and resend
              </Link>
            </section>
          )}

          <section className="card">
            <h2 className="border-b border-slate-200 px-4 py-2.5 text-sm font-semibold text-navy">Activity</h2>
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto text-sm">
              {activity.map((a) => {
                const d = (a.details ?? {}) as { remarks?: string; file?: string };
                return (
                  <li key={a.id} className="px-4 py-2">
                    <b>{a.user ?? "System"}</b> · {labelize(a.action.replace(/^DOC_/, ""))}
                    {d.file && <span className="text-slate-600">: {d.file}</span>}
                    {d.remarks && <span className="block text-xs italic text-slate-500">“{d.remarks}”</span>}
                    <span className="block text-xs text-slate-500">{fmtDateTime(a.at)}</span>
                  </li>
                );
              })}
            </ul>
          </section>
        </aside>
      </div>
    </>
  );
}

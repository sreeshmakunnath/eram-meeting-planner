import { asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, Notice, PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import { createApprovalDraft } from "@/lib/actions/approvals";
import { loadApprovalDoc, ownsApprovalDoc } from "@/lib/approvals";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { PdfUpload } from "../pdf-upload";

export const dynamic = "force-dynamic";

export default async function NewApprovalPage(props: { searchParams: Promise<{ from?: string }> }) {
  const me = await requireUser();
  const sp = await props.searchParams;
  const bu = schema.businessUnits;
  const units = await db
    .select({ id: bu.id, name: bu.name })
    .from(bu)
    .where(isSuperAdmin(me) ? eq(bu.active, true) : inArray(bu.id, me.buIds.length ? me.buIds : [0]))
    .orderBy(asc(bu.name));
  const [home] = await db.select({ id: schema.users.businessUnitId }).from(schema.users).where(eq(schema.users.id, me.id));

  // "Revise and resend" of a rejected or cancelled document: same title, approvers and boxes, new PDF.
  const fromId = Number(sp.from);
  const from = Number.isInteger(fromId) && fromId > 0 ? await loadApprovalDoc(fromId) : null;
  const revising = from && ownsApprovalDoc(me, from) && ["REJECTED", "CANCELLED"].includes(from.status) ? from : null;

  return (
    <>
      <PageHeader
        title={revising ? "Revise and resend" : "Upload a document"}
        subtitle={revising ? "Step 1 of 2: upload the corrected PDF. Next you'll check the approvers and their signature boxes." : "Keep a PDF on record, or send it for approval: then you'll choose the approvers and place their signature boxes."}
      />
      {revising && (
        <Notice tone="info">
          Revising <b>{revising.title}</b>. Upload the corrected PDF; its approvers and boxes are copied over for you to check.
        </Notice>
      )}
      {!units.length ? (
        <Notice tone="error">You aren&apos;t in a business unit yet, so you can&apos;t upload documents. Ask an Admin to add you to one.</Notice>
      ) : (
        <ActionForm action={createApprovalDraft} className="card max-w-2xl space-y-4 p-6">
          {revising && <input type="hidden" name="revisionOf" value={revising.id} />}
          <Field label="Title *">
            <input name="title" className="input" maxLength={200} required defaultValue={revising?.title} placeholder="e.g. Costing sheet – Aramco manpower tender" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Reference no." hint="Contract, certificate or licence number, if it has one.">
              <input name="reference" className="input" maxLength={100} defaultValue={revising?.reference ?? ""} />
            </Field>
            <Field label="Expiry date" hint="Shown as expiring soon 14 days before.">
              <input name="expiresOn" type="date" className="input" defaultValue={revising?.expiresOn ?? ""} />
            </Field>
          </div>
          <Field label="Notes">
            <textarea name="description" className="input min-h-[80px]" maxLength={2000} defaultValue={revising?.description ?? ""} />
          </Field>
          {units.length > 1 ? (
            <Field label="Business unit *" hint="If you send it for approval, approvers are chosen from this unit (plus your managers and Super Admins).">
              <select name="businessUnitId" className="input" defaultValue={revising?.businessUnitId ?? (units.some((u) => u.id === home?.id) ? home?.id : units[0].id)} required>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <input type="hidden" name="businessUnitId" value={units[0].id} />
          )}
          <PdfUpload />
          {revising ? (
            <input type="hidden" name="mode" value="approval" />
          ) : (
            <fieldset className="space-y-2">
              <legend className="label">What next?</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="mode" value="upload" defaultChecked className="mt-0.5" />
                <span>
                  <b>Just upload</b>
                  <span className="block text-slate-500">Keep it on record. You can still send it for approval later.</span>
                </span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="mode" value="approval" className="mt-0.5" />
                <span>
                  <b>Upload and get approval</b>
                  <span className="block text-slate-500">Next you&apos;ll choose the approvers and place their signature boxes.</span>
                </span>
              </label>
            </fieldset>
          )}
          <div className="flex justify-end gap-2">
            <Link href="/approvals" className="btn-secondary">
              Cancel
            </Link>
            <SubmitButton>{revising ? "Next: approvers and boxes" : "Continue"}</SubmitButton>
          </div>
        </ActionForm>
      )}
    </>
  );
}

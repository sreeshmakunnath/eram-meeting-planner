import { asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, Notice, PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import { createApprovalDraft } from "@/lib/actions/approvals";
import { loadApprovalDoc, ownsApprovalDoc } from "@/lib/approvals";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { blobMode } from "@/lib/storage";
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
      <PageHeader title={revising ? "Revise and resend" : "Upload a document for approval"} subtitle="Step 1 of 2: upload the PDF. Next you'll choose the approvers and place their signature boxes." />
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
          <Field label="Notes for the approvers">
            <textarea name="description" className="input min-h-[80px]" maxLength={2000} defaultValue={revising?.description ?? ""} />
          </Field>
          {units.length > 1 ? (
            <Field label="Business unit *" hint="Approvers are chosen from this unit (plus your managers and Super Admins).">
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
          <PdfUpload userId={me.id} blob={blobMode()} />
          <div className="flex justify-end gap-2">
            <Link href="/approvals" className="btn-secondary">
              Cancel
            </Link>
            <SubmitButton>Next: approvers and boxes</SubmitButton>
          </div>
        </ActionForm>
      )}
    </>
  );
}

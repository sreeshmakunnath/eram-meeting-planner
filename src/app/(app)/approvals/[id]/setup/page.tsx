import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import type { StepSpec } from "@/lib/approval-labels";
import { approverCandidates, canSeeApprovalDoc, loadApprovalDoc, ownsApprovalDoc } from "@/lib/approvals";
import { requireUser } from "@/lib/auth";
import { SetupEditor } from "./setup-editor";

export const dynamic = "force-dynamic";

export default async function ApprovalSetupPage(props: { params: Promise<{ id: string }> }) {
  const me = await requireUser();
  const id = Number((await props.params).id);
  const doc = Number.isInteger(id) ? await loadApprovalDoc(id) : null;
  if (!doc || !canSeeApprovalDoc(me, doc)) notFound();
  if (!ownsApprovalDoc(me, doc) || doc.status !== "DRAFT") redirect(`/approvals/${id}`);

  const { people, managerIds } = await approverCandidates(me.id, doc.businessUnitId);
  const initial: StepSpec[] = doc.steps
    .filter((x) => people.some((p) => p.id === x.approverId))
    .map((x) => ({
      approverId: x.approverId,
      box: x.page != null && x.x != null && x.y != null && x.width != null && x.height != null ? { page: x.page, x: x.x, y: x.y, width: x.width, height: x.height } : null,
    }));

  return (
    <>
      <PageHeader title={`Send for approval: ${doc.title}`} subtitle="Step 2 of 2: choose the approvers in order and place a signature box for each one." />
      <SetupEditor docId={id} fileUrl={`/api/approvals/${id}/file?v=original`} pageCount={doc.pageCount} people={people} managerIds={managerIds} initial={initial} />
    </>
  );
}

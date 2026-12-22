import Link from "next/link";
import { Badge, Empty, fmtDateTime, Notice, PageHeader, Tabs } from "@/components/ui";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE } from "@/lib/approval-labels";
import { approvalsWaitingCount, listApprovalDocs, type ApprovalTab } from "@/lib/approval-queries";
import { requireUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ApprovalsPage(props: { searchParams: Promise<{ tab?: string; msg?: string }> }) {
  const me = await requireUser();
  const sp = await props.searchParams;
  const waiting = await approvalsWaitingCount(me.id);
  const tab: ApprovalTab = sp.tab === "mine" || sp.tab === "signed" || sp.tab === "done" ? sp.tab : sp.tab === "waiting" || waiting ? "waiting" : "mine";
  const rows = await listApprovalDocs(me, tab);

  return (
    <>
      <PageHeader
        title="Document approvals"
        subtitle="Send a PDF to approvers in order. Each approval stamps the approver's signature into their box."
        actions={
          <>
            <Link href="/verify" className="btn-secondary">
              Verify a document
            </Link>
            <Link href="/approvals/new" className="btn-primary">
              Upload document
            </Link>
          </>
        }
      />
      {sp.msg === "deleted" && <Notice tone="ok">Draft deleted.</Notice>}
      <Tabs
        active={`/approvals?tab=${tab}`}
        items={[
          { href: "/approvals?tab=waiting", label: `Waiting for me${waiting ? ` (${waiting})` : ""}` },
          { href: "/approvals?tab=mine", label: "My documents" },
          { href: "/approvals?tab=signed", label: "Signed by me" },
          { href: "/approvals?tab=done", label: "Completed" },
        ]}
      />
      <div className="card overflow-x-auto">
        {rows.length === 0 ? (
          <Empty>
            {tab === "waiting"
              ? "Nothing is waiting for your approval."
              : tab === "mine"
                ? "You have no drafts or documents in progress."
                : tab === "signed"
                  ? "You haven't signed any documents yet."
                  : "No completed documents yet."}{" "}
            {(tab === "mine" || tab === "done") && (
              <Link href="/approvals/new" className="link">
                Upload a document
              </Link>
            )}
          </Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Sent by</th>
                <th>Status</th>
                <th>Progress</th>
                <th>{tab === "done" ? "Finished" : tab === "mine" ? "Last change" : tab === "signed" ? "You signed" : "Sent"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="max-w-[22rem]">
                    <Link href={`/approvals/${r.id}`} className="link block truncate font-medium">
                      {r.title}
                    </Link>
                    <span className="block truncate text-xs text-slate-500">{r.fileName}</span>
                  </td>
                  <td className="whitespace-nowrap">{r.ownerName}</td>
                  <td>
                    <Badge tone={DOC_STATUS_TONE[r.status]}>{DOC_STATUS_LABEL[r.status]}</Badge>
                  </td>
                  <td className="whitespace-nowrap text-sm">
                    {r.steps ? (
                      <>
                        <span className="tabular-nums">
                          {r.approved} of {r.steps} signed
                        </span>
                        {r.status === "IN_PROGRESS" && r.currentApprover && <span className="block text-xs text-slate-500">With {r.currentApprover}</span>}
                      </>
                    ) : (
                      <span className="text-slate-400">No approvers yet</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap text-sm text-slate-600">{fmtDateTime(tab === "done" ? r.completedAt : tab === "mine" ? r.createdAt : tab === "signed" ? r.mySignedAt : r.sentAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

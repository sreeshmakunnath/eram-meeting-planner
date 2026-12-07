import Link from "next/link";
import { desc, eq, sql } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db, schema } from "@/db";
import { Badge, Empty, PageHeader, fmtDateTime } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { canMailVendors, mailingScope } from "@/lib/vendor-mailing";

export const dynamic = "force-dynamic";

/** Emails sent to vendors from the Vendors list, newest first. */
export default async function VendorEmailsPage() {
  const me = await requireUser();
  if (!canMailVendors(me)) notFound();
  const m = schema.vendorMailings;
  const r = schema.vendorMailingRecipients;
  const count = (status: string) => sql<number>`(select count(*)::int from ${r} where ${r.mailingId} = ${m.id} and ${r.status} = ${status})`;
  const rows = await db
    .select({ id: m.id, subject: m.subject, createdAt: m.createdAt, total: m.recipientCount, files: sql<number>`jsonb_array_length(${m.attachments})`, sender: schema.users.fullName, sent: count("SENT"), failed: count("FAILED") })
    .from(m)
    .leftJoin(schema.users, eq(schema.users.id, m.sentById))
    .where(mailingScope(me))
    .orderBy(desc(m.createdAt))
    .limit(300);

  return (
    <div>
      <PageHeader
        title="Sent emails"
        subtitle="Bulk emails to approved vendors."
        actions={
          <Link href="/vendors" className="btn-secondary">
            Back to Vendors
          </Link>
        }
      />
      <div className="card overflow-x-auto">
        {rows.length ? (
          <table className="table">
            <thead>
              <tr>
                <th>Sent</th>
                <th>Subject</th>
                <th>By</th>
                <th>Recipients</th>
                <th>Delivery</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((x) => (
                <tr key={x.id} className="hover:bg-slate-50">
                  <td className="whitespace-nowrap">{fmtDateTime(x.createdAt)}</td>
                  <td>
                    <Link href={`/vendors/emails/${x.id}`} className="font-medium text-slate-800 hover:underline">
                      {x.subject}
                    </Link>
                    {x.files > 0 && <span className="ml-2 text-xs text-slate-500">📎 {x.files}</span>}
                  </td>
                  <td>{x.sender ?? "—"}</td>
                  <td>{x.total}</td>
                  <td className="space-x-1">
                    {x.failed > 0 ? <Badge tone="red">{x.failed} failed</Badge> : null}
                    {x.sent === x.total ? <Badge tone="green">All sent</Badge> : x.sent + x.failed < x.total ? <Badge tone="blue">Sending… {x.sent}/{x.total}</Badge> : <Badge tone="gray">{x.sent} sent</Badge>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No emails sent yet. Tick vendors on the Vendors list and choose Email selected.</Empty>
        )}
      </div>
    </div>
  );
}

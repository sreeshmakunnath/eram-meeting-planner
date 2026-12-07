import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db, schema } from "@/db";
import { Badge, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { retryVendorMailing } from "@/lib/actions/vendor-mailings";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { canMailVendors, mailingScope, messageHtml } from "@/lib/vendor-mailing";

export const dynamic = "force-dynamic";

const TONE = { PENDING: "blue", SENT: "green", FAILED: "red" } as const;
const LABEL = { PENDING: "Sending…", SENT: "Sent", FAILED: "Failed" } as const;

/** One sent vendor email: the message, its attachments and the result per vendor. */
export default async function VendorEmailPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ sent?: string }> }) {
  const me = await requireUser();
  if (!canMailVendors(me)) notFound();
  const id = Number((await props.params).id);
  const m = schema.vendorMailings;
  const [row] = Number.isInteger(id)
    ? await db.select({ mailing: m, sender: schema.users.fullName }).from(m).leftJoin(schema.users, eq(schema.users.id, m.sentById)).where(and(eq(m.id, id), mailingScope(me)))
    : [];
  if (!row) notFound();
  const { mailing, sender } = row;
  const r = schema.vendorMailingRecipients;
  const v = schema.vendors;
  const recipients = await db
    .select({ r, legalName: v.legalName, code: v.code, vendorId: v.id, unit: schema.businessUnits.name, buId: v.businessUnitId })
    .from(r)
    .innerJoin(v, eq(v.id, r.vendorId))
    .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, v.businessUnitId))
    .where(eq(r.mailingId, id))
    .orderBy(asc(v.legalName));
  // An Admin sees only their own units' vendors in an email that also went elsewhere.
  const shown = isSuperAdmin(me) || mailing.sentById === me.id ? recipients : recipients.filter((x) => me.buIds.includes(x.buId));
  const failed = recipients.filter((x) => x.r.status === "FAILED").length;
  const pending = recipients.filter((x) => x.r.status === "PENDING").length;
  const sent = recipients.length - failed - pending;

  return (
    <div>
      <PageHeader
        title={mailing.subject}
        subtitle={`Sent ${fmtDateTime(mailing.createdAt)} by ${sender ?? "—"} · replies to ${mailing.replyTo}`}
        actions={
          <Link href="/vendors/emails" className="btn-secondary">
            All sent emails
          </Link>
        }
      />
      {(await props.searchParams).sent && pending > 0 && <Notice tone="ok">Sending to {recipients.length} vendors. Refresh this page to see progress.</Notice>}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section className="card p-6">
          <div className="mb-3 text-xs uppercase tracking-wide text-slate-500">Message</div>
          <div className="space-y-3 text-sm text-slate-700 [&_p]:leading-relaxed" dangerouslySetInnerHTML={{ __html: messageHtml(mailing.message) }} />
          {mailing.attachments.length > 0 && (
            <div className="mt-5 border-t border-slate-100 pt-4">
              <div className="mb-2 text-xs uppercase tracking-wide text-slate-500">Attachments</div>
              <ul className="space-y-1 text-sm">
                {mailing.attachments.map((f, i) => (
                  <li key={f.key}>
                    <a href={`/api/vendor-mailings/${mailing.id}/file/${i}`} className="link">
                      📎 {f.name}
                    </a>{" "}
                    <span className="text-xs text-slate-500">({Math.ceil(f.size / 1024)} KB)</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <aside className="card self-start p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-navy">Recipients ({recipients.length})</h2>
            <div className="space-x-1">
              <Badge tone="green">{sent} sent</Badge>
              {pending > 0 && <Badge tone="blue">{pending} sending</Badge>}
              {failed > 0 && <Badge tone="red">{failed} failed</Badge>}
            </div>
          </div>
          {failed > 0 && (
            <form action={retryVendorMailing.bind(null, mailing.id)} className="mb-3">
              <button className="btn-secondary w-full">Retry the {failed} failed</button>
            </form>
          )}
          <ul className="max-h-[32rem] divide-y divide-slate-100 overflow-y-auto text-sm">
            {shown.map((x) => (
              <li key={x.vendorId} className="flex items-start justify-between gap-2 py-2">
                <span className="min-w-0">
                  <Link href={`/vendors/${x.vendorId}`} className="block truncate font-medium text-slate-800 hover:underline">
                    {x.legalName}
                  </Link>
                  <span className="block truncate text-xs text-slate-500">
                    {x.r.email} · {x.unit}
                    {x.r.sentAt ? ` · ${fmtDateTime(x.r.sentAt)}` : ""}
                  </span>
                  {x.r.error && <span className="block text-xs text-red-700">{x.r.error}</span>}
                </span>
                <Badge tone={TONE[x.r.status]}>{LABEL[x.r.status]}</Badge>
              </li>
            ))}
          </ul>
          {shown.length < recipients.length && <p className="mt-2 text-xs text-slate-500">{recipients.length - shown.length} more in other business units.</p>}
        </aside>
      </div>
    </div>
  );
}

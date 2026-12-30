import Link from "next/link";
import { and, desc, eq, isNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { db, schema } from "@/db";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, Notice, PageHeader, fmtDate, fmtDateTime } from "@/components/ui";
import { setVendorStatus } from "@/lib/actions/vendor-applications";
import { requireUser } from "@/lib/auth";
import { countryName } from "@/lib/countries";
import { canManageUnit, canSeeVendor, canSeeVendorApp } from "@/lib/vendor-app-access";
import { legalFormLabel } from "@/lib/vendor-app-labels";
import { isExpired, type VendorAppPayload } from "@/lib/vendor-app-validate";
import { canMailVendors, mailingScope } from "@/lib/vendor-mailing";

export const dynamic = "force-dynamic";

export default async function VendorPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ msg?: string }> }) {
  const me = await requireUser();
  const id = Number((await props.params).id);
  const { msg } = await props.searchParams;
  const [row] = Number.isInteger(id)
    ? await db
        .select({ vendor: schema.vendors, app: schema.vendorApplications, unit: schema.businessUnits.name, approver: schema.users.fullName })
        .from(schema.vendors)
        // No application when an Admin added the vendor directly
        .leftJoin(schema.vendorApplications, eq(schema.vendorApplications.id, schema.vendors.applicationId))
        .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, schema.vendors.businessUnitId))
        .leftJoin(schema.users, eq(schema.users.id, schema.vendors.approvedById))
        .where(eq(schema.vendors.id, id))
    : [];
  if (!row || !canSeeVendor(me, row.vendor)) notFound();
  const { vendor: v, app } = row;
  const p = (app?.payload ?? {}) as VendorAppPayload;
  const seeApp = !!app && canSeeVendorApp(me, app);
  const [cats, docs] = await Promise.all([
    app
      ? db
          .select({ name: schema.vendorCategories.name })
          .from(schema.vendorAppCategories)
          .innerJoin(schema.vendorCategories, eq(schema.vendorCategories.id, schema.vendorAppCategories.categoryId))
          .where(eq(schema.vendorAppCategories.applicationId, app.id))
      : Promise.resolve([]),
    app && seeApp
      ? db
          .select()
          .from(schema.vendorAppDocuments)
          .where(and(eq(schema.vendorAppDocuments.applicationId, app.id), isNull(schema.vendorAppDocuments.supersededById)))
      : Promise.resolve([]),
  ]);
  // Bulk emails this vendor received (Admins), newest first.
  const mails = canMailVendors(me)
    ? await db
        .select({ id: schema.vendorMailings.id, subject: schema.vendorMailings.subject, createdAt: schema.vendorMailings.createdAt, status: schema.vendorMailingRecipients.status })
        .from(schema.vendorMailingRecipients)
        .innerJoin(schema.vendorMailings, eq(schema.vendorMailings.id, schema.vendorMailingRecipients.mailingId))
        .where(and(eq(schema.vendorMailingRecipients.vendorId, v.id), mailingScope(me)))
        .orderBy(desc(schema.vendorMailings.createdAt))
        .limit(10)
    : [];
  const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
    <>
      <dt className="text-slate-500">{k}</dt>
      <dd className="min-w-0 break-words">{children || <span className="text-slate-400">—</span>}</dd>
    </>
  );
  // A vendor added directly has only the one contact on its own record
  const c: VendorAppPayload["contacts"] = app ? p.contacts : { primary: { name: v.contactName, email: v.contactEmail, phone: v.contactPhone }, finance: null, additional: null };

  return (
    <div>
      <PageHeader
        title={v.legalName}
        subtitle={`${v.code} · ${row.unit} · ${countryName(v.country)}`}
        actions={
          <>
            {app && seeApp && (
              <Link href={`/vendor-applications/${app.id}`} className="btn-secondary">
                Application {app.reference}
              </Link>
            )}
            <Link href="/vendors" className="btn-secondary">
              All vendors
            </Link>
          </>
        }
      />
      {msg === "added" && <Notice tone="ok">Vendor added. It can now be picked as a partner on this unit&apos;s bids.</Notice>}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card p-5">
          <h2 className="mb-3 font-semibold text-navy">Company</h2>
          <dl className="grid grid-cols-[9rem_1fr] gap-y-1.5 text-sm">
            <Row k="Status">
              <Badge tone={v.status === "ACTIVE" ? "green" : "gray"}>{v.status === "ACTIVE" ? "Active" : "Inactive"}</Badge>
            </Row>
            {app && <Row k="Legal form">{legalFormLabel(app.legalForm)}</Row>}
            <Row k="Registration no.">{v.registrationNumber}</Row>
            {app && <Row k="Registration expiry">{app.registrationExpiry && <span className={isExpired(app.registrationExpiry) ? "text-red-700" : ""}>{fmtDate(app.registrationExpiry)}</span>}</Row>}
            <Row k="Tax ID">{v.taxId}</Row>
            {app && <Row k="Categories">{cats.map((x) => x.name).join(", ")}</Row>}
            {app && <Row k="Countries served">{(p.regionsServed ?? []).map(countryName).join(", ")}</Row>}
            {app && <Row k="Website">
              {app.website && (
                <a href={app.website} target="_blank" rel="noreferrer noopener" className="link">
                  {app.website}
                </a>
              )}
            </Row>}
            <Row k={app ? "Approved" : "Added directly"}>
              {fmtDateTime(v.approvedAt)} by {row.approver}
            </Row>
          </dl>
        </div>
        <div className="card p-5">
          <h2 className="mb-3 font-semibold text-navy">Contacts</h2>
          <dl className="grid grid-cols-[6rem_1fr] gap-y-2 text-sm">
            {[
              ["Primary", c?.primary],
              ["Finance", c?.finance],
              ["Other", c?.additional],
            ].map(([k, x]) =>
              x && typeof x === "object" ? (
                <Row key={k as string} k={k as string}>
                  {x.name}
                  {x.title ? `, ${x.title}` : ""}
                  <div className="text-slate-600">
                    {x.email && (
                      <a href={`mailto:${x.email}`} className="link">
                        {x.email}
                      </a>
                    )}
                    {x.email && x.phone ? " · " : ""}
                    {x.phone}
                  </div>
                </Row>
              ) : null,
            )}
          </dl>
          {canManageUnit(me, v.businessUnitId) && (
            <ActionForm action={setVendorStatus.bind(null, v.id)} className="mt-5 flex items-end gap-2 border-t border-slate-100 pt-4">
              <label className="flex-1">
                <span className="label">Vendor status</span>
                <select name="status" className="input" defaultValue={v.status}>
                  <option value="ACTIVE">Active</option>
                  <option value="INACTIVE">Inactive</option>
                </select>
              </label>
              <SubmitButton variant="secondary">Save</SubmitButton>
            </ActionForm>
          )}
        </div>
        <div className="card p-5">
          <h2 className="mb-3 font-semibold text-navy">Documents</h2>
          {!app ? (
            <p className="text-sm text-slate-500">Added directly by an Admin, without an application, so no documents are on file.</p>
          ) : seeApp ? (
            <ul className="divide-y divide-slate-100 text-sm">
              {docs.map((d) => (
                <li key={d.id} className="py-1.5">
                  <a href={`/api/vendor-applications/doc/${d.id}`} target="_blank" rel="noreferrer" className="link">
                    {d.label}
                  </a>
                  <div className="text-xs text-slate-500">
                    {d.originalName}
                    {d.expiresOn && <span className={isExpired(d.expiresOn) ? " font-medium text-red-700" : ""}> · expires {fmtDate(d.expiresOn)}</span>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">Documents are open to the business unit's Admins.</p>
          )}
        </div>
        {canMailVendors(me) && (
          <div className="card p-5 lg:col-span-3">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="font-semibold text-navy">Emails sent</h2>
              {v.status === "ACTIVE" && canManageUnit(me, v.businessUnitId) && (
                <Link href={`/vendors/email?v=${v.id}`} className="btn-secondary">
                  Email this vendor
                </Link>
              )}
            </div>
            {mails.length ? (
              <ul className="divide-y divide-slate-100 text-sm">
                {mails.map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-3 py-1.5">
                    <Link href={`/vendors/emails/${x.id}`} className="link truncate">
                      {x.subject}
                    </Link>
                    <span className="shrink-0 text-xs text-slate-500">
                      {fmtDateTime(x.createdAt)} · {x.status === "SENT" ? "sent" : x.status === "FAILED" ? "failed" : "sending"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No bulk emails sent to this vendor yet.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

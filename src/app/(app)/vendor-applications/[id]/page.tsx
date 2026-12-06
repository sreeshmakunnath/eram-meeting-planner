import Link from "next/link";
import { and, asc, desc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { notFound } from "next/navigation";
import { db, schema } from "@/db";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { ConfirmSubmitButton } from "@/components/confirm-submit";
import { Badge, Empty, PageHeader, Tabs, fmtDate, fmtDateTime } from "@/components/ui";
import {
  addVendorComment,
  approveVendorApp,
  assignVendorApp,
  recommendVendorApp,
  rejectVendorApp,
  requestVendorInfo,
  revealVendorBank,
  reviewVendorDoc,
  saveVendorCheck,
} from "@/lib/actions/vendor-applications";
import { requireUser } from "@/lib/auth";
import { countryName } from "@/lib/countries";
import { assignableUsers, canDecide, canEvaluate, canManageUnit, canSeeVendorApp } from "@/lib/vendor-app-access";
import {
  CHECK_LABEL,
  CHECK_TONE,
  DOC_REVIEW_LABEL,
  DOC_REVIEW_TONE,
  RECOMMENDATION_LABEL,
  VA_SECTIONS,
  VA_STATUS_LABEL,
  VA_STATUS_TONE,
  legalFormLabel,
  type VaSection,
} from "@/lib/vendor-app-labels";
import { countryValidators, resolveDocs } from "@/lib/vendor-app-requirements";
import { isExpired, normId, validatorResult, type Address, type Person, type VendorAppPayload } from "@/lib/vendor-app-validate";
import { findDuplicates } from "@/lib/vendor-app-duplicates";
import { describeEvent } from "./events";

export const dynamic = "force-dynamic";

type Tab = VaSection | "activity";

export default async function VendorApplicationPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; doc?: string }> }) {
  const me = await requireUser();
  const id = Number((await props.params).id);
  const sp = await props.searchParams;
  const a = schema.vendorApplications;
  const [app] = Number.isInteger(id) ? await db.select().from(a).where(eq(a.id, id)) : [];
  if (!app || !canSeeVendorApp(me, app)) notFound();

  const tab: Tab = (["company", "contacts", "categories", "tax_bank", "documents", "activity"] as const).find((t) => t === sp.tab) ?? "company";
  const p = (app.payload ?? {}) as VendorAppPayload;
  const manage = canManageUnit(me, app.businessUnitId);
  const evaluate = canEvaluate(me, app);
  const decide = canDecide(me, app);

  const d = schema.vendorAppDocuments;
  const u = schema.users;
  const assignee = alias(u, "assignee");
  const recommender = alias(u, "recommender");
  const decider = alias(u, "decider");
  const [[meta], cats, files, checks, people] = await Promise.all([
    db
      .select({ unit: schema.businessUnits.name, assignee: assignee.fullName, recommender: recommender.fullName, decider: decider.fullName })
      .from(a)
      .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, a.businessUnitId))
      .leftJoin(assignee, eq(assignee.id, a.assignedToId))
      .leftJoin(recommender, eq(recommender.id, a.recommendedById))
      .leftJoin(decider, eq(decider.id, a.decidedById))
      .where(eq(a.id, app.id)),
    db
      .select({ id: schema.vendorCategories.id, name: schema.vendorCategories.name })
      .from(schema.vendorAppCategories)
      .innerJoin(schema.vendorCategories, eq(schema.vendorCategories.id, schema.vendorAppCategories.categoryId))
      .where(eq(schema.vendorAppCategories.applicationId, app.id)),
    db.select({ doc: d, reviewer: u.fullName }).from(d).leftJoin(u, eq(u.id, d.reviewedById)).where(eq(d.applicationId, app.id)).orderBy(asc(d.createdAt)),
    db
      .select({ section: schema.vendorAppChecks.section, result: schema.vendorAppChecks.result, note: schema.vendorAppChecks.note, at: schema.vendorAppChecks.checkedAt, by: u.fullName })
      .from(schema.vendorAppChecks)
      .leftJoin(u, eq(u.id, schema.vendorAppChecks.checkedById))
      .where(eq(schema.vendorAppChecks.applicationId, app.id)),
    manage ? assignableUsers(app.businessUnitId) : Promise.resolve([]),
  ]);
  const needed = await resolveDocs(app.businessUnitId, app.country, cats.map((c) => c.id), app.taxRegistered);
  const current = files.filter((f) => !f.doc.supersededById);
  const warnings = await assists(app, needed, current.map((f) => f.doc));
  const check = (s: VaSection) => checks.find((c) => c.section === s);

  const tabHref = (t: Tab) => `/vendor-applications/${app.id}?tab=${t}`;
  const tabs = [
    ...VA_SECTIONS.map((s) => {
      const c = check(s.key);
      return { href: tabHref(s.key), label: `${s.label}${c ? (c.result === "PASS" ? " ✓" : " !") : ""}` };
    }),
    { href: tabHref("activity"), label: "Activity" },
  ];

  return (
    <div>
      <PageHeader
        title={app.legalName}
        subtitle={`${app.reference} · ${meta.unit} · ${countryName(app.country)}`}
        actions={
          <Link href="/vendor-applications" className="btn-secondary">
            All applications
          </Link>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0">
          <Tabs items={tabs} active={tabHref(tab)} />
          {tab === "activity" ? (
            <Activity appId={app.id} />
          ) : (
            <div className={tab === "documents" ? "" : "grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]"}>
              <div className="card min-w-0 p-5">
                {tab === "company" && <CompanySection app={app} p={p} />}
                {tab === "contacts" && <ContactsSection p={p} />}
                {tab === "categories" && <CategoriesSection p={p} cats={cats.map((c) => c.name)} />}
                {tab === "tax_bank" && <TaxBankSection app={app} reveal={manage} />}
                {tab === "documents" && <DocumentsSection app={app} needed={needed} files={files} selected={Number(sp.doc) || current[0]?.doc.id} evaluate={evaluate} />}
                {tab === "documents" && (
                  <div className="mt-5 border-t border-slate-100 pt-4">
                    <CheckForm appId={app.id} section="documents" check={check("documents")} evaluate={evaluate} />
                  </div>
                )}
              </div>
              {tab !== "documents" && (
                <div className="card h-fit p-5">
                  <CheckForm appId={app.id} section={tab} check={check(tab)} evaluate={evaluate} />
                </div>
              )}
            </div>
          )}
        </div>

        <aside className="space-y-4">
          <div className="card p-5">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-navy">Status</h2>
              <Badge tone={VA_STATUS_TONE[app.status]}>{VA_STATUS_LABEL[app.status]}</Badge>
            </div>
            <dl className="mt-3 grid grid-cols-[7.5rem_1fr] gap-y-1 text-sm">
              <dt className="text-slate-500">Submitted</dt>
              <dd>{fmtDateTime(app.submittedAt)}</dd>
              <dt className="text-slate-500">Assigned to</dt>
              <dd>{meta.assignee ?? "—"}</dd>
              {app.recommendation && (
                <>
                  <dt className="text-slate-500">Recommended</dt>
                  <dd>
                    <span className="font-medium">{RECOMMENDATION_LABEL[app.recommendation]}</span> by {meta.recommender}
                    {app.recommendationNote && <div className="whitespace-pre-wrap text-slate-600">{app.recommendationNote}</div>}
                  </dd>
                </>
              )}
              {app.decidedAt && (
                <>
                  <dt className="text-slate-500">Decided</dt>
                  <dd>
                    {fmtDateTime(app.decidedAt)} by {meta.decider}
                    {app.decisionNote && <div className="whitespace-pre-wrap text-slate-600">{app.decisionNote}</div>}
                  </dd>
                </>
              )}
              {app.status === "INFO_REQUESTED" && app.infoRequest && (
                <>
                  <dt className="text-slate-500">Asked vendor</dt>
                  <dd className="whitespace-pre-wrap text-slate-600">{app.infoRequest.message}</dd>
                </>
              )}
            </dl>
          </div>

          {warnings.length > 0 && (
            <div className="card p-5">
              <h2 className="font-semibold text-navy">Checks</h2>
              <ul className="mt-2 space-y-1.5 text-sm">
                {warnings.map((w, i) => (
                  <li key={i} className="flex gap-2">
                    <span className={w.level === "red" ? "text-red-600" : w.level === "ok" ? "text-emerald-600" : "text-amber-600"}>●</span>
                    <span>{w.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {manage && ["SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED"].includes(app.status) && (
            <div className="card p-5">
              <h2 className="mb-2 font-semibold text-navy">{app.assignedToId ? "Reassign" : "Assign for evaluation"}</h2>
              <ActionForm action={assignVendorApp.bind(null, app.id)} className="flex gap-2">
                <input type="hidden" name="version" value={app.version} />
                <select name="assigneeId" className="input" defaultValue={app.assignedToId ?? ""} required>
                  <option value="">Choose a person…</option>
                  {people.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                      {x.role !== "USER" ? " (Admin)" : ""}
                    </option>
                  ))}
                </select>
                <SubmitButton>{app.assignedToId ? "Reassign" : "Assign"}</SubmitButton>
              </ActionForm>
            </div>
          )}

          {evaluate && app.status !== "INFO_REQUESTED" && (
            <div className="card p-5">
              <h2 className="mb-2 font-semibold text-navy">Recommendation</h2>
              <ActionForm action={recommendVendorApp.bind(null, app.id)} className="space-y-2">
                <div className="flex flex-wrap gap-3 text-sm">
                  {Object.entries(RECOMMENDATION_LABEL).map(([k, v]) => (
                    <label key={k} className="flex items-center gap-1.5">
                      <input type="radio" name="recommendation" value={k} defaultChecked={app.recommendation === k} required /> {v}
                    </label>
                  ))}
                </div>
                <textarea name="note" rows={3} className="input" placeholder="Summary for the decision" defaultValue={app.recommendationNote ?? ""} />
                <SubmitButton variant="secondary">Save recommendation</SubmitButton>
              </ActionForm>
            </div>
          )}

          {decide && <Decision app={app} needed={needed} />}
        </aside>
      </div>
    </div>
  );
}

// ---------- sections ----------

const Dl = ({ children }: { children: React.ReactNode }) => <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[11rem_1fr]">{children}</dl>;
const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <>
    <dt className="text-slate-500">{k}</dt>
    <dd className="min-w-0 break-words">{v || <span className="text-slate-400">—</span>}</dd>
  </>
);
const addr = (x?: Address | null) => (x ? [x.line1, x.line2, x.city, x.region, x.postalCode, countryName(x.country)].filter(Boolean).join(", ") : null);
const Expiry = ({ d }: { d: string | null }) => (d ? <span className={isExpired(d) ? "font-medium text-red-700" : ""}>{fmtDate(d)}{isExpired(d) ? " (expired)" : ""}</span> : null);

function CompanySection({ app, p }: { app: typeof schema.vendorApplications.$inferSelect; p: VendorAppPayload }) {
  return (
    <Dl>
      <Row k="Legal name" v={app.legalName} />
      <Row k="Local name" v={app.legalNameLocal} />
      <Row k="Trading name" v={app.tradingName} />
      <Row k="Country" v={countryName(app.country)} />
      <Row k="Legal form" v={legalFormLabel(app.legalForm)} />
      <Row k="Registration number" v={app.registrationNumber} />
      <Row k="Registration issued" v={fmtDate(app.registrationIssued)} />
      <Row k="Registration expiry" v={<Expiry d={app.registrationExpiry} />} />
      <Row k="Year established" v={app.yearEstablished} />
      <Row k="Employees" v={app.employeesBand} />
      <Row k="Registered address" v={addr(p.address)} />
      <Row k="Operating address" v={addr(p.operatingAddress) ?? "Same as registered"} />
      <Row
        k="Website"
        v={
          app.website && (
            <a href={app.website} target="_blank" rel="noreferrer noopener" className="link">
              {app.website}
            </a>
          )
        }
      />
    </Dl>
  );
}

const personLine = (x?: Person | null) =>
  x ? (
    <span>
      {x.name}
      {x.title ? `, ${x.title}` : ""}
      <br />
      {x.email && (
        <a href={`mailto:${x.email}`} className="link">
          {x.email}
        </a>
      )}
      {x.email && x.phone ? " · " : ""}
      {x.phone}
    </span>
  ) : null;

function ContactsSection({ p }: { p: VendorAppPayload }) {
  return (
    <Dl>
      <Row k="Primary contact" v={personLine(p.contacts?.primary)} />
      <Row k="Finance contact" v={personLine(p.contacts?.finance)} />
      <Row k="Additional contact" v={personLine(p.contacts?.additional)} />
    </Dl>
  );
}

function CategoriesSection({ p, cats }: { p: VendorAppPayload; cats: string[] }) {
  return (
    <Dl>
      <Row k="Supply categories" v={cats.join(", ")} />
      <Row k="Countries served" v={(p.regionsServed ?? []).map(countryName).join(", ")} />
      <Row k="Products and services" v={p.services && <span className="whitespace-pre-wrap">{p.services}</span>} />
      <Row k="Certifications" v={[...(p.certifications ?? []), p.certificationsOther].filter(Boolean).join(", ")} />
    </Dl>
  );
}

function TaxBankSection({ app, reveal }: { app: typeof schema.vendorApplications.$inferSelect; reveal: boolean }) {
  return (
    <>
      <Dl>
        <Row k="Tax registered" v={app.taxRegistered == null ? null : app.taxRegistered ? "Yes" : "No"} />
        <Row k="Tax ID" v={app.taxId} />
        <Row k="Tax certificate expiry" v={<Expiry d={app.taxCertExpiry} />} />
        <Row k="Bank" v={app.bankName} />
        <Row k="Bank country" v={countryName(app.bankCountry)} />
        <Row k="Account holder" v={app.accountHolder} />
        <Row k={app.bankAccountIsIban ? "IBAN" : "Account number"} v={app.bankAccountLast4 ? `•••• ${app.bankAccountLast4}` : null} />
        <Row k="SWIFT/BIC" v={app.bankSwift} />
        <Row k="Bank / branch code" v={app.bankLocalCode} />
        <Row k="Currency" v={app.currency} />
        <Row k="Payment terms" v={app.paymentTerms} />
      </Dl>
      {reveal && app.bankAccountEnc && (
        <ActionForm action={revealVendorBank.bind(null, app.id)} className="mt-4">
          <SubmitButton variant="secondary">Show full account number</SubmitButton>
          <p className="mt-1 text-xs text-slate-500">Each look is recorded in the activity.</p>
        </ActionForm>
      )}
    </>
  );
}

type FileRow = { doc: typeof schema.vendorAppDocuments.$inferSelect; reviewer: string | null };

function DocumentsSection({
  app,
  needed,
  files,
  selected,
  evaluate,
}: {
  app: { id: number };
  needed: Awaited<ReturnType<typeof resolveDocs>>;
  files: FileRow[];
  selected: number | undefined;
  evaluate: boolean;
}) {
  const current = files.filter((f) => !f.doc.supersededById);
  const sel = files.find((f) => f.doc.id === selected);
  const types = [...needed.map((n) => ({ code: n.docTypeCode, label: n.label, required: n.required })), ...current.filter((f) => !needed.some((n) => n.docTypeCode === f.doc.docTypeCode)).map((f) => ({ code: f.doc.docTypeCode, label: f.doc.label, required: false }))];
  const uniqueTypes = types.filter((t, i) => types.findIndex((x) => x.code === t.code) === i);
  return (
    <div className="grid gap-4 xl:grid-cols-[22rem_minmax(0,1fr)]">
      <ul className="space-y-2">
        {uniqueTypes.map((t) => {
          const mine = current.filter((f) => f.doc.docTypeCode === t.code);
          const old = files.filter((f) => f.doc.docTypeCode === t.code && f.doc.supersededById);
          return (
            <li key={t.code} className="rounded-md border border-slate-200 p-2.5">
              <div className="flex items-center justify-between gap-2 text-sm font-medium text-slate-800">
                {t.label}
                {t.required && !mine.length && <Badge tone="red">Missing</Badge>}
              </div>
              {mine.map((f) => (
                <Link
                  key={f.doc.id}
                  href={`/vendor-applications/${app.id}?tab=documents&doc=${f.doc.id}`}
                  className={`mt-1 flex items-center justify-between gap-2 rounded px-2 py-1 text-sm ${f.doc.id === sel?.doc.id ? "bg-brand-50" : "hover:bg-slate-50"}`}
                >
                  <span className="truncate">{f.doc.originalName}</span>
                  <Badge tone={DOC_REVIEW_TONE[f.doc.reviewStatus]}>{DOC_REVIEW_LABEL[f.doc.reviewStatus]}</Badge>
                </Link>
              ))}
              {old.length > 0 && (
                <details className="mt-1 text-xs text-slate-500">
                  <summary className="cursor-pointer">{old.length} earlier file(s)</summary>
                  {old.map((f) => (
                    <Link key={f.doc.id} href={`/vendor-applications/${app.id}?tab=documents&doc=${f.doc.id}`} className="block truncate px-2 py-0.5 hover:underline">
                      {f.doc.originalName} ({fmtDate(f.doc.createdAt)})
                    </Link>
                  ))}
                </details>
              )}
            </li>
          );
        })}
      </ul>
      <div className="min-w-0">
        {sel ? (
          <>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-sm">
              <div>
                <div className="font-medium">{sel.doc.label}</div>
                <div className="text-xs text-slate-500">
                  {sel.doc.originalName} · {Math.ceil(sel.doc.sizeBytes / 1024)} KB · uploaded {fmtDateTime(sel.doc.createdAt)}
                  {sel.doc.issuedOn && ` · issued ${fmtDate(sel.doc.issuedOn)}`}
                  {sel.doc.expiresOn && (
                    <>
                      {" · expires "}
                      <Expiry d={sel.doc.expiresOn} />
                    </>
                  )}
                  {sel.doc.supersededById && " · replaced by a newer file"}
                </div>
              </div>
              <div className="flex gap-2">
                <a href={`/api/vendor-applications/doc/${sel.doc.id}`} target="_blank" rel="noreferrer" className="btn-secondary">
                  Open
                </a>
                <a href={`/api/vendor-applications/doc/${sel.doc.id}?download=1`} className="btn-secondary">
                  Download
                </a>
              </div>
            </div>
            {sel.doc.mimeType === "application/pdf" ? (
              <iframe src={`/api/vendor-applications/doc/${sel.doc.id}`} title={sel.doc.originalName} className="h-[70vh] w-full rounded-md border border-slate-200" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/vendor-applications/doc/${sel.doc.id}`} alt={sel.doc.label} className="max-h-[70vh] rounded-md border border-slate-200 object-contain" />
            )}
            {!sel.doc.supersededById && (
              <div className="mt-3 rounded-md border border-slate-200 p-3">
                {evaluate ? (
                  <ActionForm action={reviewVendorDoc.bind(null, app.id, sel.doc.id)} className="flex flex-wrap items-end gap-2">
                    <label className="w-48">
                      <span className="label">Result</span>
                      <select name="status" className="input" defaultValue={sel.doc.reviewStatus}>
                        {Object.entries(DOC_REVIEW_LABEL).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="min-w-[12rem] flex-1">
                      <span className="label">Note</span>
                      <input name="note" className="input" defaultValue={sel.doc.reviewerNote ?? ""} />
                    </label>
                    <SubmitButton variant="secondary">Save</SubmitButton>
                  </ActionForm>
                ) : (
                  <div className="text-sm">
                    <Badge tone={DOC_REVIEW_TONE[sel.doc.reviewStatus]}>{DOC_REVIEW_LABEL[sel.doc.reviewStatus]}</Badge> {sel.doc.reviewerNote}
                  </div>
                )}
                {sel.reviewer && <p className="mt-1 text-xs text-slate-500">Reviewed by {sel.reviewer}, {fmtDateTime(sel.doc.reviewedAt)}</p>}
              </div>
            )}
          </>
        ) : (
          <Empty>No documents uploaded.</Empty>
        )}
      </div>
    </div>
  );
}

function CheckForm({ appId, section, check, evaluate }: { appId: number; section: VaSection; check?: { result: keyof typeof CHECK_LABEL; note: string | null; at: Date; by: string | null }; evaluate: boolean }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-semibold text-navy">Check: {VA_SECTIONS.find((s) => s.key === section)?.label}</h3>
      {check && (
        <p className="mb-2 text-sm">
          <Badge tone={CHECK_TONE[check.result]}>{CHECK_LABEL[check.result]}</Badge> <span className="text-xs text-slate-500">{check.by}, {fmtDateTime(check.at)}</span>
          {check.note && <span className="mt-1 block whitespace-pre-wrap text-slate-600">{check.note}</span>}
        </p>
      )}
      {evaluate ? (
        <ActionForm action={saveVendorCheck.bind(null, appId, section)} className="space-y-2">
          <div className="flex flex-wrap gap-3 text-sm">
            {Object.entries(CHECK_LABEL).map(([k, v]) => (
              <label key={k} className="flex items-center gap-1.5">
                <input type="radio" name="result" value={k} defaultChecked={check?.result === k} required /> {v}
              </label>
            ))}
          </div>
          <textarea name="note" rows={2} className="input" placeholder="Note (needed for Fail or Needs info)" defaultValue={check?.note ?? ""} />
          <SubmitButton variant="secondary">Save check</SubmitButton>
        </ActionForm>
      ) : (
        !check && <p className="text-sm text-slate-500">Not checked yet.</p>
      )}
    </div>
  );
}

function Decision({ app, needed }: { app: typeof schema.vendorApplications.$inferSelect; needed: Awaited<ReturnType<typeof resolveDocs>> }) {
  return (
    <div className="card p-5">
      <h2 className="mb-3 font-semibold text-navy">Decision</h2>
      <details className="rounded-md border border-emerald-200 p-3" open={app.recommendation === "APPROVE"}>
        <summary className="cursor-pointer text-sm font-semibold text-emerald-800">Approve</summary>
        <ActionForm action={approveVendorApp.bind(null, app.id)} className="mt-2 space-y-2">
          <input type="hidden" name="version" value={app.version} />
          <textarea name="note" rows={2} className="input" placeholder="Note (optional)" />
          <textarea name="override" rows={2} className="input" placeholder="Only if a required document isn't marked OK: why approve anyway" />
          <ConfirmSubmitButton title="Approve this vendor?" body={<p>A vendor record is created and the vendor is emailed their vendor code.</p>} confirm="Approve">
            Approve
          </ConfirmSubmitButton>
        </ActionForm>
      </details>
      <details className="mt-2 rounded-md border border-amber-200 p-3" open={app.recommendation === "REQUEST_INFO"}>
        <summary className="cursor-pointer text-sm font-semibold text-amber-800">Request more information</summary>
        <ActionForm action={requestVendorInfo.bind(null, app.id)} className="mt-2 space-y-2">
          <input type="hidden" name="version" value={app.version} />
          <fieldset className="text-sm">
            <legend className="label">The vendor may change</legend>
            {VA_SECTIONS.filter((s) => s.key !== "documents").map((s) => (
              <label key={s.key} className="flex items-center gap-2">
                <input type="checkbox" name="sections" value={s.key} /> {s.label}
              </label>
            ))}
            <div className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Documents</div>
            {needed.map((n) => (
              <label key={n.docTypeCode} className="flex items-center gap-2">
                <input type="checkbox" name="docTypes" value={n.docTypeCode} /> {n.label}
              </label>
            ))}
          </fieldset>
          <textarea name="message" rows={3} className="input" placeholder="Message to the vendor (they'll see this)" required />
          <SubmitButton variant="secondary">Send to vendor</SubmitButton>
        </ActionForm>
      </details>
      <details className="mt-2 rounded-md border border-red-200 p-3" open={app.recommendation === "REJECT"}>
        <summary className="cursor-pointer text-sm font-semibold text-red-800">Reject</summary>
        <ActionForm action={rejectVendorApp.bind(null, app.id)} className="mt-2 space-y-2">
          <input type="hidden" name="version" value={app.version} />
          <textarea name="reason" rows={3} className="input" placeholder="Reason (internal; the vendor isn't emailed)" required />
          <ConfirmSubmitButton title="Reject this application?" body={<p>The application is closed. The vendor isn't emailed; their status page shows the review as complete.</p>} confirm="Reject" variant="secondary">
            Reject
          </ConfirmSubmitButton>
        </ActionForm>
      </details>
    </div>
  );
}

// ---------- activity ----------

async function Activity({ appId }: { appId: number }) {
  const l = schema.auditLogs;
  const c = schema.vendorAppComments;
  const [events, comments] = await Promise.all([
    db
      .select({ id: l.id, action: l.action, details: l.details, at: l.createdAt, who: schema.users.fullName })
      .from(l)
      .leftJoin(schema.users, eq(schema.users.id, l.userId))
      .where(and(eq(l.entity, "vendor_app"), eq(l.entityId, appId)))
      .orderBy(desc(l.createdAt))
      .limit(300),
    db.select({ id: c.id, body: c.body, at: c.createdAt, who: schema.users.fullName }).from(c).leftJoin(schema.users, eq(schema.users.id, c.authorId)).where(eq(c.applicationId, appId)),
  ]);
  const views = events.filter((e) => e.action === "VENDOR_APP_DOC_VIEWED").length;
  const items = [
    ...events.filter((e) => e.action !== "VENDOR_APP_DOC_VIEWED").map((e) => ({ key: `e${e.id}`, at: e.at, who: e.who ?? "Vendor", ...describeEvent(e.action, (e.details ?? {}) as Record<string, unknown>), comment: false })),
    ...comments.map((x) => ({ key: `c${x.id}`, at: x.at, who: x.who ?? "—", text: "Comment", note: x.body, comment: true })),
  ].sort((x, y) => +y.at - +x.at);
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="card p-5">
        <ol className="space-y-3">
          {items.map((i) => (
            <li key={i.key} className={`border-l-2 pl-3 text-sm ${i.comment ? "border-brand" : "border-slate-200"}`}>
              <div>
                <span className="font-medium">{i.who}</span> <span className="text-slate-600">{i.text}</span>
              </div>
              {i.note && <div className="whitespace-pre-wrap text-slate-600">{i.note}</div>}
              <div className="text-xs text-slate-400">{fmtDateTime(i.at)}</div>
            </li>
          ))}
        </ol>
        {views > 0 && <p className="mt-4 text-xs text-slate-500">Documents were opened {views} time(s); see the audit log for who and when.</p>}
      </div>
      <div className="card h-fit p-5">
        <h3 className="mb-2 text-sm font-semibold text-navy">Internal comment</h3>
        <ActionForm action={addVendorComment.bind(null, appId)} className="space-y-2">
          <textarea name="body" rows={4} className="input" placeholder="Only ERAM staff see comments." required />
          <SubmitButton variant="secondary">Add comment</SubmitButton>
        </ActionForm>
      </div>
    </div>
  );
}

// ---------- reviewer assists ----------

type Warning = { level: "red" | "amber" | "ok"; text: string };

async function assists(app: typeof schema.vendorApplications.$inferSelect, needed: Awaited<ReturnType<typeof resolveDocs>>, current: (typeof schema.vendorAppDocuments.$inferSelect)[]): Promise<Warning[]> {
  const out: Warning[] = [];
  const a = schema.vendorApplications;
  // Possible duplicates: same company (any unit, incl. existing vendors), same bank account, or a similar name.
  for (const d of await findDuplicates(app)) {
    const where = `${d.reference ?? "an application"} (${d.legalName}, ${d.unit}, ${VA_STATUS_LABEL[d.status].toLowerCase()}${d.vendorCode ? `, vendor ${d.vendorCode}${d.vendorActive ? "" : " inactive"}` : ""})`;
    if (d.kind === "registration")
      out.push({ level: d.sameUnit && d.vendorActive ? "red" : "amber", text: `Same registration number or tax ID as ${where}.${d.sameUnit && d.vendorActive ? " It can't be approved again in this unit." : ""}` });
    else if (d.kind === "bank") out.push({ level: "red", text: `Same bank account as a different company: ${where}.` });
    else out.push({ level: "amber", text: `Similar company name: ${where}.` });
  }
  if (isExpired(app.registrationExpiry)) out.push({ level: "red", text: "The company registration has expired." });
  if (app.taxRegistered && isExpired(app.taxCertExpiry)) out.push({ level: "red", text: "The tax certificate has expired." });
  for (const f of current) if (isExpired(f.expiresOn)) out.push({ level: "red", text: `${f.label} has expired (${fmtDate(f.expiresOn)}).` });
  const missing = needed.filter((n) => n.required && !current.some((f) => f.docTypeCode === n.docTypeCode));
  for (const m of missing) out.push({ level: "red", text: `Missing required document: ${m.label}.` });
  for (const v of await countryValidators(app.country)) {
    const value = v.field === "registration_number" ? app.registrationNumberNorm : v.field === "tax_id" ? app.taxIdNorm : null;
    const problem = validatorResult(v, value);
    if (problem) out.push({ level: "amber", text: `${v.field === "tax_id" ? "Tax ID" : "Registration number"}: ${problem}` });
  }
  if (app.accountHolder && normId(app.accountHolder) !== normId(app.legalName))
    out.push({ level: "amber", text: `The bank account holder (${app.accountHolder}) differs from the legal name.` });
  if (app.bankCountry && app.bankCountry !== app.country) out.push({ level: "amber", text: `The bank is in ${countryName(app.bankCountry)}, not the company's country.` });
  if (app.bankAccountIsIban) out.push({ level: "ok", text: "IBAN length and check digits are valid." });
  if (app.bankSwift) out.push({ level: "ok", text: `SWIFT/BIC ${app.bankSwift} has a valid format.` });
  return out;
}

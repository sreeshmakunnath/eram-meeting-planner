import Link from "next/link";
import { and, eq, isNull } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db, schema } from "@/db";
import { SubmitButton } from "@/components/action-form";
import { PublicForm } from "@/components/public-form";
import { fmtDate } from "@/components/ui";
import {
  attachVendorDocument,
  finishDocuments,
  leaveVendorApplication,
  removeVendorDocument,
  saveCategories,
  saveCompany,
  saveContacts,
  saveTaxBank,
  submitVendorApplication,
} from "@/lib/actions/vendor-apply";
import { COUNTRIES, CURRENCIES, countryName } from "@/lib/countries";
import { blobMode } from "@/lib/storage";
import {
  CERTIFICATIONS,
  DECLARATIONS,
  EMPLOYEE_BANDS,
  LEGAL_FORMS,
  REQUIREMENT_LABEL,
  VA_STEPS,
  legalFormLabel,
  sectionLabel,
  type VaSection,
} from "@/lib/vendor-app-labels";
import { currentVendorApp, editableSections, turnstileSiteKey, uploadFolder, vendorHelpEmail } from "@/lib/vendor-app-public";
import { existsInUnit } from "@/lib/vendor-app-duplicates";
import { resolveDocs, unitCategories } from "@/lib/vendor-app-requirements";
import { isExpired, type VendorAppPayload } from "@/lib/vendor-app-validate";
import { AddressFields, CountrySelect, Label, PersonFields } from "./fields";
import { DocUpload, SavedAt } from "./doc-upload";
import { Container, Group, Icon, MessageCard, StepHeader, Stepper, type IconName } from "../ui";

export const dynamic = "force-dynamic";

type App = typeof schema.vendorApplications.$inferSelect;

export default async function VendorApplyForm({ searchParams }: { searchParams: Promise<{ step?: string }> }) {
  const app = await currentVendorApp();
  if (!app) return <MessageCard title="Your session has ended" text="Open the link in the email we sent you to continue your application, or start a new one." href="/vendor-apply" cta="Go to the start page" />;
  if (app.status !== "DRAFT" && app.status !== "INFO_REQUESTED") redirect("/vendor-apply/done");

  const editable = editableSections(app);
  const fixing = app.status === "INFO_REQUESTED";
  // Steps open now: in a draft, everything up to one past the last saved step; when fixing, the requested ones and the review.
  const open = (n: number) => (fixing ? n === 6 || editable.includes(VA_STEPS[n - 1].section as VaSection) : n <= Math.min(app.stepsDone + 1, 6));
  let step = Number((await searchParams).step) || 1;
  if (step < 1 || step > 6 || !open(step)) step = fixing ? 6 : Math.min(app.stepsDone + 1, 6);

  const [bu] = await db.select().from(schema.businessUnits).where(eq(schema.businessUnits.id, app.businessUnitId));
  const payload = (app.payload ?? {}) as VendorAppPayload;
  const help = vendorHelpEmail();
  const meta = STEP_META[step - 1];
  const percent = fixing ? 90 : Math.round((Math.min(app.stepsDone, 5) / 5) * 95);
  const steps = VA_STEPS.map((s) => ({
    n: s.n,
    label: s.label,
    state: s.n === step ? ("current" as const) : !fixing && app.stepsDone >= s.n ? ("done" as const) : open(s.n) ? ("open" as const) : ("locked" as const),
  }));

  return (
    <Container className="py-6 md:py-8">
      <div className="card mb-6 p-5 md:px-8">
        <Stepper steps={steps} percent={percent} />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <section className="min-w-0">
          {fixing && app.infoRequest && (
            <div className="mb-6 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              <Icon name="info" className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              <div>
                <div className="font-semibold">ERAM needs more information</div>
                <div className="mt-1 whitespace-pre-wrap">{app.infoRequest.message}</div>
                <div className="mt-2 text-xs">
                  You can change: {[...app.infoRequest.sections.map(sectionLabel), ...(app.infoRequest.docTypes.length ? ["the requested documents"] : [])].join(", ")}. When you&apos;re done, send it back from the last step.
                </div>
              </div>
            </div>
          )}
          <div className="vendor-form card p-6 md:p-8">
            <StepHeader n={step} total={VA_STEPS.length} icon={meta.icon} title={VA_STEPS[step - 1].label} why={meta.why} />
            {step === 1 && <CompanyStep app={app} payload={payload} />}
            {step === 2 && <ContactsStep app={app} payload={payload} />}
            {step === 3 && <CategoriesStep app={app} payload={payload} />}
            {step === 4 && <TaxBankStep app={app} />}
            {step === 5 && <DocumentsStep app={app} />}
            {step === 6 && <ReviewStep app={app} payload={payload} unit={bu?.name ?? ""} editable={editable} />}
          </div>
        </section>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
          <div className="card overflow-hidden">
            <div className="bg-navy px-5 py-4 text-white">
              <div className="text-xs uppercase tracking-wider text-white/60">Applying to</div>
              <div className="font-semibold">{bu?.name}</div>
            </div>
            <dl className="space-y-3 p-5 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Company</dt>
                <dd className="break-words font-medium text-slate-800">{app.legalName}</dd>
              </div>
              {app.reference && (
                <div>
                  <dt className="text-xs text-slate-500">Reference</dt>
                  <dd className="font-mono font-medium text-slate-800">{app.reference}</dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-slate-500">Status</dt>
                <dd className="font-medium text-slate-800">{fixing ? "Information requested" : "Draft, not submitted yet"}</dd>
              </div>
            </dl>
            <form action={leaveVendorApplication} className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
              <div className="flex items-center gap-1.5">
                <Icon name="save" className="h-4 w-4 text-emerald-600" /> Saved each time you continue.
              </div>
              <button className="mt-1 font-medium text-brand hover:underline">Leave and continue later</button>
            </form>
          </div>
          <div className="card p-5 text-sm text-slate-600">
            <div className="flex items-center gap-2 font-semibold text-navy">
              <Icon name="shield" className="h-5 w-5 text-brand" /> Your data is protected
            </div>
            <p className="mt-1.5">Bank details are encrypted and only visible to the reviewers who need them.</p>
            {help && (
              <p className="mt-3">
                Questions?{" "}
                <a href={`mailto:${help}`} className="link">
                  {help}
                </a>
              </p>
            )}
          </div>
        </aside>
      </div>
    </Container>
  );
}

const STEP_META: { icon: IconName; why: string }[] = [
  { icon: "building", why: "We use this to confirm your company is legally registered." },
  { icon: "users", why: "Who we should talk to about this application, orders and payments." },
  { icon: "tag", why: "What you supply and where, so the right team reviews your application." },
  { icon: "bank", why: "Needed to pay your invoices correctly once you're approved." },
  { icon: "file", why: "Supporting documents that let us verify the details you've entered." },
  { icon: "clipboard", why: "Check everything once more, then send it to us." },
];

/** Back / Save and continue, kept in view at the bottom of the step card while scrolling. */
const Buttons = ({ label = "Save and continue", back, saved }: { label?: string; back?: number; saved?: Date | null }) => (
  <div className="sticky bottom-0 z-10 -mx-6 -mb-6 mt-8 flex items-center justify-between gap-3 rounded-b-lg border-t border-slate-200 bg-white/95 px-6 py-4 backdrop-blur md:-mx-8 md:-mb-8 md:px-8">
    {back ? (
      <Link href={`/vendor-apply/form?step=${back}`} className="btn-secondary">
        <Icon name="arrow" className="h-4 w-4 rotate-180 rtl:rotate-0" /> Back
      </Link>
    ) : (
      <span />
    )}
    <div className="flex items-center gap-4">
      {saved && <SavedAt at={saved.toISOString()} />}
      <SubmitButton>{label}</SubmitButton>
    </div>
  </div>
);

function CompanyStep({ app, payload }: { app: App; payload: VendorAppPayload }) {
  return (
    <PublicForm action={saveCompany}>
      <Group title="Company details" note="Names and addresses can be in any language or script." first>
      <div className="grid gap-4 md:grid-cols-3">
        <label>
          <Label hint="Exactly as registered.">Legal company name *</Label>
          <input name="legalName" className="input" defaultValue={app.legalName} required maxLength={200} />
        </label>
        <label>
          <Label hint="If different from the above.">Name in local language or script</Label>
          <input name="legalNameLocal" className="input" defaultValue={app.legalNameLocal ?? ""} maxLength={200} />
        </label>
        <label>
          <Label hint="Optional.">Trading name</Label>
          <input name="tradingName" className="input" defaultValue={app.tradingName ?? ""} maxLength={200} />
        </label>
        <label>
          <Label>Country of registration *</Label>
          <CountrySelect name="country" value={app.country} />
        </label>
        <label>
          <Label>Legal form *</Label>
          <select name="legalForm" className="input" defaultValue={app.legalForm ?? ""} required>
            <option value="">Choose…</option>
            {LEGAL_FORMS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <Label hint="As issued by the company registry.">Company registration number *</Label>
          <input name="registrationNumber" className="input" defaultValue={app.registrationNumber ?? ""} required maxLength={30} />
        </label>
        <label>
          <Label>Registration issue date</Label>
          <input name="registrationIssued" type="date" className="input" defaultValue={app.registrationIssued ?? ""} />
        </label>
        <label>
          <Label hint="Only if the registry gives one.">Registration expiry date</Label>
          <input name="registrationExpiry" type="date" className="input" defaultValue={app.registrationExpiry ?? ""} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            <Label>Year established</Label>
            <input name="yearEstablished" type="number" min={1800} max={new Date().getFullYear()} className="input" defaultValue={app.yearEstablished ?? ""} />
          </label>
          <label>
            <Label>Employees</Label>
            <select name="employeesBand" className="input" defaultValue={app.employeesBand ?? ""}>
              <option value="">—</option>
              {EMPLOYEE_BANDS.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
        </div>
      </div>

      </Group>
      <Group title="Registered address">
      <AddressFields prefix="addr" value={payload.address} country={app.country} />
      <label className="mt-4 flex items-center gap-2 text-sm">
        <input type="checkbox" name="operatingDifferent" defaultChecked={!!payload.operatingAddress} /> The operating address is different
      </label>
      <details className="mt-2" open={!!payload.operatingAddress}>
        <summary className="cursor-pointer text-sm text-slate-500">Operating address</summary>
        <div className="mt-2">
          <AddressFields prefix="op" value={payload.operatingAddress} country={app.country} />
        </div>
      </details>
      </Group>
      <Group title="Online presence">
        <label className="block md:w-1/3">
          <Label>Company website</Label>
          <input name="website" className="input" defaultValue={app.website ?? ""} maxLength={300} placeholder="www.example.com" />
        </label>
      </Group>
      <Buttons saved={app.stepsDone ? app.updatedAt : null} />
    </PublicForm>
  );
}

function ContactsStep({ app, payload }: { app: App; payload: VendorAppPayload }) {
  const c = payload.contacts;
  return (
    <PublicForm action={saveContacts}>
      <Group title="Primary contact" note="Choose the country code, then enter the number." first>
        <PersonFields prefix="primary" value={c?.primary ?? { name: null, email: app.primaryEmail, phone: null }} country={app.country} required withTitle />
      </Group>
      <Group title="Finance / accounts contact" note="(optional)">
        <PersonFields prefix="finance" value={c?.finance} country={app.country} />
      </Group>
      <Group title="Additional contact" note="(optional)">
        <PersonFields prefix="additional" value={c?.additional} country={app.country} />
      </Group>
      <Buttons back={1} saved={app.updatedAt} />
    </PublicForm>
  );
}

async function CategoriesStep({ app, payload }: { app: App; payload: VendorAppPayload }) {
  const cats = await unitCategories(app.businessUnitId);
  const picked = await db.select({ id: schema.vendorAppCategories.categoryId }).from(schema.vendorAppCategories).where(eq(schema.vendorAppCategories.applicationId, app.id));
  const regions = new Set(payload.regionsServed ?? [app.country]);
  return (
    <PublicForm action={saveCategories}>
      <div className="grid gap-6 lg:grid-cols-2">
        <fieldset>
          <legend className="label">Supply categories * (at least one)</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {cats.map((cat) => (
              <label key={cat.id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-200 px-3 py-2.5 text-sm transition hover:border-brand/50 has-[:checked]:border-brand has-[:checked]:bg-brand-50 has-[:checked]:font-medium has-[:checked]:text-navy">
                <input type="checkbox" name="categoryIds" value={cat.id} defaultChecked={picked.some((p) => p.id === cat.id)} /> {cat.name}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="space-y-4">
          <label className="block">
            <Label hint="Hold Ctrl (Cmd on a Mac) to choose several.">Countries served *</Label>
            <select name="regionsServed" multiple className="input h-40" defaultValue={[...regions]}>
              {COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <Label>Short description of products or services</Label>
            <textarea name="services" rows={3} className="input" defaultValue={payload.services ?? ""} maxLength={1500} />
          </label>
          <fieldset>
            <legend className="label">Certifications held</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {CERTIFICATIONS.map((c) => (
                <label key={c} className="flex items-center gap-2">
                  <input type="checkbox" name="certifications" value={c} defaultChecked={payload.certifications?.includes(c)} /> {c}
                </label>
              ))}
            </div>
            <input name="certificationsOther" className="input mt-2" placeholder="Other certifications" defaultValue={payload.certificationsOther ?? ""} maxLength={300} />
          </fieldset>
        </div>
      </div>
      <Buttons back={2} saved={app.updatedAt} />
    </PublicForm>
  );
}

function TaxBankStep({ app }: { app: App }) {
  return (
    <PublicForm action={saveTaxBank}>
      <Group title="Tax registration" first>
      <div className="grid gap-4 md:grid-cols-3">
        <fieldset>
          <legend className="label">Registered for VAT, GST or sales tax? *</legend>
          <div className="flex gap-4 pt-2 text-sm">
            <label className="flex items-center gap-2">
              <input type="radio" name="taxRegistered" value="yes" defaultChecked={app.taxRegistered === true} required /> Yes
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="taxRegistered" value="no" defaultChecked={app.taxRegistered === false} /> No
            </label>
          </div>
        </fieldset>
        <label>
          <Label hint="Required if registered.">Tax identification number</Label>
          <input name="taxId" className="input" defaultValue={app.taxId ?? ""} maxLength={30} />
        </label>
        <label>
          <Label>Tax certificate expiry date</Label>
          <input name="taxCertExpiry" type="date" className="input" defaultValue={app.taxCertExpiry ?? ""} />
        </label>
      </div>

      </Group>
      <Group title="Bank account">
      <div className="mb-4 flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
        <Icon name="lock" className="h-4 w-4 shrink-0" /> Bank details are encrypted and only visible to our finance reviewers.
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <label>
          <Label>Bank name *</Label>
          <input name="bankName" className="input" defaultValue={app.bankName ?? ""} required maxLength={150} />
        </label>
        <label>
          <Label>Bank country *</Label>
          <CountrySelect name="bankCountry" value={app.bankCountry ?? app.country} />
        </label>
        <label>
          <Label hint="Must match the legal company name.">Account holder name *</Label>
          <input name="accountHolder" className="input" defaultValue={app.accountHolder ?? app.legalName} required maxLength={200} />
        </label>
        <label>
          <Label hint={app.bankAccountLast4 ? `Saved: ending ${app.bankAccountLast4}. Leave empty to keep it.` : "Spaces are fine."}>Account number or IBAN *</Label>
          <input name="bankAccount" className="input font-mono" required={!app.bankAccountLast4} maxLength={45} autoComplete="off" />
        </label>
        <label>
          <Label hint="Needed for a bank in another country, or without an IBAN.">SWIFT/BIC code</Label>
          <input name="bankSwift" className="input font-mono uppercase" defaultValue={app.bankSwift ?? ""} maxLength={14} />
        </label>
        <label>
          <Label hint="Sort code, routing number, IFSC or similar.">Bank or branch code</Label>
          <input name="bankLocalCode" className="input" defaultValue={app.bankLocalCode ?? ""} maxLength={30} />
        </label>
      </div>
      </Group>
      <Group title="Payment">
      <div className="grid gap-4 md:grid-cols-3">
        <label>
          <Label>Account currency *</Label>
          <select name="currency" className="input" defaultValue={app.currency ?? ""} required>
            <option value="">Choose…</option>
            {CURRENCIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.code} · {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <Label>Preferred payment terms</Label>
          <input name="paymentTerms" className="input" defaultValue={app.paymentTerms ?? ""} maxLength={100} placeholder="e.g. 30 days from invoice" />
        </label>
      </div>
      </Group>
      <Buttons back={3} saved={app.updatedAt} />
    </PublicForm>
  );
}

async function DocumentsStep({ app }: { app: App }) {
  const catIds = (await db.select({ id: schema.vendorAppCategories.categoryId }).from(schema.vendorAppCategories).where(eq(schema.vendorAppCategories.applicationId, app.id))).map((r) => r.id);
  const needed = await resolveDocs(app.businessUnitId, app.country, catIds, app.taxRegistered);
  const files = await db
    .select()
    .from(schema.vendorAppDocuments)
    .where(and(eq(schema.vendorAppDocuments.applicationId, app.id), isNull(schema.vendorAppDocuments.supersededById)));
  const req = app.infoRequest;
  const openType = (code: string) => app.status === "DRAFT" || (!!req && (req.sections.includes("documents") || req.docTypes.includes(code)));
  const since = req ? new Date(req.requestedAt) : null;
  const removable = (createdAt: Date) => app.status === "DRAFT" || (!!since && createdAt > since);
  const blob = blobMode();

  const requiredDocs = needed.filter((d) => d.required);
  const hasValid = (code: string) => files.some((f) => f.docTypeCode === code && !isExpired(f.expiresOn));
  const doneCount = requiredDocs.filter((d) => hasValid(d.docTypeCode)).length;

  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 px-4 py-3">
        <p className="text-sm text-slate-600">The list depends on your country, tax registration and categories. PDF, JPG or PNG, up to 10 MB each.</p>
        <span className={`rounded-full px-3 py-1 text-sm font-semibold ${doneCount === requiredDocs.length ? "bg-emerald-100 text-emerald-800" : "bg-white text-navy ring-1 ring-slate-200"}`}>
          {doneCount} of {requiredDocs.length} required uploaded
        </span>
      </div>
      <ul className="space-y-4">
        {needed.map((d) => {
          const mine = files.filter((f) => f.docTypeCode === d.docTypeCode);
          const have = hasValid(d.docTypeCode);
          const requested = !!req?.docTypes.includes(d.docTypeCode);
          const chip = requested
            ? { text: "Needs replacement", cls: "bg-amber-100 text-amber-800" }
            : have
              ? { text: "Uploaded", cls: "bg-emerald-100 text-emerald-800" }
              : d.required
                ? { text: "Required", cls: "bg-red-50 text-red-700 ring-1 ring-red-200" }
                : { text: REQUIREMENT_LABEL[d.requirement], cls: "bg-slate-100 text-slate-600" };
          return (
            <li key={d.docTypeCode} className={`rounded-xl border p-4 transition md:p-5 ${requested ? "border-amber-300 bg-amber-50/40" : have ? "border-emerald-200 bg-emerald-50/30" : "border-slate-200"}`}>
              <div className="flex items-start gap-3">
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${have && !requested ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>
                  <Icon name={have && !requested ? "checkCircle" : "file"} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-medium text-slate-800">{d.label}</div>
                    <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${chip.cls}`}>{chip.text}</span>
                  </div>
                  {d.helpText && <div className="mt-0.5 text-xs text-slate-500">{d.helpText}</div>}
                  {mine.length > 0 && (
                    <ul className="mt-3 space-y-2">
                      {mine.map((f) => (
                        <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                          <span className="flex min-w-0 items-center gap-2">
                            <Icon name="file" className="h-4 w-4 shrink-0 text-brand" />
                            <span className="truncate font-medium text-slate-700">{f.originalName}</span>
                            <span className="shrink-0 text-xs text-slate-500">
                              {f.sizeBytes >= 1024 * 1024 ? `${(f.sizeBytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(f.sizeBytes / 1024)} KB`}
                              {f.expiresOn ? ` · expires ${fmtDate(f.expiresOn)}` : ""}
                            </span>
                            {isExpired(f.expiresOn) && <span className="shrink-0 rounded bg-red-100 px-1.5 text-xs font-medium text-red-700">expired</span>}
                          </span>
                          {removable(f.createdAt) && openType(d.docTypeCode) && (
                            <form action={removeVendorDocument.bind(null, f.id)}>
                              <button className="rounded px-2 py-1 text-xs font-medium text-red-700 hover:bg-red-50">Remove</button>
                            </form>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                  {openType(d.docTypeCode) && (
                    <DocUpload action={attachVendorDocument} docType={d.docTypeCode} hasExpiry={d.hasExpiry} folder={uploadFolder(app.id)} blob={blob} replace={!d.multiple && mine.length > 0} />
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <PublicForm action={finishDocuments}>
        <Buttons back={4} saved={app.updatedAt} />
      </PublicForm>
    </>
  );
}

async function ReviewStep({ app, payload, unit, editable }: { app: App; payload: VendorAppPayload; unit: string; editable: VaSection[] }) {
  const cats = await db
    .select({ name: schema.vendorCategories.name })
    .from(schema.vendorAppCategories)
    .innerJoin(schema.vendorCategories, eq(schema.vendorCategories.id, schema.vendorAppCategories.categoryId))
    .where(eq(schema.vendorAppCategories.applicationId, app.id));
  const files = await db
    .select({ label: schema.vendorAppDocuments.label, name: schema.vendorAppDocuments.originalName })
    .from(schema.vendorAppDocuments)
    .where(and(eq(schema.vendorAppDocuments.applicationId, app.id), isNull(schema.vendorAppDocuments.supersededById)));
  const fixing = app.status === "INFO_REQUESTED";
  // Same company already registered or under review with this unit: say so, without revealing anything about it.
  const alreadyThere = !fixing && (await existsInUnit(app));
  const c = payload.contacts;
  const addr = payload.address;

  const icons: IconName[] = ["building", "users", "tag", "bank", "file"];
  const Section = ({ n, title, children }: { n: number; title: string; children: React.ReactNode }) => (
    <div className="rounded-xl border border-slate-200 p-4 md:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold text-navy">
          <Icon name={icons[n - 1]} className="h-5 w-5 text-brand" />
          {title}
        </h2>
        {editable.includes(VA_STEPS[n - 1].section as VaSection) && (
          <Link href={`/vendor-apply/form?step=${n}`} className="rounded-md px-2 py-1 text-sm font-medium text-brand hover:bg-brand-50">
            Edit
          </Link>
        )}
      </div>
      <dl className="grid grid-cols-[9rem_1fr] gap-x-3 gap-y-1.5 text-sm">{children}</dl>
    </div>
  );
  const Row = ({ k, v }: { k: string; v: React.ReactNode }) => (
    <>
      <dt className="text-slate-500">{k}</dt>
      <dd className="min-w-0 break-words">{v || "—"}</dd>
    </>
  );

  return (
    <>
      <p className="mb-5 text-sm text-slate-600">
        Check the details below, then {fixing ? "send the application back to ERAM" : `submit the application to ${unit}`}.
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section n={1} title="Company">
          <Row k="Legal name" v={app.legalName} />
          {app.legalNameLocal && <Row k="Local name" v={app.legalNameLocal} />}
          <Row k="Country" v={countryName(app.country)} />
          <Row k="Legal form" v={legalFormLabel(app.legalForm)} />
          <Row k="Registration no." v={app.registrationNumber} />
          {app.registrationExpiry && <Row k="Registration expiry" v={fmtDate(app.registrationExpiry)} />}
          <Row k="Address" v={addr ? [addr.line1, addr.line2, addr.city, addr.region, addr.postalCode, countryName(addr.country)].filter(Boolean).join(", ") : null} />
        </Section>
        <Section n={2} title="Contacts">
          <Row k="Primary" v={c?.primary ? `${c.primary.name} (${c.primary.title}), ${c.primary.email}, ${c.primary.phone}` : null} />
          {c?.finance && <Row k="Finance" v={[c.finance.name, c.finance.email, c.finance.phone].filter(Boolean).join(", ")} />}
          {c?.additional && <Row k="Additional" v={[c.additional.name, c.additional.email, c.additional.phone].filter(Boolean).join(", ")} />}
        </Section>
        <Section n={3} title="Categories and coverage">
          <Row k="Categories" v={cats.map((x) => x.name).join(", ")} />
          <Row k="Countries served" v={(payload.regionsServed ?? []).map(countryName).join(", ")} />
          <Row k="Certifications" v={[...(payload.certifications ?? []), payload.certificationsOther].filter(Boolean).join(", ")} />
        </Section>
        <Section n={4} title="Tax and bank">
          <Row k="Tax registered" v={app.taxRegistered == null ? null : app.taxRegistered ? `Yes, ${app.taxId}` : "No"} />
          <Row k="Bank" v={[app.bankName, countryName(app.bankCountry)].filter(Boolean).join(", ")} />
          <Row k="Account" v={app.bankAccountLast4 ? `•••• ${app.bankAccountLast4} (${app.currency})` : null} />
          <Row k="SWIFT/BIC" v={app.bankSwift} />
        </Section>
        <div className="lg:col-span-2">
          <Section n={5} title="Documents">
            {files.map((f, i) => (
              <Row key={i} k={f.label} v={f.name} />
            ))}
          </Section>
        </div>
      </div>

      {alreadyThere && (
        <div className="mt-6 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <Icon name="info" className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div>
            <div className="font-semibold">{unit} may already have your company on file</div>
            <p className="mt-1">
              We already have an application or registration with this registration number or tax ID. If you want to update your existing details, please contact us instead of
              sending a new application. If this is a different company, you can submit as normal.
            </p>
          </div>
        </div>
      )}
      <PublicForm action={submitVendorApplication} turnstileSiteKey={turnstileSiteKey()} turnstileAction="vendor_submit" className="mt-6">
        {!fixing && (
          <fieldset className="space-y-3 rounded-xl border border-brand/20 bg-brand-50/50 p-5">
            <legend className="flex items-center gap-2 px-1 font-semibold text-navy">
              <Icon name="shield" className="h-5 w-5 text-brand" /> Declarations
            </legend>
            {DECLARATIONS.map((d) => (
              <label key={d.key} className="flex cursor-pointer items-start gap-3 text-sm text-slate-700">
                <input type="checkbox" name={`decl_${d.key}`} required className="mt-0.5 h-4 w-4 shrink-0" /> <span>{d.text}</span>
              </label>
            ))}
          </fieldset>
        )}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-5">
          <Link href={`/vendor-apply/form?step=${fixing ? Math.max(1, VA_STEPS.findIndex((s) => editable.includes(s.section as VaSection)) + 1) : 5}`} className="btn-secondary">
            <Icon name="arrow" className="h-4 w-4 rotate-180 rtl:rotate-0" /> Back
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs text-slate-500">You can&apos;t change the application after sending it, unless we ask you to.</span>
            <SubmitButton>{fixing ? "Send back to ERAM" : "Submit application"}</SubmitButton>
          </div>
        </div>
      </PublicForm>
    </>
  );
}

import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { SubmitButton } from "@/components/action-form";
import { PublicForm } from "@/components/public-form";
import { Field, Notice } from "@/components/ui";
import { startVendorApplication } from "@/lib/actions/vendor-apply";
import { COUNTRIES } from "@/lib/countries";
import { currentVendorApp, turnstileSiteKey, vendorHelpEmail } from "@/lib/vendor-app-public";
import { resolveDocs } from "@/lib/vendor-app-requirements";
import { Container, Icon, type IconName } from "./ui";

export const dynamic = "force-dynamic";

const HOW: { icon: IconName; title: string; text: string }[] = [
  { icon: "mail", title: "Register", text: "Tell us who you are. We email you a private link to continue." },
  { icon: "building", title: "Complete your profile", text: "Company, contacts, categories, tax and bank details." },
  { icon: "upload", title: "Upload documents", text: "Registration certificate, bank letter and others that apply to you." },
  { icon: "checkCircle", title: "Review and approval", text: "Our team reviews your application and emails you the outcome." },
];

const NEED: { icon: IconName; text: string }[] = [
  { icon: "building", text: "Company registration details and address" },
  { icon: "users", text: "A primary contact, and optionally finance and other contacts" },
  { icon: "file", text: "Tax registration number, if registered for VAT, GST or sales tax" },
  { icon: "bank", text: "Bank details: account number or IBAN, and SWIFT/BIC" },
];

export default async function VendorApplyStart({ searchParams }: { searchParams: Promise<{ expired?: string }> }) {
  const sp = await searchParams;
  const [units, current, globalDocs] = await Promise.all([
    db
      .select({ id: schema.businessUnits.id, name: schema.businessUnits.name })
      .from(schema.businessUnits)
      .where(and(eq(schema.businessUnits.active, true), eq(schema.businessUnits.acceptsVendorApps, true)))
      .orderBy(asc(schema.businessUnits.name)),
    currentVendorApp(),
    // Documents that apply everywhere (no unit, country or category rules): a preview of what's usually asked for.
    resolveDocs(0, "", [], true),
  ]);
  const help = vendorHelpEmail();
  const resume =
    current && (current.status === "DRAFT" || current.status === "INFO_REQUESTED")
      ? { name: current.legalName, href: `/vendor-apply/form?step=${current.status === "DRAFT" ? Math.min(current.stepsDone + 1, 6) : 6}` }
      : null;
  const usualDocs = globalDocs.filter((d) => d.requirement !== "OPTIONAL");

  const faq: { q: string; a: React.ReactNode }[] = [
    {
      q: "How long does it take?",
      a: "Filling in the application takes about 15 minutes if you have your documents ready. Our review usually takes a few working days; we'll email you if we need anything.",
    },
    {
      q: "Can I save and come back later?",
      a: "Yes. Every step is saved when you continue. Use the link we email you to pick up where you left off, on any device, for 30 days.",
    },
    { q: "Which file types can I upload?", a: "PDF, JPG or PNG, up to 10 MB per file. Scans and phone photos are fine as long as they're clear and complete." },
    { q: "Can I apply to more than one business unit?", a: "Yes. Send a separate application to each business unit you'd like to supply." },
    {
      q: "Is my information safe?",
      a: "Your details are used only to evaluate and manage your company as a supplier. Bank account numbers are stored encrypted and only shown to the reviewers who need them.",
    },
    {
      q: "Who can I contact with questions?",
      a: help ? (
        <>
          Write to{" "}
          <a href={`mailto:${help}`} className="link">
            {help}
          </a>{" "}
          and quote your reference number if you have one.
        </>
      ) : (
        "Reply to any email we send you about your application, and quote your reference number if you have one."
      ),
    },
  ];

  return (
    <>
      {/* Banner: the photo with a navy wash so the text stays readable; the brand pattern shows if the photo is missing. */}
      <section className="relative isolate overflow-hidden bg-navy bg-[url('/bg-pattern.svg')]">
        <div className="absolute inset-0 -z-10 bg-[url('/vendor-hero.webp')] bg-cover bg-[center_35%]" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-r from-navy via-navy/85 to-navy/30 rtl:bg-gradient-to-l" />
        <Container className="pb-24 pt-14 md:pb-28 md:pt-20">
          <div className="max-w-2xl text-white">
            <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold uppercase tracking-wider text-white/90 ring-1 ring-white/20">
              <Icon name="globe" className="h-4 w-4" /> Supplier registration
            </span>
            <h1 className="mt-4 text-3xl font-bold leading-tight md:text-5xl">Partner with ERAM</h1>
            <p className="mt-4 max-w-xl text-base text-white/85 md:text-lg">
              Register your company as a supplier to ERAM&apos;s business units. Tell us what you offer, share your documents, and our team will take it from
              there.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <a href="#apply" className="btn bg-white px-5 py-2.5 text-navy shadow-lg hover:bg-white/90">
                Start your application <Icon name="arrow" className="h-4 w-4 rtl:rotate-180" />
              </a>
              {resume && (
                <Link href={resume.href} className="btn border border-white/40 px-5 py-2.5 text-white hover:bg-white/10">
                  Continue: {resume.name}
                </Link>
              )}
            </div>
            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-white/80">
              <li className="flex items-center gap-2">
                <Icon name="clock" className="h-4 w-4" /> About 15 minutes
              </li>
              <li className="flex items-center gap-2">
                <Icon name="save" className="h-4 w-4" /> Save and continue any time
              </li>
              <li className="flex items-center gap-2">
                <Icon name="lock" className="h-4 w-4" /> Secure and confidential
              </li>
            </ul>
          </div>
        </Container>
      </section>

      {/* How it works: overlaps the banner's lower edge. */}
      <Container className="relative -mt-14">
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {HOW.map((h, i) => (
            <li key={h.title} className="card flex gap-3 p-4 shadow-md">
              <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand">
                <Icon name={h.icon} />
                <span className="absolute -end-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-navy text-[11px] font-bold text-white">
                  {i + 1}
                </span>
              </span>
              <div>
                <div className="font-semibold text-navy">{h.title}</div>
                <p className="mt-0.5 text-sm text-slate-600">{h.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </Container>

      <Container className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section id="apply" className="card scroll-mt-24 p-6 md:p-8">
          <h2 className="text-xl font-bold text-navy">Start your application</h2>
          <p className="mt-1 text-sm text-slate-600">
            A few details to begin. We&apos;ll email you a private link so you can finish at any time, on any device.
          </p>
          <div className="mt-6">
            {sp.expired && (
              <Notice tone="error">That link has expired or is no longer valid. Start a new application below, or use the latest link we emailed you.</Notice>
            )}
            {!units.length ? (
              <Notice tone="info">We aren&apos;t accepting new vendor applications at the moment. Please check back later.</Notice>
            ) : (
              <PublicForm action={startVendorApplication} turnstileSiteKey={turnstileSiteKey()} turnstileAction="vendor_start">
                <div className="grid gap-4 md:grid-cols-2">
                  <Field label="ERAM business unit you're applying to *">
                    <select name="businessUnitId" className="input" required defaultValue="">
                      <option value="" disabled>
                        Choose…
                      </option>
                      {units.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Country of registration *">
                    <select name="country" className="input" required defaultValue="">
                      <option value="" disabled>
                        Choose…
                      </option>
                      {COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Legal company name *" hint="Exactly as registered.">
                    <input name="legalName" className="input" required maxLength={200} autoComplete="organization" />
                  </Field>
                  <Field label="Your email *" hint="We'll send the link to continue here.">
                    <input name="email" type="email" className="input" required maxLength={150} autoComplete="email" />
                  </Field>
                </div>
                {/* Left empty by people; bots fill it in. */}
                <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
                  <label>
                    Fax number
                    <input name="faxNumber" tabIndex={-1} autoComplete="off" />
                  </label>
                </div>
                <div id="privacy" className="mt-5 scroll-mt-24 rounded-lg bg-slate-50 p-4">
                  <label className="flex items-start gap-3 text-sm text-slate-700">
                    <input type="checkbox" name="privacy" required className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>I&apos;ve read the privacy notice and agree that ERAM may use these details to evaluate my company as a supplier. *</span>
                  </label>
                  <details className="group mt-2 ps-7 text-sm text-slate-600">
                    <summary className="cursor-pointer font-medium text-brand hover:underline">Read the privacy notice</summary>
                    <div className="mt-2 space-y-2">
                      <p>
                        ERAM uses the details and documents in this application only to evaluate your company as a supplier and, if approved, to manage the
                        supplier relationship: orders, payments and compliance checks.
                      </p>
                      <p>
                        Access is limited to the staff reviewing your application and the teams that work with approved suppliers. Bank account numbers are
                        stored encrypted.
                      </p>
                      <p>
                        We keep the information only as long as needed for these purposes and for legal record-keeping. Unfinished applications are deleted
                        after 30 days.
                      </p>
                    </div>
                  </details>
                </div>
                <div className="mt-6 flex flex-wrap items-center gap-4">
                  <SubmitButton>Start application</SubmitButton>
                  <span className="text-xs text-slate-500">You&apos;ll receive a link by email straight away.</span>
                </div>
              </PublicForm>
            )}
          </div>
        </section>

        <aside className="space-y-4">
          <div className="card p-5">
            <h2 className="flex items-center gap-2 font-semibold text-navy">
              <Icon name="clipboard" className="h-5 w-5 text-brand" /> What you&apos;ll need
            </h2>
            <ul className="mt-3 space-y-2.5 text-sm text-slate-600">
              {NEED.map((n) => (
                <li key={n.text} className="flex gap-2.5">
                  <Icon name={n.icon} className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                  {n.text}
                </li>
              ))}
            </ul>
          </div>
          <div className="card p-5">
            <h2 className="flex items-center gap-2 font-semibold text-navy">
              <Icon name="file" className="h-5 w-5 text-brand" /> Documents we usually ask for
            </h2>
            <ul className="mt-3 space-y-2 text-sm text-slate-600">
              {usualDocs.map((d) => (
                <li key={d.docTypeCode} className="flex gap-2.5">
                  <Icon name="check" className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                  <span>
                    {d.label}
                    {d.requirement === "IF_TAX_REGISTERED" && <span className="text-slate-400"> (if tax registered)</span>}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-slate-500">
              PDF, JPG or PNG, up to 10 MB each. More may apply depending on your country and categories; the form shows exactly what&apos;s needed.
            </p>
          </div>
        </aside>
      </Container>

      <Container className="mt-10">
        <section id="faq" className="scroll-mt-24">
          <h2 className="text-xl font-bold text-navy">Frequently asked questions</h2>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {faq.map((f) => (
              <details key={f.q} className="card group p-4 [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 font-medium text-slate-800">
                  {f.q}
                  <span className="text-xl leading-none text-brand transition group-open:rotate-45">+</span>
                </summary>
                <div className="mt-2 text-sm text-slate-600">{f.a}</div>
              </details>
            ))}
          </div>
        </section>
      </Container>
    </>
  );
}

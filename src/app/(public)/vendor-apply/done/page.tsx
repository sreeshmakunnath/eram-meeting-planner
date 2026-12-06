import Link from "next/link";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { fmtDateTime } from "@/components/ui";
import { leaveVendorApplication } from "@/lib/actions/vendor-apply";
import { currentVendorApp, vendorHelpEmail } from "@/lib/vendor-app-public";
import { Container, Icon, MessageCard, type IconName } from "../ui";
import { CopyRef } from "./copy-ref";

export const dynamic = "force-dynamic";

type Stage = "done" | "current" | "todo";

/** After submitting (and whenever the vendor opens their link later): where the application stands. */
export default async function VendorApplyDone() {
  const app = await currentVendorApp();
  if (!app) return <MessageCard title="Nothing to show" text="Open the link in your email to see your application." href="/vendor-apply" cta="Go to the start page" />;
  const [bu] = await db.select({ name: schema.businessUnits.name }).from(schema.businessUnits).where(eq(schema.businessUnits.id, app.businessUnitId));
  const help = vendorHelpEmail();

  // What the vendor sees: no internal statuses beyond "received", "needs information" and the outcome.
  const view: { icon: IconName; tone: string; title: string; text: string; href?: string; cta?: string } =
    app.status === "DRAFT"
      ? { icon: "save", tone: "bg-slate-100 text-slate-600", title: "Not submitted yet", text: "Your application is saved but hasn't been submitted.", href: `/vendor-apply/form?step=${Math.min(app.stepsDone + 1, 6)}`, cta: "Continue application" }
      : app.status === "INFO_REQUESTED"
        ? { icon: "info", tone: "bg-amber-100 text-amber-700", title: "We need a little more information", text: "ERAM has asked for more information. Please update your application and send it back.", href: "/vendor-apply/form?step=6", cta: "Update application" }
        : app.status === "APPROVED"
          ? { icon: "checkCircle", tone: "bg-emerald-100 text-emerald-700", title: "Welcome aboard", text: "Your company is registered as an ERAM vendor. We've sent the details by email." }
          : app.status === "REJECTED"
            ? { icon: "info", tone: "bg-slate-100 text-slate-600", title: "Review complete", text: "The review of this application is complete. ERAM will contact you if there is anything further." }
            : { icon: "checkCircle", tone: "bg-emerald-100 text-emerald-700", title: "Thank you!", text: "Your application has been received and is being reviewed. We'll contact you by email if we need anything." };

  const submitted = app.status !== "DRAFT";
  const decided = app.status === "APPROVED" || app.status === "REJECTED";
  const timeline: { label: string; text: string; stage: Stage }[] = [
    { label: "Submitted", text: app.submittedAt ? fmtDateTime(app.submittedAt) : "Not yet", stage: submitted ? "done" : "current" },
    {
      label: app.status === "INFO_REQUESTED" ? "Information requested" : "Under review",
      text: app.status === "INFO_REQUESTED" ? "Waiting for your update" : "Our team checks your details and documents",
      stage: decided ? "done" : submitted ? "current" : "todo",
    },
    { label: "Decision", text: decided ? "Complete. See your email." : "We'll email you the outcome", stage: decided ? "done" : "todo" },
  ];

  return (
    <Container className="py-10 md:py-14">
      <div className="card mx-auto max-w-3xl overflow-hidden">
        <div className="bg-gradient-to-b from-brand-50 to-white px-6 pb-6 pt-10 text-center md:px-10">
          <span className={`mx-auto flex h-16 w-16 items-center justify-center rounded-full ${view.tone}`}>
            <Icon name={view.icon} className="h-8 w-8" />
          </span>
          <h1 className="mt-4 text-2xl font-bold text-navy md:text-3xl">{view.title}</h1>
          <p className="mx-auto mt-2 max-w-xl text-slate-600">{view.text}</p>
          {app.reference && submitted && (
            <div className="mt-6">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-500">Your reference</div>
              <CopyRef value={app.reference} />
              <p className="mt-2 text-xs text-slate-500">Please quote it in any correspondence. A confirmation has been sent to {app.primaryEmail}.</p>
            </div>
          )}
        </div>

        <div className="grid gap-8 border-t border-slate-100 px-6 py-8 md:grid-cols-2 md:px-10">
          <div>
            <h2 className="mb-4 font-semibold text-navy">What happens next</h2>
            <ol className="relative space-y-5 border-s-2 border-slate-100 ps-6">
              {timeline.map((t) => (
                <li key={t.label} className="relative">
                  <span
                    className={`absolute -start-[2.15rem] top-0.5 flex h-5 w-5 items-center justify-center rounded-full ring-4 ring-white ${
                      t.stage === "done" ? "bg-emerald-500 text-white" : t.stage === "current" ? "bg-brand text-white" : "bg-slate-200"
                    }`}
                  >
                    {t.stage === "done" && <Icon name="check" className="h-3 w-3" />}
                    {t.stage === "current" && <span className="h-2 w-2 rounded-full bg-white" />}
                  </span>
                  <div className={`font-medium ${t.stage === "todo" ? "text-slate-400" : "text-slate-800"}`}>{t.label}</div>
                  <div className="text-sm text-slate-500">{t.text}</div>
                </li>
              ))}
            </ol>
          </div>
          <div>
            <h2 className="mb-4 font-semibold text-navy">Application</h2>
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-xs text-slate-500">Company</dt>
                <dd className="font-medium text-slate-800">{app.legalName}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Business unit</dt>
                <dd className="font-medium text-slate-800">{bu?.name}</dd>
              </div>
            </dl>
            <p className="mt-5 text-sm text-slate-600">
              Reviews usually take a few working days.{" "}
              {help ? (
                <>
                  Questions?{" "}
                  <a href={`mailto:${help}`} className="link">
                    {help}
                  </a>
                </>
              ) : (
                "If you have questions, reply to any email we send you."
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 border-t border-slate-100 bg-slate-50 px-6 py-4">
          {view.href && (
            <Link href={view.href} className="btn-primary">
              {view.cta}
            </Link>
          )}
          <form action={leaveVendorApplication}>
            <button className="btn-secondary">Close</button>
          </form>
        </div>
      </div>
    </Container>
  );
}

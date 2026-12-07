import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Notice, PageHeader } from "@/components/ui";
import { sendVendorMailing } from "@/lib/actions/vendor-mailings";
import { requireUser } from "@/lib/auth";
import { countryName } from "@/lib/countries";
import { MAILING_MAX_FILES, MAILING_MAX_RECIPIENTS, canMailVendors, mailableVendors } from "@/lib/vendor-mailing";

export const dynamic = "force-dynamic";

/** Compose a bulk email to the vendors chosen on the Vendors list (?v=1&v=2…). */
export default async function VendorEmailPage({ searchParams }: { searchParams: Promise<{ v?: string | string[] }> }) {
  const me = await requireUser();
  if (!canMailVendors(me)) notFound();
  const picked = [(await searchParams).v ?? []].flat().map(Number);
  const vendors = await mailableVendors(me, picked);
  const skipped = new Set(picked.filter((n) => n > 0)).size - vendors.length;

  return (
    <div>
      <PageHeader title="Email vendors" subtitle="Each vendor gets its own email; replies come straight to you." />
      {!vendors.length ? (
        <div className="card p-6 text-sm text-slate-600">
          No vendors chosen.{" "}
          <Link href="/vendors" className="link">
            Go to the Vendors list
          </Link>{" "}
          and tick the vendors to email.
        </div>
      ) : (
        <ActionForm action={sendVendorMailing}>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <section className="card space-y-4 p-6">
              {skipped > 0 && <Notice tone="info">{skipped} of the chosen vendors were left out: inactive, or not in your business units.</Notice>}
              <label className="block">
                <span className="label">Subject *</span>
                <input name="subject" className="input" required maxLength={200} placeholder="e.g. Request for quotation: site manpower, Q1 2027" />
              </label>
              <label className="block">
                <span className="label">Message *</span>
                <textarea
                  name="message"
                  className="input min-h-[16rem]"
                  required
                  maxLength={20000}
                  placeholder={"Describe the requirement: scope, quantities, location, deadline for responses, and how to reply."}
                />
                <span className="mt-1 block text-xs text-slate-500">
                  Each email starts with &ldquo;Dear &lt;contact name&gt;,&rdquo; and ends with your name and the vendor&apos;s business unit. Leave a blank line between paragraphs.
                </span>
              </label>
              <label className="block">
                <span className="label">Attachments</span>
                <input name="files" type="file" multiple className="input" accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg" />
                <span className="mt-1 block text-xs text-slate-500">
                  Up to {MAILING_MAX_FILES} files, 4 MB in total: PDF, Word, Excel, PNG or JPG. For bigger documents, put a link in the message.
                </span>
              </label>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <span className="text-xs text-slate-500">
                  Replies go to <b>{me.email}</b>. Sending happens in the background; you&apos;ll see the result for each vendor on the next page.
                </span>
                <SubmitButton>Send to {vendors.length} vendor{vendors.length === 1 ? "" : "s"}</SubmitButton>
              </div>
            </section>

            <aside className="card self-start p-4">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="font-semibold text-navy">Recipients ({vendors.length})</h2>
                <Link href="/vendors" className="link text-sm">
                  Change
                </Link>
              </div>
              {vendors.length > MAILING_MAX_RECIPIENTS && <Notice tone="error">At most {MAILING_MAX_RECIPIENTS} vendors per email. Untick some, or send in batches.</Notice>}
              <p className="mb-2 text-xs text-slate-500">Untick anyone who shouldn&apos;t get it.</p>
              <ul className="max-h-[28rem] space-y-1 overflow-y-auto text-sm">
                {vendors.map((v) => (
                  <li key={v.id}>
                    <label className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-slate-50">
                      <input type="checkbox" name="vendorIds" value={v.id} defaultChecked className="mt-1" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-slate-800">{v.legalName}</span>
                        <span className="block truncate text-xs text-slate-500">
                          {v.contactName ? `${v.contactName} · ` : ""}
                          {v.email} · {countryName(v.country)} · {v.unit}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </aside>
          </div>
        </ActionForm>
      )}
    </div>
  );
}

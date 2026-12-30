import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, PageHeader } from "@/components/ui";
import { addVendorDirect } from "@/lib/actions/vendors";
import { requireAdmin } from "@/lib/auth";
import { COUNTRIES } from "@/lib/countries";
import { managedUnits } from "@/lib/vendor-app-access";

export const dynamic = "force-dynamic";

/** Admins add a vendor or partner directly, with only the essentials (no application, documents or bank details). */
export default async function NewVendorPage(props: { searchParams: Promise<{ bu?: string }> }) {
  const me = await requireAdmin();
  const sp = await props.searchParams;
  const units = await managedUnits(me);
  const unit = units.some((u) => String(u.id) === sp.bu) ? sp.bu : units.length === 1 ? String(units[0].id) : "";
  return (
    <>
      <PageHeader
        title="Add vendor or partner"
        subtitle="For a company you already work with, e.g. when moving existing vendors over. New suppliers should apply through the vendor application form, with their documents."
      />
      {units.length === 0 ? (
        <p className="card p-6 text-sm text-slate-600">You aren&apos;t an Admin of any active business unit, so you can&apos;t add vendors.</p>
      ) : (
        <ActionForm action={addVendorDirect} className="card p-6">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <Field label="Company name *">
              <input name="legalName" className="input" maxLength={200} required autoFocus />
            </Field>
            <Field label="Business unit *" hint="Its bids can pick this vendor as a partner.">
              <select name="businessUnitId" className="input" defaultValue={unit} required>
                {units.length > 1 && <option value="">Choose…</option>}
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Country *">
              <select name="country" className="input" defaultValue="" required>
                <option value="" disabled>
                  Choose a country…
                </option>
                {COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Registration no." hint="Commercial registration.">
              <input name="registrationNumber" className="input" maxLength={40} />
            </Field>
            <Field label="Tax ID">
              <input name="taxId" className="input" maxLength={40} />
            </Field>
            <Field label="Contact name">
              <input name="contactName" className="input" maxLength={100} />
            </Field>
            <Field label="Contact email *" hint="Used for emails to vendors.">
              <input name="contactEmail" type="email" className="input" maxLength={150} required />
            </Field>
            <Field label="Contact phone" hint="With the country code, e.g. +966 50 123 4567.">
              <input name="contactPhone" type="tel" className="input" maxLength={30} />
            </Field>
          </div>
          <p className="mt-4 text-xs text-slate-500">
            The vendor is active straight away and gets its vendor code. A company already in the unit (same country and registration no., tax ID or name) is
            refused.
          </p>
          <div className="mt-6 flex gap-2">
            <SubmitButton>Add vendor</SubmitButton>
            <Link href="/vendors" className="btn-secondary">
              Cancel
            </Link>
          </div>
        </ActionForm>
      )}
    </>
  );
}

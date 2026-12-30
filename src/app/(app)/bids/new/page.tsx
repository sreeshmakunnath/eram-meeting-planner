import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, PageHeader } from "@/components/ui";
import { allowedBuIds } from "@/lib/access";
import { createBid } from "@/lib/actions/bids";
import { isAdmin, requireUser } from "@/lib/auth";
import { BAND_LABEL, BID_TYPE_LABEL, BID_TYPES, PROBABILITY_BANDS, SECTORS } from "@/lib/bids";
import { todayRiyadh } from "@/lib/meetings";
import { activeBusinessUnits, activeUsers, bidClientOptions, partnerOptions, projectOptions } from "@/lib/queries";
import { ClientUnitFields } from "../client-unit-fields";

/** Only what's needed to start a bid; the rest is filled in on the bid's own page. */
export default async function NewBidPage(props: { searchParams: Promise<{ client?: string }> }) {
  const sp = await props.searchParams;
  const me = await requireUser();
  const [clients, users, allBus] = await Promise.all([bidClientOptions(me), activeUsers(), activeBusinessUnits()]);
  const projects = await projectOptions(clients.map((c) => c.id));
  const allowed = allowedBuIds(me, allBus.map((b) => b.id));
  const bus = allBus.filter((b) => allowed.includes(b.id));
  const partners = await partnerOptions(bus.map((b) => b.id));

  return (
    <>
      <PageHeader title="New bid" subtitle="Start with the essentials. Dates, commercial terms and the rest go on the bid's page." />
      {bus.length === 0 ? (
        <p className="card p-6 text-sm text-slate-600">You aren&apos;t in any business unit yet, so you can&apos;t add bids. Ask an Admin to add you to one.</p>
      ) : (
        <ActionForm action={createBid} className="card p-6">
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <Field label="Title (project name) *">
              <input name="title" className="input" maxLength={200} required autoFocus />
            </Field>
            <ClientUnitFields clients={clients} units={bus.map((b) => ({ id: b.id, name: b.name }))} owners={users.map((u) => ({ id: u.id, name: u.fullName, buIds: u.buIds.map(Number) }))} defaultOwnerId={me.id} projects={projects} defaultClientId={clients.some((c) => c.id === Number(sp.client)) ? Number(sp.client) : null} links={{ partners, canAddVendor: isAdmin(me) }} />
            <Field label="Bid type *">
              <select name="bidType" className="input" defaultValue="BID" required>
                {BID_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {BID_TYPE_LABEL[t]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Issue date *" hint="When the client issued the enquiry or tender.">
              <input type="date" name="issueDate" className="input" defaultValue={todayRiyadh()} required />
            </Field>
            <Field label="Closing date *" hint="Bid submission deadline.">
              <input type="date" name="closingDate" className="input" required />
            </Field>
            <Field label="Sector">
              <select name="sector" className="input" defaultValue="">
                <option value="">—</option>
                {SECTORS.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </Field>
            <Field label="Quotation ref." hint="ERAM/Q/…">
              <input name="quotationRef" className="input" maxLength={100} />
            </Field>
            <Field label="Client tender no.">
              <input name="clientTenderNo" className="input" maxLength={100} />
            </Field>
            <Field label="Bid value (USD)" hint="Excluding VAT. Can be added later.">
              <input name="bidValue" className="input" inputMode="decimal" placeholder="0" />
            </Field>
            <Field label="Probability">
              <select name="probabilityBand" className="input" defaultValue="">
                <option value="">Not set</option>
                {PROBABILITY_BANDS.map((p) => (
                  <option key={p} value={p}>
                    {BAND_LABEL[p]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <div className="mt-4">
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" name="confidential" defaultChecked={false} className="mt-1" />
                <span>
                  <b>Confidential</b>
                  <span className="block text-xs text-slate-500">
                    Only you, the owner, people added to the bid team and Super Admins will see this bid. Managers, the unit&apos;s Admins and the
                    client&apos;s account owner won&apos;t, and it&apos;s left out of reports and dashboards for everyone else.
                  </span>
                </span>
              </label>
          </div>
          <div className="mt-6 flex gap-2">
            <SubmitButton>Create bid</SubmitButton>
            <Link href="/bids" className="btn-secondary">
              Cancel
            </Link>
          </div>
        </ActionForm>
      )}
    </>
  );
}

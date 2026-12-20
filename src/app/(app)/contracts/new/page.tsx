import { and, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Notice, PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import { bidVisibleTo, canEditBid } from "@/lib/access";
import { createContract } from "@/lib/actions/contracts";
import { requireUser } from "@/lib/auth";
import { endAfterMonths } from "@/lib/contracts";
import { ContractForm } from "../contract-form";

/** New contract from a won bid (/contracts/new?bid=…), pre-filled from the bid. */
export default async function NewContractPage(props: { searchParams: Promise<{ bid?: string }> }) {
  const sp = await props.searchParams;
  const me = await requireUser();
  const bidId = Number(sp.bid);
  if (!Number.isInteger(bidId)) notFound();
  const [bid] = await db
    .select({ bid: schema.bids, client: schema.clients.name })
    .from(schema.bids)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.bids.clientId))
    .where(and(eq(schema.bids.id, bidId), bidVisibleTo(me)));
  if (!bid) notFound();
  const b = bid.bid;
  const [existing] = await db.select({ id: schema.contracts.id }).from(schema.contracts).where(eq(schema.contracts.bidId, bidId));
  if (existing) redirect(`/contracts/${existing.id}`);
  const canEdit = await canEditBid(me, b);

  const startDate = b.expectedStartDate;
  return (
    <>
      <PageHeader
        title="New contract"
        subtitle={`From the won bid "${b.title}" · ${bid.client}`}
        actions={
          <Link href={`/bids/${bidId}`} className="btn-secondary">
            Back to the bid
          </Link>
        }
      />
      {b.stage !== "WON" ? (
        <Notice tone="error">A contract can only be created from a won bid. Move the bid to Won first.</Notice>
      ) : !canEdit ? (
        <Notice tone="error">Only the people who can edit the bid can create its contract.</Notice>
      ) : (
        <>
          <p className="mb-3 text-sm text-slate-600">Filled in from the bid: check the figures against the award before saving. You can add the signed contract and other documents next.</p>
          <ContractForm
            action={createContract.bind(null, bidId)}
            canEdit
            submitLabel="Create contract"
            values={{
              title: b.title,
              contractNo: null,
              poNo: null,
              status: "AWARDED",
              awardedValue: b.bidValue,
              priceStructure: null,
              retentionPct: b.retentionPct,
              paymentTerms: b.paymentTerms,
              awardDate: null,
              startDate,
              endDate: startDate && b.durationMonths ? endAfterMonths(startDate, b.durationMonths) : null,
              optionMonths: b.optionMonths,
              completedDate: null,
              plannedHeadcount: b.manpowerEstimate,
              rotation: false,
              rotationPattern: null,
              notes: null,
            }}
          />
        </>
      )}
    </>
  );
}

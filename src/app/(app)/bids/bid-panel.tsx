import { and, asc, eq } from "drizzle-orm";
import Link from "next/link";
import { CommentThread } from "@/components/comment-thread";
import { SidePanel } from "@/components/side-panel";
import { Badge } from "@/components/ui";
import { db, schema } from "@/db";
import { bidVisibleTo, canEditBid } from "@/lib/access";
import { addBidComment } from "@/lib/actions/bids";
import type { SessionUser } from "@/lib/auth";
import { BAND_LABEL, BID_STAGE_LABEL, BID_STAGE_TONE, BID_TYPE_LABEL, isOpenStage, usd, weighted } from "@/lib/bids";
import { fmtPlainDate, todayRiyadh } from "@/lib/meetings";
import { followUpDue, FollowUpForm } from "./follow-up";

/** Bid comments, oldest first. */
export const bidComments = (bidId: number) =>
  db
    .select({ id: schema.bidComments.id, body: schema.bidComments.body, at: schema.bidComments.createdAt, user: schema.users.fullName })
    .from(schema.bidComments)
    .innerJoin(schema.users, eq(schema.bidComments.userId, schema.users.id))
    .where(eq(schema.bidComments.bidId, bidId))
    .orderBy(asc(schema.bidComments.createdAt), asc(schema.bidComments.id));

/** A bid's key details and its comments beside the bids list (`?peek=<id>`), so the list keeps its filters. */
export async function BidPanel({ me, id, closeHref }: { me: SessionUser; id: number; closeHref: string }) {
  if (!Number.isInteger(id)) return null;
  const [bid] = await db
    .select({
      id: schema.bids.id,
      title: schema.bids.title,
      stage: schema.bids.stage,
      bidType: schema.bids.bidType,
      confidential: schema.bids.confidential,
      bidValue: schema.bids.bidValue,
      band: schema.bids.probabilityBand,
      closingDate: schema.bids.closingDate,
      submittedDate: schema.bids.submittedDate,
      quotationRef: schema.bids.quotationRef,
      clientTenderNo: schema.bids.clientTenderNo,
      notes: schema.bids.notes,
      followUpDate: schema.bids.nextFollowUpDate,
      followUpNote: schema.bids.nextFollowUpNote,
      businessUnitId: schema.bids.businessUnitId,
      ownerId: schema.bids.ownerId,
      createdById: schema.bids.createdById,
      clientId: schema.bids.clientId,
      client: schema.clients.name,
      unit: schema.businessUnits.name,
      owner: schema.users.fullName,
      partner: schema.vendors.legalName,
    })
    .from(schema.bids)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.bids.clientId))
    .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, schema.bids.businessUnitId))
    .leftJoin(schema.users, eq(schema.users.id, schema.bids.ownerId))
    .leftJoin(schema.vendors, eq(schema.vendors.id, schema.bids.partnerVendorId))
    .where(and(eq(schema.bids.id, id), bidVisibleTo(me)));
  if (!bid) return null;
  const [comments, team, canEdit] = await Promise.all([
    bidComments(id),
    db
      .select({ name: schema.users.fullName })
      .from(schema.bidTeam)
      .innerJoin(schema.users, eq(schema.users.id, schema.bidTeam.userId))
      .where(eq(schema.bidTeam.bidId, id))
      .orderBy(asc(schema.users.fullName)),
    canEditBid(me, bid),
  ]);
  const open = isOpenStage(bid.stage);
  const today = todayRiyadh();
  const left = Math.round((Date.parse(bid.closingDate) - Date.parse(today)) / 86400_000);
  const due = bid.followUpDate ? followUpDue(bid.followUpDate, today) : null;
  const facts: [string, React.ReactNode][] = [
    ["Client", <Link key="c" href={`/clients/${bid.clientId}`} className="link">{bid.client}</Link>],
    ["Business unit", bid.unit],
    ["Partner", bid.partner ?? "—"],
    ["Owner", bid.owner ?? "—"],
    ["Bid team", team.length ? team.map((t) => t.name).join(", ") : "—"],
    ["Value", usd(bid.bidValue)],
    ["Probability", bid.band ? `${BAND_LABEL[bid.band]}${open && bid.bidValue ? ` · weighted ${usd(weighted(bid.bidValue, bid.band))}` : ""}` : "—"],
    [
      "Closing",
      <span key="d" className={open && left < 0 ? "font-semibold text-red-600" : open && left <= 7 ? "font-semibold text-amber-700" : ""}>
        {fmtPlainDate(bid.closingDate)}
        {open && (left < 0 ? ` · ${-left} day${left === -1 ? "" : "s"} past` : left === 0 ? " · today" : ` · in ${left} day${left === 1 ? "" : "s"}`)}
      </span>,
    ],
    ["Submitted", bid.submittedDate ? fmtPlainDate(bid.submittedDate) : "—"],
    ["References", [bid.quotationRef, bid.clientTenderNo && `tender ${bid.clientTenderNo}`].filter(Boolean).join(" · ") || "—"],
  ];

  return (
    <SidePanel closeHref={closeHref} fullHref={`/bids/${id}`} title={<>{bid.confidential && <span aria-label="Confidential">🔒 </span>}{bid.title}</>}>
      <div className="space-y-3 px-5 py-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={BID_STAGE_TONE[bid.stage]}>{BID_STAGE_LABEL[bid.stage]}</Badge>
          <span className="text-xs text-slate-500">{BID_TYPE_LABEL[bid.bidType]}</span>
        </div>
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5">
          {facts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-slate-500">{k}</dt>
              <dd className="text-slate-800">{v}</dd>
            </div>
          ))}
        </dl>
        <section className="rounded-md border border-slate-200 p-3">
          <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Next follow-up</h4>
          {bid.followUpDate && due ? (
            <p className="mb-2">
              {fmtPlainDate(bid.followUpDate)} <span className={`text-xs ${due.tone}`}>· {due.label}</span>
              {bid.followUpNote && <span className="block whitespace-pre-wrap text-slate-700">{bid.followUpNote}</span>}
            </p>
          ) : (
            <p className="mb-2 text-slate-500">Not set.</p>
          )}
          {canEdit && (
            <details open={!bid.followUpDate}>
              <summary className="cursor-pointer text-xs font-medium text-brand">{bid.followUpDate ? "Change follow-up" : "Set follow-up"}</summary>
              <div className="mt-2">
                <FollowUpForm id={id} date={bid.followUpDate} note={bid.followUpNote} />
              </div>
            </details>
          )}
        </section>
        {bid.notes && <p className="whitespace-pre-wrap rounded-md bg-slate-50 p-3 text-slate-700">{bid.notes}</p>}
      </div>
      <h3 className="border-y border-slate-200 bg-slate-50 px-5 py-2 text-sm font-semibold text-navy">Comments ({comments.length})</h3>
      <CommentThread comments={comments} action={addBidComment.bind(null, id)} hint="The owner and bid team are notified. Type @name to tell anyone else who can see the bid." />
    </SidePanel>
  );
}

import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { contactVisibleTo } from "@/lib/access";
import { authOptions } from "@/lib/auth";
import { bidListWhere, bidStageFilter, type BidListSearch } from "@/lib/bid-list";
import {
  BAND_LABEL,
  BID_STAGE_LABEL,
  BID_TYPE_LABEL,
  isOpenStage,
  OPEN_BID_STAGES,
  SUBMISSION_MODE_LABEL,
  TENDER_CATEGORY_LABEL,
  weighted,
} from "@/lib/bids";
import { buildWorkbook, xlDate, xlsxResponse } from "@/lib/excel";
import { riyadhParts, todayRiyadh } from "@/lib/meetings";

const MONEY = "#,##0";
const tsDate = (d: Date | null) => (d ? xlDate(riyadhParts(d).date) : null);

/**
 * The bids list as Excel, with the same filters as the page (stage, unit, owner, client, period, follow-up…)
 * and every field of the bid, the ones the PDF has no room for included. Only bids the person can see;
 * a client contact they may not see is left blank.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const me = session.user;
  const sp = Object.fromEntries(new URL(req.url).searchParams) as BidListSearch;
  const { where } = bidListWhere(me, sp);
  const { matches } = bidStageFilter(sp.stage);

  const b = schema.bids;
  const owner = alias(schema.users, "owner");
  const originator = alias(schema.users, "originator");
  const creator = alias(schema.users, "creator");
  const originBu = alias(schema.businessUnits, "origin_bu");
  const cc = schema.clientContacts;
  const all = await db
    .select({
      id: b.id,
      quotationRef: b.quotationRef,
      clientTenderNo: b.clientTenderNo,
      clientRefNo: b.clientRefNo,
      title: b.title,
      client: schema.clients.name,
      clientCode: schema.clients.clientCode,
      unit: schema.businessUnits.name,
      project: schema.clientProjects.name,
      partner: schema.vendors.legalName,
      partnerCode: schema.vendors.code,
      contact: cc.name,
      owner: owner.fullName,
      originator: originator.fullName,
      originBu: originBu.name,
      creator: creator.fullName,
      bidType: b.bidType,
      tenderCategory: b.tenderCategory,
      submissionMode: b.submissionMode,
      sector: b.sector,
      country: b.country,
      location: b.location,
      site: b.site,
      scope: b.scope,
      stage: b.stage,
      band: b.probabilityBand,
      issueDate: b.issueDate,
      acknowledgedDate: b.acknowledgedDate,
      tenderPurchasedDate: b.tenderPurchasedDate,
      reviewDeadline: b.reviewDeadline,
      clarificationDeadline: b.clarificationDeadline,
      closingDate: b.closingDate,
      submittedDate: b.submittedDate,
      expectedAwardDate: b.expectedAwardDate,
      expectedStartDate: b.expectedStartDate,
      bidValue: b.bidValue,
      manpowerEstimate: b.manpowerEstimate,
      durationMonths: b.durationMonths,
      optionMonths: b.optionMonths,
      monthlyBilling: b.monthlyBilling,
      profitPerHead: b.profitPerHead,
      retentionPct: b.retentionPct,
      advancePayment: b.advancePayment,
      paymentTerms: b.paymentTerms,
      invoicingSchedule: b.invoicingSchedule,
      insuranceTerms: b.insuranceTerms,
      penaltyTerms: b.penaltyTerms,
      risks: b.risks,
      notes: b.notes,
      followUpDate: b.nextFollowUpDate,
      followUpNote: b.nextFollowUpNote,
      closedReason: b.closedReason,
      closedAt: b.closedAt,
      confidential: b.confidential,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
      comments: sql<number>`(select count(*) from bid_comments c where c.bid_id = ${b.id})`.mapWith(Number),
      documents: sql<number>`(select count(*) from bid_documents d where d.bid_id = ${b.id})`.mapWith(Number),
    })
    .from(b)
    .innerJoin(schema.clients, eq(b.clientId, schema.clients.id))
    .innerJoin(schema.businessUnits, eq(b.businessUnitId, schema.businessUnits.id))
    .leftJoin(schema.clientProjects, eq(b.projectId, schema.clientProjects.id))
    .leftJoin(schema.vendors, eq(b.partnerVendorId, schema.vendors.id))
    .leftJoin(cc, and(eq(b.contactId, cc.id), contactVisibleTo(me)))
    .leftJoin(owner, eq(b.ownerId, owner.id))
    .leftJoin(originator, eq(b.originatedById, originator.id))
    .leftJoin(originBu, eq(b.originBuId, originBu.id))
    .leftJoin(creator, eq(b.createdById, creator.id))
    .where(and(...where))
    .orderBy(sql`case when ${inArray(b.stage, OPEN_BID_STAGES)} then 0 else 1 end`, asc(b.closingDate));
  const rows = all.filter((r) => matches(r.stage));

  const team = rows.length
    ? await db
        .select({ bidId: schema.bidTeam.bidId, name: schema.users.fullName })
        .from(schema.bidTeam)
        .innerJoin(schema.users, eq(schema.bidTeam.userId, schema.users.id))
        .where(inArray(schema.bidTeam.bidId, rows.map((r) => r.id)))
        .orderBy(asc(schema.users.fullName))
    : [];
  const teamOf = (id: number) => team.filter((t) => t.bidId === id).map((t) => t.name).join(", ");
  const today = todayRiyadh();

  const columns: { header: string; width: number; numFmt?: string; value: (r: (typeof rows)[number]) => string | number | Date | null }[] = [
    { header: "Quotation Ref", width: 16, value: (r) => r.quotationRef },
    { header: "Client Tender No", width: 16, value: (r) => r.clientTenderNo },
    { header: "Client Ref No", width: 14, value: (r) => r.clientRefNo },
    { header: "Bid / Project Title", width: 36, value: (r) => r.title },
    { header: "Client", width: 26, value: (r) => r.client },
    { header: "Client Code", width: 12, value: (r) => r.clientCode },
    { header: "Business Unit", width: 18, value: (r) => r.unit },
    { header: "Client Project", width: 22, value: (r) => r.project },
    { header: "Partner", width: 24, value: (r) => (r.partner ? `${r.partner} (${r.partnerCode})` : null) },
    { header: "Client Contact", width: 20, value: (r) => r.contact },
    { header: "Owner", width: 20, value: (r) => r.owner },
    { header: "Bid Team", width: 26, value: (r) => teamOf(r.id) || null },
    { header: "Originated By", width: 20, value: (r) => r.originator },
    { header: "Origin Unit", width: 16, value: (r) => r.originBu },
    { header: "Type", width: 8, value: (r) => BID_TYPE_LABEL[r.bidType] },
    { header: "Tender Category", width: 14, value: (r) => (r.tenderCategory ? TENDER_CATEGORY_LABEL[r.tenderCategory] : null) },
    { header: "Submission Mode", width: 14, value: (r) => (r.submissionMode ? SUBMISSION_MODE_LABEL[r.submissionMode] : null) },
    { header: "Sector", width: 16, value: (r) => r.sector },
    { header: "Country", width: 14, value: (r) => r.country },
    { header: "Location", width: 14, value: (r) => r.location },
    { header: "Site", width: 16, value: (r) => r.site },
    { header: "Stage", width: 16, value: (r) => BID_STAGE_LABEL[r.stage] },
    { header: "Open / Closed", width: 10, value: (r) => (isOpenStage(r.stage) ? "Open" : "Closed") },
    { header: "Probability", width: 10, value: (r) => (r.band ? BAND_LABEL[r.band] : null) },
    { header: "Issue Date", width: 12, value: (r) => xlDate(r.issueDate) },
    { header: "Acknowledged", width: 12, value: (r) => xlDate(r.acknowledgedDate) },
    { header: "Tender Purchased", width: 12, value: (r) => xlDate(r.tenderPurchasedDate) },
    { header: "Review Deadline", width: 12, value: (r) => xlDate(r.reviewDeadline) },
    { header: "Clarification Deadline", width: 13, value: (r) => xlDate(r.clarificationDeadline) },
    { header: "Closing Date", width: 12, value: (r) => xlDate(r.closingDate) },
    { header: "Days to Closing", width: 9, value: (r) => (isOpenStage(r.stage) ? Math.round((Date.parse(r.closingDate) - Date.parse(today)) / 86_400_000) : null) },
    { header: "Submitted Date", width: 12, value: (r) => xlDate(r.submittedDate) },
    { header: "Expected Award", width: 12, value: (r) => xlDate(r.expectedAwardDate) },
    { header: "Expected Start", width: 12, value: (r) => xlDate(r.expectedStartDate) },
    { header: "Bid Value (USD)", width: 14, numFmt: MONEY, value: (r) => r.bidValue },
    { header: "Weighted Value (USD)", width: 14, numFmt: MONEY, value: (r) => (isOpenStage(r.stage) && r.bidValue && r.band ? Math.round(weighted(r.bidValue, r.band)) : null) },
    { header: "Manpower", width: 10, numFmt: "#,##0", value: (r) => r.manpowerEstimate },
    { header: "Duration (months)", width: 10, value: (r) => r.durationMonths },
    { header: "Option (months)", width: 10, value: (r) => r.optionMonths },
    { header: "Monthly Billing (USD)", width: 14, numFmt: MONEY, value: (r) => r.monthlyBilling },
    { header: "Profit per Head (USD)", width: 13, numFmt: MONEY, value: (r) => r.profitPerHead },
    { header: "Retention %", width: 10, value: (r) => r.retentionPct },
    { header: "Advance Payment", width: 16, value: (r) => r.advancePayment },
    { header: "Payment Terms", width: 28, value: (r) => r.paymentTerms },
    { header: "Invoicing Schedule", width: 24, value: (r) => r.invoicingSchedule },
    { header: "Insurance Terms", width: 24, value: (r) => r.insuranceTerms },
    { header: "Penalty Terms", width: 24, value: (r) => r.penaltyTerms },
    { header: "Scope", width: 40, value: (r) => r.scope },
    { header: "Risks", width: 30, value: (r) => r.risks },
    { header: "Notes", width: 30, value: (r) => r.notes },
    { header: "Next Follow-up", width: 12, value: (r) => xlDate(r.followUpDate) },
    { header: "Follow-up Note", width: 30, value: (r) => r.followUpNote },
    { header: "Closed Reason", width: 26, value: (r) => r.closedReason },
    { header: "Closed On", width: 12, value: (r) => tsDate(r.closedAt) },
    { header: "Comments", width: 9, value: (r) => r.comments },
    { header: "Documents", width: 9, value: (r) => r.documents },
    { header: "Created By", width: 18, value: (r) => r.creator },
    { header: "Created", width: 12, value: (r) => tsDate(r.createdAt) },
    { header: "Last Updated", width: 12, value: (r) => tsDate(r.updatedAt) },
    { header: "Confidential", width: 10, value: (r) => (r.confidential ? "Yes" : null) },
  ];

  const buf = await buildWorkbook({
    sheet: "Bids",
    title: "ERAM HOLDINGS | BID REPORT",
    subtitle: `Exported ${today} by ${me.name} · ${rows.length} bid${rows.length === 1 ? "" : "s"} · values in USD`,
    columns: columns.map(({ header, width, numFmt }) => ({ header, width, numFmt })),
    rows: rows.map((r) => columns.map((c) => c.value(r))),
  });
  return xlsxResponse(buf, `ERAM_Bids_${today}.xlsx`);
}

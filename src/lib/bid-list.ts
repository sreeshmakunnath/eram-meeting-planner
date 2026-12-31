import { eq, gte, ilike, isNotNull, isNull, lte, or, type SQL } from "drizzle-orm";
import { schema } from "@/db";
import { bidVisibleTo } from "./access";
import { isSuperAdmin, type SessionUser } from "./auth";
import { myBids } from "./bid-stats";
import { BID_STAGE_GROUPS, BID_STAGES, isOpenStage, type BidStage } from "./bids";
import { todayRiyadh } from "./meetings";

/** The bids list's filters, from the address bar. The list page and its Excel export read the same ones. */
export type BidListSearch = {
  q?: string;
  bu?: string;
  owner?: string;
  stage?: string;
  client?: string;
  project?: string;
  from?: string;
  to?: string;
  by?: string;
  mine?: string;
  /** Super Admins: "only" = confidential bids only, "hide" = leave them out. */
  conf?: string;
  /** Next follow-up: "due" = today or overdue, "week" = within 7 days (overdue included), "none" = not set. */
  fu?: string;
};

/** Which date the period filter applies to. */
export const PERIOD_BY = {
  closing: "Closing date",
  issue: "Issue date",
  submitted: "Submission date",
} as const;
export type PeriodBy = keyof typeof PERIOD_BY;
const isDay = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
/** Ids from the address bar: anything that isn't a whole number is ignored. */
const idOf = (v?: string) => (v && /^\d+$/.test(v) ? Number(v) : null);

/**
 * The where clauses for the bids list: what the person may see, then each filter. The query must join
 * clients (inner) and client projects (left), which the text search uses. Stages are filtered afterwards
 * with `bidStageFilter`, so the page can still count every stage.
 */
export function bidListWhere(me: SessionUser, sp: BidListSearch) {
  const b = schema.bids;
  const where: (SQL | undefined)[] = [bidVisibleTo(me)];
  if (sp.q) {
    const q = `%${sp.q}%`;
    where.push(
      or(
        ilike(b.title, q),
        ilike(schema.clientProjects.name, q),
        ilike(schema.clients.name, q),
        ilike(schema.clients.clientCode, q),
        ilike(b.quotationRef, q),
        ilike(b.clientTenderNo, q),
      ),
    );
  }
  const buId = idOf(sp.bu);
  if (buId) where.push(eq(b.businessUnitId, buId));
  if (sp.mine === "1") where.push(myBids(me.id)); // owned or on the bid team
  if (isSuperAdmin(me) && sp.conf === "only") where.push(eq(b.confidential, true));
  if (isSuperAdmin(me) && sp.conf === "hide") where.push(eq(b.confidential, false));
  // "none" = bids without an owner
  if (sp.owner === "none") where.push(isNull(b.ownerId));
  else if (idOf(sp.owner)) where.push(eq(b.ownerId, idOf(sp.owner)!));
  const clientId = idOf(sp.client);
  if (clientId) where.push(or(eq(b.clientId, clientId), eq(b.endClientId, clientId)));
  const projectId = idOf(sp.project);
  if (projectId) where.push(eq(b.projectId, projectId));
  // Period: from / to on the chosen date (closing by default)
  const by: PeriodBy = sp.by && sp.by in PERIOD_BY ? (sp.by as PeriodBy) : "closing";
  const dateCol = by === "issue" ? b.issueDate : by === "submitted" ? b.submittedDate : b.closingDate;
  const from = isDay(sp.from) ? sp.from! : null;
  const to = isDay(sp.to) ? sp.to! : null;
  if (from) where.push(gte(dateCol, from));
  if (to) where.push(lte(dateCol, to));
  if ((from || to) && by === "submitted") where.push(isNotNull(b.submittedDate));
  const today = todayRiyadh();
  if (sp.fu === "due") where.push(lte(b.nextFollowUpDate, today));
  else if (sp.fu === "week") where.push(lte(b.nextFollowUpDate, new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)));
  else if (sp.fu === "none") where.push(isNull(b.nextFollowUpDate));
  return { where, today, by, from, to, clientId, projectId };
}

/**
 * The stage filter: one stage, several (stage=ENQUIRY,PRE_BID), OPEN / CLOSED / ALL, or one of the
 * dashboards' stage groups (e.g. PREPARING). Open bids when nothing is picked.
 */
export function bidStageFilter(stage?: string) {
  const group = BID_STAGE_GROUPS.find((g) => g.key === stage && g.stages.length > 1);
  const picked = BID_STAGES.filter((st) => (stage ?? "").split(",").includes(st));
  const stageFilter = stage === "OPEN" || stage === "CLOSED" || stage === "ALL" || group ? stage! : picked.length ? picked.join(",") : "OPEN";
  const matches = (s: BidStage) =>
    stageFilter === "ALL"
      ? true
      : stageFilter === "OPEN"
        ? isOpenStage(s)
        : stageFilter === "CLOSED"
          ? !isOpenStage(s)
          : group
            ? group.stages.includes(s)
            : picked.includes(s);
  return { stageFilter, group, picked, matches };
}

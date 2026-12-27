// The AI assistant's lookups. Read-only, and every one runs as the person asking: clients, contacts, bids and
// contracts are filtered with the same visibility helpers the pages use. Confidential bids (and their contracts)
// are never returned, even to Super Admins, so they are never sent to the outside AI service.
import type Anthropic from "@anthropic-ai/sdk";
import { and, asc, desc, eq, gte, ilike, inArray, lte, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { clientVisibleTo, contactVisibleTo, reportBidsVisibleTo } from "@/lib/access";
import type { SessionUser } from "@/lib/auth";
import { BID_STAGE_LABEL, BID_STAGES, OPEN_BID_STAGES, type BidStage } from "@/lib/bids";
import { CONTRACT_STATUS_LABEL, CONTRACT_STATUSES, isExpired, type ContractStatus } from "@/lib/contracts";
import { todayRiyadh } from "@/lib/meetings";
import { BD_STAGE_LABELS } from "@/lib/queries";

const LIMIT = 50;
const c = schema.clients;
const b = schema.bids;
const k = schema.contracts;
const bu = schema.businessUnits;
const u = schema.users;
const cc = schema.clientContacts;

// ---- Input schemas: a small description each tool's JSON schema and its checks are built from. ----

type Field = { type: "string" | "integer" | "number"; description: string; enum?: readonly string[] };
type ToolSpec = { name: string; description: string; fields: Record<string, Field>; required?: string[] };

const BD_PHASES = ["NOT_STARTED", "INTRODUCTION", "QUALIFIED", "TENDERING", "AWARDED", "LOST_ON_HOLD"] as const;
const DATE = "A date as YYYY-MM-DD.";

const SPECS: ToolSpec[] = [
  {
    name: "search_clients",
    description: "Find clients. Every filter is optional; with none, returns the most recently updated clients. Returns at most 50, with the total matching.",
    fields: {
      text: { type: "string", description: "Part of the client's name, short code or client code." },
      business_unit: { type: "string", description: "Part of the business unit's name." },
      bd_phase: { type: "string", description: "BD phase.", enum: BD_PHASES },
      account_owner: { type: "string", description: "Part of the account owner's name." },
      target_batch: { type: "string", description: "Target batch, as written on the client (e.g. 2026-Q1)." },
      status: { type: "string", description: "Client status.", enum: ["ACTIVE", "INACTIVE", "PENDING_REVIEW"] },
    },
  },
  {
    name: "get_client",
    description: "One client in full: details, contacts, vendor registrations, its bids by stage with values, and its contracts.",
    fields: { client_id: { type: "integer", description: "The client's id, from search_clients." } },
    required: ["client_id"],
  },
  {
    name: "search_contacts",
    description: "Find contact people at clients by name, job title, email or client. Returns at most 50.",
    fields: {
      text: { type: "string", description: "Part of the contact's name, job title or email." },
      client_id: { type: "integer", description: "Only this client's contacts." },
    },
  },
  {
    name: "search_bids",
    description:
      "Find bids (tenders, RFQs, RFPs). Every filter is optional. Values are USD. Returns at most 50 rows, newest closing date first, with the total count and total value of everything matching.",
    fields: {
      text: { type: "string", description: "Part of the bid title, scope or a reference number." },
      client_id: { type: "integer", description: "Only this client's bids." },
      business_unit: { type: "string", description: "Part of the business unit's name." },
      stage: { type: "string", description: "One stage, or OPEN for every stage still in play (Enquiry to On hold).", enum: [...BID_STAGES, "OPEN"] },
      owner: { type: "string", description: "Part of the bid owner's name." },
      closing_from: { type: "string", description: `Closing date on or after. ${DATE}` },
      closing_to: { type: "string", description: `Closing date on or before. ${DATE}` },
      award_from: { type: "string", description: `Expected award date on or after. ${DATE}` },
      award_to: { type: "string", description: `Expected award date on or before. ${DATE}` },
      min_value: { type: "number", description: "Bid value at least (USD)." },
      max_value: { type: "number", description: "Bid value at most (USD)." },
    },
  },
  {
    name: "get_bid",
    description: "One bid in full: client, dates, commercial terms, risks, bid team, and its contract if won.",
    fields: { bid_id: { type: "integer", description: "The bid's id, from search_bids." } },
    required: ["bid_id"],
  },
  {
    name: "bid_summary",
    description: "Count and total value (USD) of bids, grouped. Use for pipeline and win/loss questions instead of listing bids. Takes the same filters as search_bids.",
    fields: {
      group_by: { type: "string", description: "What to group by. month = month of the closing date.", enum: ["stage", "business_unit", "owner", "month", "client"] },
      text: { type: "string", description: "Part of the bid title, scope or a reference number." },
      client_id: { type: "integer", description: "Only this client's bids." },
      business_unit: { type: "string", description: "Part of the business unit's name." },
      stage: { type: "string", description: "One stage, or OPEN for every stage still in play.", enum: [...BID_STAGES, "OPEN"] },
      owner: { type: "string", description: "Part of the bid owner's name." },
      closing_from: { type: "string", description: `Closing date on or after. ${DATE}` },
      closing_to: { type: "string", description: `Closing date on or before. ${DATE}` },
      award_from: { type: "string", description: `Expected award date on or after. ${DATE}` },
      award_to: { type: "string", description: `Expected award date on or before. ${DATE}` },
    },
    required: ["group_by"],
  },
  {
    name: "search_contracts",
    description: "Find contracts (won bids). Every filter is optional. Values are USD. Returns at most 50, soonest end date first.",
    fields: {
      text: { type: "string", description: "Part of the contract title, contract no. or PO no." },
      client_id: { type: "integer", description: "Only this client's contracts." },
      status: { type: "string", description: "Contract status. EXPIRED = still open but past its end date.", enum: [...CONTRACT_STATUSES, "EXPIRED"] },
      ending_within_days: { type: "integer", description: "Only open contracts ending within this many days from today." },
    },
  },
];

/** The tool definitions sent to Claude: fixed, so they stay in the prompt cache. */
export const ASSISTANT_TOOLS: Anthropic.Beta.BetaTool[] = SPECS.map((s) => ({
  name: s.name,
  description: s.description,
  eager_input_streaming: true,
  input_schema: {
    type: "object" as const,
    properties: Object.fromEntries(Object.entries(s.fields).map(([n, f]) => [n, { type: f.type, description: f.description, ...(f.enum ? { enum: [...f.enum] } : {}) }])),
    required: s.required ?? [],
    additionalProperties: false,
  },
}));

/** What the screen shows while a lookup runs. */
export const TOOL_STATUS: Record<string, string> = {
  search_clients: "Looking up clients",
  get_client: "Opening the client",
  search_contacts: "Looking up contacts",
  search_bids: "Looking up bids",
  get_bid: "Opening the bid",
  bid_summary: "Adding up bids",
  search_contracts: "Looking up contracts",
};

type Input = Record<string, string | number | undefined>;

/** Checks a tool input against its schema: model output is never trusted as-is. Returns an error text, or null. */
export function checkInput(name: string, raw: unknown): string | null {
  const spec = SPECS.find((s) => s.name === name);
  if (!spec) return `Unknown tool ${name}.`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "Input must be an object.";
  const input = raw as Record<string, unknown>;
  for (const key of Object.keys(input)) if (!spec.fields[key]) return `Unknown field ${key}.`;
  for (const r of spec.required ?? []) if (input[r] == null) return `${r} is required.`;
  for (const [key, f] of Object.entries(spec.fields)) {
    const v = input[key];
    if (v == null) continue;
    if (f.type === "string" && (typeof v !== "string" || v.length > 200)) return `${key} must be a short text.`;
    if (f.type === "integer" && !Number.isInteger(v)) return `${key} must be a whole number.`;
    if (f.type === "number" && (typeof v !== "number" || !Number.isFinite(v))) return `${key} must be a number.`;
    if (f.enum && !f.enum.includes(v as string)) return `${key} must be one of ${f.enum.join(", ")}.`;
    if (key.endsWith("_from") || key.endsWith("_to")) if (!/^\d{4}-\d{2}-\d{2}$/.test(v as string)) return `${key} must be YYYY-MM-DD.`;
  }
  return null;
}

// ---- Helpers ----

const like = (s: string) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
const trim = (s: string | null | undefined, n = 400) => (s ? (s.length > n ? `${s.slice(0, n)}…` : s) : null);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const owner = alias(u, "owner");

function bidFilters(me: SessionUser, f: Input): SQL {
  const parts: (SQL | undefined)[] = [reportBidsVisibleTo(me)];
  const t = text(f.text);
  if (t) parts.push(or(ilike(b.title, like(t)), ilike(b.scope, like(t)), ilike(b.externalRef, like(t)), ilike(b.quotationRef, like(t)), ilike(b.clientTenderNo, like(t)), ilike(b.clientRefNo, like(t))));
  if (typeof f.client_id === "number") parts.push(eq(b.clientId, f.client_id));
  const unit = text(f.business_unit);
  if (unit) parts.push(ilike(bu.name, like(unit)));
  if (f.stage === "OPEN") parts.push(inArray(b.stage, OPEN_BID_STAGES));
  else if (typeof f.stage === "string") parts.push(eq(b.stage, f.stage as BidStage));
  const o = text(f.owner);
  if (o) parts.push(ilike(owner.fullName, like(o)));
  if (f.closing_from) parts.push(gte(b.closingDate, String(f.closing_from)));
  if (f.closing_to) parts.push(lte(b.closingDate, String(f.closing_to)));
  if (f.award_from) parts.push(gte(b.expectedAwardDate, String(f.award_from)));
  if (f.award_to) parts.push(lte(b.expectedAwardDate, String(f.award_to)));
  if (typeof f.min_value === "number") parts.push(gte(b.bidValue, f.min_value));
  if (typeof f.max_value === "number") parts.push(lte(b.bidValue, f.max_value));
  return and(...parts)!;
}

const bidRow = {
  id: b.id,
  title: b.title,
  client: c.name,
  clientId: b.clientId,
  businessUnit: bu.name,
  stage: b.stage,
  valueUsd: b.bidValue,
  closingDate: b.closingDate,
  submittedDate: b.submittedDate,
  expectedAwardDate: b.expectedAwardDate,
  probability: b.probabilityBand,
  owner: owner.fullName,
};
const shapeBid = (r: { id: number; stage: BidStage; clientId: number | null } & Record<string, unknown>) => ({ ...r, stage: BID_STAGE_LABEL[r.stage], link: `/bids/${r.id}`, clientLink: r.clientId ? `/clients/${r.clientId}` : null });

// ---- The lookups ----

async function searchClients(me: SessionUser, f: Input) {
  const parts: (SQL | undefined)[] = [clientVisibleTo(me)];
  const t = text(f.text);
  if (t) parts.push(or(ilike(c.name, like(t)), ilike(c.shortCode, like(t)), ilike(c.clientCode, like(t))));
  const unit = text(f.business_unit);
  if (unit) parts.push(ilike(bu.name, like(unit)));
  if (f.bd_phase) parts.push(eq(c.bdStage, f.bd_phase as (typeof BD_PHASES)[number]));
  const o = text(f.account_owner);
  if (o) parts.push(ilike(owner.fullName, like(o)));
  const batch = text(f.target_batch);
  if (batch) parts.push(ilike(c.targetBatch, like(batch)));
  if (f.status) parts.push(eq(c.status, f.status as "ACTIVE" | "INACTIVE" | "PENDING_REVIEW"));
  const where = and(...parts);
  const [rows, [{ n }]] = await Promise.all([
    db
      .select({ id: c.id, name: c.name, code: c.clientCode, businessUnit: bu.name, bdPhase: c.bdStage, status: c.status, accountOwner: owner.fullName, sector: c.industry, country: c.country, targetBatch: c.targetBatch })
      .from(c)
      .leftJoin(bu, eq(bu.id, c.businessUnitId))
      .leftJoin(owner, eq(owner.id, c.accountOwnerId))
      .where(where)
      .orderBy(desc(c.updatedAt))
      .limit(LIMIT),
    db.select({ n: sql<number>`count(*)::int` }).from(c).leftJoin(bu, eq(bu.id, c.businessUnitId)).leftJoin(owner, eq(owner.id, c.accountOwnerId)).where(where),
  ]);
  return { total: n, shown: rows.length, clients: rows.map((r) => ({ ...r, bdPhase: r.bdPhase ? BD_STAGE_LABELS[r.bdPhase] : null, link: `/clients/${r.id}` })) };
}

async function getClient(me: SessionUser, f: Input) {
  const id = Number(f.client_id);
  const [row] = await db
    .select({ client: c, businessUnit: bu.name, accountOwner: owner.fullName })
    .from(c)
    .leftJoin(bu, eq(bu.id, c.businessUnitId))
    .leftJoin(owner, eq(owner.id, c.accountOwnerId))
    .where(and(eq(c.id, id), clientVisibleTo(me)));
  if (!row) return { error: "No client with that id that you can see." };
  const x = row.client;
  const r = schema.vendorRegistrations;
  const [contacts, regs, stages, contracts] = await Promise.all([
    db.select({ name: cc.name, title: cc.designation, email: cc.email, phone: cc.phone, primary: cc.isPrimary }).from(cc).where(and(eq(cc.clientId, id), contactVisibleTo(me))).orderBy(desc(cc.isPrimary), asc(cc.name)).limit(LIMIT),
    // Never the portal user name or password.
    db.select({ title: r.title, status: r.status, registrationStatus: r.registrationStatus, vendorCode: r.vendorCode, dueDate: r.dueDate }).from(r).where(eq(r.clientId, id)).orderBy(desc(r.updatedAt)).limit(20),
    db
      .select({ stage: b.stage, count: sql<number>`count(*)::int`, valueUsd: sql<number>`coalesce(sum(${b.bidValue}), 0)::float` })
      .from(b)
      .leftJoin(owner, eq(owner.id, b.ownerId))
      .where(and(eq(b.clientId, id), reportBidsVisibleTo(me)))
      .groupBy(b.stage),
    contractRows(me, { client_id: id }),
  ]);
  return {
    id: x.id,
    name: x.name,
    code: x.clientCode,
    shortCode: x.shortCode,
    businessUnit: row.businessUnit,
    status: x.status,
    bdPhase: x.bdStage ? BD_STAGE_LABELS[x.bdStage] : null,
    targetBatch: x.targetBatch,
    accountOwner: row.accountOwner,
    type: x.type,
    sector: x.industry,
    country: x.country,
    city: x.city,
    territory: x.territory,
    website: x.website,
    notes: trim(x.notes),
    link: `/clients/${x.id}`,
    contacts,
    vendorRegistrations: regs,
    bidsByStage: stages.map((s) => ({ stage: BID_STAGE_LABEL[s.stage], count: s.count, valueUsd: s.valueUsd })),
    bidsLink: `/bids?client=${x.id}`,
    contracts: contracts.contracts,
  };
}

async function searchContacts(me: SessionUser, f: Input) {
  const parts: (SQL | undefined)[] = [contactVisibleTo(me), clientVisibleTo(me)];
  const t = text(f.text);
  if (t) parts.push(or(ilike(cc.name, like(t)), ilike(cc.designation, like(t)), ilike(cc.email, like(t))));
  if (typeof f.client_id === "number") parts.push(eq(cc.clientId, f.client_id));
  const rows = await db
    .select({ name: cc.name, title: cc.designation, email: cc.email, phone: cc.phone, primary: cc.isPrimary, client: c.name, clientId: c.id })
    .from(cc)
    .innerJoin(c, eq(c.id, cc.clientId))
    .where(and(...parts))
    .orderBy(asc(cc.name))
    .limit(LIMIT);
  return { shown: rows.length, contacts: rows.map((r) => ({ ...r, clientLink: `/clients/${r.clientId}` })) };
}

async function searchBids(me: SessionUser, f: Input) {
  const where = bidFilters(me, f);
  const base = () => db.select({ n: sql<number>`count(*)::int`, v: sql<number>`coalesce(sum(${b.bidValue}), 0)::float` }).from(b).leftJoin(c, eq(c.id, b.clientId)).leftJoin(bu, eq(bu.id, b.businessUnitId)).leftJoin(owner, eq(owner.id, b.ownerId));
  const [rows, [tot]] = await Promise.all([
    db.select(bidRow).from(b).leftJoin(c, eq(c.id, b.clientId)).leftJoin(bu, eq(bu.id, b.businessUnitId)).leftJoin(owner, eq(owner.id, b.ownerId)).where(where).orderBy(desc(b.closingDate)).limit(LIMIT),
    base().where(where),
  ]);
  return { total: tot.n, totalValueUsd: tot.v, shown: rows.length, bids: rows.map(shapeBid) };
}

async function getBid(me: SessionUser, f: Input) {
  const id = Number(f.bid_id);
  const [row] = await db
    .select({ bid: b, client: c.name, businessUnit: bu.name, owner: owner.fullName })
    .from(b)
    .leftJoin(c, eq(c.id, b.clientId))
    .leftJoin(bu, eq(bu.id, b.businessUnitId))
    .leftJoin(owner, eq(owner.id, b.ownerId))
    .where(and(eq(b.id, id), reportBidsVisibleTo(me)));
  if (!row) return { error: "No bid with that id that you can see." };
  const x = row.bid;
  const [team, contracts] = await Promise.all([
    db.select({ name: u.fullName }).from(schema.bidTeam).innerJoin(u, eq(u.id, schema.bidTeam.userId)).where(eq(schema.bidTeam.bidId, id)),
    db.select({ id: k.id, title: k.title, contractNo: k.contractNo, status: k.status, endDate: k.endDate, awardedValueUsd: k.awardedValue }).from(k).where(eq(k.bidId, id)),
  ]);
  return {
    id: x.id,
    title: x.title,
    link: `/bids/${x.id}`,
    client: row.client,
    clientLink: x.clientId ? `/clients/${x.clientId}` : null,
    businessUnit: row.businessUnit,
    owner: row.owner,
    stage: BID_STAGE_LABEL[x.stage],
    probability: x.probabilityBand,
    closedReason: x.closedReason,
    type: x.bidType,
    category: x.tenderCategory,
    sector: x.sector,
    country: x.country,
    location: x.location,
    references: { ours: x.externalRef, quotation: x.quotationRef, clientTender: x.clientTenderNo, clientRef: x.clientRefNo },
    scope: trim(x.scope),
    dates: { issue: x.issueDate, clarification: x.clarificationDeadline, closing: x.closingDate, submitted: x.submittedDate, expectedAward: x.expectedAwardDate, expectedStart: x.expectedStartDate },
    commercial: { valueUsd: x.bidValue, monthlyBillingUsd: x.monthlyBilling, manpower: x.manpowerEstimate, durationMonths: x.durationMonths, optionMonths: x.optionMonths, paymentTerms: trim(x.paymentTerms, 200) },
    risks: trim(x.risks),
    bidTeam: team.map((t) => t.name),
    contracts: contracts.map((k2) => ({ ...k2, status: CONTRACT_STATUS_LABEL[k2.status], link: `/contracts/${k2.id}` })),
  };
}

async function bidSummary(me: SessionUser, f: Input) {
  const key =
    f.group_by === "business_unit" ? sql<string>`coalesce(${bu.name}, '(no unit)')` : f.group_by === "owner" ? sql<string>`coalesce(${owner.fullName}, '(no owner)')` : f.group_by === "month" ? sql<string>`to_char(${b.closingDate}, 'YYYY-MM')` : f.group_by === "client" ? sql<string>`coalesce(${c.name}, '(no client)')` : sql<string>`${b.stage}::text`;
  const rows = await db
    .select({ group: key, count: sql<number>`count(*)::int`, valueUsd: sql<number>`coalesce(sum(${b.bidValue}), 0)::float` })
    .from(b)
    .leftJoin(c, eq(c.id, b.clientId))
    .leftJoin(bu, eq(bu.id, b.businessUnitId))
    .leftJoin(owner, eq(owner.id, b.ownerId))
    .where(bidFilters(me, f))
    .groupBy(key)
    .orderBy(f.group_by === "month" ? asc(key) : desc(sql`count(*)`))
    .limit(100);
  return {
    groupedBy: f.group_by,
    groups: rows.map((r) => ({ ...r, group: f.group_by === "stage" ? BID_STAGE_LABEL[r.group as BidStage] ?? r.group : r.group })),
    total: { count: rows.reduce((a, r) => a + r.count, 0), valueUsd: rows.reduce((a, r) => a + r.valueUsd, 0) },
  };
}

async function contractRows(me: SessionUser, f: Input) {
  const today = todayRiyadh();
  const parts: (SQL | undefined)[] = [reportBidsVisibleTo(me)];
  const t = text(f.text);
  if (t) parts.push(or(ilike(k.title, like(t)), ilike(k.contractNo, like(t)), ilike(k.poNo, like(t))));
  if (typeof f.client_id === "number") parts.push(eq(b.clientId, f.client_id));
  const open = inArray(k.status, ["AWARDED", "MOBILISING", "ACTIVE", "SUSPENDED"]);
  if (f.status === "EXPIRED") parts.push(open, sql`${k.endDate} < ${today}`);
  else if (typeof f.status === "string") parts.push(eq(k.status, f.status as ContractStatus));
  if (typeof f.ending_within_days === "number") parts.push(open, gte(k.endDate, today), lte(k.endDate, sql`(${today}::date + ${f.ending_within_days}::int)`));
  const rows = await db
    .select({ id: k.id, title: k.title, contractNo: k.contractNo, poNo: k.poNo, status: k.status, awardedValueUsd: k.awardedValue, startDate: k.startDate, endDate: k.endDate, headcount: k.plannedHeadcount, client: c.name, clientId: b.clientId, bidId: b.id })
    .from(k)
    .innerJoin(b, eq(b.id, k.bidId))
    .leftJoin(c, eq(c.id, b.clientId))
    .where(and(...parts))
    .orderBy(sql`${k.endDate} asc nulls last`)
    .limit(LIMIT);
  return {
    shown: rows.length,
    contracts: rows.map((r) => ({ ...r, status: isExpired(r, today) ? "Expired" : CONTRACT_STATUS_LABEL[r.status], link: `/contracts/${r.id}`, bidLink: `/bids/${r.bidId}` })),
  };
}

/** Runs one lookup as `me`. The input must already have passed checkInput. */
export async function runTool(me: SessionUser, name: string, input: Input): Promise<unknown> {
  switch (name) {
    case "search_clients":
      return searchClients(me, input);
    case "get_client":
      return getClient(me, input);
    case "search_contacts":
      return searchContacts(me, input);
    case "search_bids":
      return searchBids(me, input);
    case "get_bid":
      return getBid(me, input);
    case "bid_summary":
      return bidSummary(me, input);
    case "search_contracts":
      return contractRows(me, input);
    default:
      return { error: `Unknown tool ${name}.` };
  }
}

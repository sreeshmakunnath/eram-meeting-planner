// Document approvals: who can see a document, the lists and counts, approver choices. Database queries only,
// so the layout, sidebar badge and dashboard can use them without loading the PDF and seal packages.
import { and, asc, desc, eq, exists, gte, ilike, inArray, isNotNull, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { EXPIRY_SOON_DAYS, EXPIRY_TRACKED, normalizeVerifyCode, type ApprovalDocStatus, type ExpiryFilter } from "./approval-labels";
import { isSuperAdmin, type SessionUser } from "./auth";

const d = schema.approvalDocuments;
const s = schema.approvalSteps;

/** Owner, any approver of it, or a Super Admin. As a filter on approval_documents. */
export function approvalDocVisibleTo(me: SessionUser): SQL | undefined {
  if (isSuperAdmin(me)) return undefined;
  return or(eq(d.ownerId, me.id), exists(db.select({ one: sql`1` }).from(s).where(and(eq(s.documentId, d.id), eq(s.approverId, me.id)))));
}

export async function loadApprovalDoc(id: number) {
  const [doc] = await db
    .select({
      doc: d,
      ownerName: schema.users.fullName,
      unitName: schema.businessUnits.name,
    })
    .from(d)
    .innerJoin(schema.users, eq(schema.users.id, d.ownerId))
    .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, d.businessUnitId))
    .where(eq(d.id, id));
  if (!doc) return null;
  const steps = await db
    .select({
      step: s,
      approverName: schema.users.fullName,
      approverEmail: schema.users.email,
      approverActive: sql<boolean>`${schema.users.status} = 'ACTIVE'`,
      hasSignature: sql<boolean>`${schema.users.signatureKey} is not null`,
    })
    .from(s)
    .innerJoin(schema.users, eq(schema.users.id, s.approverId))
    .where(eq(s.documentId, id))
    .orderBy(asc(s.stepOrder));
  return { ...doc.doc, ownerName: doc.ownerName, unitName: doc.unitName, steps: steps.map((r) => ({ ...r.step, approverName: r.approverName, approverEmail: r.approverEmail, approverActive: r.approverActive, hasSignature: r.hasSignature })) };
}
export type LoadedApprovalDoc = NonNullable<Awaited<ReturnType<typeof loadApprovalDoc>>>;

export const canSeeApprovalDoc = (me: SessionUser, doc: LoadedApprovalDoc) =>
  isSuperAdmin(me) || doc.ownerId === me.id || doc.steps.some((x) => x.approverId === me.id);

/** Only the owner changes a draft, sends it or cancels it. */
export const ownsApprovalDoc = (me: SessionUser, doc: { ownerId: number }) => doc.ownerId === me.id;

/** The step waiting on this person right now, if any. */
export const myPendingStep = (me: SessionUser, doc: LoadedApprovalDoc) =>
  doc.status === "IN_PROGRESS" ? doc.steps.find((x) => x.status === "PENDING" && x.approverId === me.id) ?? null : null;

/**
 * waiting: my turn to sign; mine: everything I uploaded; signed: everything I've signed (also while later approvers
 * still have to); all: every document (Super Admins only; anyone else gets their visible ones).
 */
export type ApprovalTab = "waiting" | "mine" | "signed" | "all";

export type ApprovalFilters = {
  q?: string;
  status?: ApprovalDocStatus | "";
  bu?: number | null;
  /** "me", "others" or a user id (Super Admins on the All tab). */
  by?: string;
  from?: string; // uploaded on or after (yyyy-mm-dd)
  to?: string; // uploaded on or before
  expiry?: ExpiryFilter;
};

const ymd = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const tracked = inArray(d.status, EXPIRY_TRACKED);
const soonEnd = (today: string) => sql`(${today}::date + ${EXPIRY_SOON_DAYS}::int)`;

/** Expiring soon or expired, still in force and not closed: what needs attention. */
export const expiryAttention = (today: string) => and(tracked, isNull(d.expiryClosedAt), isNotNull(d.expiresOn), lte(d.expiresOn, soonEnd(today)));

function expiryWhere(f: ExpiryFilter | undefined, today: string): SQL | undefined {
  switch (f) {
    case "attention":
      return expiryAttention(today);
    case "soon":
      return and(expiryAttention(today), gte(d.expiresOn, today));
    case "expired":
      return and(expiryAttention(today), lt(d.expiresOn, today));
    case "closed":
      return isNotNull(d.expiryClosedAt);
    case "has":
      return isNotNull(d.expiresOn);
    case "none":
      return isNull(d.expiresOn);
    default:
      return undefined;
  }
}

function tabWhere(me: SessionUser, tab: ApprovalTab) {
  const pendingOnMe = exists(db.select({ one: sql`1` }).from(s).where(and(eq(s.documentId, d.id), eq(s.approverId, me.id), eq(s.status, "PENDING"))));
  const signedByMe = exists(db.select({ one: sql`1` }).from(s).where(and(eq(s.documentId, d.id), eq(s.approverId, me.id), eq(s.status, "APPROVED"))));
  return tab === "waiting" ? and(eq(d.status, "IN_PROGRESS"), pendingOnMe) : tab === "mine" ? eq(d.ownerId, me.id) : tab === "signed" ? signedByMe : approvalDocVisibleTo(me);
}

function filterWhere(me: SessionUser, tab: ApprovalTab, f: ApprovalFilters, today: string) {
  const parts: (SQL | undefined)[] = [tabWhere(me, tab)];
  const q = f.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const num = /^d?\s*(\d{1,9})$/i.exec(q)?.[1];
    const code = normalizeVerifyCode(q);
    parts.push(or(ilike(d.title, like), ilike(d.fileName, like), ilike(d.reference, like), ilike(d.description, like), num ? eq(d.id, Number(num)) : undefined, code ? eq(d.verifyCode, code) : undefined));
  }
  if (f.status) parts.push(eq(d.status, f.status));
  if (f.bu) parts.push(eq(d.businessUnitId, f.bu));
  if (f.by === "me") parts.push(eq(d.ownerId, me.id));
  else if (f.by === "others") parts.push(ne(d.ownerId, me.id));
  else if (f.by && /^\d+$/.test(f.by)) parts.push(eq(d.ownerId, Number(f.by)));
  const from = ymd(f.from), to = ymd(f.to);
  if (from) parts.push(gte(d.createdAt, riyadhStart(from)));
  if (to) parts.push(lt(d.createdAt, riyadhStart(to, 1)));
  parts.push(expiryWhere(f.expiry, today));
  return and(...parts);
}

/** Midnight in Riyadh (UTC+3) of a date, optionally some days later. */
const riyadhStart = (day: string, plusDays = 0) => new Date(Date.parse(`${day}T00:00:00+03:00`) + plusDays * 86400_000);

/** One page of a tab of /approvals, with the filters, and how many match in all. */
export async function searchApprovalDocs(me: SessionUser, tab: ApprovalTab, f: ApprovalFilters, today: string, page: { from: number; size: number } = { from: 0, size: 200 }) {
  const where = filterWhere(me, tab, f, today);
  const mySignedAt = sql<Date | null>`(select max(x.acted_at) from approval_steps x where x.document_id = ${d.id} and x.approver_id = ${me.id} and x.status = 'APPROVED')`;
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        id: d.id,
        title: d.title,
        status: d.status,
        fileName: d.fileName,
        reference: d.reference,
        expiresOn: d.expiresOn,
        expiryClosedAt: d.expiryClosedAt,
        ownerId: d.ownerId,
        ownerName: schema.users.fullName,
        unitName: schema.businessUnits.name,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        sentAt: d.sentAt,
        completedAt: d.completedAt,
        steps: sql<number>`(select count(*)::int from approval_steps x where x.document_id = ${d.id})`,
        approved: sql<number>`(select count(*)::int from approval_steps x where x.document_id = ${d.id} and x.status = 'APPROVED')`,
        mySignedAt,
        currentApprover: sql<string | null>`(select u.full_name from approval_steps x join users u on u.id = x.approver_id where x.document_id = ${d.id} and x.status = 'PENDING' limit 1)`,
      })
      .from(d)
      .innerJoin(schema.users, eq(schema.users.id, d.ownerId))
      .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, d.businessUnitId))
      .where(where)
      .orderBy(...(f.expiry && f.expiry !== "none" && f.expiry !== "closed" ? [asc(d.expiresOn), desc(d.id)] : tab === "signed" ? [desc(mySignedAt), desc(d.id)] : [desc(d.updatedAt), desc(d.id)]))
      .limit(page.size)
      .offset(page.from),
    db.select({ total: sql<number>`count(*)::int` }).from(d).where(where),
  ]);
  return { rows, total };
}
export type ApprovalListRow = Awaited<ReturnType<typeof searchApprovalDocs>>["rows"][number];

/** How many documents fall under each expiry chip, with the tab's other filters applied. */
export async function expiryCounts(me: SessionUser, tab: ApprovalTab, f: ApprovalFilters, today: string) {
  const where = filterWhere(me, tab, { ...f, expiry: "" }, today);
  const n = (cond: SQL | undefined) => sql<number>`count(*) filter (where ${cond ?? sql`true`})::int`;
  const [r] = await db
    .select({
      all: sql<number>`count(*)::int`,
      attention: n(expiryWhere("attention", today)),
      soon: n(expiryWhere("soon", today)),
      expired: n(expiryWhere("expired", today)),
      closed: n(expiryWhere("closed", today)),
      has: n(expiryWhere("has", today)),
      none: n(expiryWhere("none", today)),
    })
    .from(d)
    .where(where);
  return r;
}

/** A tab without filters (the dashboard's "waiting for your approval"). */
export async function listApprovalDocs(me: SessionUser, tab: ApprovalTab) {
  return (await searchApprovalDocs(me, tab, {}, "1970-01-01")).rows;
}

/** My documents that need attention for their expiry, and (Super Admins) how many there are across everyone. */
export async function expiringDocs(me: SessionUser, today: string) {
  const mine = await db
    .select({ id: d.id, title: d.title, expiresOn: d.expiresOn, status: d.status, expiryClosedAt: d.expiryClosedAt })
    .from(d)
    .where(and(eq(d.ownerId, me.id), expiryAttention(today)))
    .orderBy(asc(d.expiresOn))
    .limit(20);
  const all = isSuperAdmin(me) ? ((await db.select({ n: sql<number>`count(*)::int` }).from(d).where(expiryAttention(today)))[0]?.n ?? 0) : 0;
  return { mine, all };
}

/** People who have uploaded documents, for the Super Admin's "Uploaded by" filter. */
export async function uploaderOptions() {
  return db
    .selectDistinct({ id: schema.users.id, name: schema.users.fullName })
    .from(d)
    .innerJoin(schema.users, eq(schema.users.id, d.ownerId))
    .orderBy(asc(schema.users.fullName));
}

/**
 * Who may delete: the owner or a Super Admin, and only while nobody has signed it and it isn't out with approvers.
 * Signed records stay, for everyone. Returns why not, for the page to explain.
 */
export function deleteRule(me: SessionUser, doc: LoadedApprovalDoc): { ok: true } | { ok: false; why: string } {
  if (doc.ownerId !== me.id && !isSuperAdmin(me)) return { ok: false, why: "Only the person who uploaded it or a Super Admin can delete it." };
  if (doc.steps.some((x) => x.status === "APPROVED")) return { ok: false, why: "It has been signed, so it's kept as a record and can't be deleted." };
  if (doc.status === "IN_PROGRESS") return { ok: false, why: "Cancel the approval first." };
  if (doc.status === "APPROVED") return { ok: false, why: "Approved documents are kept as a record." };
  return { ok: true };
}

/** Title, description, reference and expiry: the owner or a Super Admin, at any status. */
export const canEditApprovalDetails = (me: SessionUser, doc: { ownerId: number }) => doc.ownerId === me.id || isSuperAdmin(me);

/** How many documents wait on this person (sidebar badge, dashboard). */
export async function approvalsWaitingCount(userId: number) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(s)
    .innerJoin(d, eq(d.id, s.documentId))
    .where(and(eq(s.approverId, userId), eq(s.status, "PENDING"), eq(d.status, "IN_PROGRESS")));
  return r?.n ?? 0;
}

/**
 * People the owner may pick as approvers: active members of the document's business unit, the owner's direct
 * managers, and Super Admins. Never the owner. The owner's direct managers come first, as the suggestion.
 */
export async function approverCandidates(ownerId: number, businessUnitId: number) {
  const u = schema.users;
  const managers = await db.select({ id: schema.userManagers.managerId }).from(schema.userManagers).where(eq(schema.userManagers.userId, ownerId));
  const managerIds = managers.map((m) => m.id);
  const rows = await db
    .select({ id: u.id, name: u.fullName, email: u.email, designation: u.designation })
    .from(u)
    .where(
      and(
        eq(u.status, "ACTIVE"),
        ne(u.id, ownerId),
        or(
          eq(u.role, "SUPER_ADMIN"),
          exists(db.select({ one: sql`1` }).from(schema.userBusinessUnits).where(and(eq(schema.userBusinessUnits.userId, u.id), eq(schema.userBusinessUnits.businessUnitId, businessUnitId)))),
          managerIds.length ? inArray(u.id, managerIds) : undefined,
        ),
      ),
    )
    .orderBy(asc(u.fullName));
  return { people: rows, managerIds: managerIds.filter((id) => rows.some((r) => r.id === id)) };
}

// ---------- PDF handling ----------

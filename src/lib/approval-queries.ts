// Document approvals: who can see a document, the lists and counts, approver choices. Database queries only,
// so the layout, sidebar badge and dashboard can use them without loading the PDF and seal packages.
import { and, asc, desc, eq, exists, inArray, ne, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { type ApprovalDocStatus } from "./approval-labels";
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

/** waiting: my turn to sign; mine: my drafts and documents in progress; signed: everything I've signed (also while later approvers still have to); done: finished. */
export type ApprovalTab = "waiting" | "mine" | "signed" | "done";

/** The list for one tab of /approvals. */
export async function listApprovalDocs(me: SessionUser, tab: ApprovalTab) {
  const pendingOnMe = exists(db.select({ one: sql`1` }).from(s).where(and(eq(s.documentId, d.id), eq(s.approverId, me.id), eq(s.status, "PENDING"))));
  const signedByMe = exists(db.select({ one: sql`1` }).from(s).where(and(eq(s.documentId, d.id), eq(s.approverId, me.id), eq(s.status, "APPROVED"))));
  const open: ApprovalDocStatus[] = ["DRAFT", "IN_PROGRESS"];
  const where =
    tab === "waiting"
      ? and(eq(d.status, "IN_PROGRESS"), pendingOnMe)
      : tab === "mine"
        ? and(eq(d.ownerId, me.id), inArray(d.status, open))
        : tab === "signed"
          ? signedByMe
          : and(approvalDocVisibleTo(me), inArray(d.status, ["APPROVED", "REJECTED", "CANCELLED"]));
  const mySignedAt = sql<Date | null>`(select max(x.acted_at) from approval_steps x where x.document_id = ${d.id} and x.approver_id = ${me.id} and x.status = 'APPROVED')`;
  return db
    .select({
      id: d.id,
      title: d.title,
      status: d.status,
      fileName: d.fileName,
      ownerName: schema.users.fullName,
      createdAt: d.createdAt,
      sentAt: d.sentAt,
      completedAt: d.completedAt,
      steps: sql<number>`(select count(*)::int from approval_steps x where x.document_id = ${d.id})`,
      approved: sql<number>`(select count(*)::int from approval_steps x where x.document_id = ${d.id} and x.status = 'APPROVED')`,
      mySignedAt,
      currentApprover: sql<string | null>`(select u.full_name from approval_steps x join users u on u.id = x.approver_id where x.document_id = ${d.id} and x.status = 'PENDING' limit 1)`,
    })
    .from(d)
    .innerJoin(schema.users, eq(schema.users.id, d.ownerId))
    .where(where)
    .orderBy(desc(tab === "done" ? d.completedAt : tab === "signed" ? mySignedAt : d.updatedAt))
    .limit(200);
}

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

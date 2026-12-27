// Labels shared by server pages and client components (no database imports here).
/** STORED: just uploaded, no approval asked (it can be sent for approval later). */
export type ApprovalDocStatus = "DRAFT" | "IN_PROGRESS" | "APPROVED" | "REJECTED" | "CANCELLED" | "STORED";
export type ApprovalStepStatus = "WAITING" | "PENDING" | "APPROVED" | "REJECTED";

export const DOC_STATUS_LABEL: Record<ApprovalDocStatus, string> = {
  DRAFT: "Draft",
  IN_PROGRESS: "In progress",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
  STORED: "Uploaded",
};
export const DOC_STATUS_TONE: Record<ApprovalDocStatus, "gray" | "blue" | "green" | "red" | "amber"> = {
  DRAFT: "gray",
  IN_PROGRESS: "blue",
  APPROVED: "green",
  REJECTED: "red",
  CANCELLED: "gray",
  STORED: "gray",
};
export const STEP_STATUS_LABEL: Record<ApprovalStepStatus, string> = {
  WAITING: "Waiting",
  PENDING: "Needs to act",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};

/** Box colours per approver, in order (repeats after six). */
export const APPROVER_COLOURS = ["#2563eb", "#059669", "#d97706", "#7c3aed", "#db2777", "#0891b2"];

/** Largest PDF accepted, and a signature image. */
export const MAX_PDF_BYTES = 25 * 1024 * 1024;
export const MAX_SIGNATURE_BYTES = 512 * 1024;
/** The incoming folder a person's approval PDFs wait in until a draft is saved. */
export const approvalUploadScope = (userId: number) => `approvals/u${userId}`;
export const MAX_APPROVERS = 10;

/** One approver's box, in PDF user-space points (origin at the bottom-left of the page). */
export type BoxSpec = { page: number; x: number; y: number; width: number; height: number };
export type StepSpec = { approverId: number; box: BoxSpec | null };

/** Verify codes: 12 characters without look-alikes (no 0/O, 1/I/L, U), shown in groups of four. */
export const VERIFY_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
export const formatVerifyCode = (code: string) => code.match(/.{1,4}/g)?.join("-") ?? code;
/** What someone typed or scanned, back to the stored form; null if it can't be a code. */
export function normalizeVerifyCode(input: string) {
  const c = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length === 12 && [...c].every((ch) => VERIFY_ALPHABET.includes(ch)) ? c : null;
}

// ---------- expiry ----------
/** "Expiring soon" means within this many days. */
export const EXPIRY_SOON_DAYS = 14;
/** Statuses whose expiry is tracked (drafts, rejected and cancelled documents aren't in force). */
export const EXPIRY_TRACKED: ApprovalDocStatus[] = ["STORED", "IN_PROGRESS", "APPROVED"];

export type ExpiryState = { kind: "none" } | { kind: "ok"; days: number } | { kind: "soon"; days: number } | { kind: "expired"; days: number } | { kind: "closed" };

/** Days from today (yyyy-mm-dd, Riyadh) to the expiry date; negative once passed. */
export const daysUntil = (expiresOn: string, today: string) => Math.round((Date.parse(`${expiresOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400_000);

export function expiryState(doc: { status: ApprovalDocStatus; expiresOn: string | null; expiryClosedAt: Date | string | null }, today: string): ExpiryState {
  if (!doc.expiresOn) return { kind: "none" };
  if (doc.expiryClosedAt) return { kind: "closed" };
  const days = daysUntil(doc.expiresOn, today);
  if (!EXPIRY_TRACKED.includes(doc.status)) return { kind: "ok", days };
  return days < 0 ? { kind: "expired", days } : days <= EXPIRY_SOON_DAYS ? { kind: "soon", days } : { kind: "ok", days };
}

/** Badge text and tone for an expiry, or null when there's nothing to flag. */
export function expiryBadge(state: ExpiryState): { label: string; tone: "red" | "amber" | "gray" } | null {
  if (state.kind === "expired") return { label: `Expired ${-state.days === 1 ? "yesterday" : `${-state.days} days ago`}`, tone: "red" };
  if (state.kind === "soon") return { label: state.days === 0 ? "Expires today" : `Expires in ${state.days} day${state.days === 1 ? "" : "s"}`, tone: "amber" };
  if (state.kind === "closed") return { label: "Expired – closed", tone: "gray" };
  return null;
}

/** The list's expiry filter. */
export const EXPIRY_FILTERS = [
  ["", "Any"],
  ["attention", "Expiring soon or expired"],
  ["soon", `Expiring soon (${EXPIRY_SOON_DAYS} days)`],
  ["expired", "Expired"],
  ["closed", "Expired – closed"],
  ["has", "Has an expiry date"],
  ["none", "No expiry date"],
] as const;
export type ExpiryFilter = (typeof EXPIRY_FILTERS)[number][0];

// Labels shared by server pages and client components (no database imports here).
export type ApprovalDocStatus = "DRAFT" | "IN_PROGRESS" | "APPROVED" | "REJECTED" | "CANCELLED";
export type ApprovalStepStatus = "WAITING" | "PENDING" | "APPROVED" | "REJECTED";

export const DOC_STATUS_LABEL: Record<ApprovalDocStatus, string> = {
  DRAFT: "Draft",
  IN_PROGRESS: "In progress",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  CANCELLED: "Cancelled",
};
export const DOC_STATUS_TONE: Record<ApprovalDocStatus, "gray" | "blue" | "green" | "red" | "amber"> = {
  DRAFT: "gray",
  IN_PROGRESS: "blue",
  APPROVED: "green",
  REJECTED: "red",
  CANCELLED: "gray",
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

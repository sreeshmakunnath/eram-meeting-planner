// Contract labels and small calculations, shared by pages, forms and the browser uploader: no server imports here.

/** Today in Riyadh (UTC+3), yyyy-mm-dd. */
const todayRiyadh = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);

export const CONTRACT_STATUSES = ["AWARDED", "MOBILISING", "ACTIVE", "SUSPENDED", "COMPLETED", "TERMINATED"] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];
export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = {
  AWARDED: "Awarded",
  MOBILISING: "Mobilising",
  ACTIVE: "Active",
  SUSPENDED: "Suspended",
  COMPLETED: "Completed",
  TERMINATED: "Terminated",
};
export const CONTRACT_STATUS_HINT: Record<ContractStatus, string> = {
  AWARDED: "Award received, work not started",
  MOBILISING: "Started, not yet at planned headcount",
  ACTIVE: "Running",
  SUSPENDED: "Temporarily stopped by the client",
  COMPLETED: "Ended normally",
  TERMINATED: "Ended early",
};
type Tone = "gray" | "blue" | "navy" | "amber" | "green" | "red";
const STATUS_TONE: Record<ContractStatus, Tone> = { AWARDED: "blue", MOBILISING: "amber", ACTIVE: "green", SUSPENDED: "amber", COMPLETED: "navy", TERMINATED: "red" };
export const isOpenContract = (s: ContractStatus) => s !== "COMPLETED" && s !== "TERMINATED";

/** Still open after its end date: shown as Expired until someone records how it ended. */
export const isExpired = (c: { status: ContractStatus; endDate: string | null }, today = todayRiyadh()) => isOpenContract(c.status) && !!c.endDate && c.endDate < today;

/** The badge to show: the status, or Expired when the end date has passed without completion. */
export function contractBadge(c: { status: ContractStatus; endDate: string | null }, today?: string): { label: string; tone: Tone } {
  return isExpired(c, today) ? { label: "Expired", tone: "red" } : { label: CONTRACT_STATUS_LABEL[c.status], tone: STATUS_TONE[c.status] };
}

export const PRICE_STRUCTURES = ["RATE_PER_HEAD", "LUMP_SUM", "UNIT_RATES", "COST_PLUS"] as const;
export type PriceStructure = (typeof PRICE_STRUCTURES)[number];
export const PRICE_STRUCTURE_LABEL: Record<PriceStructure, string> = {
  RATE_PER_HEAD: "Rate per head per month",
  LUMP_SUM: "Lump sum",
  UNIT_RATES: "Unit rates",
  COST_PLUS: "Cost plus",
};

export const CONTRACT_DOC_KINDS = ["CONTRACT", "AWARD_LETTER", "PO", "AMENDMENT", "OTHER"] as const;
export type ContractDocKind = (typeof CONTRACT_DOC_KINDS)[number];
export const CONTRACT_DOC_KIND_LABEL: Record<ContractDocKind, string> = {
  CONTRACT: "Contract",
  AWARD_LETTER: "Award letter",
  PO: "Purchase order",
  AMENDMENT: "Amendment",
  OTHER: "Other",
};

/** Files that can be attached to a contract. */
export const CONTRACT_FILE_TYPES = {
  pdf: { mime: "application/pdf", label: "PDF" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Word" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", label: "Excel" },
  jpg: { mime: "image/jpeg", label: "JPG" },
  png: { mime: "image/png", label: "PNG" },
} as const;
export type ContractFileExt = keyof typeof CONTRACT_FILE_TYPES;
export const CONTRACT_FILE_EXTS = Object.keys(CONTRACT_FILE_TYPES) as ContractFileExt[];
export const MAX_CONTRACT_FILE_BYTES = 25 * 1024 * 1024;
/** The incoming folder a contract's uploads wait in until they're attached (see src/lib/storage-paths.ts for where they end up). */
export const contractUploadScope = (contractId: number) => `contracts/c${contractId}`;

/** The extension a picked file should be stored under, from its name or type; null when not allowed. */
export function contractFileExt(name: string, type = ""): ContractFileExt | null {
  const n = name.toLowerCase();
  if (type === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  if (n.endsWith(".docx")) return "docx";
  if (n.endsWith(".xlsx")) return "xlsx";
  if (type === "image/png" || n.endsWith(".png")) return "png";
  if (type === "image/jpeg" || /\.jpe?g$/.test(n)) return "jpg";
  return null;
}

/** Whole months from one date to another (negative when the end is past). */
export function monthsBetween(from: string, to: string) {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0);
}

/** start + months − 1 day: the last day of a contract that runs that many months. */
export function endAfterMonths(start: string, months: number) {
  const [y, m, d] = start.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

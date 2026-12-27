// Labels and file rules for Targets & revenue that the browser needs too (nothing here touches the database).

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;

export const UNIT_DOC_KIND_LABEL = { REVENUE_SHEET: "Revenue sheet", MONTHLY_REPORT: "Monthly report", OTHER: "Other" } as const;
export type UnitDocKind = keyof typeof UNIT_DOC_KIND_LABEL;
export const UNIT_DOC_KINDS = Object.keys(UNIT_DOC_KIND_LABEL) as UnitDocKind[];

/** Files a unit can upload: PDF, Word, Excel (including old .xls), JPG and PNG, up to 25 MB. */
export const UNIT_DOC_TYPES = {
  pdf: { mime: "application/pdf", label: "PDF" },
  docx: { mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", label: "Word" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", label: "Excel" },
  xls: { mime: "application/vnd.ms-excel", label: "Excel" },
  jpg: { mime: "image/jpeg", label: "JPG" },
  png: { mime: "image/png", label: "PNG" },
} as const;
export type UnitDocExt = keyof typeof UNIT_DOC_TYPES;
export const UNIT_DOC_EXTS = Object.keys(UNIT_DOC_TYPES) as UnitDocExt[];
export const MAX_UNIT_DOC_BYTES = 25 * 1024 * 1024;

/** The extension a picked file is stored under, from its name or type; null when not allowed. */
export function unitDocExt(name: string, type = ""): UnitDocExt | null {
  const n = name.toLowerCase();
  if (type === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  if (n.endsWith(".docx")) return "docx";
  if (n.endsWith(".xlsx")) return "xlsx";
  if (n.endsWith(".xls")) return "xls";
  if (type === "image/png" || n.endsWith(".png")) return "png";
  if (type === "image/jpeg" || /\.jpe?g$/.test(n)) return "jpg";
  return null;
}

/** The incoming folder a unit's uploads wait in until they're attached. */
export const unitUploadScope = (buId: number) => `units/u${buId}`;

/** Calendar quarters: Q1 is January–March. */
export const QUARTERS = [
  { q: 1, label: "Q1", months: "Jan–Mar" },
  { q: 2, label: "Q2", months: "Apr–Jun" },
  { q: 3, label: "Q3", months: "Jul–Sep" },
  { q: 4, label: "Q4", months: "Oct–Dec" },
] as const;

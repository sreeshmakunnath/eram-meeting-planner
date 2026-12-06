// Labels, tones and fixed lists for vendor applications. No database imports: client components use it too.

export type VendorAppStatus = "DRAFT" | "SUBMITTED" | "UNDER_REVIEW" | "INFO_REQUESTED" | "APPROVED" | "REJECTED";
export type Tone = "green" | "gray" | "blue" | "amber" | "red" | "navy";

export const VA_STATUS_LABEL: Record<VendorAppStatus, string> = {
  DRAFT: "Draft",
  SUBMITTED: "New",
  UNDER_REVIEW: "Under review",
  INFO_REQUESTED: "Info requested",
  APPROVED: "Approved",
  REJECTED: "Rejected",
};
export const VA_STATUS_TONE: Record<VendorAppStatus, Tone> = {
  DRAFT: "gray",
  SUBMITTED: "blue",
  UNDER_REVIEW: "navy",
  INFO_REQUESTED: "amber",
  APPROVED: "green",
  REJECTED: "red",
};
/** Statuses still waiting for someone at ERAM or the vendor. */
export const VA_OPEN: VendorAppStatus[] = ["SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED"];

/** The wizard's steps; the first five are also the sections reviewers check. */
export const VA_STEPS = [
  { n: 1, section: "company", label: "Company" },
  { n: 2, section: "contacts", label: "Contacts" },
  { n: 3, section: "categories", label: "Categories and coverage" },
  { n: 4, section: "tax_bank", label: "Tax and bank" },
  { n: 5, section: "documents", label: "Documents" },
  { n: 6, section: "review", label: "Review and submit" },
] as const;
export type VaSection = "company" | "contacts" | "categories" | "tax_bank" | "documents";
export const VA_SECTIONS: { key: VaSection; label: string }[] = VA_STEPS.filter((s) => s.section !== "review").map((s) => ({ key: s.section as VaSection, label: s.label }));
export const sectionLabel = (k: string) => VA_SECTIONS.find((s) => s.key === k)?.label ?? k;

export const CHECK_LABEL = { PASS: "Pass", FAIL: "Fail", NEEDS_INFO: "Needs info" } as const;
export const CHECK_TONE: Record<keyof typeof CHECK_LABEL, Tone> = { PASS: "green", FAIL: "red", NEEDS_INFO: "amber" };

export const DOC_REVIEW_LABEL = { PENDING: "Not reviewed", OK: "OK", NEEDS_REPLACEMENT: "Needs replacement", REJECTED: "Rejected" } as const;
export const DOC_REVIEW_TONE: Record<keyof typeof DOC_REVIEW_LABEL, Tone> = { PENDING: "gray", OK: "green", NEEDS_REPLACEMENT: "amber", REJECTED: "red" };

export const REQUIREMENT_LABEL = { REQUIRED: "Required", OPTIONAL: "Optional", IF_TAX_REGISTERED: "Required if tax registered" } as const;

export const RECOMMENDATION_LABEL: Record<string, string> = { APPROVE: "Approve", REJECT: "Reject", REQUEST_INFO: "Request more information" };

export const LEGAL_FORMS = [
  { value: "LIMITED", label: "Limited company" },
  { value: "CORPORATION", label: "Corporation / public company" },
  { value: "PARTNERSHIP", label: "Partnership" },
  { value: "SOLE_PROPRIETOR", label: "Sole proprietorship" },
  { value: "FOREIGN_BRANCH", label: "Branch of a foreign company" },
  { value: "OTHER", label: "Other" },
];
export const legalFormLabel = (v: string | null | undefined) => LEGAL_FORMS.find((f) => f.value === v)?.label ?? "—";

export const EMPLOYEE_BANDS = ["1-10", "11-50", "51-200", "201-500", "501-1000", "1000+"];
export const CERTIFICATIONS = ["ISO 9001", "ISO 14001", "ISO 45001"];

/** Uploads: types (checked by content, not only the name) and size. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const UPLOAD_TYPES: Record<string, { mime: string; label: string }> = {
  pdf: { mime: "application/pdf", label: "PDF" },
  jpg: { mime: "image/jpeg", label: "JPG" },
  png: { mime: "image/png", label: "PNG" },
};
export const UPLOAD_ACCEPT = "application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png";
export const MAX_DOCS_PER_APPLICATION = 40;

/** Shown to the vendor at submission; the version is stored with their acceptance. */
export const DECLARATIONS_VERSION = "2026-12-v1";
export const DECLARATIONS = [
  { key: "accuracy", text: "The information and documents in this application are accurate and complete, and I am authorized to submit it on behalf of the company." },
  { key: "conduct", text: "The company will follow ERAM's Supplier Code of Conduct and anti-bribery policy." },
  { key: "conflict", text: "To my knowledge, no ERAM employee or their family has an interest in the company, or any such interest has been disclosed in this application." },
];

/** Days a vendor's link stays valid without activity. */
export const DRAFT_DAYS = 30;

// How each audit entry of a vendor application reads in its activity list.
const s = (v: unknown) => (v == null ? "" : String(v));

export function describeEvent(action: string, d: Record<string, unknown>): { text: string; note?: string } {
  switch (action) {
    case "VENDOR_APP_STARTED":
      return { text: "started the application" };
    case "VENDOR_APP_SUBMITTED":
      return { text: `submitted the application (${s(d.reference)})` };
    case "VENDOR_APP_ASSIGNED":
      return { text: `assigned it to ${s(d.to)}` };
    case "VENDOR_APP_REASSIGNED":
      return { text: `reassigned it to ${s(d.to)}` };
    case "VENDOR_APP_CHECKED":
      return { text: `checked ${s(d.section)}: ${s(d.result)}`, note: s(d.note) || undefined };
    case "VENDOR_APP_DOC_REVIEWED":
      return { text: `marked ${s(d.document)} (${s(d.file)}) as ${s(d.result)}`, note: s(d.note) || undefined };
    case "VENDOR_APP_RECOMMENDED":
      return { text: `recommended: ${d.recommendation === "APPROVE" ? "approve" : d.recommendation === "REJECT" ? "reject" : "request more information"}`, note: s(d.note) || undefined };
    case "VENDOR_APP_INFO_REQUESTED":
      return { text: `asked the vendor for more information${Array.isArray(d.items) && d.items.length ? `: ${d.items.join(", ")}` : ""}`, note: s(d.message) || undefined };
    case "VENDOR_APP_RESUBMITTED":
      return { text: "sent the requested information" };
    case "VENDOR_APP_DOC_ADDED":
      return { text: `added ${s(d.document)}` };
    case "VENDOR_APP_DOC_REMOVED":
      return { text: `removed ${s(d.document)}` };
    case "VENDOR_APP_APPROVED": {
      const o = d.override as { documents?: string[]; reason?: string } | undefined;
      return {
        text: `approved the application: vendor code ${s(d.vendorCode)}`,
        note: [s(d.note), o ? `Approved without these documents marked OK (${(o.documents ?? []).join(", ")}): ${s(o.reason)}` : ""].filter(Boolean).join("\n") || undefined,
      };
    }
    case "VENDOR_APP_REJECTED":
      return { text: "rejected the application", note: s(d.reason) || undefined };
    case "VENDOR_APP_BANK_VIEWED":
      return { text: "viewed the full bank account number" };
    default:
      return { text: action.toLowerCase().replace(/_/g, " ") };
  }
}

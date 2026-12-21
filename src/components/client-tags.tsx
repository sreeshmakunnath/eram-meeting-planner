import { VENDOR_REG_LABEL, type VendorRegStatus } from "@/lib/vendor-reg";

/**
 * Small tags beside a client's name: vendor registration completed, or started and under way (status in the tag,
 * registration status in words on hover), and (Super Admins) competing units.
 */
export function ClientTags({
  vendorCode,
  vendorReg,
  otherUnits,
}: {
  vendorCode: string | null | undefined;
  vendorReg?: { status: VendorRegStatus; detail: string | null } | null;
  otherUnits?: string | null;
}) {
  const started = vendorCode == null && vendorReg ? vendorReg : null; // completed wins
  if (vendorCode == null && !started && !otherUnits) return null;
  return (
    <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
      {vendorCode != null && (
        <span className="rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-medium text-green-800 ring-1 ring-green-200" title={vendorCode ? `Vendor code ${vendorCode}` : "Vendor registration completed"}>
          Vendor registered{vendorCode ? ` · ${vendorCode}` : ""}
        </span>
      )}
      {started && (
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${started.status === "ON_HOLD" ? "bg-amber-50 text-amber-900 ring-amber-200" : "bg-blue-50 text-blue-800 ring-blue-200"}`}
          title={`Vendor registration started: ${VENDOR_REG_LABEL[started.status]}${started.detail ? ` — ${started.detail}` : ""}`}
        >
          Vendor reg · {VENDOR_REG_LABEL[started.status]}
        </span>
      )}
      {otherUnits && (
        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900 ring-1 ring-amber-200" title="The same company is a client of other business units: they compete for it. Only Super Admins see this.">
          Also in {otherUnits}
        </span>
      )}
    </span>
  );
}

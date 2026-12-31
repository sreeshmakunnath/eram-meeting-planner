import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { buildWorkbook, xlDate, xlsxResponse } from "@/lib/excel";
import { riyadhParts } from "@/lib/meetings";
import { VENDOR_REG_LABEL } from "@/lib/vendor-reg";
import { vendorRegReport, type VendorRegSearch } from "@/lib/vendor-reg-report";

const tsDate = (d: Date | null) => (d ? xlDate(riyadhParts(d).date) : null);

/**
 * The client vendor registrations report as Excel, with the page's scope and filters and the fields the PDF
 * has no room for. Portal user names and passwords are never exported.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const me = session.user;
  const sp = Object.fromEntries(new URL(req.url).searchParams) as VendorRegSearch;
  const { shown, today, overdue } = await vendorRegReport(me, sp);
  const buf = await buildWorkbook({
    sheet: "Vendor Registrations",
    title: "ERAM HOLDINGS | CLIENT VENDOR REGISTRATIONS",
    subtitle: `Exported ${today} by ${me.name} · ${shown.length} registration${shown.length === 1 ? "" : "s"}`,
    columns: [
      { header: "Client", width: 28 },
      { header: "Client Code", width: 12 },
      { header: "Business Unit", width: 18 },
      { header: "Industry / Sector", width: 18 },
      { header: "Country", width: 14 },
      { header: "City", width: 14 },
      { header: "Account Owner", width: 20 },
      { header: "Registration", width: 24 },
      { header: "Status", width: 14 },
      { header: "Registration Status", width: 36 },
      { header: "Vendor Code", width: 16 },
      { header: "Assigned To", width: 20 },
      { header: "Due Date", width: 12 },
      { header: "Overdue", width: 9 },
      { header: "Completed On", width: 12 },
      { header: "Portal Link", width: 30 },
      { header: "Documents", width: 10 },
      { header: "Notes", width: 36 },
      { header: "Created By", width: 18 },
      { header: "Created", width: 12 },
      { header: "Last Updated", width: 12 },
    ],
    rows: shown.map((r) => [
      r.client,
      r.clientCode,
      r.unit,
      r.industry,
      r.clientCountry,
      r.clientCity,
      r.accountOwner,
      r.title,
      VENDOR_REG_LABEL[r.status],
      r.registrationStatus,
      r.vendorCode,
      r.assignee ?? "Unassigned",
      xlDate(r.dueDate),
      overdue(r) ? "Yes" : null,
      tsDate(r.completedAt),
      r.portalUrl,
      r.documents,
      r.notes,
      r.createdBy,
      tsDate(r.createdAt),
      tsDate(r.updatedAt),
    ]),
  });
  return xlsxResponse(buf, `ERAM_Vendor_Registrations_${today}.xlsx`);
}

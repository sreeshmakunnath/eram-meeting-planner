import { getServerSession } from "next-auth";
import { authOptions, type SessionUser } from "@/lib/auth";
import { countryName } from "@/lib/countries";
import { buildWorkbook, xlsxResponse } from "@/lib/excel";
import { RECOMMENDATION_LABEL, VA_STATUS_LABEL } from "@/lib/vendor-app-labels";
import { VA_TABS, listVendorApps, type VaFilters } from "@/lib/vendor-app-queries";

export const dynamic = "force-dynamic";

/** Excel export of the vendor application list with the page's filters (the report tab exports every status). */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const me = session.user as SessionUser;
  const sp = Object.fromEntries(new URL(req.url).searchParams) as VaFilters;
  const tab = VA_TABS.some((t) => t.key === sp.tab) ? sp.tab : "all";
  const rows = await listVendorApps(me, { ...sp, tab }, 10000);
  const label = VA_TABS.find((t) => t.key === tab)?.label ?? "All";
  const buf = await buildWorkbook({
    sheet: "Vendor applications",
    title: `Vendor applications: ${label}`,
    subtitle: `Exported ${new Date().toISOString().slice(0, 10)} · ${rows.length} application(s)`,
    columns: [
      { header: "Reference", width: 16 },
      { header: "Company", width: 36 },
      { header: "Country", width: 18 },
      { header: "Business unit", width: 22 },
      { header: "Categories", width: 36 },
      { header: "Status", width: 15 },
      { header: "Assigned to", width: 22 },
      { header: "Recommendation", width: 20 },
      { header: "Registration no.", width: 18 },
      { header: "Email", width: 28 },
      { header: "Submitted", width: 14 },
      { header: "Decided", width: 14 },
      { header: "Days in status", width: 12 },
    ],
    rows: rows.map((r) => [
      r.reference,
      r.legalName,
      countryName(r.country),
      r.unit,
      r.categories,
      VA_STATUS_LABEL[r.status],
      r.assignee,
      r.recommendation ? RECOMMENDATION_LABEL[r.recommendation] : null,
      r.registrationNumber,
      r.email,
      r.submittedAt,
      r.decidedAt,
      Math.floor((Date.now() - new Date(r.statusChangedAt).getTime()) / 86400_000),
    ]),
  });
  return xlsxResponse(buf, `vendor-applications-${tab}.xlsx`);
}

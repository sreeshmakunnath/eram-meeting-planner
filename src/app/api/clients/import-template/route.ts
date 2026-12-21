import { asc, eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { authOptions } from "@/lib/auth";
import { CLIENT_IMPORT_COLUMNS, type ClientField } from "@/lib/client-import-columns";
import { buildImportTemplate, type TemplateColumn, xlsxResponse } from "@/lib/excel";
import { BD_STAGE_LABELS, BD_STAGES, INDUSTRIES } from "@/lib/queries";
import { COUNTRY_NAMES } from "@/lib/countries";

/** Empty client import sheet with dropdowns for the fixed lists. Admins only. */
export async function GET() {
  const session = await getServerSession(authOptions);
  if ((session as { inactive?: boolean } | null)?.inactive || (session?.user?.role !== "ADMIN" && session?.user?.role !== "SUPER_ADMIN")) return new Response("Admins only", { status: 403 });

  const [bus, users] = await Promise.all([
    db.select({ name: schema.businessUnits.name }).from(schema.businessUnits).where(eq(schema.businessUnits.active, true)).orderBy(asc(schema.businessUnits.name)),
    db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.status, "ACTIVE")).orderBy(asc(schema.users.email)),
  ]);
  const lists: Partial<Record<ClientField, TemplateColumn["list"]>> = {
    type: { title: "Type", values: ["Client", "Prospect", "Partner", "Vendor"], strict: true },
    bdStage: { title: "BD stage", values: BD_STAGES.map((s) => BD_STAGE_LABELS[s]), strict: true },
    status: { title: "Status", values: ["Active", "Inactive", "Pending review"], strict: true },
    businessUnits: { title: "Business unit", values: bus.map((b) => b.name), strict: true },
    owner: { title: "Account owner", values: users.map((u) => u.email), strict: false }, // a name or username works too
    industry: { title: "Industry", values: [...INDUSTRIES], strict: false },
    country: { title: "Country", values: COUNTRY_NAMES, strict: false }, // KSA, Dubai, United States… are matched too
  };

  const buf = await buildImportTemplate({
    sheet: "Clients",
    columns: CLIENT_IMPORT_COLUMNS.map((c) => ({ header: c.header, width: c.width, help: c.help, required: c.header.endsWith("*"), list: lists[c.key] })),
    howTo: [
      "How to fill the client import sheet",
      "",
      "• One row per contact. For a client with three contacts, use three rows and repeat the client name; client details can stay empty on the extra rows.",
      "• Client and Country are required for new clients (dark blue headers). Everything else is optional.",
      "• Clients already in the planner (same name, any capitals) are updated: filled-in cells overwrite, empty cells leave the current value. New contacts are added, never removed; an existing client stays in its business unit.",
      '• Names that look like an existing client ("Sabbic" vs "SABIC", "L & T" vs "Larsen & Toubro (L&T)") are held back as possible duplicates. Fix the name, or tick "Import near-matches as new clients".',
      "• Business unit: the one unit the client belongs to, picked from the list. It is used for new clients.",
      "• Short code: optional, typed by you (e.g. L&T, NMDC). The client code (e.g. CL-ENG-0007) is created automatically: don't add a column for it.",
      "• Industry: pick from the list. Detailed descriptions such as Operator (IOC) or Refining (base oils) are matched to their industry; anything else is saved as written, with a warning.",
      "• BD stage: Not started, Phase 1 to Phase 4, or Lost / On hold. Territory: free text; use the same spelling for the same territory.",
      "• Account owner: a user's email (dropdown), username or full name. They must be a member of the client's business unit.",
      "• Hover over a header for a hint. The Lists sheet shows the allowed values.",
      "• In the planner, use Check file first: it reports every problem without saving anything.",
    ],
  });
  return xlsxResponse(buf, "eram-clients-import-template.xlsx");
}

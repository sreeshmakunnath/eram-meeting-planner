import { asc, eq, inArray } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { authOptions, type SessionUser } from "@/lib/auth";
import { CONTACT_IMPORT_COLUMNS, type ContactField } from "@/lib/contact-import-columns";
import { buildImportTemplate, type TemplateColumn, xlsxResponse } from "@/lib/excel";

/** Empty client contacts import sheet with dropdowns. Admins only; the client list is their units' clients. */
export async function GET() {
  const session = await getServerSession(authOptions);
  const me = session?.user as SessionUser | undefined;
  if ((session as { inactive?: boolean } | null)?.inactive || (me?.role !== "ADMIN" && me?.role !== "SUPER_ADMIN")) return new Response("Admins only", { status: 403 });

  const c = schema.clients;
  const mine = me.role === "SUPER_ADMIN" ? undefined : me.buIds?.length ? inArray(c.businessUnitId, me.buIds) : eq(c.id, -1);
  const [clients, users, units] = await Promise.all([
    db.select({ code: c.clientCode, name: c.name }).from(c).where(mine).orderBy(asc(c.name)),
    db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.status, "ACTIVE")).orderBy(asc(schema.users.email)),
    db
      .select({ name: schema.businessUnits.name })
      .from(schema.businessUnits)
      .where(me.role === "SUPER_ADMIN" ? undefined : me.buIds?.length ? inArray(schema.businessUnits.id, me.buIds) : eq(schema.businessUnits.id, -1))
      .orderBy(asc(schema.businessUnits.name)),
  ]);
  const lists: Partial<Record<ContactField, TemplateColumn["list"]>> = {
    client: { title: "Clients (code)", values: clients.map((x) => x.code ?? x.name), strict: false }, // an exact name works too
    businessUnit: { title: "Business unit", values: units.map((u) => u.name), strict: false },
    primary: { title: "Primary", values: ["Yes", "No"], strict: true },
    owner: { title: "Owner", values: users.map((u) => u.email), strict: false }, // a name or username works too
    shared: { title: "Shared", values: ["Yes", "No"], strict: true },
  };

  const buf = await buildImportTemplate({
    sheet: "Client contacts",
    columns: CONTACT_IMPORT_COLUMNS.map((col) => ({ header: col.header, width: col.width, help: col.help, required: col.header.endsWith("*"), list: lists[col.key] })),
    howTo: [
      "How to fill the client contacts import sheet",
      "",
      "• One row per contact. Client and Name are required. Client: its client code (dropdown) or exact name; the client must already be in the planner (import clients first).",
      "• Only clients in your business units can be used (any client for a Super Admin).",
      "• A contact with the same email at the client (or the same name, when neither has an email) is updated: filled-in cells overwrite, empty cells keep the current value.",
      "• Owner: the user the contact belongs to (email, username or full name). They must be able to open the client. Empty = you.",
      "• Shared: Yes = everyone who can see the client sees it. Empty or No = private: only its owner and Super Admins see it.",
      "• Primary: Yes makes it the client's primary contact. A client without a primary contact gets its first new contact as primary.",
      "• Placeholders such as N/A or None are treated as empty.",
      "• In the planner, use Check file first: it reports every problem without saving anything.",
    ],
  });
  return xlsxResponse(buf, "eram-client-contacts-import-template.xlsx");
}

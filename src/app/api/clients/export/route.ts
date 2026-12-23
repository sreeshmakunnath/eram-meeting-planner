import { and, asc, eq } from "drizzle-orm";
import { getServerSession } from "next-auth";
import { db, schema } from "@/db";
import { clientVisibleTo } from "@/lib/access";
import { authOptions } from "@/lib/auth";
import { BD_STAGE_LABELS } from "@/lib/queries";

const cell = (v: unknown) => {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // Excel would treat it as a formula

  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV export of the client master (opens in Excel). */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const status = new URL(req.url).searchParams.get("status") ?? "ACTIVE";
  const { clients, users } = schema;
  const rows = await db
    .select({
      clientCode: clients.clientCode,
      name: clients.name,
      unit: schema.businessUnits.name,
      shortCode: clients.shortCode,
      type: clients.type,
      industry: clients.industry,
      country: clients.country,
      city: clients.city,
      website: clients.website,
      bdStage: clients.bdStage,
      territory: clients.territory,
      targetBatch: clients.targetBatch,
      status: clients.status,
      owner: users.fullName,
    })
    .from(clients)
    .innerJoin(schema.businessUnits, eq(clients.businessUnitId, schema.businessUnits.id))
    .leftJoin(users, eq(clients.accountOwnerId, users.id))
    .where(and(clientVisibleTo(session.user), status === "ALL" ? undefined : eq(clients.status, status as "ACTIVE" | "INACTIVE" | "PENDING_REVIEW")))
    .orderBy(asc(clients.name));
  const header = ["Client code", "Client", "Business unit", "Short code", "Type", "Industry", "Country", "City", "Website", "BD stage", "Target batch", "Territory", "Status", "Account owner"];
  const lines = rows.map((r) =>
    [r.clientCode, r.name, r.unit, r.shortCode, r.type, r.industry, r.country, r.city, r.website, r.bdStage ? BD_STAGE_LABELS[r.bdStage] : "", r.targetBatch, r.territory, r.status, r.owner]
      .map(cell)
      .join(","),
  );
  // BOM so Excel opens Arabic / accented names correctly.
  return new Response("﻿" + [header.join(","), ...lines].join("\r\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="eram-clients.csv"' },
  });
}

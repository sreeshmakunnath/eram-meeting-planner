// What a vendor is asked for, from the configuration tables: categories per business unit, documents by
// business unit / country / category, and country format checks.
import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { db, schema } from "@/db";

export type ResolvedDoc = {
  requirementId: number;
  docTypeCode: string;
  label: string;
  requirement: "REQUIRED" | "OPTIONAL" | "IF_TAX_REGISTERED";
  /** Required for this vendor (REQUIRED, or IF_TAX_REGISTERED and they are tax registered). */
  required: boolean;
  hasExpiry: boolean;
  multiple: boolean;
  helpText: string | null;
  sortOrder: number;
};

/** How specific a rule is: a category rule beats a country rule, which beats a business-unit rule, which beats a global one. */
const score = (r: { categoryId: number | null; country: string | null; businessUnitId: number | null }) =>
  (r.categoryId ? 4 : 0) + (r.country ? 2 : 0) + (r.businessUnitId ? 1 : 0);

export async function resolveDocs(buId: number, country: string, categoryIds: number[], taxRegistered: boolean | null): Promise<ResolvedDoc[]> {
  const r = schema.vendorDocRequirements;
  const rows = await db
    .select()
    .from(r)
    .where(
      and(
        or(isNull(r.businessUnitId), eq(r.businessUnitId, buId)),
        or(isNull(r.country), eq(r.country, country)),
        categoryIds.length ? or(isNull(r.categoryId), inArray(r.categoryId, categoryIds)) : isNull(r.categoryId),
      ),
    );
  const best = new Map<string, (typeof rows)[number]>();
  for (const row of rows) {
    const cur = best.get(row.docTypeCode);
    // Equal scores (two category rules): a required one wins, so nothing required is dropped.
    if (!cur || score(row) > score(cur) || (score(row) === score(cur) && row.requirement === "REQUIRED")) best.set(row.docTypeCode, row);
  }
  return [...best.values()]
    .filter((row) => row.active)
    .map((row) => ({
      requirementId: row.id,
      docTypeCode: row.docTypeCode,
      label: row.label,
      requirement: row.requirement,
      required: row.requirement === "REQUIRED" || (row.requirement === "IF_TAX_REGISTERED" && !!taxRegistered),
      hasExpiry: row.hasExpiry,
      multiple: row.multiple,
      helpText: row.helpText,
      sortOrder: row.sortOrder,
    }))
    .sort((x, y) => x.sortOrder - y.sortOrder || x.label.localeCompare(y.label));
}

export async function unitCategories(buId: number, activeOnly = true) {
  const c = schema.vendorCategories;
  return db
    .select({ id: c.id, name: c.name, active: c.active, sortOrder: c.sortOrder })
    .from(c)
    .where(activeOnly ? and(eq(c.businessUnitId, buId), eq(c.active, true)) : eq(c.businessUnitId, buId))
    .orderBy(asc(c.sortOrder), asc(c.name));
}

export async function countryValidators(country: string) {
  const v = schema.vendorFieldValidators;
  return db.select().from(v).where(and(eq(v.country, country), eq(v.active, true)));
}

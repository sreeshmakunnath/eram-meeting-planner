// Duplicate detection for vendor applications. One place for the rules, used by the review page (warnings),
// approval (block), the vendor's review step (gentle notice) and the applications list (marker).
//
// "Same company" = same country and the same registration number or tax ID (compared without spaces, dashes
// or case). A shared bank account fingerprint with a *different* company is a fraud signal. Similar names
// (same country) catch the cases where the numbers differ or are missing.
import { and, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import { db, schema } from "@/db";
import { isSimilar } from "./similar";
import type { VendorAppStatus } from "./vendor-app-labels";
import { normId } from "./vendor-app-validate";

const a = schema.vendorApplications;
type AppRow = typeof schema.vendorApplications.$inferSelect;

export type DuplicateMatch = {
  id: number;
  reference: string | null;
  legalName: string;
  status: VendorAppStatus;
  unit: string;
  sameUnit: boolean;
  vendorCode: string | null;
  vendorActive: boolean;
  /** registration: same registration number or tax ID; bank: same bank account, different company; name: similar name. */
  kind: "registration" | "bank" | "name";
};

const sameCompanyCond = (app: Pick<AppRow, "country" | "registrationNumberNorm" | "taxIdNorm">): SQL | undefined => {
  const conds = [
    app.registrationNumberNorm ? eq(a.registrationNumberNorm, app.registrationNumberNorm) : undefined,
    app.taxIdNorm ? eq(a.taxIdNorm, app.taxIdNorm) : undefined,
  ].filter((c): c is SQL => !!c);
  return conds.length ? and(eq(a.country, app.country), or(...conds)) : undefined;
};

// Legal-form words that say nothing about which company it is ("Acme Ltd" = "ACME Limited" = "Acme L.L.C.").
const LEGAL_WORDS = new Set(
  "ltd limited llc wll inc incorporated co company corp corporation plc pvt private pty gmbh ag sa sarl sas srl spa bv nv oy ab as kk jsc ojsc pjsc psc lda est establishment fze fzco fzc spc the".split(" "),
);
/** The distinctive part of a company name, for the similar-name check. */
export const coreName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\./g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !LEGAL_WORDS.has(w))
    .join(" ") || name;

/** Similar names: the same distinctive part in any script, or a near match in Latin letters (typos, spacing). */
export const similarCompanyName = (x: string, y: string) => {
  const cx = coreName(x);
  const cy = coreName(y);
  return cx.replace(/\s/g, "") === cy.replace(/\s/g, "") || isSimilar(cx, cy);
};

const isSameCompany = (x: Pick<AppRow, "country" | "registrationNumberNorm" | "taxIdNorm">, y: Pick<AppRow, "country" | "registrationNumberNorm" | "taxIdNorm">) =>
  x.country === y.country && ((!!x.registrationNumberNorm && x.registrationNumberNorm === y.registrationNumberNorm) || (!!x.taxIdNorm && x.taxIdNorm === y.taxIdNorm));

/** Every other submitted application (any unit, incl. approved vendors) that looks like the same company or shares its bank account. */
export async function findDuplicates(app: AppRow): Promise<DuplicateMatch[]> {
  const exact = [sameCompanyCond(app), app.bankAccountFp ? eq(a.bankAccountFp, app.bankAccountFp) : undefined].filter((c): c is SQL => !!c);
  const cols = {
    id: a.id,
    reference: a.reference,
    legalName: a.legalName,
    status: a.status,
    country: a.country,
    registrationNumberNorm: a.registrationNumberNorm,
    taxIdNorm: a.taxIdNorm,
    bankAccountFp: a.bankAccountFp,
    businessUnitId: a.businessUnitId,
    unit: schema.businessUnits.name,
    vendorCode: schema.vendors.code,
    vendorStatus: schema.vendors.status,
  };
  const base = () =>
    db
      .select(cols)
      .from(a)
      .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, a.businessUnitId))
      .leftJoin(schema.vendors, eq(schema.vendors.applicationId, a.id));
  const [exactRows, sameCountry] = await Promise.all([
    exact.length ? base().where(and(ne(a.id, app.id), ne(a.status, "DRAFT"), or(...exact))) : Promise.resolve([]),
    // Names: only within the same country (a namesake abroad is usually a different company).
    base().where(and(ne(a.id, app.id), ne(a.status, "DRAFT"), eq(a.country, app.country))),
  ]);

  const out: DuplicateMatch[] = [];
  const seen = new Set<number>();
  const push = (r: (typeof exactRows)[number], kind: DuplicateMatch["kind"]) => {
    seen.add(r.id);
    out.push({
      id: r.id,
      reference: r.reference,
      legalName: r.legalName,
      status: r.status,
      unit: r.unit,
      sameUnit: r.businessUnitId === app.businessUnitId,
      vendorCode: r.vendorCode,
      vendorActive: r.vendorStatus === "ACTIVE",
      kind,
    });
  };
  for (const r of exactRows) {
    if (isSameCompany(app, r)) push(r, "registration");
    else if (app.bankAccountFp && r.bankAccountFp === app.bankAccountFp) push(r, "bank");
  }
  for (const r of sameCountry) if (!seen.has(r.id) && similarCompanyName(app.legalName, r.legalName)) push(r, "name");
  return out;
}

/** An active vendor in the same unit for the same company: approving again would create a second vendor record. */
export async function activeVendorInUnit(app: AppRow) {
  return sameCompanyVendor(app, app.id);
}

/** A vendor column compared like normId: upper case, letters and digits only. */
const normCol = (col: AnyPgColumn) => sql`regexp_replace(upper(coalesce(${col}, '')), '[^0-9A-Z]', '', 'g')`;

/**
 * An active vendor of the unit that is the same company: same country and registration no. or tax ID, compared on
 * the vendor records themselves, so vendors added directly (no application) count too. With a legal name (adding a
 * vendor directly, often without numbers), the same distinctive name in the same country also counts.
 */
export async function sameCompanyVendor(
  x: { businessUnitId: number; country: string; registrationNumber: string | null; taxId: string | null; legalName?: string },
  exceptAppId?: number,
) {
  const v = schema.vendors;
  const reg = normId(x.registrationNumber);
  const tax = normId(x.taxId);
  const ids = [reg ? sql`${normCol(v.registrationNumber)} = ${reg}` : undefined, tax ? sql`${normCol(v.taxId)} = ${tax}` : undefined].filter((c): c is SQL => !!c);
  if (!ids.length && !x.legalName) return null;
  const rows = await db
    .select({ code: v.code, legalName: v.legalName, reference: a.reference, sameId: ids.length ? sql<boolean>`(${or(...ids)})` : sql<boolean>`false` })
    .from(v)
    .leftJoin(a, eq(a.id, v.applicationId))
    .where(
      and(
        eq(v.businessUnitId, x.businessUnitId),
        eq(v.status, "ACTIVE"),
        eq(v.country, x.country),
        exceptAppId ? or(isNull(v.applicationId), ne(v.applicationId, exceptAppId)) : undefined,
      ),
    );
  const name = x.legalName ? coreName(x.legalName).replace(/\s/g, "") : null;
  return rows.find((r) => r.sameId) ?? (name ? rows.find((r) => coreName(r.legalName).replace(/\s/g, "") === name) : undefined) ?? null;
}

/**
 * For the vendor's own review step: does this unit already have an open or approved application for the same
 * company? Only yes/no; the vendor never learns anything about the other application.
 */
export async function existsInUnit(app: AppRow) {
  const cond = sameCompanyCond(app);
  if (!cond) return false;
  const [row] = await db
    .select({ id: a.id })
    .from(a)
    .where(and(ne(a.id, app.id), eq(a.businessUnitId, app.businessUnitId), inArray(a.status, ["SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED", "APPROVED"]), cond))
    .limit(1);
  return !!row;
}

/**
 * SQL flag for list rows: another submitted application with the same registration number or tax ID (same
 * country), or the same bank account. (Similar names are shown on the application itself, not in the list.)
 */
export function possibleDuplicateSql() {
  const o = alias(schema.vendorApplications, "dup");
  // The inner table is named "dup", so the plain vendor_applications columns below refer to the list row.
  return sql<boolean>`exists (
    select 1 from ${schema.vendorApplications} as ${sql.identifier("dup")}
    where ${o.id} <> ${a.id} and ${o.status} <> 'DRAFT' and (
      (${o.country} = ${a.country} and ${a.registrationNumberNorm} is not null and ${o.registrationNumberNorm} = ${a.registrationNumberNorm})
      or (${o.country} = ${a.country} and ${a.taxIdNorm} is not null and ${o.taxIdNorm} = ${a.taxIdNorm})
      or (${a.bankAccountFp} is not null and ${o.bankAccountFp} = ${a.bankAccountFp})
    )
  )`;
}

import Link from "next/link";
import { and, asc, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { countActive, FilterBar, FilterField } from "@/components/filters";
import { Badge, Empty, PageHeader, fmtDate } from "@/components/ui";
import { isAdmin, isSuperAdmin, requireUser } from "@/lib/auth";
import { vendorScope } from "@/lib/vendor-app-access";
import { MAILING_MAX_RECIPIENTS, canMailVendors } from "@/lib/vendor-mailing";
import { EmailSelected, PICK_FORM, SelectAll } from "./pick";
import { countryName } from "@/lib/countries";

export const dynamic = "force-dynamic";

type Search = { q?: string; bu?: string; category?: string; status?: string; country?: string };

export default async function VendorsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const me = await requireUser();
  const sp = await searchParams;
  const v = schema.vendors;
  const where: (SQL | undefined)[] = [vendorScope(me)];
  if (sp.q?.trim()) {
    const q = `%${sp.q.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(v.legalName, q), ilike(v.code, q), ilike(v.registrationNumber, q), ilike(v.contactEmail, q)));
  }
  if (Number(sp.bu) > 0) where.push(eq(v.businessUnitId, Number(sp.bu)));
  if (/^[A-Z]{2}$/.test(sp.country ?? "")) where.push(eq(v.country, sp.country!));
  const status = sp.status ?? "ACTIVE";
  if (status === "ACTIVE" || status === "INACTIVE") where.push(eq(v.status, status));
  const cat = Number(sp.category);
  if (cat > 0)
    where.push(inArray(v.applicationId, db.select({ id: schema.vendorAppCategories.applicationId }).from(schema.vendorAppCategories).where(eq(schema.vendorAppCategories.categoryId, cat))));

  const unitIds = isSuperAdmin(me) ? undefined : me.buIds;
  // Admins email active vendors of their own units (Super Admins: all).
  const canMail = canMailVendors(me);
  const mailable = (x: { status: string; businessUnitId: number }) => canMail && x.status === "ACTIVE" && (isSuperAdmin(me) || me.buIds.includes(x.businessUnitId));
  const [rows, units, cats] = await Promise.all([
    db
      .select({ vendor: v, unit: schema.businessUnits.name })
      .from(v)
      .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, v.businessUnitId))
      .where(and(...where))
      .orderBy(asc(v.legalName))
      .limit(1000),
    db
      .select({ id: schema.businessUnits.id, name: schema.businessUnits.name })
      .from(schema.businessUnits)
      .where(unitIds ? inArray(schema.businessUnits.id, unitIds.length ? unitIds : [0]) : undefined)
      .orderBy(asc(schema.businessUnits.name)),
    db
      .select({ id: schema.vendorCategories.id, name: schema.vendorCategories.name, unit: schema.businessUnits.name })
      .from(schema.vendorCategories)
      .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, schema.vendorCategories.businessUnitId))
      .where(unitIds ? inArray(schema.vendorCategories.businessUnitId, unitIds.length ? unitIds : [0]) : undefined)
      .orderBy(asc(schema.businessUnits.name), asc(schema.vendorCategories.sortOrder)),
  ]);

  return (
    <div>
      <PageHeader
        title="Vendors"
        subtitle={`Suppliers and partners: approved through vendor applications, or added directly by an Admin.${sp.country ? ` Country: ${countryName(sp.country)}.` : ""}`}
        actions={
          canMail || isAdmin(me) ? (
            <div className="flex items-center gap-3">
              {isAdmin(me) && (
                <Link href={`/vendors/new${Number(sp.bu) > 0 ? `?bu=${Number(sp.bu)}` : ""}`} className="btn-primary">
                  Add vendor
                </Link>
              )}
              {canMail && (
                <>
                  <Link href="/vendors/dashboard" className="btn-secondary">
                    Dashboard
                  </Link>
                  <Link href="/vendors/emails" className="btn-secondary">
                    Sent emails
                  </Link>
                  <EmailSelected max={MAILING_MAX_RECIPIENTS} />
                </>
              )}
            </div>
          ) : undefined
        }
      />
      {canMail && <form id={PICK_FORM} action="/vendors/email" method="get" />}
      <FilterBar clearHref="/vendors" active={countActive(sp as Record<string, string | undefined>, ["q", "bu", "category", "status", "country"], { status: "ACTIVE" })}>
        {sp.country && <input type="hidden" name="country" value={sp.country} />}
        <FilterField label="Search" size="lg">
          <input name="q" defaultValue={sp.q ?? ""} className="input" placeholder="Name, code, registration no., email…" />
        </FilterField>
        {units.length > 1 && (
          <FilterField label="Business unit">
            <select name="bu" defaultValue={sp.bu ?? ""} className="input">
              <option value="">All</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </FilterField>
        )}
        <FilterField label="Category">
          <select name="category" defaultValue={sp.category ?? ""} className="input">
            <option value="">Any</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {units.length > 1 ? `${c.unit}: ` : ""}
                {c.name}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Status" size="sm">
          <select name="status" defaultValue={status} className="input">
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
            <option value="ALL">All</option>
          </select>
        </FilterField>
      </FilterBar>
      <div className="card overflow-x-auto">
        {rows.length ? (
          <table className="table">
            <thead>
              <tr>
                {canMail && (
                  <th className="w-8">
                    <SelectAll />
                  </th>
                )}
                <th>Code</th>
                <th>Vendor</th>
                <th>Country</th>
                {units.length > 1 && <th>Business unit</th>}
                <th>Contact</th>
                <th>Added</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(({ vendor: x, unit }) => (
                <tr key={x.id} className="hover:bg-slate-50 has-[:checked]:bg-brand-50">
                  {canMail && (
                    <td>{mailable(x) && <input type="checkbox" name="v" value={x.id} form={PICK_FORM} aria-label={`Select ${x.legalName}`} />}</td>
                  )}
                  <td className="whitespace-nowrap font-mono text-xs">
                    <Link href={`/vendors/${x.id}`} className="link">
                      {x.code}
                    </Link>
                  </td>
                  <td>
                    <Link href={`/vendors/${x.id}`} className="font-medium text-slate-800 hover:underline">
                      {x.legalName}
                    </Link>
                  </td>
                  <td>{countryName(x.country)}</td>
                  {units.length > 1 && <td>{unit}</td>}
                  <td className="text-sm">
                    {x.contactName}
                    <div className="text-xs text-slate-500">{x.contactEmail}</div>
                  </td>
                  <td className="whitespace-nowrap">
                    {fmtDate(x.approvedAt)}
                    {!x.applicationId && <span className="block text-xs text-slate-500">Added directly</span>}
                  </td>
                  <td>
                    <Badge tone={x.status === "ACTIVE" ? "green" : "gray"}>{x.status === "ACTIVE" ? "Active" : "Inactive"}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty>No vendors yet.</Empty>
        )}
      </div>
    </div>
  );
}

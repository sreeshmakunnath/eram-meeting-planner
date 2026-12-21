import Link from "next/link";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db, schema } from "@/db";
import { KpiTile } from "@/components/dashboard-charts";
import { countActive, FilterBar, FilterField } from "@/components/filters";
import { Badge, Empty, PageHeader, Tabs, fmtDate } from "@/components/ui";
import { isAdmin, isSuperAdmin, requireUser } from "@/lib/auth";
import { COUNTRIES, countryName } from "@/lib/countries";
import { managedUnits } from "@/lib/vendor-app-access";
import { RECOMMENDATION_LABEL, VA_STATUS_LABEL, VA_STATUS_TONE, type VendorAppStatus } from "@/lib/vendor-app-labels";
import { VA_FILTER_KEYS, VA_TABS, listVendorApps, vendorAppCounts, vendorAppsByCountry, type VaFilters } from "@/lib/vendor-app-queries";

export const dynamic = "force-dynamic";

const days = (d: Date | null) => (d ? Math.max(0, Math.floor((Date.now() - new Date(d).getTime()) / 86400_000)) : null);

export default async function VendorApplicationsPage({ searchParams }: { searchParams: Promise<VaFilters> }) {
  const me = await requireUser();
  const sp = await searchParams;
  const tab = sp.tab === "report" ? "report" : (VA_TABS.find((t) => t.key === sp.tab)?.key ?? (isAdmin(me) ? "new" : "review"));
  const f: VaFilters = { ...sp, tab };
  const units = isSuperAdmin(me) ? await managedUnits(me) : [];
  const myUnitIds = isSuperAdmin(me) ? units.map((u) => u.id) : me.buIds;

  const [counts, rows, cats, people, byCountry] = await Promise.all([
    vendorAppCounts(me, f),
    tab === "report" ? Promise.resolve([]) : listVendorApps(me, f),
    myUnitIds.length
      ? db
          .select({ id: schema.vendorCategories.id, name: schema.vendorCategories.name, unit: schema.businessUnits.name })
          .from(schema.vendorCategories)
          .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, schema.vendorCategories.businessUnitId))
          .where(inArray(schema.vendorCategories.businessUnitId, myUnitIds))
          .orderBy(asc(schema.businessUnits.name), asc(schema.vendorCategories.sortOrder))
      : Promise.resolve([]),
    isAdmin(me) && myUnitIds.length
      ? db
          .selectDistinct({ id: schema.users.id, name: schema.users.fullName })
          .from(schema.users)
          .innerJoin(schema.userBusinessUnits, eq(schema.userBusinessUnits.userId, schema.users.id))
          .where(and(inArray(schema.userBusinessUnits.businessUnitId, myUnitIds), eq(schema.users.status, "ACTIVE")))
          .orderBy(asc(schema.users.fullName))
      : Promise.resolve([]),
    tab === "report" ? vendorAppsByCountry(me, f) : Promise.resolve([]),
  ]);

  const keep = Object.fromEntries(VA_FILTER_KEYS.map((k) => [k, sp[k as keyof VaFilters]]));
  const qs = (t: string) => `/vendor-applications?${new URLSearchParams({ ...Object.fromEntries(Object.entries(keep).filter(([, v]) => v)), tab: t } as Record<string, string>)}`;
  const n = (s: VendorAppStatus) => counts[s] ?? 0;
  const tabItems = [
    ...VA_TABS.map((t) => ({ href: qs(t.key), label: `${t.label}${t.key === "all" ? ` (${counts.total})` : t.statuses.length === 1 ? ` (${n(t.statuses[0])})` : ""}`, key: t.key })),
    { href: qs("report"), label: "Report", key: "report" },
  ];
  const countries = [...new Set([...byCountry.map((r) => r.country), ...rows.map((r) => r.country)])];

  return (
    <div>
      <PageHeader
        title="Vendor applications"
        subtitle="Suppliers applying to register with ERAM through the public form."
        actions={
          <>
            <a href={`/api/vendor-applications/export?${new URLSearchParams({ ...Object.fromEntries(Object.entries(keep).filter(([, v]) => v)), tab } as Record<string, string>)}`} className="btn-secondary">
              Export to Excel
            </a>
            {isAdmin(me) && (
              <Link href="/vendor-applications/settings" className="btn-secondary">
                Settings
              </Link>
            )}
            <a href="/vendor-apply" target="_blank" rel="noreferrer" className="btn-secondary">
              Public form ↗
            </a>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <KpiTile label="Total" value={counts.total} />
        <KpiTile label="New" value={n("SUBMITTED")} href={qs("new")} />
        <KpiTile label="Under review" value={n("UNDER_REVIEW")} href={qs("review")} />
        <KpiTile label="Info requested" value={n("INFO_REQUESTED")} href={qs("info")} />
        <KpiTile label="Approved" value={n("APPROVED")} note={`${n("REJECTED")} rejected`} href={qs("approved")} />
      </div>

      <FilterBar clearHref={`/vendor-applications?tab=${tab}`} active={countActive(sp as Record<string, string | undefined>, VA_FILTER_KEYS)} keep={{ tab }}>
        <FilterField label="Search" size="lg">
          <input name="q" defaultValue={sp.q ?? ""} className="input" placeholder="Company, reference, email…" />
        </FilterField>
        {isSuperAdmin(me) && (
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
                {myUnitIds.length > 1 ? `${c.unit}: ` : ""}
                {c.name}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Country" size="sm">
          <select name="country" defaultValue={sp.country?.toUpperCase() ?? ""} className="input">
            <option value="">All</option>
            {COUNTRIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </select>
        </FilterField>
        {isAdmin(me) && (
          <FilterField label="Assigned to">
            <select name="assignee" defaultValue={sp.assignee ?? ""} className="input">
              <option value="">Anyone</option>
              <option value="none">Not assigned</option>
              <option value="me">Me</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </FilterField>
        )}
        <FilterField label="Submitted" size="sm">
          <select name="period" defaultValue={sp.period ?? ""} className="input">
            <option value="">All time</option>
            <option value="30d">Last 30 days</option>
            <option value="quarter">Last quarter</option>
            <option value="ytd">Year to date</option>
          </select>
        </FilterField>
      </FilterBar>

      <Tabs items={tabItems} active={tabItems.find((t) => t.key === tab)!.href} />

      {tab === "report" ? (
        <CountryReport rows={byCountry} countries={countries} />
      ) : (
        <div className="card overflow-x-auto">
          {rows.length ? (
            <table className="table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Company</th>
                  <th>Country</th>
                  {(isSuperAdmin(me) || me.buIds.length > 1) && <th>Business unit</th>}
                  <th>Categories</th>
                  <th>Status</th>
                  <th>Assigned to</th>
                  <th>Submitted</th>
                  <th>In status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap">
                      <Link href={`/vendor-applications/${r.id}`} className="link">
                        {r.reference}
                      </Link>
                    </td>
                    <td className="max-w-xs">
                      <Link href={`/vendor-applications/${r.id}`} className="font-medium text-slate-800 hover:underline">
                        {r.legalName}
                      </Link>
                      {r.possibleDuplicate && (
                        <span className="ml-2 inline-block align-middle" title="Same registration number, tax ID or bank account as another application. Details on the application's Checks card.">
                          <Badge tone="amber">Possible duplicate</Badge>
                        </span>
                      )}
                      {r.recommendation && <div className="text-xs text-slate-500">Recommended: {RECOMMENDATION_LABEL[r.recommendation]}</div>}
                    </td>
                    <td>{countryName(r.country)}</td>
                    {(isSuperAdmin(me) || me.buIds.length > 1) && <td>{r.unit}</td>}
                    <td className="max-w-[16rem] text-slate-600">{r.categories}</td>
                    <td>
                      <Badge tone={VA_STATUS_TONE[r.status]}>{VA_STATUS_LABEL[r.status]}</Badge>
                    </td>
                    <td>{r.assignee ?? <span className="text-slate-400">—</span>}</td>
                    <td className="whitespace-nowrap">{fmtDate(r.submittedAt)}</td>
                    <td className="whitespace-nowrap text-slate-600">{days(r.statusChangedAt)} d</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No applications here.</Empty>
          )}
        </div>
      )}
    </div>
  );
}

const REPORT_STATUSES: VendorAppStatus[] = ["SUBMITTED", "UNDER_REVIEW", "INFO_REQUESTED", "APPROVED", "REJECTED"];
const BAR: Record<VendorAppStatus, string> = { DRAFT: "bg-slate-300", SUBMITTED: "bg-brand", UNDER_REVIEW: "bg-navy", INFO_REQUESTED: "bg-amber-400", APPROVED: "bg-emerald-500", REJECTED: "bg-red-400" };

function CountryReport({ rows, countries }: { rows: { country: string; status: VendorAppStatus; n: number }[]; countries: string[] }) {
  const table = countries
    .map((c) => {
      const by = Object.fromEntries(REPORT_STATUSES.map((s) => [s, rows.find((r) => r.country === c && r.status === s)?.n ?? 0])) as Record<VendorAppStatus, number>;
      return { country: c, by, total: REPORT_STATUSES.reduce((sum, s) => sum + by[s], 0) };
    })
    .filter((r) => r.total)
    .sort((x, y) => y.total - x.total);
  if (!table.length) return <div className="card"><Empty>No applications for these filters.</Empty></div>;
  return (
    <div className="card overflow-x-auto">
      <table className="table">
        <thead>
          <tr>
            <th>Country</th>
            {REPORT_STATUSES.map((s) => (
              <th key={s} className="text-right">
                {VA_STATUS_LABEL[s]}
              </th>
            ))}
            <th className="text-right">Total</th>
            <th className="w-64">Status mix</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {table.map((r) => (
            <tr key={r.country}>
              <td>
                <Link href={`/vendor-applications?tab=all&country=${r.country}`} className="link">
                  {countryName(r.country)}
                </Link>
              </td>
              {REPORT_STATUSES.map((s) => (
                <td key={s} className="text-right tabular-nums">
                  {r.by[s] || <span className="text-slate-300">0</span>}
                </td>
              ))}
              <td className="text-right font-semibold tabular-nums">{r.total}</td>
              <td>
                <div className="flex h-3 overflow-hidden rounded-full bg-slate-100" title={REPORT_STATUSES.map((s) => `${VA_STATUS_LABEL[s]}: ${r.by[s]}`).join(", ")}>
                  {REPORT_STATUSES.map((s) => (r.by[s] ? <div key={s} className={BAR[s]} style={{ width: `${(r.by[s] / r.total) * 100}%` }} /> : null))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap gap-4 border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
        {REPORT_STATUSES.map((s) => (
          <span key={s} className="flex items-center gap-1">
            <span className={`inline-block h-2.5 w-2.5 rounded-full ${BAR[s]}`} /> {VA_STATUS_LABEL[s]}
          </span>
        ))}
      </div>
    </div>
  );
}

import Link from "next/link";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { KpiTile, MonthColumns, OrderedBars, StackedShare } from "@/components/dashboard-charts";
import { PageHeader, fmtDate } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { countryName } from "@/lib/countries";
import { todayRiyadh } from "@/lib/meetings";
import { vendorAppScope, vendorScope } from "@/lib/vendor-app-access";

export const dynamic = "force-dynamic";

const a = schema.vendorApplications;
const v = schema.vendors;
const EXPIRY_DAYS = 60;

function Card({ title, note, children, className = "" }: { title: string; note?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`card p-4 ${className}`}>
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="font-semibold text-navy">{title}</h3>
        {note && <span className="text-right text-xs text-slate-500">{note}</span>}
      </div>
      {children}
    </section>
  );
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Suppliers at a glance: the application pipeline, the approved vendor base, and what's about to expire. Admins. */
export default async function VendorDashboardPage() {
  const me = await requireAdmin();
  const today = todayRiyadh();
  const soon = addDays(today, EXPIRY_DAYS);
  const yearAgo = new Date(Date.now() - 365 * 86400_000);
  const month = sql<string>`to_char(date_trunc('month', ${a.submittedAt} at time zone 'Asia/Riyadh'), 'YYYY-MM')`;
  const activeVendor = and(vendorScope(me), eq(v.status, "ACTIVE"));

  const [statusRows, monthRows, decided, vendorCount, byCountry, byCategory, expiringDocs, expiringRegs] = await Promise.all([
    db.select({ status: a.status, n: sql<number>`count(*)::int` }).from(a).where(vendorAppScope(me)).groupBy(a.status),
    db
      .select({ key: month, n: sql<number>`count(*)::int` })
      .from(a)
      .where(and(vendorAppScope(me), gte(a.submittedAt, yearAgo)))
      .groupBy(month),
    db
      .select({
        n: sql<number>`count(*)::int`,
        days: sql<number | null>`avg(extract(epoch from ${a.decidedAt} - ${a.submittedAt}) / 86400)::float`,
      })
      .from(a)
      .where(and(vendorAppScope(me), inArray(a.status, ["APPROVED", "REJECTED"]), gte(a.decidedAt, yearAgo), isNotNull(a.submittedAt))),
    db.select({ n: sql<number>`count(*)::int` }).from(v).where(activeVendor),
    db.select({ key: v.country, n: sql<number>`count(*)::int` }).from(v).where(activeVendor).groupBy(v.country).orderBy(sql`count(*) desc`).limit(8),
    db
      .select({ id: sql<number>`min(${schema.vendorCategories.id})::int`, name: schema.vendorCategories.name, n: sql<number>`count(distinct ${v.id})::int` })
      .from(v)
      .innerJoin(schema.vendorAppCategories, eq(schema.vendorAppCategories.applicationId, v.applicationId))
      .innerJoin(schema.vendorCategories, eq(schema.vendorCategories.id, schema.vendorAppCategories.categoryId))
      .where(activeVendor)
      .groupBy(schema.vendorCategories.name)
      .orderBy(sql`count(distinct ${v.id}) desc`)
      .limit(8),
    db
      .select({ vendorId: v.id, vendor: v.legalName, what: schema.vendorAppDocuments.label, on: schema.vendorAppDocuments.expiresOn })
      .from(schema.vendorAppDocuments)
      .innerJoin(v, eq(v.applicationId, schema.vendorAppDocuments.applicationId))
      .where(and(activeVendor, isNull(schema.vendorAppDocuments.supersededById), lte(schema.vendorAppDocuments.expiresOn, soon)))
      .orderBy(asc(schema.vendorAppDocuments.expiresOn))
      .limit(50),
    db
      .select({ vendorId: v.id, vendor: v.legalName, on: a.registrationExpiry })
      .from(v)
      .innerJoin(a, eq(a.id, v.applicationId))
      .where(and(activeVendor, lte(a.registrationExpiry, soon)))
      .orderBy(asc(a.registrationExpiry))
      .limit(50),
  ]);

  const by = Object.fromEntries(statusRows.map((r) => [r.status, r.n])) as Record<string, number>;
  const waiting = (by.SUBMITTED ?? 0) + (by.UNDER_REVIEW ?? 0) + (by.INFO_REQUESTED ?? 0);
  const pipeline = [
    { key: "new", label: "New", n: by.SUBMITTED ?? 0, color: "#86b6ef", href: "/vendor-applications?tab=new" },
    { key: "review", label: "Under review", n: by.UNDER_REVIEW ?? 0, color: "#2a78d6", href: "/vendor-applications?tab=review" },
    { key: "info", label: "Waiting for the vendor", n: by.INFO_REQUESTED ?? 0, color: "#f59e0b", href: "/vendor-applications?tab=info" },
    { key: "approved", label: "Approved", n: by.APPROVED ?? 0, color: "#059669", href: "/vendor-applications?tab=approved" },
    { key: "rejected", label: "Rejected", n: by.REJECTED ?? 0, color: "#94a3b8", href: "/vendor-applications?tab=rejected" },
  ];
  const pipelineTotal = pipeline.reduce((s, x) => s + x.n, 0);

  // Last 12 months, oldest first, including months with nothing.
  const [ty, tm] = today.split("-").map(Number);
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(ty, tm - 12 + i, 1));
    const key = d.toISOString().slice(0, 7);
    return { key, label: d.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }), held: monthRows.find((r) => r.key === key)?.n ?? 0 };
  });

  const expiring = [
    ...expiringDocs.map((x) => ({ ...x, on: x.on! })),
    ...expiringRegs.map((x) => ({ ...x, what: "Company registration", on: x.on! })),
  ].sort((x, y) => x.on.localeCompare(y.on));
  const expired = expiring.filter((x) => x.on < today).length;
  const days = decided[0]?.days;

  return (
    <div>
      <PageHeader
        title="Suppliers dashboard"
        subtitle="Vendor applications and approved vendors in your business units."
        actions={
          <>
            <Link href="/vendor-applications" className="btn-secondary">
              Vendor applications
            </Link>
            <Link href="/vendors" className="btn-secondary">
              Vendors
            </Link>
          </>
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label="Applications to review" value={waiting} note={`${by.SUBMITTED ?? 0} new, ${by.INFO_REQUESTED ?? 0} waiting for the vendor`} href="/vendor-applications" />
        <KpiTile label="Active vendors" value={vendorCount[0]?.n ?? 0} href="/vendors" />
        <KpiTile label="Decided in the last 12 months" value={decided[0]?.n ?? 0} note={days != null ? `${days < 1 ? "under a day" : `${Math.round(days)} days`} on average from submission` : "No decisions yet"} />
        <KpiTile label={`Expired or expiring in ${EXPIRY_DAYS} days`} value={expiring.length} note={expired ? `${expired} already expired` : "Documents and registrations of active vendors"} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Applications by status" note={`${pipelineTotal} submitted in total`}>
          <StackedShare items={pipeline} total={pipelineTotal} />
        </Card>
        <Card title="Applications submitted" note="last 12 months" className="lg:col-span-2">
          <MonthColumns points={months} currentKey={today.slice(0, 7)} />
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card title="Active vendors by country" note="top 8">
          {byCountry.length ? (
            <OrderedBars items={byCountry.map((x) => ({ key: x.key, label: countryName(x.key), n: x.n, href: `/vendors?country=${x.key}` }))} />
          ) : (
            <p className="text-sm text-slate-500">No active vendors yet.</p>
          )}
        </Card>
        <Card title="Active vendors by category" note="top 8">
          {byCategory.length ? (
            <OrderedBars items={byCategory.map((x) => ({ key: x.name, label: x.name, n: x.n, href: `/vendors?category=${x.id}` }))} />
          ) : (
            <p className="text-sm text-slate-500">No active vendors yet.</p>
          )}
        </Card>
        <Card title="Expiring documents" note={`expired, or expiring by ${fmtDate(soon)}`}>
          {expiring.length ? (
            <ul className="max-h-[18rem] divide-y divide-slate-100 overflow-y-auto text-sm">
              {expiring.map((x, i) => (
                <li key={i} className="flex items-baseline justify-between gap-3 py-1.5">
                  <span className="min-w-0">
                    <Link href={`/vendors/${x.vendorId}`} className="link block truncate">
                      {x.vendor}
                    </Link>
                    <span className="block truncate text-xs text-slate-500">{x.what}</span>
                  </span>
                  <span className={`shrink-0 text-xs font-medium ${x.on < today ? "text-red-700" : "text-amber-700"}`}>
                    {x.on < today ? "expired " : ""}
                    {fmtDate(x.on)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">Nothing expires in the next {EXPIRY_DAYS} days.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

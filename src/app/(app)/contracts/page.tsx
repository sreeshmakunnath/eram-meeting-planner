import { and, asc, eq, ilike, isNotNull, lt, notInArray, or, sql, type SQL } from "drizzle-orm";
import Link from "next/link";
import { countActive, FilterBar, FilterField } from "@/components/filters";
import { Badge, Empty, Notice, PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import { bidVisibleTo } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { usd } from "@/lib/bids";
import { CONTRACT_STATUS_LABEL, CONTRACT_STATUSES, contractBadge, monthsBetween, type ContractStatus } from "@/lib/contracts";
import { fmtPlainDate, todayRiyadh } from "@/lib/meetings";

type Search = { q?: string; status?: string; bu?: string; msg?: string };

/** Status filter: open (the default), each status, expired, or everything. */
const STATUS_FILTERS: [string, string][] = [
  ["OPEN", "Open"],
  ...CONTRACT_STATUSES.map((s) => [s, CONTRACT_STATUS_LABEL[s]] as [string, string]),
  ["EXPIRED", "Expired (end date passed)"],
  ["ALL", "All"],
];
const ENDED: ContractStatus[] = ["COMPLETED", "TERMINATED"];

/** The contract register: every contract whose bid the person can see. */
export default async function ContractsPage(props: { searchParams: Promise<Search> }) {
  const sp = await props.searchParams;
  const me = await requireUser();
  const c = schema.contracts;
  const b = schema.bids;
  const today = todayRiyadh();
  const status = STATUS_FILTERS.some(([k]) => k === sp.status) ? sp.status! : "OPEN";

  const where: (SQL | undefined)[] = [bidVisibleTo(me)];
  if (status === "OPEN") where.push(notInArray(c.status, ENDED));
  else if (status === "EXPIRED") where.push(and(notInArray(c.status, ENDED), isNotNull(c.endDate), lt(c.endDate, today)));
  else if (status !== "ALL") where.push(eq(c.status, status as ContractStatus));
  if (sp.q) {
    const q = `%${sp.q}%`;
    where.push(or(ilike(c.title, q), ilike(c.contractNo, q), ilike(c.poNo, q), ilike(schema.clients.name, q), ilike(schema.clients.clientCode, q)));
  }
  const buId = sp.bu && /^\d+$/.test(sp.bu) ? Number(sp.bu) : null;
  if (buId) where.push(eq(b.businessUnitId, buId));

  const [rows, bus] = await Promise.all([
    db
      .select({
        id: c.id,
        title: c.title,
        contractNo: c.contractNo,
        status: c.status,
        value: c.awardedValue,
        startDate: c.startDate,
        endDate: c.endDate,
        headcount: c.plannedHeadcount,
        client: schema.clients.name,
        clientCode: schema.clients.clientCode,
        unit: schema.businessUnits.code,
        owner: schema.users.fullName,
        docs: sql<number>`(select count(*)::int from contract_documents d where d.contract_id = ${c.id})`,
      })
      .from(c)
      .innerJoin(b, eq(b.id, c.bidId))
      .innerJoin(schema.clients, eq(schema.clients.id, b.clientId))
      .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, b.businessUnitId))
      .leftJoin(schema.users, eq(schema.users.id, b.ownerId))
      .where(and(...where))
      .orderBy(sql`${c.endDate} asc nulls last`, asc(c.title)),
    // Unit choices: only units of contracts the person can see
    db
      .selectDistinct({ id: schema.businessUnits.id, name: schema.businessUnits.name })
      .from(c)
      .innerJoin(b, eq(b.id, c.bidId))
      .innerJoin(schema.businessUnits, eq(schema.businessUnits.id, b.businessUnitId))
      .where(bidVisibleTo(me))
      .orderBy(asc(schema.businessUnits.name)),
  ]);
  const total = rows.reduce((s, r) => s + (r.value ?? 0), 0);
  const headcount = rows.reduce((s, r) => s + (r.headcount ?? 0), 0);

  return (
    <>
      <PageHeader title="Contracts" subtitle="Awarded work from won bids. To add one, open a won bid and choose Create contract." />
      {sp.msg === "deleted" && <Notice tone="ok">Contract deleted.</Notice>}
      <FilterBar clearHref="/contracts" active={countActive(sp, ["q", "bu"]) + (status !== "OPEN" ? 1 : 0)}>
        <FilterField label="Search" size="lg">
          <input name="q" defaultValue={sp.q} placeholder="Title, contract or PO no., client" className="input" />
        </FilterField>
        <FilterField label="Status">
          <select name="status" defaultValue={status} className="input">
            {STATUS_FILTERS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </FilterField>
        {bus.length > 1 && (
          <FilterField label="Business unit" size="sm">
            <select name="bu" defaultValue={sp.bu ?? ""} className="input">
              <option value="">All</option>
              {bus.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </FilterField>
        )}
      </FilterBar>

      {rows.length === 0 ? (
        <Empty>No contracts{status === "OPEN" && !sp.q && !buId ? " yet. They're created from won bids." : " match these filters."}</Empty>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-4 py-2">Contract</th>
                <th className="px-4 py-2">Client</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2 text-right">Value (USD)</th>
                <th className="px-4 py-2">Term</th>
                <th className="px-4 py-2 text-right">Headcount</th>
                <th className="px-4 py-2">Owner</th>
                <th className="px-4 py-2 text-right">Docs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const badge = contractBadge(r, today);
                const left = r.endDate && !ENDED.includes(r.status) ? monthsBetween(today, r.endDate) : null;
                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2">
                      <Link href={`/contracts/${r.id}`} className="link font-medium">
                        {r.title}
                      </Link>
                      {r.contractNo && <div className="text-xs text-slate-500">{r.contractNo}</div>}
                    </td>
                    <td className="px-4 py-2">
                      {r.client}
                      <div className="text-xs text-slate-500">{[r.clientCode, r.unit].filter(Boolean).join(" · ")}</div>
                    </td>
                    <td className="px-4 py-2">
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{usd(r.value)}</td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {r.startDate || r.endDate ? `${r.startDate ? fmtPlainDate(r.startDate) : "?"} – ${r.endDate ? fmtPlainDate(r.endDate) : "?"}` : "—"}
                      {left !== null && left >= 0 && <div className={`text-xs ${left < 3 ? "font-semibold text-amber-700" : "text-slate-500"}`}>{left} month{left === 1 ? "" : "s"} left</div>}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{r.headcount ?? "—"}</td>
                    <td className="px-4 py-2">{r.owner ?? "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{r.docs || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t border-slate-200 bg-slate-50 text-sm font-semibold">
              <tr>
                <td className="px-4 py-2" colSpan={3}>
                  {rows.length} contract{rows.length === 1 ? "" : "s"}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{usd(total)}</td>
                <td />
                <td className="px-4 py-2 text-right tabular-nums">{headcount || "—"}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </>
  );
}

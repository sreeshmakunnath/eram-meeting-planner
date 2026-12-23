import Link from "next/link";
import { PdfButton } from "@/components/pdf-export";
import { AutoSubmitSelect } from "@/components/auto-submit-select";
import { Badge, Empty, labelize, PageHeader } from "@/components/ui";
import { updateBdStage } from "@/lib/actions/clients";
import { countActive, FilterBar, FilterField } from "@/components/filters";
import { scopeToBu, selectableBus } from "@/lib/access";
import { pageHref, pageOf, Pager } from "@/components/pager";
import { requireUser } from "@/lib/auth";
import { clientStatusRows, FLAGS, type Flag } from "@/lib/client-status";
import { ClientTags } from "@/components/client-tags";
import { LastActivity } from "@/components/last-activity";
import { fmtDay, fmtPlainDate, STATUS_LABEL } from "@/lib/meetings";
import { BD_STAGE_LABELS, BD_STAGES } from "@/lib/queries";

type Search = { flag?: string; stage?: string; owner?: string; q?: string; bu?: string; batch?: string; page?: string; all?: string };
const FLAG_ORDER: Flag[] = ["OVERDUE", "TO_SCHEDULE", "BOOKED", "NO_NEXT_STEP", "NO_MEETING"];

export default async function ClientStatusPage(props: { searchParams: Promise<Search> }) {
  const searchParams = await props.searchParams;
  const me = await requireUser();
  const buId = Number(searchParams.bu) || 0;
  const [scoped, units] = await Promise.all([clientStatusRows(scopeToBu(me, buId) ?? me), selectableBus(me)]); // an Admin's ?bu= sees the unit as its Admins do
  const all = buId ? scoped.filter((r) => r.businessUnitId === buId) : scoped;
  const owners = [...new Map(all.filter((r) => r.ownerId).map((r) => [r.ownerId!, r.owner!])).entries()];
  const batches = [...new Set(all.map((r) => r.targetBatch).filter((b): b is string => !!b))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const rows = all
    .filter((r) => !searchParams.flag || r.flag === searchParams.flag)
    .filter((r) => !searchParams.stage || r.bdStage === searchParams.stage)
    .filter((r) => !searchParams.owner || String(r.ownerId) === searchParams.owner)
    .filter((r) => !searchParams.batch || (searchParams.batch === "-" ? !r.targetBatch : r.targetBatch === searchParams.batch))
    .filter((r) => !searchParams.q || r.name.toLowerCase().includes(searchParams.q.toLowerCase()))
    .sort((a, b) => FLAG_ORDER.indexOf(a.flag) - FLAG_ORDER.indexOf(b.flag) || a.name.localeCompare(b.name));
  const pg = pageOf(searchParams.all ? "all" : searchParams.page, rows.length);
  const counts = Object.fromEntries(FLAG_ORDER.map((f) => [f, all.filter((r) => r.flag === f).length])) as Record<Flag, number>;
  const qs = new URLSearchParams(Object.entries(searchParams).filter(([k, v]) => v && k !== "page") as [string, string][]).toString();
  const tile = (f: Flag) => {
    const active = searchParams.flag === f;
    const p = new URLSearchParams(Object.entries(searchParams).filter(([k, v]) => v && k !== "flag" && k !== "page") as [string, string][]);
    if (!active) p.set("flag", f);
    return (
      <Link key={f} href={`/reports/client-status?${p}`} className={`card p-4 transition hover:border-brand/40 ${active ? "ring-2 ring-brand" : ""}`}>
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{FLAGS[f].label}</div>
        <div className={`mt-1 text-3xl font-bold ${f === "OVERDUE" && counts[f] ? "text-red-600" : "text-navy"}`}>{counts[f]}</div>
      </Link>
    );
  };

  return (
    <>
      <PageHeader
        title="Client status"
        subtitle={`Where every client stands — ${all.length} clients${me.role === "SUPER_ADMIN" ? "" : ", based on meetings you can see"}.`}
        actions={
          <>
            <a href={`/api/reports/client-status?${qs}`} className="btn-secondary">
              Export Excel
            </a>
            <PdfButton title="Client status" />
          </>
        }
      />
      <div className="mb-5 grid gap-3 sm:grid-cols-3 lg:grid-cols-5">{FLAG_ORDER.map(tile)}</div>

<FilterBar
        keep={{ flag: searchParams.flag, bu: units.length > 1 ? undefined : searchParams.bu }}
        clearHref="/reports/client-status"
        active={countActive(searchParams, ["q", "stage", "owner", "batch", ...(units.length > 1 ? ["bu"] : [])])}
      >
        <FilterField label="Search" size="lg">
          <input name="q" defaultValue={searchParams.q} placeholder="Client name" className="input" />
        </FilterField>
        {units.length > 1 && (
          <FilterField label="Business unit">
            <select name="bu" defaultValue={searchParams.bu ?? ""} className="input">
              <option value="">All</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </FilterField>
        )}
        <FilterField label="BD stage">
          <select name="stage" defaultValue={searchParams.stage ?? ""} className="input">
            <option value="">Any</option>
            {BD_STAGES.map((s) => (
              <option key={s} value={s}>
                {BD_STAGE_LABELS[s]}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Account owner">
          <select name="owner" defaultValue={searchParams.owner ?? ""} className="input">
            <option value="">Anyone</option>
            {owners.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Target batch" size="sm">
          <select name="batch" defaultValue={searchParams.batch ?? ""} className="input">
            <option value="">Any</option>
            {batches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
            <option value="-">No batch</option>
          </select>
        </FilterField>
      </FilterBar>

      <div className="card overflow-x-auto">
        {rows.length === 0 ? (
          <Empty>No clients match.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Client</th>
                <th>Status</th>
                <th>BD stage</th>
                <th>Last meeting</th>
                <th>Next meeting</th>
                <th>Next action</th>
                <th>Follow-up</th>
                <th>Meetings</th>
                <th>Last activity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.slice(pg.from, pg.from + pg.size).map((r) => {
                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="min-w-[11rem]">
                      <Link href={`/clients/${r.id}?tab=meetings`} className="link">
                        {r.name}
                      </Link>
                      <ClientTags vendorCode={r.vendorCode} vendorReg={r.vendorReg} />
                      {r.targetBatch && (
                        <span className="ml-1">
                          <Badge tone="navy">{r.targetBatch}</Badge>
                        </span>
                      )}
                      <div className="text-xs text-slate-500">
                        {r.location}
                        {r.owner ? ` · ${r.owner}` : ""}
                      </div>
                      {r.status === "PENDING_REVIEW" && <Badge tone="amber">Pending review</Badge>}
                    </td>
                    <td>
                      <Badge tone={FLAGS[r.flag].tone}>{FLAGS[r.flag].label}</Badge>
                      {r.priority === "HIGH" && <div className="mt-1 text-xs font-medium text-red-600">High priority</div>}
                    </td>
                    <td>
                      <form action={updateBdStage.bind(null, r.id)}>
                        <AutoSubmitSelect name="bdStage" defaultValue={r.bdStage ?? ""} className="input min-w-[8.5rem] py-1 text-xs" aria-label={`BD stage for ${r.name}`}>
                          <option value="">—</option>
                          {BD_STAGES.map((s) => (
                            <option key={s} value={s}>
                              {BD_STAGE_LABELS[s]}
                            </option>
                          ))}
                        </AutoSubmitSelect>
                      </form>
                    </td>
                    <td className="whitespace-nowrap">
                      {r.last ? (
                        <Link href={`/meetings/${r.last.id}`} className="link">
                          {fmtDay(r.last.at)}
                        </Link>
                      ) : (
                        "—"
                      )}
                      {r.last && <div className="text-xs text-slate-500">{STATUS_LABEL[r.last.status]}</div>}
                    </td>
                    <td className="whitespace-nowrap">
                      {r.next ? (
                        <>
                          <Link href={`/meetings/${r.next.id}`} className="link">
                            {fmtDay(r.next.at)}
                          </Link>
                          <div className="text-xs text-slate-500">{STATUS_LABEL[r.next.status]}</div>
                        </>
                      ) : r.waiting ? (
                        <Link href={`/meetings/${r.waiting.id}/edit`} className="text-amber-700 hover:underline">
                          To be scheduled{r.waiting.count > 1 ? ` (${r.waiting.count})` : ""}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="min-w-[14rem] max-w-xs text-slate-600">
                      {r.nextAction ?? "—"}
                      {r.actionOwners && <div className="text-xs text-slate-500">Owner: {r.actionOwners}</div>}
                      {r.openTasks > 0 && (
                        <Link href={`/clients/${r.id}?tab=tasks`} className="block text-xs text-slate-500 hover:underline">
                          {r.openTasks} open task{r.openTasks === 1 ? "" : "s"}
                          {r.overdueTasks ? <span className="font-semibold text-red-600"> · {r.overdueTasks} overdue</span> : ""}
                          {r.nextDeadline ? ` · next due ${fmtPlainDate(r.nextDeadline)}` : ""}
                        </Link>
                      )}
                    </td>
                    <td className={`whitespace-nowrap ${r.flag === "OVERDUE" ? "font-semibold text-red-600" : ""}`}>{fmtPlainDate(r.followUp)}</td>
                    <td className="whitespace-nowrap text-slate-600">
                      {r.completed}/{r.meetings} done
                    </td>
                    <td>
                      <LastActivity at={r.lastActivity} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <Pager {...pg} total={rows.length} href={(n) => pageHref("/reports/client-status", searchParams, n)} />
      <p className="mt-3 text-xs text-slate-500">
        Status rules: <b>Follow-up overdue</b> — an open meeting&apos;s follow-up date has passed and nothing is booked. <b>Meeting booked</b> — a scheduled or confirmed meeting
        is coming up. <b>To be scheduled</b> — a meeting is planned without a date. Client types: {["CLIENT", "PROSPECT", "PARTNER", "VENDOR"].map(labelize).join(", ")}.
      </p>
    </>
  );
}

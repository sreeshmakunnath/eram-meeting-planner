import Link from "next/link";
import { AutoSubmitSelect } from "@/components/auto-submit-select";
import { KpiTile } from "@/components/dashboard-charts";
import { scopeToBu, selectableBus } from "@/lib/access";
import { isSuperAdmin, type SessionUser } from "@/lib/auth";
import { usdShort } from "@/lib/bids";
import { clientOverview, groupClients, type Group } from "@/lib/client-overview";
import { INDUSTRIES } from "@/lib/industries";
import { BD_STAGE_LABELS, BD_STAGES } from "@/lib/queries";

/** Short phase names for table headers. */
const PHASE_SHORT: Record<string, string> = {
  NOT_STARTED: "Not started",
  INTRODUCTION: "Ph 1 Intro",
  QUALIFIED: "Ph 2 Qualified",
  TENDERING: "Ph 3 Tendering",
  AWARDED: "Ph 4 Awarded",
  LOST_ON_HOLD: "Lost / hold",
};

/** Admin dashboard tab: every current client (not inactive) by unit, sector, territory and phase, with bids. */
export async function ClientsOverview({ me, bu }: { me: SessionUser; bu?: string }) {
  const units = await selectableBus(me);
  const scoped = scopeToBu(me, Number(bu));
  const viewer = scoped ?? me;
  const unit = scoped ? units.find((u) => u.id === scoped.buIds[0]) : undefined;
  const rows = await clientOverview(viewer);

  // Client list links: current clients (active and pending), in the picked unit
  const list = (params: Record<string, string>) =>
    `/clients?${new URLSearchParams({ status: "CURRENT", ...(scoped ? { bu: String(scoped.buIds[0]) } : {}), ...params })}`;
  const total = groupClients(rows, () => "all")[0];
  const decided = (total?.won ?? 0) + (total?.lost ?? 0);
  const byUnit = groupClients(rows, (r) => String(r.unitId)).map((g) => ({ ...g, label: rows.find((r) => String(r.unitId) === g.key)!.unit }));
  const phaseCount = (unitId: string, stage: string | null) => rows.filter((r) => String(r.unitId) === unitId && r.stage === stage).length;
  const bySector = groupClients(rows, (r) => r.industry, INDUSTRIES);
  const byTerritory = groupClients(rows, (r) => r.territory);
  const byPhase = groupClients(rows, (r) => r.stage, BD_STAGES).map((g) => ({ ...g, label: g.key === "-" ? "Not set" : BD_STAGE_LABELS[g.key] }));
  const clients = [...rows].sort((a, b) => b.openValue - a.openValue || b.open - a.open || b.wonValue - a.wonValue || a.name.localeCompare(b.name));
  const showUnits = !scoped && byUnit.length > 1;

  return (
    <>
      {units.length > 1 && (
        <form className="mb-4 flex flex-wrap items-center gap-3">
          <input type="hidden" name="tab" value="clients" />
          <label htmlFor="bu" className="text-sm font-semibold text-navy">
            Business unit
          </label>
          <AutoSubmitSelect id="bu" name="bu" defaultValue={scoped ? String(scoped.buIds[0]) : ""} className="input w-auto min-w-[14rem]">
            <option value="">{isSuperAdmin(me) ? "All business units" : "All my business units"}</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </AutoSubmitSelect>
          {unit && <span className="text-sm text-slate-500">Clients and bids of {unit.name} only.</span>}
        </form>
      )}

      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiTile label="Clients" value={total?.clients ?? 0} note="Active and pending review (not inactive)" href={list({})} />
        <KpiTile label="Clients with open bids" value={total?.withOpen ?? 0} note={total?.clients ? `${Math.round((100 * total.withOpen) / total.clients)}% of clients` : undefined} />
        <KpiTile label="Bids in pipeline" value={total?.open ?? 0} note={`${usdShort(total?.openValue ?? 0)} open value`} href={scoped ? `/bids/dashboard?tab=pipeline&bu=${scoped.buIds[0]}` : "/bids/dashboard?tab=pipeline"} />
        <KpiTile
          label="Bids won"
          value={total?.won ?? 0}
          note={`${usdShort(total?.wonValue ?? 0)}${decided ? ` · ${Math.round((100 * (total?.won ?? 0)) / decided)}% of won + lost` : ""}`}
          href={scoped ? `/bids/dashboard?tab=results&bu=${scoped.buIds[0]}` : "/bids/dashboard?tab=results"}
        />
      </div>

      {showUnits && (
        <section className="card mb-4 overflow-x-auto p-4">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Clients by business unit</h3>
            <span className="text-xs text-slate-500">Phase columns count clients · click a number for the list</span>
          </div>
          <table className="w-full min-w-[56rem] text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">Business unit</th>
                <th className="py-2 pr-3 text-right">Clients</th>
                {BD_STAGES.map((s) => (
                  <th key={s} className="py-2 pr-3 text-right" title={BD_STAGE_LABELS[s]}>
                    {PHASE_SHORT[s]}
                  </th>
                ))}
                <th className="py-2 pr-3 text-right">No phase</th>
                <th className="py-2 pr-3 text-right">Open bids</th>
                <th className="py-2 pr-3 text-right">Pipeline</th>
                <th className="py-2 pr-3 text-right">Won</th>
                <th className="py-2 text-right">Won value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {byUnit
                .sort((a, b) => a.label.localeCompare(b.label))
                .map((g) => (
                  <tr key={g.key} className="hover:bg-slate-50">
                    <td className="py-1.5 pr-3">
                      <Link href={`/?tab=clients&bu=${g.key}`} className="link">
                        {g.label}
                      </Link>
                    </td>
                    <Num n={g.clients} href={list({ bu: g.key })} strong />
                    {[...BD_STAGES, null].map((s) => (
                      <Num key={s ?? "none"} n={phaseCount(g.key, s)} href={list({ bu: g.key, stage: s ?? "-" })} />
                    ))}
                    <Num n={g.open} />
                    <Money v={g.openValue} />
                    <Num n={g.won} />
                    <Money v={g.wonValue} last />
                  </tr>
                ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-200 font-semibold">
                <td className="py-1.5 pr-3">Total</td>
                <Num n={total?.clients ?? 0} strong />
                {[...BD_STAGES, null].map((s) => (
                  <Num key={s ?? "none"} n={rows.filter((r) => r.stage === s).length} />
                ))}
                <Num n={total?.open ?? 0} />
                <Money v={total?.openValue ?? 0} />
                <Num n={total?.won ?? 0} />
                <Money v={total?.wonValue ?? 0} last />
              </tr>
            </tfoot>
          </table>
        </section>
      )}

      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Breakdown title="By phase" groups={byPhase} href={(g) => list({ stage: g.key })} />
        <Breakdown title="By sector" groups={bySector} href={(g) => list({ industry: g.key })} />
        <Breakdown title="By territory" groups={byTerritory} href={(g) => list({ territory: g.key })} />
      </div>

      <section className="card overflow-x-auto p-4">
        <div className="mb-2 flex items-baseline justify-between">
          <h3 className="font-semibold text-navy">Clients</h3>
          <span className="text-xs text-slate-500">Largest open pipeline first · {rows.length} clients</span>
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-slate-500">No clients{unit ? ` in ${unit.name}` : ""} yet.</p>
        ) : (
          <div className="max-h-[28rem] overflow-y-auto">
            <table className="w-full min-w-[60rem] text-sm">
              <thead className="sticky top-0 bg-white">
                <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="py-2 pr-3">Client</th>
                  {!scoped && <th className="py-2 pr-3">Business unit</th>}
                  <th className="py-2 pr-3">Sector</th>
                  <th className="py-2 pr-3">Territory</th>
                  <th className="py-2 pr-3">Phase</th>
                  <th className="py-2 pr-3">Account owner</th>
                  <th className="py-2 pr-3 text-right">Open bids</th>
                  <th className="py-2 pr-3 text-right">Pipeline</th>
                  <th className="py-2 pr-3 text-right">Won</th>
                  <th className="py-2 text-right">Won value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {clients.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-1.5 pr-3">
                      <Link href={`/clients/${r.id}`} className="link">
                        {r.name}
                      </Link>
                      {r.status === "PENDING_REVIEW" && <span className="ml-1 text-xs text-amber-700">pending</span>}
                    </td>
                    {!scoped && <td className="py-1.5 pr-3 text-slate-600">{r.unit}</td>}
                    <td className="py-1.5 pr-3">{r.industry ?? <span className="text-slate-400">—</span>}</td>
                    <td className="py-1.5 pr-3">{r.territory ?? <span className="text-slate-400">—</span>}</td>
                    <td className="py-1.5 pr-3">{r.stage ? BD_STAGE_LABELS[r.stage] : <span className="text-slate-400">—</span>}</td>
                    <td className="py-1.5 pr-3">{r.owner ?? <span className="text-slate-400">—</span>}</td>
                    <Num n={r.open} />
                    <Money v={r.openValue} />
                    <Num n={r.won} />
                    <Money v={r.wonValue} last />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function Breakdown({ title, groups, href }: { title: string; groups: Group[]; href: (g: Group) => string }) {
  return (
    <section className="card p-4">
      <h3 className="mb-2 font-semibold text-navy">{title}</h3>
      {groups.length === 0 ? (
        <p className="text-sm text-slate-500">No clients yet.</p>
      ) : (
        <div className="max-h-[20rem] overflow-y-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-white">
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="py-1.5 pr-2" />
                <th className="py-1.5 pr-2 text-right">Clients</th>
                <th className="py-1.5 pr-2 text-right">Pipeline</th>
                <th className="py-1.5 text-right">Won</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {groups.map((g) => (
                <tr key={g.key} className="hover:bg-slate-50">
                  <td className={`py-1.5 pr-2 ${g.key === "-" ? "text-slate-500" : "text-slate-700"}`}>{g.label}</td>
                  <td className="py-1.5 pr-2 text-right tabular-nums">
                    <Link href={href(g)} className="font-semibold text-navy hover:underline">
                      {g.clients}
                    </Link>
                  </td>
                  <td className="py-1.5 pr-2 text-right tabular-nums" title={`${g.open} open bid${g.open === 1 ? "" : "s"}`}>
                    {g.open ? (
                      <>
                        {g.open} <span className="text-xs text-slate-500">{usdShort(g.openValue)}</span>
                      </>
                    ) : (
                      <span className="text-slate-300">0</span>
                    )}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {g.won ? (
                      <>
                        {g.won} <span className="text-xs text-slate-500">{usdShort(g.wonValue)}</span>
                      </>
                    ) : (
                      <span className="text-slate-300">0</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Num({ n, href, strong }: { n: number; href?: string; strong?: boolean }) {
  const body = n ? <span className={strong ? "font-semibold text-navy" : "text-slate-700"}>{n}</span> : <span className="text-slate-300">0</span>;
  return (
    <td className="py-1.5 pr-3 text-right tabular-nums">
      {href && n ? (
        <Link href={href} className="hover:underline">
          {body}
        </Link>
      ) : (
        body
      )}
    </td>
  );
}

function Money({ v, last }: { v: number; last?: boolean }) {
  return <td className={`py-1.5 text-right tabular-nums ${last ? "" : "pr-3"}`}>{v ? usdShort(v) : <span className="text-slate-300">—</span>}</td>;
}

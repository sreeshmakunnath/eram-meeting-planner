import Link from "next/link";
import { AutoSubmitSelect } from "@/components/auto-submit-select";
import { Donut, HeatTable, KpiTile, OrderedBars } from "@/components/dashboard-charts";
import { BatchPhaseTable } from "@/components/batch-phase-table";
import { scopeToBu, selectableBus } from "@/lib/access";
import { isSuperAdmin, type SessionUser } from "@/lib/auth";
import { usdShort } from "@/lib/bids";
import { clientOverview, groupClients, vendorRegOverview, type Group } from "@/lib/client-overview";
import { todayRiyadh } from "@/lib/meetings";
import { ACTIVITY_BUCKETS } from "@/lib/client-tags";
import { activityDays, LastActivity } from "@/components/last-activity";
import { stageOf, VENDOR_REG_LABEL, VENDOR_REG_STAGES, VENDOR_REG_STATUSES } from "@/lib/vendor-reg";
import { INDUSTRIES } from "@/lib/industries";
import { BD_STAGE_LABELS, BD_STAGES } from "@/lib/queries";

/** Short phase names for table headers. */
const PHASE_SHORT: Record<string, string> = {
  NOT_STARTED: "Not started",
  INTRODUCTION: "Ph 1 Intro & PQ",
  QUALIFIED: "Ph 2 Qualified",
  TENDERING: "Ph 3 Tendering",
  AWARDED: "Ph 4 Awarded",
  LOST_ON_HOLD: "Lost / hold",
};

/** Admin dashboard tab: every current client (not inactive) by unit, sector, territory and phase, with bids. */
export async function ClientsOverview({ me, bu, batch: rawBatch }: { me: SessionUser; bu?: string; batch?: string }) {
  const units = await selectableBus(me);
  const scoped = scopeToBu(me, Number(bu));
  const viewer = scoped ?? me;
  const unit = scoped ? units.find((u) => u.id === scoped.buIds[0]) : undefined;
  const [allRows, allRegs] = await Promise.all([clientOverview(viewer), vendorRegOverview(viewer)]);

  // Target batch: "-" = clients without one. Picking one narrows the whole tab to its clients.
  const batches = [...new Set(allRows.map((r) => r.batch).filter((b): b is string => !!b))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const batch = rawBatch === "-" || (rawBatch && batches.includes(rawBatch)) ? rawBatch : undefined;
  const inBatch = (b: string | null) => !batch || (batch === "-" ? !b : b === batch);
  const rows = allRows.filter((r) => inBatch(r.batch));
  const batchClientIds = new Set(rows.map((r) => r.id));
  const regs = batch ? allRegs.filter((r) => batchClientIds.has(r.clientId)) : allRegs;

  // Client list links: current clients (active and pending), in the picked unit and batch
  const list = (params: Record<string, string>) =>
    `/clients?${new URLSearchParams({ status: "CURRENT", ...(scoped ? { bu: String(scoped.buIds[0]) } : {}), ...(batch ? { batch } : {}), ...params })}`;
  const overviewHref = (b?: string) => `/?${new URLSearchParams({ tab: "clients", ...(scoped ? { bu: String(scoped.buIds[0]) } : {}), ...(b ? { batch: b } : {}) })}`;
  // Clients per target batch, by BD phase (only when no batch is picked)
  const batchRows = batch
    ? []
    : [...batches, "-"]
        .map((b) => {
          const mine = allRows.filter((r) => (b === "-" ? !r.batch : r.batch === b));
          const counts: Record<string, number> = {};
          for (const r of mine) counts[r.stage ?? "-"] = (counts[r.stage ?? "-"] ?? 0) + 1;
          const openValue = mine.reduce((a, r) => a + r.openValue, 0);
          const hrefs = Object.fromEntries([...BD_STAGES, "-"].map((st) => [st, list({ batch: b, stage: st })]));
          // The batch's account owners, each with their own phase counts (most clients first, no owner last)
          const byOwner = new Map<string, typeof mine>();
          for (const r of mine) {
            const k = r.ownerId ? String(r.ownerId) : "-";
            byOwner.set(k, [...(byOwner.get(k) ?? []), r]);
          }
          const ownerRows = [...byOwner.entries()]
            .map(([k, cs]) => {
              const oc: Record<string, number> = {};
              for (const r of cs) oc[r.stage ?? "-"] = (oc[r.stage ?? "-"] ?? 0) + 1;
              const ov = cs.reduce((a, r) => a + r.openValue, 0);
              return {
                key: k,
                label: k === "-" ? "No account owner" : (cs[0].owner ?? "—"),
                muted: k === "-",
                counts: oc,
                // the Clients list can't filter "no owner", so those numbers aren't links
                hrefs: k === "-" ? {} : Object.fromEntries([...BD_STAGES, "-"].map((st) => [st, list({ batch: b, owner: k, stage: st })])),
                open: cs.reduce((a, r) => a + r.open, 0),
                pipeline: ov ? usdShort(ov) : "",
              };
            })
            .sort((x, y) => Number(x.key === "-") - Number(y.key === "-") || Object.values(y.counts).reduce((m, n) => m + n, 0) - Object.values(x.counts).reduce((m, n) => m + n, 0) || x.label.localeCompare(y.label));
          return { key: b, label: b === "-" ? "No batch" : b, onlyHref: overviewHref(b), muted: b === "-", counts, hrefs: { ...hrefs, all: list({ batch: b }) }, open: mine.reduce((a, r) => a + r.open, 0), pipeline: openValue ? usdShort(openValue) : "", owners: ownerRows, n: mine.length };
        })
        .filter((r) => r.n > 0);
  const total = groupClients(rows, () => "all")[0];
  const decided = (total?.won ?? 0) + (total?.lost ?? 0);
  const byUnit = groupClients(rows, (r) => String(r.unitId)).map((g) => ({ ...g, label: rows.find((r) => String(r.unitId) === g.key)!.unit }));
  const phaseCount = (unitId: string, stage: string | null) => rows.filter((r) => String(r.unitId) === unitId && r.stage === stage).length;
  const bySector = groupClients(rows, (r) => r.industry, INDUSTRIES);
  const byTerritory = groupClients(rows, (r) => r.territory);
  const byPhase = groupClients(rows, (r) => r.stage, BD_STAGES).map((g) => ({ ...g, label: g.key === "-" ? "Not set" : BD_STAGE_LABELS[g.key] }));
  const clients = [...rows].sort((a, b) => b.openValue - a.openValue || b.open - a.open || b.wonValue - a.wonValue || a.name.localeCompare(b.name));
  const showUnits = !scoped && byUnit.length > 1;

  // Vendor registrations: by stage, and per person assigned
  const today = todayRiyadh();
  const regHref = (params: Record<string, string>) => `/reports/vendor-registrations?${new URLSearchParams({ ...params, ...(scoped ? { bu: String(scoped.buIds[0]) } : {}) })}`;
  const isLate = (r: (typeof regs)[number]) => !!r.dueDate && r.status !== "COMPLETED" && r.dueDate < today;
  const ongoing = regs.filter((r) => r.status !== "COMPLETED" && r.status !== "NOT_STARTED").length;
  const lateRegs = regs.filter(isLate).length;
  const unassigned = regs.filter((r) => !r.assigneeId && r.status !== "COMPLETED").length;
  const people = new Map<string, { key: string; label: string; href?: string; muted?: boolean; counts: Record<string, number>; late: number }>();
  for (const r of regs) {
    const key = r.assigneeId ? String(r.assigneeId) : "-";
    const p = people.get(key) ?? { key, label: r.assignee ?? "Unassigned", href: r.assigneeId ? `/people/${r.assigneeId}` : undefined, muted: !r.assigneeId, counts: {}, late: 0 };
    const st = stageOf(r.status);
    p.counts[st] = (p.counts[st] ?? 0) + 1;
    if (isLate(r)) p.late++;
    people.set(key, p);
  }
  const regPeople = [...people.values()].sort((a, b) => Number(a.key === "-") - Number(b.key === "-") || b.late - a.late || Object.values(b.counts).reduce((x, y) => x + y, 0) - Object.values(a.counts).reduce((x, y) => x + y, 0) || a.label.localeCompare(b.label));

  // Activity: how recently anything happened on each client
  const daysOf = new Map(rows.map((r) => [r.id, activityDays(r.lastActivity, today)]));
  const inBucket = (d: number | null, b: (typeof ACTIVITY_BUCKETS)[number]) => (b.key === "none" ? d === null : d !== null && d >= b.min && d <= b.max);
  const activityGroups = ACTIVITY_BUCKETS.map((b) => ({ ...b, n: rows.filter((r) => inBucket(daysOf.get(r.id) ?? null, b)).length }));
  const maxBucket = Math.max(1, ...activityGroups.map((g) => g.n));
  const recentlyActive = rows
    .filter((r) => r.lastActivity)
    .sort((a, b) => b.lastActivity!.getTime() - a.lastActivity!.getTime())
    .slice(0, 8);
  // Gone quiet: open bids or a BD phase under way, but nothing for over 30 days (or ever); largest pipeline first
  const quiet = rows
    .filter((r) => (r.open > 0 || (r.stage && r.stage !== "NOT_STARTED" && r.stage !== "LOST_ON_HOLD")) && ((daysOf.get(r.id) ?? Infinity) > 30))
    .sort((a, b) => b.openValue - a.openValue || (daysOf.get(b.id) ?? 1e9) - (daysOf.get(a.id) ?? 1e9))
    .slice(0, 8);

  // Clients per account owner, by BD phase
  const owners = new Map<string, { key: string; label: string; muted?: boolean; counts: Record<string, number>; open: number; openValue: number }>();
  for (const r of rows) {
    const key = r.ownerId ? String(r.ownerId) : "-";
    const o = owners.get(key) ?? { key, label: r.owner ?? "No account owner", muted: !r.ownerId, counts: {}, open: 0, openValue: 0 };
    const st = r.stage ?? "-";
    o.counts[st] = (o.counts[st] ?? 0) + 1;
    o.open += r.open;
    o.openValue += r.openValue;
    owners.set(key, o);
  }
  const ownerRows = [...owners.values()].sort((a, b) => Number(a.key === "-") - Number(b.key === "-") || Object.values(b.counts).reduce((x, y) => x + y, 0) - Object.values(a.counts).reduce((x, y) => x + y, 0) || a.label.localeCompare(b.label));

  return (
    <>
      {(units.length > 1 || batches.length > 0) && (
        <form className="mb-4 flex flex-wrap items-center gap-3">
          <input type="hidden" name="tab" value="clients" />
          {units.length > 1 && (
            <>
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
            </>
          )}
          {units.length <= 1 && scoped && <input type="hidden" name="bu" value={scoped.buIds[0]} />}
          {batches.length > 0 && (
            <>
              <label htmlFor="batch" className="text-sm font-semibold text-navy">
                Target batch
              </label>
              <AutoSubmitSelect id="batch" name="batch" defaultValue={batch ?? ""} className="input w-auto min-w-[10rem]">
                <option value="">All batches</option>
                {batches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
                <option value="-">No batch</option>
              </AutoSubmitSelect>
            </>
          )}
          {(unit || batch) && (
            <span className="text-sm text-slate-500">
              {[unit ? `${unit.name} only` : null, batch ? `${batch === "-" ? "clients without a target batch" : batch} only` : null].filter(Boolean).join(" · ")}.
            </span>
          )}
        </form>
      )}

      {batch && (
        <section className="card mb-4 p-4">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h3 className="font-semibold text-navy">
              {batch === "-" ? "Clients without a target batch" : `${batch}`}: progress by BD phase
            </h3>
            <span className="text-xs text-slate-500">
              {rows.length} client{rows.length === 1 ? "" : "s"}
              {rows.length > 0 &&
                ` · ${Math.round((100 * rows.filter((r) => r.stage && r.stage !== "NOT_STARTED" && r.stage !== "LOST_ON_HOLD").length) / rows.length)}% under way (Phase 1–4)`}{" "}
              ·{" "}
              <Link href={overviewHref()} className="link">
                All batches
              </Link>
            </span>
          </div>
          <OrderedBars
            items={[...BD_STAGES.map((s) => ({ key: s, label: BD_STAGE_LABELS[s], n: rows.filter((r) => r.stage === s).length, href: list({ stage: s }) })), { key: "-", label: "Phase not set", n: rows.filter((r) => !r.stage).length, href: list({ stage: "-" }) }]}
          />
        </section>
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

      <div className="mb-4 grid gap-4 lg:grid-cols-12">
        <section className="card p-4 lg:col-span-5 xl:col-span-4">
          <div className="mb-3 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Vendor registrations by stage</h3>
            <Link href={regHref({})} className="link text-sm">
              Report →
            </Link>
          </div>
          {regs.length === 0 ? (
            <p className="text-sm text-slate-500">No vendor registrations yet.</p>
          ) : (
            <>
              <Donut
                total={regs.length}
                centerLabel="registrations"
                items={VENDOR_REG_STAGES.map((g) => ({ key: g.key, label: g.label, color: g.color, n: regs.filter((r) => stageOf(r.status) === g.key).length, href: regHref({ stage: g.key }) }))}
              />
              <div className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                <Link href={regHref({ status: "OPEN" })} className="rounded-md bg-slate-50 px-2 py-1.5 hover:bg-slate-100">
                  <div className="text-lg font-semibold text-navy">{ongoing}</div>under way
                </Link>
                <Link href={regHref({ status: "OPEN" })} className="rounded-md bg-slate-50 px-2 py-1.5 hover:bg-slate-100">
                  <div className={`text-lg font-semibold ${lateRegs ? "text-red-600" : "text-navy"}`}>{lateRegs}</div>past due date
                </Link>
                <div className="rounded-md bg-slate-50 px-2 py-1.5">
                  <div className={`text-lg font-semibold ${unassigned ? "text-amber-700" : "text-navy"}`}>{unassigned}</div>open, unassigned
                </div>
              </div>
              <ul className="mt-3 flex flex-wrap gap-1.5 text-xs">
                {VENDOR_REG_STATUSES.map((st) => {
                  const n = regs.filter((r) => r.status === st).length;
                  return n ? (
                    <li key={st}>
                      <Link href={regHref({ status: st })} className="inline-block rounded-full border border-slate-200 px-2 py-0.5 text-slate-600 hover:border-brand/40">
                        {VENDOR_REG_LABEL[st]} <b className="text-navy">{n}</b>
                      </Link>
                    </li>
                  ) : null;
                })}
              </ul>
            </>
          )}
        </section>
        <section className="card p-4 lg:col-span-7 xl:col-span-8">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Vendor registrations by person</h3>
            <span className="text-xs text-slate-500">Assigned registrations per stage · darker = more</span>
          </div>
          {regPeople.length === 0 ? (
            <p className="text-sm text-slate-500">No vendor registrations yet.</p>
          ) : (
            <HeatTable
              columns={VENDOR_REG_STAGES.map((g) => ({ key: g.key, label: g.label }))}
              rows={regPeople}
              extra={[{ label: "Past due", value: (k) => { const n = people.get(k)?.late ?? 0; return n ? { text: String(n), tone: "font-semibold text-red-600" } : null; } }]}
            />
          )}
        </section>
      </div>

      {batchRows.length > 0 && (
        <section className="card mb-4 p-4">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Clients by target batch and phase</h3>
            <span className="text-xs text-slate-500">Click a batch to see its account owners and their progress · click a number for the clients · darker = more</span>
          </div>
          <BatchPhaseTable
            columns={[...BD_STAGES.map((st) => ({ key: st, label: PHASE_SHORT[st], title: BD_STAGE_LABELS[st] })), { key: "-", label: "No phase", title: "Phase not set" }]}
            rows={batchRows}
          />
        </section>
      )}

      <section className="card mb-4 p-4">
        <div className="mb-2 flex items-baseline justify-between">
          <h3 className="font-semibold text-navy">Clients by account owner and phase</h3>
          <span className="text-xs text-slate-500">Click a number for the clients · darker = more</span>
        </div>
        {ownerRows.length === 0 ? (
          <p className="text-sm text-slate-500">No clients yet.</p>
        ) : (
          <HeatTable
            columns={[...BD_STAGES.map((st) => ({ key: st, label: PHASE_SHORT[st], title: BD_STAGE_LABELS[st] })), { key: "-", label: "No phase" }]}
            rows={ownerRows}
            cellHref={(owner, stage) => (owner === "-" ? undefined : list({ owner, stage }))}
            extra={[
              { label: "Open bids", value: (k) => { const n = owners.get(k)?.open ?? 0; return n ? { text: String(n) } : null; } },
              { label: "Pipeline", value: (k) => { const v = owners.get(k)?.openValue ?? 0; return v ? { text: usdShort(v) } : null; } },
            ]}
          />
        )}
      </section>

      <div className="mb-4 grid gap-4 lg:grid-cols-12">
        <section className="card p-4 lg:col-span-4">
          <div className="mb-3 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Client activity</h3>
            <span className="text-xs text-slate-500">Last activity on each client</span>
          </div>
          <ul className="space-y-2 text-sm">
            {activityGroups.map((g) => (
              <li key={g.key}>
                <Link href={list({ activity: g.key })} className="group grid grid-cols-[7.5rem_1fr] items-center gap-3">
                  <span className="truncate text-slate-700 group-hover:underline">{g.label}</span>
                  <span className="flex items-center gap-2">
                    <span
                      className="h-4 rounded-r-[4px] group-hover:opacity-80"
                      style={{ width: `${(g.n / maxBucket) * 80}%`, minWidth: g.n ? 3 : 0, background: g.key === "none" ? "#94a3b8" : "#2E75B6" }}
                    />
                    <span className="font-semibold tabular-nums text-navy">{g.n}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-slate-500">Changes, meetings, tasks, bids, daily-log entries and vendor registration work. Uploads don&apos;t count.</p>
        </section>
        <section className="card p-4 lg:col-span-4">
          <h3 className="mb-2 font-semibold text-navy">Recently active</h3>
          {recentlyActive.length === 0 ? (
            <p className="text-sm text-slate-500">No activity yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {recentlyActive.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-1.5">
                  <Link href={`/clients/${r.id}`} className="link truncate" title={r.name}>
                    {r.name}
                  </Link>
                  <LastActivity at={r.lastActivity} today={today} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card p-4 lg:col-span-4">
          <h3 className="font-semibold text-navy">Gone quiet</h3>
          <p className="mb-2 text-xs text-slate-500">Open bids or a phase under way, but no activity for over 30 days</p>
          {quiet.length === 0 ? (
            <p className="text-sm text-slate-500">None: every client with open bids or a phase under way had activity in the last 30 days.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-sm">
              {quiet.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0">
                    <Link href={`/clients/${r.id}`} className="link block truncate" title={r.name}>
                      {r.name}
                    </Link>
                    <span className="block truncate text-xs text-slate-500">
                      {[r.open ? `${r.open} open bid${r.open === 1 ? "" : "s"} · ${usdShort(r.openValue)}` : null, r.stage ? PHASE_SHORT[r.stage] : null, r.owner].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <LastActivity at={r.lastActivity} today={today} />
                </li>
              ))}
            </ul>
          )}
        </section>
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

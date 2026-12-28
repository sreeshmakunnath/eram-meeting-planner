import { and, asc, eq, exists, ilike, or, sql, type SQL } from "drizzle-orm";
import { PdfButton } from "@/components/pdf-export";
import Link from "next/link";
import { pageHref, pageOf, Pager } from "@/components/pager";
import { AutoSubmitSelect } from "@/components/auto-submit-select";
import { Donut } from "@/components/dashboard-charts";
import { Badge, Empty, PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import { clientVisibleTo, selectableBus, teamOf, teamIds } from "@/lib/access";
import { isAdmin, isSuperAdmin, requireUser } from "@/lib/auth";
import { todayRiyadh } from "@/lib/meetings";
import {
  stageOf,
  VENDOR_REG_LABEL,
  VENDOR_REG_OPEN,
  VENDOR_REG_STAGES,
  VENDOR_REG_STATUSES,
  VENDOR_REG_TONE,
  type VendorRegStage,
  type VendorRegStatus,
} from "@/lib/vendor-reg";

const day = (s: string | Date) => new Date(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Riyadh" });

type Scope = "mine" | "team" | "all";
type Q = { scope?: Scope; status?: string | null; stage?: string | null; bu?: number | null; q?: string | null; assignee?: number | "none" | null };
type Stats = { total: number; open: number; hold: number; completed: number; overdue: number };
const blank = (): Stats => ({ total: 0, open: 0, hold: 0, completed: 0, overdue: 0 });

/**
 * Vendor registrations, three ways: assigned to me, assigned to my team (everyone under me in the reporting
 * lines), and — for Admins — everything on their business units' clients. Any of them can be narrowed to
 * one business unit, and without one the table at the bottom splits the numbers by unit; each unit opens to
 * its assignees. Picking an assignee (from that table or the filter) narrows everything to their registrations.
 */
export default async function VendorRegistrationReport(props: { searchParams: Promise<{ scope?: string; status?: string; stage?: string; bu?: string; mine?: string; page?: string; q?: string; all?: string; assignee?: string }> }) {
  const sp = await props.searchParams;
  const me = await requireUser();
  const admin = isAdmin(me);
  const vr = schema.vendorRegistrations;
  const [team, units] = await Promise.all([teamIds(me.id), selectableBus(me)]);

  const scopes: { key: Scope; label: string }[] = [
    { key: "mine", label: "With me" },
    ...(team.length ? [{ key: "team" as const, label: "My team" }] : []),
    ...(admin ? [{ key: "all" as const, label: isSuperAdmin(me) ? "All business units" : "All in my business units" }] : []),
  ];
  const asked = (sp.mine === "1" ? "mine" : sp.scope) as Scope | undefined;
  const scope: Scope = scopes.some((s) => s.key === asked) ? asked! : admin ? "all" : "mine";
  // "OPEN" = everything not completed
  const status = sp.status === "OPEN" || VENDOR_REG_STATUSES.includes(sp.status as VendorRegStatus) ? sp.status! : null;
  const stage = VENDOR_REG_STAGES.some((g) => g.key === sp.stage) ? (sp.stage as VendorRegStage) : null;
  const bu = units.find((u) => u.id === Number(sp.bu)) ?? null;
  // One person ("none" = unassigned). Applied after loading, so the per-person table still shows everyone.
  const assignee: number | "none" | null = scope === "mine" ? null : sp.assignee === "none" ? "none" : Number(sp.assignee) > 0 ? Number(sp.assignee) : null;

  const search = sp.q?.trim().slice(0, 100) || null;
  const where: (SQL | undefined)[] = [clientVisibleTo(me)];
  // Text search: the registration status in words, or the client
  if (search) {
    const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(or(ilike(vr.registrationStatus, like), ilike(schema.clients.name, like), ilike(schema.clients.clientCode, like)));
  }
  if (scope === "mine") where.push(eq(vr.assigneeId, me.id));
  if (scope === "team") where.push(sql`${vr.assigneeId} in ${teamOf(me.id)}`);
  if (bu)
    where.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(schema.clients)
          .where(and(eq(schema.clients.id, vr.clientId), eq(schema.clients.businessUnitId, bu.id))),
      ),
    );
  const loaded = await db
    .select({
      id: vr.id,
      clientId: vr.clientId,
      buId: schema.clients.businessUnitId,
      assigneeId: vr.assigneeId,
      client: schema.clients.name,
      title: vr.title,
      status: vr.status,
      registrationStatus: vr.registrationStatus,
      dueDate: vr.dueDate,
      updatedAt: vr.updatedAt,
      vendorCode: vr.vendorCode,
      assignee: schema.users.fullName,
    })
    .from(vr)
    .innerJoin(schema.clients, eq(vr.clientId, schema.clients.id))
    .leftJoin(schema.users, eq(vr.assigneeId, schema.users.id))
    .where(and(...where))
    .orderBy(sql`${vr.dueDate} asc nulls last`, asc(schema.clients.name));

  const rows = assignee == null ? loaded : loaded.filter((r) => (assignee === "none" ? r.assigneeId == null : r.assigneeId === assignee));
  const assigneeName = assignee === "none" ? "Unassigned" : assignee ? (loaded.find((r) => r.assigneeId === assignee)?.assignee ?? null) : null;

  const today = todayRiyadh();
  const overdue = (r: (typeof rows)[number]) => !!r.dueDate && r.status !== "COMPLETED" && r.dueDate < today;
  const isOpen = (s: VendorRegStatus) => VENDOR_REG_OPEN.includes(s);
  const shown = rows.filter((r) => (status === "OPEN" ? isOpen(r.status) : !status || r.status === status) && (!stage || stageOf(r.status) === stage));
  const pg = pageOf(sp.all ? "all" : sp.page, shown.length);
  const openCount = rows.filter((r) => isOpen(r.status)).length;
  const counts = VENDOR_REG_STATUSES.map((s) => [s, rows.filter((r) => r.status === s).length] as const);

  const href = (q: Q) => {
    const p = new URLSearchParams();
    const next = { scope, bu: bu?.id ?? null, q: search, assignee, ...q };
    if (next.scope !== (admin ? "all" : "mine")) p.set("scope", next.scope!);
    if (next.status) p.set("status", next.status);
    if (next.stage) p.set("stage", next.stage);
    if (next.bu) p.set("bu", String(next.bu));
    if (next.q) p.set("q", next.q);
    if (next.assignee) p.set("assignee", String(next.assignee));
    const s = p.toString();
    return `/reports/vendor-registrations${s ? `?${s}` : ""}`;
  };

  // Numbers per business unit (when no unit is picked) and, inside each, per assignee. Built from every
  // loaded registration, not just the picked assignee's, so the table always lists the whole team.
  const add = (st: Stats, r: (typeof loaded)[number]) => {
    st.total++;
    if (isOpen(r.status)) st.open++;
    if (r.status === "ON_HOLD") st.hold++;
    if (r.status === "COMPLETED") st.completed++;
    if (overdue(r)) st.overdue++;
  };
  type Person = Stats & { id: number | null; name: string };
  const peopleOf = (list: typeof loaded): Person[] => {
    const m = new Map<number | null, Person>();
    for (const r of list) {
      const p = m.get(r.assigneeId) ?? { ...blank(), id: r.assigneeId, name: r.assignee ?? "Unassigned" };
      add(p, r);
      m.set(r.assigneeId, p);
    }
    // Most pending first; unassigned last
    return [...m.values()].sort((x, y) => (x.id == null ? 1 : y.id == null ? -1 : y.open - x.open || y.total - x.total || x.name.localeCompare(y.name)));
  };
  const inMyUnits = (r: (typeof loaded)[number]) => units.some((u) => u.id === r.buId);
  const byBu =
    !bu && units.length > 1 && loaded.length
      ? [...units.map((u) => ({ id: u.id as number | null, name: u.name })), { id: null, name: "No business unit" }]
          .map((u) => {
            const list = loaded.filter((r) => (u.id == null ? !inMyUnits(r) : r.buId === u.id));
            const st = blank();
            for (const r of list) add(st, r);
            return { ...u, ...st, people: peopleOf(list) };
          })
          .filter((u) => u.total)
      : [];
  // With one unit picked (or only one to pick from): a flat per-assignee table.
  const byPerson = scope !== "mine" && !byBu.length && loaded.length ? peopleOf(loaded) : [];
  const personHref = (unit: number | null, id: number | null) => href({ bu: unit, assignee: id ?? "none", status: null, stage: null });
  const assigneeOptions = scope === "mine" ? [] : peopleOf(loaded);

  const scopeWord = assigneeName ? (assignee === "none" ? " without an assignee" : ` assigned to ${assigneeName}`) : scope === "mine" ? " assigned to you" : scope === "team" ? " assigned to your team" : "";

  return (
    <>
      <PageHeader
        title="Client vendor registrations"
        subtitle="Where ERAM stands as a registered vendor with each client"
        actions={
          <>
            {scopes.length > 1 && (
              <div className="flex gap-1 rounded-md bg-slate-100 p-1 text-sm">
                {scopes.map((s) => (
                  <Link key={s.key} href={href({ scope: s.key })} className={`rounded px-3 py-1 ${scope === s.key ? "bg-white shadow-sm" : "text-slate-600"}`}>
                    {s.label}
                  </Link>
                ))}
              </div>
            )}
            {admin && (
              <Link href="/reports/vendor-registrations/import" className="btn-secondary print:hidden">
                Import
              </Link>
            )}
            <PdfButton title="Client vendor registrations" />
          </>
        }
      />

      {(units.length > 1 || assigneeOptions.length > 0) && (
        <form className="mb-4 flex flex-wrap items-center gap-3">
          {scope !== (admin ? "all" : "mine") && <input type="hidden" name="scope" value={scope} />}
          {status && <input type="hidden" name="status" value={status} />}
          {stage && <input type="hidden" name="stage" value={stage} />}
          {search && <input type="hidden" name="q" value={search} />}
          {units.length > 1 ? (
            <>
              <label htmlFor="bu" className="text-sm font-semibold text-navy">
                Business unit
              </label>
              <AutoSubmitSelect id="bu" name="bu" defaultValue={bu ? String(bu.id) : ""} className="input w-auto min-w-[14rem]">
                <option value="">{isSuperAdmin(me) ? "All business units" : "All my business units"}</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </AutoSubmitSelect>
            </>
          ) : (
            bu && <input type="hidden" name="bu" value={bu.id} />
          )}
          {assigneeOptions.length > 0 && (
            <>
              <label htmlFor="assignee" className="text-sm font-semibold text-navy">
                Assigned to
              </label>
              <AutoSubmitSelect id="assignee" name="assignee" defaultValue={assignee ? String(assignee) : ""} className="input w-auto min-w-[14rem]">
                <option value="">Anyone</option>
                {assigneeOptions.map((p) => (
                  <option key={p.id ?? "none"} value={p.id ?? "none"}>
                    {p.name} ({p.total})
                  </option>
                ))}
              </AutoSubmitSelect>
              {assignee && (
                <Link href={href({ assignee: null })} className="text-sm text-slate-500 hover:text-navy hover:underline">
                  Clear
                </Link>
              )}
            </>
          )}
          <noscript>
            <button className="btn-secondary">Show</button>
          </noscript>
        </form>
      )}

      <div className="mb-4 grid gap-4 lg:grid-cols-12">
        <section className="card p-4 lg:col-span-4">
          <h3 className="mb-3 font-semibold text-navy">By stage</h3>
          <Donut
            total={rows.length}
            items={VENDOR_REG_STAGES.map((g) => ({
              key: g.key,
              label: g.label,
              color: g.color,
              n: rows.filter((r) => stageOf(r.status) === g.key).length,
              href: href({ stage: stage === g.key ? null : g.key, status: null }),
            }))}
          />
        </section>
        <section className="lg:col-span-8">
          <div className="flex flex-wrap gap-2">
            <Link href={href({ status: null, stage: null })} className={`card px-3 py-2 text-sm ${!status && !stage ? "ring-2 ring-brand" : ""}`}>
              <div className="text-xs text-slate-500">All</div>
              <div className="text-lg font-semibold text-navy">{rows.length}</div>
            </Link>
            <Link href={href({ status: "OPEN", stage: null })} className={`card px-3 py-2 text-sm ${status === "OPEN" ? "ring-2 ring-brand" : ""}`}>
              <div className="text-xs text-slate-500">Pending</div>
              <div className={`text-lg font-semibold ${openCount ? "text-amber-700" : "text-navy"}`}>{openCount}</div>
            </Link>
            {counts.map(([s, n]) => (
              <Link key={s} href={href({ status: s, stage: null })} className={`card px-3 py-2 text-sm ${status === s ? "ring-2 ring-brand" : ""}`}>
                <div className="text-xs text-slate-500">{VENDOR_REG_LABEL[s]}</div>
                <div className="text-lg font-semibold text-navy">{n}</div>
              </Link>
            ))}
          </div>
          {byBu.length > 0 && (
            <div className="card mt-4 overflow-x-auto text-sm">
              <StatsHead first="Business unit · assignee" />
              {byBu.map((b) => (
                <details key={b.id ?? "none"} className="group border-t border-slate-100" open={assignee != null && b.people.some((p) => (p.id ?? "none") === assignee)}>
                  <summary className={`${GRID} cursor-pointer list-none px-3 py-2 hover:bg-slate-50 [&::-webkit-details-marker]:hidden`}>
                    <span className="flex items-center gap-2 font-medium text-navy">
                      <span className="inline-block text-xs text-slate-400 transition-transform group-open:rotate-90">▶</span>
                      {b.name}
                      <span className="text-xs font-normal text-slate-400">{b.people.length} {b.people.length === 1 ? "person" : "people"}</span>
                    </span>
                    <Nums s={b} />
                  </summary>
                  <div className="bg-slate-50/60 pb-1">
                    {b.people.map((p) => (
                      <PersonRow key={p.id ?? "none"} p={p} href={personHref(b.id, p.id)} active={(p.id ?? "none") === assignee} />
                    ))}
                    {b.id != null && (
                      <Link href={href({ bu: b.id, assignee: null })} className="block px-3 py-1.5 pl-9 text-xs text-brand hover:underline">
                        Show all of {b.name} →
                      </Link>
                    )}
                  </div>
                </details>
              ))}
            </div>
          )}
          {byPerson.length > 0 && (
            <div className="card mt-4 overflow-x-auto text-sm">
              <StatsHead first="Assigned to" />
              {byPerson.map((p) => (
                <PersonRow key={p.id ?? "none"} p={p} href={personHref(bu?.id ?? null, p.id)} active={(p.id ?? "none") === assignee} flat />
              ))}
            </div>
          )}
        </section>
      </div>

      <form className="mb-3 flex flex-wrap items-center gap-2 print:hidden">
        {scope !== (admin ? "all" : "mine") && <input type="hidden" name="scope" value={scope} />}
        {status && <input type="hidden" name="status" value={status} />}
        {stage && <input type="hidden" name="stage" value={stage} />}
        {bu && <input type="hidden" name="bu" value={bu.id} />}
        {assignee && <input type="hidden" name="assignee" value={assignee} />}
        <input name="q" defaultValue={search ?? ""} placeholder="Search registration status or client, e.g. halted, mailed, ariba" className="input w-full sm:w-96" aria-label="Search registration status or client" />
        <button className="btn-primary">Search</button>
        {search && (
          <Link href={href({ q: null })} className="text-sm text-slate-500 hover:text-navy hover:underline">
            Clear search
          </Link>
        )}
      </form>

      <div className="card overflow-x-auto">
        {shown.length === 0 ? (
          <Empty>
            No {status === "OPEN" ? "pending " : ""}client vendor registrations
            {status && status !== "OPEN" ? ` with status ${VENDOR_REG_LABEL[status as VendorRegStatus]}` : ""}
            {stage ? ` (${VENDOR_REG_STAGES.find((g) => g.key === stage)!.label.toLowerCase()})` : ""}
            {scopeWord}
            {bu ? ` in ${bu.name}` : ""}
            {search ? ` matching "${search}"` : ""}.
          </Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Client</th>
                <th>Registration</th>
                <th>Status</th>
                <th>Registration status</th>
                <th>Assigned to</th>
                <th>Due</th>
                <th>Vendor code</th>
                <th>Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.slice(pg.from, pg.from + pg.size).map((r) => (
                <tr key={r.id}>
                  <td>
                    <Link href={`/clients/${r.clientId}?tab=vendor`} className="link">
                      {r.client}
                    </Link>
                  </td>
                  <td>{r.title}</td>
                  <td>
                    <Badge tone={VENDOR_REG_TONE[r.status]}>{VENDOR_REG_LABEL[r.status]}</Badge>
                  </td>
                  <td className="min-w-[12rem] max-w-xs whitespace-pre-wrap text-slate-600">{r.registrationStatus ?? <span className="text-slate-400">—</span>}</td>
                  <td>{r.assignee ?? <span className="text-slate-400">Unassigned</span>}</td>
                  <td className={`whitespace-nowrap ${overdue(r) ? "font-medium text-red-600" : ""}`}>{r.dueDate ? day(r.dueDate) : "—"}</td>
                  <td>{r.vendorCode ?? "—"}</td>
                  <td className="whitespace-nowrap text-xs text-slate-500">{day(r.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <Pager {...pg} total={shown.length} href={(n) => pageHref("/reports/vendor-registrations", sp, n)} />
    </>
  );
}

const GRID = "grid min-w-[40rem] grid-cols-[minmax(14rem,1fr)_repeat(5,5.5rem)] items-center gap-2";

function StatsHead({ first }: { first: string }) {
  return (
    <div className={`${GRID} px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500`}>
      <span>{first}</span>
      <span className="text-right">Total</span>
      <span className="text-right">Pending</span>
      <span className="text-right">On hold</span>
      <span className="text-right">Overdue</span>
      <span className="text-right">Completed</span>
    </div>
  );
}

function Nums({ s }: { s: Stats }) {
  return (
    <>
      <span className="text-right tabular-nums">{s.total}</span>
      <span className={`text-right tabular-nums ${s.open ? "font-semibold text-amber-700" : "text-slate-400"}`}>{s.open}</span>
      <span className="text-right tabular-nums">{s.hold}</span>
      <span className={`text-right tabular-nums ${s.overdue ? "font-semibold text-red-600" : "text-slate-400"}`}>{s.overdue}</span>
      <span className="text-right tabular-nums text-emerald-700">{s.completed}</span>
    </>
  );
}

/** One assignee's numbers; the whole row links to the list narrowed to them. */
function PersonRow({ p, href, active, flat }: { p: Stats & { id: number | null; name: string }; href: string; active: boolean; flat?: boolean }) {
  return (
    <Link href={href} className={`${GRID} border-t border-slate-100 px-3 py-1.5 hover:bg-white ${flat ? "" : "pl-9"} ${active ? "bg-brand/5 ring-1 ring-inset ring-brand" : ""}`}>
      <span className={p.id == null ? "italic text-slate-500" : "link"}>{p.name}</span>
      <Nums s={p} />
    </Link>
  );
}

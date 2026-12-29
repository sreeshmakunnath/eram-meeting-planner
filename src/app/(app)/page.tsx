import { and, asc, eq, exists, gte, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { PdfButton } from "@/components/pdf-export";
import Link from "next/link";
import { fmtDate, fmtDateTime, labelize, Notice, PageHeader, Tabs } from "@/components/ui";
import { db, schema } from "@/db";
import { clientVisibleTo, scopeToBu, selectableBus } from "@/lib/access";
import { recentActivity } from "@/lib/activity-feed";
import { taskStats, teamTaskStats } from "@/lib/task-stats";
import { AutoSubmitSelect } from "@/components/auto-submit-select";
import { isAdmin, isSuperAdmin, requireUser, type SessionUser } from "@/lib/auth";
import { BD_STAGE_LABELS, BD_STAGES } from "@/lib/queries";
import { meetingsBetween } from "@/lib/meeting-queries";
import { listTasks } from "@/lib/task-queries";
import { TaskMiniList } from "@/components/task-mini-list";
import { LogForm } from "./log/log-form";
import { logFormOptions } from "./log/options";
import { BuTable, Donut, KpiTile, MonthColumns, OrderedBars, StackedShare } from "@/components/dashboard-charts";
import { vendorRegCounts, vendorRegsPendingWith } from "@/lib/vendor-reg-stats";
import { VENDOR_REG_LABEL } from "@/lib/vendor-reg";
import { clientStatusRows, FLAGS, type Flag } from "@/lib/client-status";
import { orgStats } from "@/lib/org-stats";
import { bidMix } from "@/lib/bid-stats";
import { usdShort } from "@/lib/bids";
import { expiringDocs, listApprovalDocs } from "@/lib/approval-queries";
import { expiryBadge, expiryState } from "@/lib/approval-labels";
import { docApprovalsEnabled } from "@/lib/features";
import { clientsToApprove } from "@/lib/client-approval";
import { handoversToDecide } from "@/lib/bid-handovers";
import { ClientsOverview } from "./clients-overview";
import { RevenueAnalysisView, type AnalysisLink } from "@/components/revenue-analysis";
import { MONTH_NAMES } from "@/lib/revenue-labels";
import { pickYear, revenueAnalysis, targetGroups, yearOptions } from "@/lib/targets";
import { recentClients } from "@/lib/recent-clients";
import { OPEN_STATUSES, type TaskStatus } from "@/lib/tasks";
import { fmtDay, fmtPlainDate, fmtTime, involves, riyadh, STATUS_CHIP, STATUS_LABEL, todayRiyadh, visibleTo } from "@/lib/meetings";

function Tile({ label, value, href }: { label: string; value: number | string; href?: string }) {
  const body = (
    <div className="card h-full p-4 transition hover:border-brand/40">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-3xl font-bold text-navy">{value}</div>
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

const count = sql<number>`count(*)`.mapWith(Number);
const m = schema.meetings;

type DashboardParams = { denied?: string; tab?: string; bu?: string; batch?: string; year?: string; group?: string; view?: string; chart?: string };

export default async function Dashboard(props: { searchParams: Promise<DashboardParams> }) {
  const searchParams = await props.searchParams;
  const me = await requireUser();
  const admin = isAdmin(me);
  const sa = isSuperAdmin(me);
  const tab =
    admin && (searchParams.tab === "org" || searchParams.tab === "clients" || (sa && searchParams.tab === "revenue")) ? (searchParams.tab as "org" | "clients" | "revenue") : "mine";
  // One business unit for every overview tab: it stays picked when switching tabs, until Reset.
  const units = admin ? await selectableBus(me) : [];
  const scoped = admin ? scopeToBu(me, Number(searchParams.bu)) : null;
  const buId = scoped ? scoped.buIds[0] : null;
  const unit = buId ? units.find((u) => u.id === buId) : undefined;
  const bu = buId ? String(buId) : undefined;
  const tabHref = (t: string) => `/?${new URLSearchParams({ ...(t === "mine" ? {} : { tab: t }), ...(bu ? { bu } : {}) })}`.replace(/\?$/, "");
  const filtered = !!bu || !!searchParams.batch || !!searchParams.year || !!searchParams.group;
  const pdfTitle = { mine: undefined, org: sa ? "Organisation overview" : "Business unit overview", clients: "Clients overview", revenue: "Revenue analysis" }[tab];

  return (
    <>
      <PageHeader
        title={`Welcome, ${me.name.split(" ")[0]}`}
        subtitle={admin ? `Your work and the ${sa ? "organisation" : "business unit"} overview.` : "Your dashboard."}
        actions={pdfTitle ? <PdfButton title={unit ? `${pdfTitle} · ${unit.name}` : pdfTitle} orientation="landscape" /> : undefined}
      />
      {searchParams.denied && <Notice tone="error">That page is for Admins only.</Notice>}
      {admin && (
        <Tabs
          active={tabHref(tab)}
          items={[
            { href: tabHref("mine"), label: "My work" },
            { href: tabHref("org"), label: sa ? "Organisation overview" : "Business unit overview" },
            { href: tabHref("clients"), label: "Clients overview" },
            ...(sa ? [{ href: tabHref("revenue"), label: "Revenue analysis" }] : []),
          ]}
        />
      )}
      {tab !== "mine" && units.length > 1 && (
        <form className="mb-4 flex flex-wrap items-center gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
          <input type="hidden" name="tab" value={tab} />
          {tab === "revenue" && searchParams.year && <input type="hidden" name="year" value={searchParams.year} />}
          <label htmlFor="bu" className="text-sm font-semibold text-navy">
            Business unit
          </label>
          <AutoSubmitSelect id="bu" name="bu" defaultValue={bu ?? ""} className="input w-auto min-w-[14rem]">
            <option value="">{sa ? "All business units" : "All my business units"}</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </AutoSubmitSelect>
          <noscript>
            <button className="btn-secondary">Show</button>
          </noscript>
          <span className="text-sm text-slate-500">{unit ? `Every overview tab shows ${unit.name} only.` : "Applies to every overview tab."}</span>
          {filtered && (
            <Link href={`/?tab=${tab}`} className="link ml-auto text-sm">
              Reset filters
            </Link>
          )}
        </form>
      )}
      {tab === "org" ? (
        <OrgOverview me={me} bu={bu} />
      ) : tab === "clients" ? (
        <ClientsOverview me={me} bu={bu} batch={searchParams.batch} />
      ) : tab === "revenue" ? (
        <RevenueTab sp={searchParams} unit={unit} />
      ) : (
        <MyWork me={me} />
      )}
    </>
  );
}

/** Super Admin dashboard tab: the revenue analysis, for all units or the one picked above. */
async function RevenueTab({ sp, unit }: { sp: DashboardParams; unit?: { id: number; name: string } }) {
  const year = pickYear(sp.year);
  const allGroups = await targetGroups(year);
  const groupId = !unit && allGroups.some((g) => g.id === Number(sp.group)) ? Number(sp.group) : null;
  const a = await revenueAnalysis(year, groupId, unit?.id);
  const view = sp.view === "months" ? "months" : sp.view === "quarters" ? "quarters" : "overview";
  const byQuarter = sp.chart === "quarter";
  const href = (to: AnalysisLink) =>
    `/?${new URLSearchParams({
      tab: "revenue",
      ...(unit ? { bu: String(unit.id) } : {}),
      ...(sp.year ? { year: String(year) } : {}),
      ...((to.group ?? groupId) ? { group: String(to.group ?? groupId) } : {}),
      ...(to.view ? { view: to.view } : {}),
      ...(to.chart ? { chart: to.chart } : {}),
    })}`;
  const period = a.done ? `January–${MONTH_NAMES[a.done - 1]}` : "no month completed yet";

  return (
    <div className="space-y-4">
      <form className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="tab" value="revenue" />
        {unit && <input type="hidden" name="bu" value={unit.id} />}
        {view !== "overview" && <input type="hidden" name="view" value={view} />}
        {view === "overview" && byQuarter && <input type="hidden" name="chart" value="quarter" />}
        <label htmlFor="year" className="text-sm font-semibold text-navy">
          Year
        </label>
        <AutoSubmitSelect id="year" name="year" defaultValue={String(year)} className="input w-auto">
          {yearOptions().map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </AutoSubmitSelect>
        {!unit && allGroups.length > 1 && (
          <>
            <label htmlFor="group" className="text-sm font-semibold text-navy">
              Group
            </label>
            <AutoSubmitSelect id="group" name="group" defaultValue={groupId ? String(groupId) : ""} className="input w-auto">
              <option value="">All groups</option>
              {allGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </AutoSubmitSelect>
          </>
        )}
        <span className="text-sm text-slate-500">Year to date counts completed months ({period}).</span>
        <span className="ml-auto flex gap-3 text-sm">
          {unit && (
            <Link href={`/revenue?bu=${unit.id}&year=${year}`} className="link">
              {unit.name} revenue →
            </Link>
          )}
          <a href={`/api/targets/export?${new URLSearchParams({ year: String(year), ...(groupId ? { group: String(groupId) } : {}), ...(unit ? { bu: String(unit.id) } : {}) })}`} className="link">
            Export to Excel
          </a>
        </span>
      </form>
      <RevenueAnalysisView a={a} year={year} groupId={groupId} view={view} byQuarter={byQuarter} single={unit} href={href} />
    </div>
  );
}

const yearAgo = (today: string) => new Date(Date.parse(`${today}T00:00:00Z`) - 364 * 86400_000).toISOString().slice(0, 10);

/** Small bid card: open bids plus those closed in the last 12 months, by stage group. */
function BidsCard({ title, mix, link, linkLabel, href, empty, className }: {
  title: string;
  mix: Awaited<ReturnType<typeof bidMix>>;
  link: string;
  linkLabel: string;
  href: (group: string) => string;
  empty: string;
  className: string;
}) {
  return (
    <section className={`card p-4 ${className}`}>
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <h3 className="font-semibold text-navy">{title}</h3>
        <Link href={link} className="link shrink-0 text-xs">
          {linkLabel}
        </Link>
      </div>
      {mix.total === 0 ? (
        <p className="text-sm text-slate-500">{empty}</p>
      ) : (
        <>
          <Donut total={mix.total} centerLabel="bids" items={mix.groups.map((g) => ({ key: g.key, label: g.label, n: g.n, color: g.color, href: href(g.key) }))} />
          <p className="mt-2 text-xs text-slate-500">
            {mix.open} open · {usdShort(mix.openValue)} · weighted {usdShort(mix.weighted)}. Closed bids: issued in the last 12 months.
          </p>
        </>
      )}
    </section>
  );
}

async function MyWork({ me }: { me: SessionUser }) {
  const personal = { ...me, role: "USER" as const }; // "my" numbers, even for Admins
  const mine = involves(me.id); // and without a manager's team
  const today = todayRiyadh();
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay();
  const weekStart = riyadh(new Date(Date.parse(`${today}T00:00:00Z`) - dow * 86400_000).toISOString().slice(0, 10), "00:00");
  const weekEnd = new Date(weekStart.getTime() + 7 * 86400_000);
  const now = new Date();
  const [myGroupList, myWeek, upcoming, [briefsPending], [myActions], myOpen, team, watched, logOptions, toApprove, vendorPending, myBids, docsToSign, handovers, recent, docsExpiring] = await Promise.all([
    db
      .select({ id: schema.groups.id, name: schema.groups.name })
      .from(schema.groupMembers)
      .innerJoin(schema.groups, eq(schema.groupMembers.groupId, schema.groups.id))
      .where(eq(schema.groupMembers.userId, me.id))
      .orderBy(asc(schema.groups.name)),
    meetingsBetween(personal, weekStart, weekEnd, and(mine, notInArray(m.status, ["CANCELLED"]))),
    meetingsBetween(personal, now, new Date(now.getTime() + 7 * 86400_000), and(mine, inArray(m.status, ["SCHEDULED", "CONFIRMED"]))),
    db
      .select({ n: count })
      .from(m)
      .leftJoin(schema.meetingBriefs, eq(schema.meetingBriefs.meetingId, m.id))
      .where(
        and(
          mine,
          lt(m.startAt, now),
          notInArray(m.status, ["CANCELLED", "POSTPONED", "TO_BE_SCHEDULED"]),
          or(isNull(schema.meetingBriefs.id), eq(schema.meetingBriefs.status, "DRAFT")),
        ),
      ),
    db
      .select({ n: count })
      .from(m)
      .where(
        and(
          notInArray(m.status, ["COMPLETED", "CANCELLED"]),
          exists(
            db
              .select({ one: sql`1` })
              .from(schema.meetingActionOwners)
              .where(and(eq(schema.meetingActionOwners.meetingId, m.id), eq(schema.meetingActionOwners.userId, me.id))),
          ),
        ),
      ),
    listTasks(personal, { scope: "mine", bucket: "open" }, 1000),
    teamTaskStats(me),
    listTasks(me, { scope: "watching", bucket: "open" }, 1000),
    logFormOptions(me),
    clientsToApprove(me),
    vendorRegsPendingWith(me.id),
    bidMix(me, yearAgo(today), me.id), // bids I own or am on the team of
    docApprovalsEnabled() ? listApprovalDocs(me, "waiting") : [],
    handoversToDecide(me),
    recentClients(me),
    docApprovalsEnabled() ? expiringDocs(me, today) : { mine: [], all: 0 },
  ]);
  const myOverdue = myOpen.filter((t) => t.overdue);
  const in7 = new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
  const mySoon = myOpen.filter((t) => t.overdue || (t.dueDate && t.dueDate.slice(0, 10) < in7)).slice(0, 8);

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile label="My meetings this week" value={myWeek.length} href={`/meetings/calendar?user=${me.id}`} />
        <Tile label="My open tasks" value={myOpen.length} href="/tasks" />
        <Tile label="My overdue tasks" value={myOverdue.length} href="/tasks?bucket=overdue" />
        <Tile label="Briefs to write" value={briefsPending.n} href="/meetings?status=ALL" />
      </div>
      {recent.length > 0 && (
        <section className="card mb-4 px-4 py-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="font-semibold text-navy">Recent clients</h3>
            <span className="text-xs text-slate-500">Opened lately, or with a task for you or set by you</span>
          </div>
          {/* One row; more scroll sideways instead of making the page longer. */}
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {recent.map((r) => {
              const viaTask = !!r.task && (!r.viewedAt || r.at.getTime() !== r.viewedAt.getTime()); // the task is the latest reason
              const open = r.task && OPEN_STATUSES.includes(r.task.status as TaskStatus);
              const late = open && !!r.task!.dueDate && r.task!.dueDate.slice(0, 10) < today;
              return (
                <li key={r.id} className="shrink-0">
                  <Link href={`/clients/${r.id}${viaTask ? "?tab=tasks" : ""}`} className="block w-56 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm hover:border-brand/40">
                    <div className="truncate font-medium text-navy" title={r.name}>
                      {r.name}
                    </div>
                    <div className="truncate text-xs text-slate-500" title={r.task ? r.task.title : undefined}>
                      {viaTask && r.task ? (
                        <>
                          Task{r.task.mine ? "" : " you set"}: {r.task.title}
                          {open && r.task.dueDate && <span className={late ? "font-semibold text-red-600" : ""}> · due {fmtPlainDate(r.task.dueDate)}</span>}
                        </>
                      ) : (
                        <>Opened {ago(r.at)}</>
                      )}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {toApprove.length > 0 && (
        <section className="card mb-4 border-amber-200 bg-amber-50/50 px-4 py-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="font-semibold text-amber-900">
              Clients waiting for your approval <span className="ml-1 rounded-full bg-amber-200 px-2 py-0.5 text-xs">{toApprove.length === 50 ? "50+" : toApprove.length}</span>
            </h3>
            <Link href="/clients?status=PENDING_REVIEW" className="link text-sm">
              All pending →
            </Link>
          </div>
          {/* One row of cards; more scroll sideways instead of making the page longer. */}
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {toApprove.slice(0, 12).map((c) => (
              <li key={c.id} className="shrink-0">
                <Link href={`/clients/${c.id}`} className="block w-56 rounded-md border border-amber-200 bg-white px-3 py-2 text-sm hover:border-amber-400">
                  <div className="truncate font-medium text-navy">{c.name}</div>
                  <div className="truncate text-xs text-slate-500">
                    {[c.country, c.addedBy && `by ${c.addedBy}`, fmtDateTime(c.createdAt)].filter(Boolean).join(" · ")}
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {handovers.length > 0 && (
        <section className="card mb-4 border-amber-200 bg-amber-50/50 px-4 py-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="font-semibold text-amber-900">
              Bid handovers waiting for you <span className="ml-1 rounded-full bg-amber-200 px-2 py-0.5 text-xs">{handovers.length === 50 ? "50+" : handovers.length}</span>
            </h3>
            <Link href="/bids/handovers" className="link text-sm">
              Accept or decline →
            </Link>
          </div>
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {handovers.slice(0, 12).map((x) => (
              <li key={x.id} className="shrink-0">
                <Link href="/bids/handovers" className="block w-56 rounded-md border border-amber-200 bg-white px-3 py-2 text-sm hover:border-amber-400">
                  <div className="truncate font-medium text-navy">{x.bidTitle}</div>
                  <div className="truncate text-xs text-slate-500">{[`${x.fromUnit} → ${x.toUnit}`, x.requestedBy && `by ${x.requestedBy}`, fmtDateTime(x.createdAt)].filter(Boolean).join(" · ")}</div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {docsToSign.length > 0 && (
        <section className="card mb-4 border-amber-200 bg-amber-50/50 px-4 py-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="font-semibold text-amber-900">
              Documents waiting for your approval <span className="ml-1 rounded-full bg-amber-200 px-2 py-0.5 text-xs">{docsToSign.length}</span>
            </h3>
            <Link href="/approvals?tab=waiting" className="link text-sm">
              All →
            </Link>
          </div>
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {docsToSign.slice(0, 12).map((d) => (
              <li key={d.id} className="shrink-0">
                <Link href={`/approvals/${d.id}`} className="block w-56 rounded-md border border-amber-200 bg-white px-3 py-2 text-sm hover:border-amber-400">
                  <div className="truncate font-medium text-navy">{d.title}</div>
                  <div className="truncate text-xs text-slate-500">{[`from ${d.ownerName}`, fmtDateTime(d.sentAt)].join(" · ")}</div>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(docsExpiring.mine.length > 0 || docsExpiring.all > 0) && (
        <section className="card mb-4 border-red-200 bg-red-50/40 px-4 py-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold text-red-900">
              Documents expiring soon or expired{" "}
              {docsExpiring.mine.length > 0 && <span className="ml-1 rounded-full bg-red-100 px-2 py-0.5 text-xs">{docsExpiring.mine.length === 20 ? "20+" : docsExpiring.mine.length}</span>}
            </h3>
            <span className="flex gap-4 text-sm">
              {docsExpiring.mine.length > 0 && (
                <Link href="/approvals?tab=mine&expiry=attention" className="link">
                  Mine →
                </Link>
              )}
              {docsExpiring.all > 0 && (
                <Link href="/approvals?tab=all&expiry=attention" className="link">
                  {docsExpiring.all} across all users →
                </Link>
              )}
            </span>
          </div>
          {docsExpiring.mine.length > 0 && (
            <ul className="flex gap-2 overflow-x-auto pb-1">
              {docsExpiring.mine.map((d) => {
                const tag = expiryBadge(expiryState(d, today));
                return (
                  <li key={d.id} className="shrink-0">
                    <Link href={`/approvals/${d.id}`} className="block w-56 rounded-md border border-red-200 bg-white px-3 py-2 text-sm hover:border-red-400">
                      <div className="truncate font-medium text-navy">{d.title}</div>
                      <div className="truncate text-xs text-slate-500">
                        {fmtDate(d.expiresOn)}
                        {tag ? ` · ${tag.label}` : ""}
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      {vendorPending.length > 0 && (
        <section className="card mb-4 px-4 py-3">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h3 className="font-semibold text-navy">
              Client vendor registrations pending with me <span className="ml-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs">{vendorPending.length}</span>
            </h3>
            <Link href="/reports/vendor-registrations?scope=mine&status=OPEN" className="link text-sm">
              All mine →
            </Link>
          </div>
          {/* One row of cards; more scroll sideways instead of making the page longer. */}
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {vendorPending.map((v) => {
              const late = !!v.dueDate && v.dueDate < today;
              return (
                <li key={v.id} className="shrink-0">
                  <Link href={`/clients/${v.clientId}?tab=vendor`} className="block w-56 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm hover:border-brand/40">
                    <div className="truncate font-medium text-navy">{v.client}</div>
                    <div className="truncate text-xs text-slate-500">
                      {VENDOR_REG_LABEL[v.status]}
                      {v.dueDate && <span className={late ? "font-semibold text-red-600" : ""}> · due {fmtPlainDate(v.dueDate)}</span>}
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="card mb-4 px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-semibold text-navy">Log an activity (today)</h3>
          <Link href="/log" className="link text-sm">
            My daily log →
          </Link>
        </div>
        <LogForm options={logOptions} compact />
      </section>
      {/* Side by side on wide screens; long lists scroll inside their card so the page stays one screen. */}
      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-12">
        <section className="card flex flex-col xl:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
            <h3 className="font-semibold text-navy">My tasks — overdue & next 7 days</h3>
            <Link href="/tasks/new" className="link text-sm">
              + New task
            </Link>
          </div>
          <div className="max-h-[26rem] overflow-y-auto">
            <TaskMiniList rows={mySoon} empty="Nothing due in the next 7 days." />
          </div>
          {(myActions.n > 0 || watched.length > 0) && (
            <p className="mt-auto border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
              {myActions.n > 0 && <>You also own the next action on {myActions.n} open meeting{myActions.n === 1 ? "" : "s"}. </>}
              {watched.length > 0 && (
                <Link href="/tasks?scope=watching" className="link">
                  Watching {watched.length} open task{watched.length === 1 ? "" : "s"} →
                </Link>
              )}
            </p>
          )}
        </section>
        <section className="card p-4 xl:col-span-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="font-semibold text-navy">My next 7 days</h3>
            <Link href="/meetings/new" className="link text-sm">
              + New meeting
            </Link>
          </div>
          {upcoming.length ? (
            <ul className="max-h-[24rem] divide-y divide-slate-100 overflow-y-auto text-sm">
              {upcoming.map((u) => (
                <li key={u.id} className="flex items-center justify-between gap-3 py-2">
                  <span>
                    <Link href={`/meetings/${u.id}`} className="link">
                      {u.client ?? u.title}
                    </Link>
                    <span className="block text-xs text-slate-500">
                      {fmtDay(u.startAt)} · {fmtTime(u.startAt)}
                    </span>
                  </span>
                  <span className={`rounded border px-1.5 text-[11px] ${STATUS_CHIP[u.status]}`}>{STATUS_LABEL[u.status]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">No meetings booked in the next 7 days.</p>
          )}
        </section>
        <section className="card p-4 lg:col-span-2 xl:col-span-3">
          <h3 className="mb-2 font-semibold text-navy">My groups</h3>
          {myGroupList.length ? (
            <ul className="flex max-h-[24rem] flex-wrap gap-2 overflow-y-auto">
              {myGroupList.map((g) => (
                <li key={g.id}>
                  <Link href={`/groups/${g.id}`} className="inline-block rounded-full bg-brand-50 px-3 py-1 text-sm text-navy hover:bg-brand/10">
                    {g.name}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">You&apos;re not in any group yet.</p>
          )}
        </section>
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-12">
        <BidsCard
          title="My bids"
          mix={myBids}
          link="/bids?mine=1&stage=ALL"
          linkLabel="All my bids →"
          href={(g) => `/bids?mine=1&stage=${g}`}
          empty="You don't own or work on any bids."
          className={team.length ? "lg:col-span-5 xl:col-span-4" : "lg:col-span-6 xl:col-span-4"}
        />
        {team.length > 0 && (
          <section className="card p-4 lg:col-span-7 xl:col-span-8">
            <div className="mb-2 flex items-baseline justify-between">
              <h3 className="font-semibold text-navy">My team</h3>
              <Link href="/tasks?scope=team&bucket=open" className="link text-sm">
                All team tasks →
              </Link>
            </div>
            <div className="max-h-[16rem] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-white">
                  <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-4">Person</th>
                    <th className="py-2 pr-4 text-right">Open tasks</th>
                    <th className="py-2 pr-4 text-right">Overdue</th>
                    <th className="py-2 text-right">Completed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {team.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="py-1.5 pr-4 font-medium text-slate-700">
                        {p.name}
                        {!p.direct && <span className="ml-2 text-xs font-normal text-slate-400">via a reportee</span>}
                      </td>
                      {(
                        [
                          ["open", p.open, "text-navy"],
                          ["overdue", p.overdue, "text-red-600"],
                          ["completed", p.completed, "text-emerald-700"],
                        ] as const
                      ).map(([bucket, v, tone]) => (
                        <td key={bucket} className={`py-1.5 text-right tabular-nums ${bucket === "completed" ? "" : "pr-4"}`}>
                          {v ? (
                            <Link href={`/tasks?scope=all&bucket=${bucket}&user=${p.id}`} className={`font-semibold hover:underline ${tone}`}>
                              {v}
                            </Link>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>
    </>
  );
}

async function OrgOverview({ me, bu }: { me: SessionUser; bu?: string }) {
  const today = todayRiyadh();
  const now = new Date();
  // A picked business unit narrows every card to that unit; otherwise everything the Admin can see.
  const units = await selectableBus(me);
  const scoped = scopeToBu(me, Number(bu));
  const viewer = scoped ?? me;
  const unit = scoped ? units.find((u) => u.id === scoped.buIds[0]) : undefined;
  const q = (path: string) => (scoped ? `${path}${path.includes("?") ? "&" : "?"}bu=${scoped.buIds[0]}` : path);

  const [stages, org, [monthCount], [tbs], statusRows, tasks, upcoming, activity, vendor, bids] = await Promise.all([
    db.select({ stage: schema.clients.bdStage, n: count }).from(schema.clients).where(and(ne(schema.clients.status, "INACTIVE"), clientVisibleTo(viewer))).groupBy(schema.clients.bdStage),
    orgStats(viewer),
    db
      .select({ n: count })
      .from(m)
      .where(and(gte(m.startAt, riyadh(`${today.slice(0, 7)}-01`, "00:00")), lt(m.startAt, riyadh(new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1)).toISOString().slice(0, 10), "00:00")), notInArray(m.status, ["CANCELLED"]), visibleTo(viewer))),
    db.select({ n: count }).from(m).where(and(inArray(m.status, ["TO_BE_SCHEDULED", "POSTPONED"]), visibleTo(viewer))),
    clientStatusRows(viewer),
    taskStats(viewer, scoped?.buIds[0]), // same BU rule as the linked task lists
    meetingsBetween(viewer, now, new Date(now.getTime() + 7 * 86400_000), notInArray(m.status, ["CANCELLED", "POSTPONED"])),
    recentActivity(viewer, 15),
    vendorRegCounts(viewer),
    bidMix(viewer, yearAgo(today)), // only bids the Admin may see (or the picked unit's)
  ]);
  const stageCount = (s: string) => stages.find((x) => x.stage === s)?.n ?? 0;
  const flagCount = (f: Flag) => statusRows.filter((r) => r.flag === f).length;
  // Client status segments: state colours (good / warning / critical) then two neutrals; validated as an adjacent set.
  const flagColor: Record<Flag, string> = { BOOKED: "#0ca30c", TO_SCHEDULE: "#fab219", OVERDUE: "#d03b3b", NO_NEXT_STEP: "#898781", NO_MEETING: "#d6d4cc" };
  const kindLabel = { meeting: "Meeting", task: "Task", client: "Client" } as const;

  return (
    <>

      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <KpiTile
          label="Meetings held this month"
          value={org.heldThisMonth}
          delta={{ value: org.heldThisMonth - org.heldLastMonth, vs: "last month" }}
          href={q("/meetings?status=COMPLETED")}
        />
        <KpiTile label="Meetings held · 12 months" value={org.heldYear} note={`${org.upcoming7} booked in the next 7 days`} href="/meetings/calendar" />
        <KpiTile
          label="Active clients"
          value={org.clients.active}
          note={org.clients.pending ? <span className="font-semibold text-amber-700">{org.clients.pending} waiting for review</span> : `${org.clients.inactive} inactive`}
          href={q(org.clients.pending ? "/clients?status=PENDING_REVIEW" : "/clients")}
        />
        <KpiTile
          label="Active users"
          value={org.activeUsers}
          note={unit ? `In ${unit.name}` : `Across ${org.buRows.filter((b) => b.id !== null).length} business units`}
          href={q("/admin/users")}
        />
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2 xl:grid-cols-12">
        <BidsCard
          title="Bids"
          mix={bids}
          link={q("/bids/dashboard")}
          linkLabel="Bids dashboard →"
          href={(g) => q(`/bids/dashboard?tab=${g === "PREPARING" || g === "AWAITING" ? "pipeline" : "results"}`)}
          empty={`No bids${unit ? ` in ${unit.name}` : ""} yet.`}
          className="lg:col-span-2 xl:col-span-6"
        />
        <section className="card p-4 xl:col-span-3">
          <div className="mb-3 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Client status</h3>
            <Link href={q("/reports/client-status")} className="link text-xs">
              Full report →
            </Link>
          </div>
          <StackedShare
            total={statusRows.length}
            items={(["BOOKED", "TO_SCHEDULE", "OVERDUE", "NO_NEXT_STEP", "NO_MEETING"] as Flag[]).map((f) => ({
              key: f,
              label: FLAGS[f].label,
              n: flagCount(f),
              color: flagColor[f],
              href: q(`/reports/client-status?flag=${f}`),
            }))}
          />
        </section>
        <section className="card p-4 xl:col-span-3">
          <h3 className="mb-2 font-semibold text-navy">Needs attention</h3>
          <ul className="divide-y divide-slate-100 text-sm">
            {[
              { label: "Follow-ups overdue", n: flagCount("OVERDUE"), href: q("/reports/client-status?flag=OVERDUE"), tone: "text-red-700" },
              { label: "Overdue tasks", n: tasks.totals.overdue, href: q("/tasks?scope=all&bucket=overdue"), tone: "text-red-700" },
              { label: "Meetings to be scheduled", n: tbs.n, href: q("/meetings?status=TO_BE_SCHEDULED"), tone: "text-amber-700" },
              { label: "Clients waiting for review", n: org.clients.pending, href: q("/clients?status=PENDING_REVIEW"), tone: "text-amber-700" },
              { label: "Meetings this month (all)", n: monthCount.n, href: "/meetings/calendar", tone: "text-navy" },
            ].map((a) => (
              <li key={a.label}>
                <Link href={a.href} className="flex items-center justify-between py-2 hover:bg-slate-50">
                  <span className="text-slate-700">{a.label}</span>
                  <span className={`font-semibold tabular-nums ${a.n ? a.tone : "text-slate-400"}`}>{a.n}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-12">
        <section className="card p-4 lg:col-span-12 xl:col-span-8">
          <div className="mb-1 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Meetings held per month</h3>
            <span className="text-xs text-slate-500">Completed meetings, last 12 months</span>
          </div>
          <MonthColumns points={org.months} currentKey={org.thisMonth} />
        </section>
        <section className="card p-4 lg:col-span-12 xl:col-span-4">
          <div className="mb-3 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Client vendor registrations</h3>
            <Link href={q("/reports/vendor-registrations")} className="link text-xs">
              Full report →
            </Link>
          </div>
          {vendor.total === 0 ? (
            <p className="text-sm text-slate-500">No client vendor registrations{unit ? ` in ${unit.name}` : ""} yet.</p>
          ) : (
            <Donut
              total={vendor.total}
              items={vendor.stages.map((g) => ({ key: g.key, label: g.label, n: g.n, color: g.color, href: q(`/reports/vendor-registrations?stage=${g.key}`) }))}
            />
          )}
        </section>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-12">
        <section className="card p-4 lg:col-span-4 xl:col-span-3">
          <div className="mb-3 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Tasks</h3>
            <Link href="/reports/tasks" className="link text-xs">
              Task report →
            </Link>
          </div>
          <div className="grid grid-cols-3 gap-2 lg:grid-cols-1">
            {[
              { label: "Open", n: tasks.totals.open, href: q("/tasks?scope=all&bucket=open"), tone: "text-navy", note: null },
              { label: "Overdue", n: tasks.totals.overdue, href: q("/tasks?scope=all&bucket=overdue"), tone: "text-red-600", note: null },
              { label: "Completed", n: tasks.totals.completed, href: q("/tasks?scope=all&bucket=completed"), tone: "text-emerald-700", note: `${tasks.totals.completed30} in the last 30 days` },
            ].map((s) => (
              <Link key={s.label} href={s.href} className="rounded-md border border-slate-200 px-3 py-2 transition hover:border-brand/40">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{s.label}</div>
                <div className={`text-2xl font-bold tabular-nums ${s.n ? s.tone : "text-slate-400"}`}>{s.n}</div>
                {s.note && <div className="text-xs text-slate-500">{s.note}</div>}
              </Link>
            ))}
          </div>
        </section>
        <section className="card p-4 lg:col-span-8 xl:col-span-9">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Tasks by assignee</h3>
            <span className="text-xs text-slate-500">Click a number for the list · a task with several people counts for each</span>
          </div>
          {tasks.people.length === 0 ? (
            <p className="text-sm text-slate-500">No tasks assigned yet.</p>
          ) : (
            <div className="max-h-[16rem] overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-white">
                  <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-4">Assignee</th>
                    <th className="py-2 pr-4 text-right">Open</th>
                    <th className="py-2 pr-4 text-right">Overdue</th>
                    <th className="py-2 text-right">Completed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {tasks.people.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="py-1.5 pr-4 font-medium text-slate-700">{p.name}</td>
                      {(
                        [
                          ["open", p.open, "text-navy"],
                          ["overdue", p.overdue, "text-red-600"],
                          ["completed", p.completed, "text-emerald-700"],
                        ] as const
                      ).map(([bucket, v, tone]) => (
                        <td key={bucket} className={`py-1.5 text-right tabular-nums ${bucket === "completed" ? "" : "pr-4"}`}>
                          {v ? (
                            <Link href={q(`/tasks?scope=all&bucket=${bucket}&user=${p.id}`)} className={`font-semibold hover:underline ${tone}`}>
                              {v}
                            </Link>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-12">
        <section className="card p-4 lg:col-span-4 xl:col-span-3">
          <div className="mb-3 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">BD pipeline</h3>
            <span className="text-xs text-slate-500">Clients by stage (excl. inactive)</span>
          </div>
          <OrderedBars items={BD_STAGES.map((s) => ({ key: s, label: BD_STAGE_LABELS[s], n: stageCount(s), href: q(`/clients?stage=${s}&status=ALL`) }))} />
        </section>
        <section className="card p-4 lg:col-span-8 xl:col-span-4">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Upcoming meetings</h3>
            <span className="text-xs text-slate-500">Next 7 days</span>
          </div>
          {upcoming.length === 0 ? (
            <p className="text-sm text-slate-500">Nothing booked in the next 7 days.</p>
          ) : (
            <ul className="max-h-[18rem] divide-y divide-slate-100 overflow-y-auto text-sm">
              {upcoming.map((mt) => (
                <li key={mt.id}>
                  <Link href={`/meetings/${mt.id}`} className="flex items-start justify-between gap-3 py-2 hover:bg-slate-50">
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-slate-700">{mt.title}</span>
                      {mt.client && <span className="block truncate text-xs text-slate-500">{mt.client}</span>}
                    </span>
                    <span className="shrink-0 text-right text-xs text-slate-500">
                      {fmtDay(mt.startAt)}
                      <span className="block">{fmtTime(mt.startAt)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="card p-4 lg:col-span-12 xl:col-span-5">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Recent activity</h3>
            <span className="text-xs text-slate-500">Meetings, tasks and clients</span>
          </div>
          {activity.length === 0 ? (
            <p className="text-sm text-slate-500">No activity yet.</p>
          ) : (
            <ul className="max-h-[18rem] divide-y divide-slate-100 overflow-y-auto text-sm">
              {activity.map((a, i) => (
                <li key={`${a.kind}-${a.id}-${i}`}>
                  <Link href={a.href} className="flex items-start justify-between gap-3 py-2 hover:bg-slate-50">
                    <span className="min-w-0">
                      <span className="block truncate text-slate-700">
                        <b>{a.user ?? "System"}</b> · {labelize(a.action)}
                      </span>
                      <span className="block truncate text-xs text-slate-500">
                        {kindLabel[a.kind]}: {a.title}
                      </span>
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-xs text-slate-500">{fmtDateTime(a.at)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {!scoped && (
        <section className="card p-4">
          <div className="mb-2 flex items-baseline justify-between">
            <h3 className="font-semibold text-navy">Business units</h3>
            <span className="text-xs text-slate-500">Click a unit for its overview · bars compare units within each column</span>
          </div>
          <div className="max-h-[18rem] overflow-y-auto">
            <BuTable rows={org.buRows.map((r) => ({ ...r, href: r.id ? `/?tab=org&bu=${r.id}` : undefined }))} />
          </div>
        </section>
      )}
    </>
  );
}

/** "5 min ago", "3 h ago", "yesterday", "4 days ago", else the date. */
function ago(d: Date) {
  const min = Math.round((Date.now() - d.getTime()) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return fmtPlainDate(d.toISOString().slice(0, 10));
}

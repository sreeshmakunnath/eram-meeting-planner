import { asc, eq, inArray } from "drizzle-orm";
import Link from "next/link";
import { countActive, FilterBar, FilterField } from "@/components/filters";
import { Pager, pageHref, pageOf, PAGE_SIZE } from "@/components/pager";
import { Badge, Empty, fmtDate, fmtDateTime, Notice, PageHeader, Tabs } from "@/components/ui";
import { db, schema } from "@/db";
import { DOC_STATUS_LABEL, DOC_STATUS_TONE, EXPIRY_FILTERS, expiryBadge, expiryState, type ApprovalDocStatus, type ExpiryFilter } from "@/lib/approval-labels";
import { approvalsWaitingCount, expiryCounts, searchApprovalDocs, uploaderOptions, type ApprovalTab } from "@/lib/approval-queries";
import { isSuperAdmin, requireUser } from "@/lib/auth";
import { todayRiyadh } from "@/lib/meetings";

export const dynamic = "force-dynamic";

type SP = { tab?: string; msg?: string; q?: string; status?: string; bu?: string; by?: string; from?: string; to?: string; expiry?: string; page?: string };
const FILTER_KEYS = ["q", "status", "bu", "by", "from", "to", "expiry"] as const;
const STATUSES = Object.keys(DOC_STATUS_LABEL) as ApprovalDocStatus[];

export default async function ApprovalsPage(props: { searchParams: Promise<SP> }) {
  const me = await requireUser();
  const sp = await props.searchParams;
  const sa = isSuperAdmin(me);
  const today = todayRiyadh();
  const waiting = await approvalsWaitingCount(me.id);
  const asked = sp.tab as ApprovalTab | undefined;
  const tab: ApprovalTab = asked === "mine" || asked === "signed" || asked === "waiting" || (asked === "all" && sa) ? asked : waiting ? "waiting" : "mine";

  const status: ApprovalDocStatus | "" = STATUSES.includes(sp.status as ApprovalDocStatus) ? (sp.status as ApprovalDocStatus) : "";
  const expiry = (EXPIRY_FILTERS.some(([k]) => k === sp.expiry) ? sp.expiry : "") as ExpiryFilter;
  const filters = { q: sp.q, status, bu: sp.bu && /^\d+$/.test(sp.bu) ? Number(sp.bu) : null, by: tab === "all" ? sp.by : undefined, from: sp.from, to: sp.to, expiry };

  const { total } = await searchApprovalDocs(me, tab, filters, today, { from: 0, size: 0 });
  const pg = pageOf(sp.page, total, PAGE_SIZE);
  const [{ rows }, units, uploaders, counts] = await Promise.all([
    searchApprovalDocs(me, tab, filters, today, { from: pg.from, size: pg.size }),
    db
      .select({ id: schema.businessUnits.id, name: schema.businessUnits.name })
      .from(schema.businessUnits)
      .where(sa ? eq(schema.businessUnits.active, true) : inArray(schema.businessUnits.id, me.buIds.length ? me.buIds : [0]))
      .orderBy(asc(schema.businessUnits.name)),
    sa && tab === "all" ? uploaderOptions() : [],
    expiryCounts(me, tab, filters, today),
  ]);

  const params: Record<string, string | undefined> = { tab, ...Object.fromEntries(FILTER_KEYS.map((k) => [k, sp[k]])) };
  // Expiry is the chip row above the filters, not one of the bar's fields.
  const active = countActive(sp, (tab === "all" ? [...FILTER_KEYS] : FILTER_KEYS.filter((k) => k !== "by")).filter((k) => k !== "expiry"));
  /** The same list with another expiry chip (other filters kept, back to page 1). */
  const expiryHref = (k: string) => pageHref("/approvals", { ...params, expiry: k || undefined }, 1);
  // A new key whenever the address changes, so the bar's fields show the filters actually applied (e.g. after
  // switching tabs, which starts with no filters) instead of what was typed on the previous screen.
  const barKey = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
  const dateCol = tab === "signed" ? "You signed" : tab === "waiting" ? "Sent" : "Last change";

  return (
    <>
      <PageHeader
        title="Documents & Approvals"
        subtitle="Upload documents to keep them on record, or send a PDF to approvers in order: each approval stamps the approver's signature into their box."
        actions={
          <>
            <Link href="/verify" className="btn-secondary">
              Verify a document
            </Link>
            <Link href="/approvals/new" className="btn-primary">
              Upload document
            </Link>
          </>
        }
      />
      {sp.msg === "deleted" && <Notice tone="ok">Document deleted.</Notice>}
      <Tabs
        active={`/approvals?tab=${tab}`}
        items={[
          { href: "/approvals?tab=waiting", label: `Waiting for me${waiting ? ` (${waiting})` : ""}` },
          { href: "/approvals?tab=mine", label: "My documents" },
          { href: "/approvals?tab=signed", label: "Signed by me" },
          ...(sa ? [{ href: "/approvals?tab=all", label: "All documents" }] : []),
        ]}
      />
      <div className="mb-3 flex flex-wrap items-center gap-1.5 text-sm">
        <span className="mr-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Expiry</span>
        {EXPIRY_FILTERS.map(([k, l]) => {
          const on = expiry === k;
          const n = counts ? counts[(k || "all") as keyof typeof counts] : 0;
          const warn = (k === "attention" || k === "expired" || k === "soon") && n > 0 && !on;
          return (
            <Link
              key={k || "all"}
              href={expiryHref(k)}
              className={`rounded-full border px-3 py-1 ${on ? "border-brand bg-brand-50 font-semibold text-navy" : warn ? (k === "soon" ? "border-amber-300 bg-amber-50 text-amber-800 hover:border-amber-400" : "border-red-200 bg-red-50 text-red-800 hover:border-red-300") : "border-slate-200 bg-white text-slate-600 hover:border-brand/40"}`}
            >
              {k === "" ? "All" : l}
              <span className="ml-1.5 tabular-nums text-slate-400">{n}</span>
            </Link>
          );
        })}
      </div>
      <FilterBar key={barKey} clearHref={expiry ? `/approvals?tab=${tab}&expiry=${expiry}` : `/approvals?tab=${tab}`} active={active} keep={{ tab, expiry }}>
        <FilterField label="Search" size="lg">
          <input name="q" defaultValue={sp.q} placeholder="Title, file, reference, D-number, verify code" className="input" />
        </FilterField>
        <FilterField label="Status" size="sm">
          <select name="status" defaultValue={status} className="input">
            <option value="">All</option>
            {STATUSES.map((k) => (
              <option key={k} value={k}>
                {DOC_STATUS_LABEL[k]}
              </option>
            ))}
          </select>
        </FilterField>
        {tab === "all" && (
          <FilterField label="Uploaded by">
            <select name="by" defaultValue={sp.by ?? ""} className="input">
              <option value="">Anyone</option>
              <option value="me">Me</option>
              <option value="others">Others</option>
              {uploaders
                .filter((u) => u.id !== me.id)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          </FilterField>
        )}
        {units.length > 1 && (
          <FilterField label="Business unit" size="sm">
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
        <FilterField label="Uploaded from" size="sm">
          <input type="date" name="from" defaultValue={sp.from} className="input" />
        </FilterField>
        <FilterField label="Uploaded to" size="sm">
          <input type="date" name="to" defaultValue={sp.to} className="input" />
        </FilterField>
      </FilterBar>
      <div className="card overflow-x-auto">
        {rows.length === 0 ? (
          <Empty>
            {active
              ? "No documents match the filters."
              : tab === "waiting"
                ? "Nothing is waiting for your approval."
                : tab === "mine"
                  ? "You haven't uploaded any documents yet."
                  : tab === "signed"
                    ? "You haven't signed any documents yet."
                    : "No documents yet."}{" "}
            {tab === "mine" && !active && (
              <Link href="/approvals/new" className="link">
                Upload a document
              </Link>
            )}
          </Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Uploaded by</th>
                <th>Status</th>
                <th>Approval</th>
                <th>Expiry</th>
                <th>{dateCol}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const badge = expiryBadge(expiryState(r, today));
                return (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="max-w-[22rem]">
                      <Link href={`/approvals/${r.id}`} className="link block truncate font-medium">
                        {r.title}
                      </Link>
                      <span className="block truncate text-xs text-slate-500">
                        D{r.id}
                        {r.reference ? ` · Ref ${r.reference}` : ""} · {r.fileName}
                      </span>
                    </td>
                    <td className="whitespace-nowrap">
                      {r.ownerName}
                      <span className="block text-xs text-slate-500">{r.unitName}</span>
                    </td>
                    <td>
                      <Badge tone={DOC_STATUS_TONE[r.status]}>{DOC_STATUS_LABEL[r.status]}</Badge>
                    </td>
                    <td className="whitespace-nowrap text-sm">
                      {r.status === "STORED" ? (
                        <span className="text-slate-400">Not needed</span>
                      ) : r.steps ? (
                        <>
                          <span className="tabular-nums">
                            {r.approved} of {r.steps} signed
                          </span>
                          {r.status === "IN_PROGRESS" && r.currentApprover && <span className="block text-xs text-slate-500">With {r.currentApprover}</span>}
                        </>
                      ) : (
                        <span className="text-slate-400">No approvers yet</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-sm">
                      {r.expiresOn ? (
                        <>
                          <span className="text-slate-700">{fmtDate(r.expiresOn)}</span>
                          {badge && (
                            <span className="mt-0.5 block">
                              <Badge tone={badge.tone}>{badge.label}</Badge>
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap text-sm text-slate-600">{fmtDateTime(tab === "signed" ? r.mySignedAt : tab === "waiting" ? r.sentAt : r.updatedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <Pager page={pg.page} pages={pg.pages} size={pg.size} total={total} href={(p) => pageHref("/approvals", params, p)} />
    </>
  );
}

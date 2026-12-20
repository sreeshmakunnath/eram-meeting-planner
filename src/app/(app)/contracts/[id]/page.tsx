import { and, asc, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, fmtDateTime, labelize, Notice, PageHeader, Tabs } from "@/components/ui";
import { db, schema } from "@/db";
import { addContractDocument, deleteContract, removeContractDocument, saveContract } from "@/lib/actions/contracts";
import { requireUser } from "@/lib/auth";
import { BID_STAGE_LABEL, usd } from "@/lib/bids";
import { canDeleteContract, canEditContract, loadContract } from "@/lib/contract-access";
import { CONTRACT_DOC_KIND_LABEL, contractBadge, monthsBetween, PRICE_STRUCTURE_LABEL, type PriceStructure } from "@/lib/contracts";
import { fmtPlainDate, todayRiyadh } from "@/lib/meetings";
import { blobMode } from "@/lib/storage";
import { ContractForm } from "../contract-form";
import { ContractDocUpload } from "./doc-upload";

const TABS = ["overview", "documents", "activity"] as const;
const fileSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

export default async function ContractPage(props: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string; msg?: string }> }) {
  const [{ id: idStr }, sp] = await Promise.all([props.params, props.searchParams]);
  const id = Number(idStr);
  const me = await requireUser();
  const x = await loadContract(me, id);
  if (!x) notFound();
  const c = x.contract;
  const tab = TABS.includes(sp.tab as (typeof TABS)[number]) ? sp.tab! : "overview";

  const [canEdit, canDelete, documents, activity] = await Promise.all([
    canEditContract(me, x),
    canDeleteContract(me, x),
    db
      .select({ doc: schema.contractDocuments, by: schema.users.fullName })
      .from(schema.contractDocuments)
      .leftJoin(schema.users, eq(schema.users.id, schema.contractDocuments.uploadedById))
      .where(eq(schema.contractDocuments.contractId, id))
      .orderBy(asc(schema.contractDocuments.createdAt)),
    tab === "activity"
      ? db
          .select({ id: schema.auditLogs.id, at: schema.auditLogs.createdAt, action: schema.auditLogs.action, details: schema.auditLogs.details, user: schema.users.fullName })
          .from(schema.auditLogs)
          .leftJoin(schema.users, eq(schema.auditLogs.userId, schema.users.id))
          .where(and(eq(schema.auditLogs.entity, "contract"), eq(schema.auditLogs.entityId, id)))
          .orderBy(desc(schema.auditLogs.createdAt))
          .limit(100)
      : Promise.resolve([]),
  ]);

  const today = todayRiyadh();
  const badge = contractBadge(c, today);
  const monthsLeft = c.endDate ? monthsBetween(today, c.endDate) : null;
  const term = c.startDate && c.endDate ? monthsBetween(c.startDate, c.endDate) + 1 : null;
  const base = `/contracts/${id}`;

  return (
    <>
      <PageHeader
        title={c.title}
        subtitle={[`${x.clientName}${x.clientCode ? ` (${x.clientCode})` : ""}`, x.unitName, c.contractNo ? `Contract ${c.contractNo}` : null, c.poNo ? `PO ${c.poNo}` : null].filter(Boolean).join(" · ")}
        actions={
          <>
            <Link href="/contracts" className="btn-secondary">
              All contracts
            </Link>
            {canDelete && (
              <details className="relative">
                <summary className="btn-secondary cursor-pointer list-none text-red-700">Delete…</summary>
                <form action={deleteContract.bind(null, id)} className="absolute right-0 z-10 mt-1 w-64 rounded-md border border-slate-200 bg-white p-3 text-sm shadow-lg">
                  <p className="mb-2 text-slate-600">Delete this contract and its documents? The bid stays Won. This can&apos;t be undone.</p>
                  <button className="btn-danger w-full">Delete contract</button>
                </form>
              </details>
            )}
          </>
        }
      />
      {sp.msg === "created" && <Notice tone="ok">Contract created. Add the signed contract and other documents on the Documents tab.</Notice>}
      {sp.msg === "denied" && <Notice tone="error">Only the bid owner, the owner&apos;s managers and the unit&apos;s Admins can delete a contract.</Notice>}

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="card p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Status</div>
          <div className="mt-1.5">
            <Badge tone={badge.tone}>{badge.label}</Badge>
          </div>
          <div className="mt-1 text-xs text-slate-500">{c.completedDate ? `Ended ${fmtPlainDate(c.completedDate)}` : c.awardDate ? `Awarded ${fmtPlainDate(c.awardDate)}` : "Award date not set"}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Contract value</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-navy">{usd(c.awardedValue)}</div>
          <div className="text-xs text-slate-500">{c.priceStructure ? PRICE_STRUCTURE_LABEL[c.priceStructure as PriceStructure] : "USD, excluding VAT"}</div>
        </div>
        <div className="card p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Term</div>
          <div className="mt-1 text-lg font-bold text-navy">{c.startDate && c.endDate ? `${fmtPlainDate(c.startDate)} – ${fmtPlainDate(c.endDate)}` : "Dates not set"}</div>
          <div className={`text-xs ${badge.label === "Expired" ? "font-semibold text-red-600" : monthsLeft !== null && monthsLeft < 3 && badge.label !== "Completed" ? "font-semibold text-amber-700" : "text-slate-500"}`}>
            {[term ? `${term} months` : null, c.optionMonths ? `+${c.optionMonths} option` : null, monthsLeft !== null && monthsLeft >= 0 && !c.completedDate ? `${monthsLeft} month${monthsLeft === 1 ? "" : "s"} left` : null]
              .filter(Boolean)
              .join(" · ") || "—"}
          </div>
        </div>
        <div className="card p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Planned headcount</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-navy">{c.plannedHeadcount ?? "—"}</div>
          <div className="text-xs text-slate-500">{c.rotation ? `Rotation${c.rotationPattern ? ` ${c.rotationPattern}` : ""}` : "No rotation"}</div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-12">
        <div className="xl:col-span-9">
          <Tabs
            active={tab === "overview" ? base : `${base}?tab=${tab}`}
            items={[
              { href: base, label: "Overview" },
              { href: `${base}?tab=documents`, label: `Documents${documents.length ? ` (${documents.length})` : ""}` },
              { href: `${base}?tab=activity`, label: "Activity" },
            ]}
          />
          {!canEdit && <p className="mb-3 text-xs text-slate-500">Read only: the people who can edit the bid can edit its contract.</p>}
          {tab === "overview" && <ContractForm values={c} action={saveContract.bind(null, id)} canEdit={canEdit} submitLabel="Save" />}
          {tab === "documents" && (
            <div className="grid gap-4 lg:grid-cols-3">
              <section className={`card ${canEdit ? "lg:col-span-2" : "lg:col-span-3"}`}>
                {documents.length === 0 ? (
                  <p className="p-4 text-sm text-slate-500">No documents yet.{canEdit ? " Upload the signed contract, the award letter, the PO and any amendments." : ""}</p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {documents.map(({ doc: d, by }) => (
                      <li key={d.id} className="flex items-center justify-between gap-3 px-4 py-2.5">
                        <span className="min-w-0">
                          <span className="flex items-center gap-2">
                            <Badge tone="gray">{CONTRACT_DOC_KIND_LABEL[d.kind]}</Badge>
                            <a href={`/api/contracts/documents/${d.id}`} target="_blank" rel="noopener" className="link truncate font-medium">
                              {d.name}
                            </a>
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-slate-500">
                            {d.fileName} · {fileSize(d.sizeBytes)} · added {by ? `by ${by} ` : ""}on {fmtDateTime(d.createdAt)}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1">
                          <a href={`/api/contracts/documents/${d.id}?download=1`} className="rounded px-2 py-1 text-xs text-slate-600 hover:bg-slate-100">
                            Download
                          </a>
                          {canEdit && (
                            <form action={removeContractDocument.bind(null, id, d.id)}>
                              <button className="rounded px-2 py-1 text-xs text-slate-500 hover:bg-red-50 hover:text-red-700">Remove</button>
                            </form>
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              {canEdit && <ContractDocUpload contractId={id} action={addContractDocument.bind(null, id)} blob={blobMode()} />}
            </div>
          )}
          {tab === "activity" && (
            <section className="card">
              {activity.length === 0 ? (
                <p className="p-4 text-sm text-slate-500">No activity yet.</p>
              ) : (
                <ul className="max-h-[32rem] divide-y divide-slate-100 overflow-y-auto text-sm">
                  {activity.map((a) => {
                    const d = (a.details ?? {}) as { from?: string; to?: string; changed?: string[]; document?: string };
                    return (
                      <li key={a.id} className="flex items-start justify-between gap-4 px-4 py-2.5">
                        <span>
                          <b>{a.user ?? "System"}</b> · {labelize(a.action.replace(/^CONTRACT_/, ""))}
                          {d.from && d.to && (
                            <span className="text-slate-600">
                              : {d.from} → {d.to}
                            </span>
                          )}
                          {d.document && <span className="text-slate-600">: {d.document}</span>}
                          {d.changed?.length ? <span className="block text-xs text-slate-500">Changed: {d.changed.map((k) => labelize(k.replace(/([A-Z])/g, "_$1"))).join(", ")}</span> : null}
                        </span>
                        <span className="shrink-0 text-xs text-slate-500">{fmtDateTime(a.at)}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          )}
        </div>
        <aside className="space-y-4 xl:col-span-3 xl:pt-12">
          <section className="card p-4 text-sm">
            <h3 className="mb-2 font-semibold text-navy">From the bid</h3>
            <Link href={`/bids/${x.bid.id}`} className="link font-medium">
              {x.bid.title}
            </Link>
            <dl className="mt-2 space-y-1 text-slate-600">
              <div className="flex justify-between gap-2">
                <dt>Stage</dt>
                <dd>{BID_STAGE_LABEL[x.bid.stage]}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Bid value</dt>
                <dd className="tabular-nums">{usd(x.bid.bidValue)}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Owner</dt>
                <dd>{x.ownerName ?? "No owner"}</dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-slate-500">The contract has the same audience as its bid: the people who see and edit the bid see and edit this contract.</p>
          </section>
        </aside>
      </div>
    </>
  );
}

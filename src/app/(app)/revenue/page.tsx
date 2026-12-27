import Link from "next/link";
import { and, asc, desc, eq } from "drizzle-orm";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { AutoSubmitSelect } from "@/components/auto-submit-select";
import { ConfirmSubmitButton } from "@/components/confirm-submit";
import { Badge, Empty, PageHeader, Tabs, fmtDate } from "@/components/ui";
import { db, schema } from "@/db";
import { addUnitDocument, deleteUnitDocument, saveRevenue } from "@/lib/actions/revenue";
import { isSuperAdmin, requireAdmin } from "@/lib/auth";
import { usd } from "@/lib/bids";
import { MONTH_NAMES, MONTHS, UNIT_DOC_KIND_LABEL, UNIT_DOC_KINDS, type UnitDocKind } from "@/lib/revenue-labels";
import { type QuarterRow, lastOpenMonth, monthsDone, pctText, pctTone, pickYear, quarterFigures, revenueByUnit, revenueUnits, unitTargets, unitYearFigures, yearOptions } from "@/lib/targets";
import { UnitDocForm } from "./doc-form";

export const dynamic = "force-dynamic";

const fileSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

function Tile({ label, value, note, tone }: { label: string; value: string; note?: React.ReactNode; tone?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold ${tone ?? "text-navy"}`}>{value}</div>
      {note && <div className="text-xs text-slate-500">{note}</div>}
    </div>
  );
}

/** A unit's monthly revenue against its target, and its revenue sheets, reports and other documents. Unit Admins and Super Admins. */
export default async function RevenuePage(props: { searchParams: Promise<{ bu?: string; year?: string; tab?: string; month?: string; kind?: string }> }) {
  const me = await requireAdmin();
  const sp = await props.searchParams;
  const year = pickYear(sp.year);
  const units = await revenueUnits(me);
  if (!units.length)
    return (
      <div>
        <PageHeader title="Revenue" />
        <div className="card">
          <Empty>You aren&apos;t an Admin of any active business unit.</Empty>
        </div>
      </div>
    );
  const unit = units.find((u) => u.id === Number(sp.bu)) ?? units[0];
  const tab = sp.tab === "documents" ? "documents" : sp.tab === "quarterly" ? "quarterly" : "monthly";
  const base = `/revenue?bu=${unit.id}&year=${year}`;

  const target = (await unitTargets(year)).get(unit.id);
  const months = (await revenueByUnit([unit.id], year)).get(unit.id)!;
  const r = schema.unitRevenue;
  const notes = new Map((await db.select({ month: r.month, note: r.note }).from(r).where(and(eq(r.businessUnitId, unit.id), eq(r.year, year)))).map((x) => [x.month, x.note]));
  const done = monthsDone(year);
  const open = lastOpenMonth(year);
  const f = unitYearFigures(target?.annual ?? 0, months, done);
  const quarters = quarterFigures(f.monthly, months, done, open);

  const d = schema.unitDocuments;
  const docs = await db
    .select({ id: d.id, month: d.month, kind: d.kind, title: d.title, fileName: d.fileName, sizeBytes: d.sizeBytes, createdAt: d.createdAt, by: schema.users.fullName })
    .from(d)
    .leftJoin(schema.users, eq(schema.users.id, d.uploadedById))
    .where(and(eq(d.businessUnitId, unit.id), eq(d.year, year)))
    .orderBy(asc(d.month), desc(d.createdAt));
  const sheets = (m: number) => docs.filter((x) => x.kind === "REVENUE_SHEET" && x.month === m);

  return (
    <div>
      <PageHeader
        title={`Revenue · ${unit.name}`}
        subtitle={target ? `${year} target ${usd(target.annual)} (${target.sharePct}% of ${target.groupName}) · ${usd(target.annual / 12)} a month` : `No ${year} target set for this unit yet.`}
        actions={
          <form className="flex gap-2">
            {units.length > 1 ? (
              <AutoSubmitSelect name="bu" defaultValue={String(unit.id)} className="input w-auto min-w-[12rem]" aria-label="Business unit">
                {units.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </AutoSubmitSelect>
            ) : (
              <input type="hidden" name="bu" value={unit.id} />
            )}
            <AutoSubmitSelect name="year" defaultValue={String(year)} className="input w-auto" aria-label="Year">
              {yearOptions().map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </AutoSubmitSelect>
            {tab !== "monthly" && <input type="hidden" name="tab" value={tab} />}
          </form>
        }
      />

      <Tabs
        items={[
          { href: base, label: "Monthly revenue" },
          { href: `${base}&tab=quarterly`, label: "Quarterly" },
          { href: `${base}&tab=documents`, label: `Documents (${docs.length})` },
        ]}
        active={tab === "monthly" ? base : `${base}&tab=${tab}`}
      />

      {tab !== "documents" ? (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Tile label={`${year} target`} value={target ? usd(f.annual) : "—"} note={target ? `${usd(f.monthly)} a month` : isSuperAdmin(me) ? <Link className="text-brand hover:underline" href={`/targets?year=${year}`}>Set targets</Link> : "Set by the Super Admin"} />
            <Tile label="Target to date" value={target ? usd(f.ytdTarget) : "—"} note={done ? `January–${MONTH_NAMES[done - 1]}` : "No month completed yet"} />
            <Tile label="Revenue to date" value={usd(f.ytdRevenue)} note={f.missing ? `${f.missing} month${f.missing === 1 ? "" : "s"} not entered` : done ? "All months entered" : undefined} tone={f.missing ? "text-amber-700" : undefined} />
            <Tile
              label="Achieved"
              value={pctText(f.pct)}
              note={target && done ? `${f.gap >= 0 ? "+" : "−"}${usd(Math.abs(f.gap))} ${f.gap >= 0 ? "ahead of" : "behind"} target` : undefined}
              tone={f.pct == null ? undefined : f.pct >= 100 ? "text-emerald-700" : f.pct >= 80 ? "text-amber-700" : "text-red-700"}
            />
            <Tile label="Projected full year" value={f.projected == null ? "—" : usd(f.projected)} note={f.projected != null && target ? `${pctText((f.projected / f.annual) * 100)} of the year's target` : "Average so far × 12"} />
          </div>

          {tab === "quarterly" ? (
            <QuarterTable quarters={quarters} hasTarget={!!target} f={f} year={year} monthlyHref={base} />
          ) : (
          <div className="card overflow-x-auto p-4">
            {open === 0 ? (
              <Empty>{year} hasn&apos;t started yet. Revenue can be entered from January.</Empty>
            ) : (
              <ActionForm action={saveRevenue.bind(null, unit.id, year)}>
                <table className="w-full min-w-[52rem] text-sm">
                  <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
                    <tr className="border-b border-slate-200">
                      <th className="py-2 pr-2">Month</th>
                      <th className="px-2 py-2 text-right">Target</th>
                      <th className="w-44 px-2 py-2">Revenue (USD)</th>
                      <th className="px-2 py-2 text-right">Difference</th>
                      <th className="px-2 py-2 text-right">Achieved</th>
                      <th className="px-2 py-2">Note</th>
                      <th className="py-2 pl-2">Revenue sheet</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {MONTHS.map((label, i) => {
                      const m = i + 1;
                      const v = months[i];
                      const editable = m <= open;
                      const mTarget = target ? f.monthly : null;
                      const pct = v != null && mTarget ? (v / mTarget) * 100 : null;
                      const s = sheets(m);
                      return (
                        <tr key={m} className={editable ? "" : "text-slate-400"}>
                          <td className="py-1.5 pr-2 font-medium">
                            {MONTH_NAMES[i]}
                            {m === open && m > done && <span className="ml-1 text-xs font-normal text-slate-500">(this month)</span>}
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{mTarget == null ? "—" : usd(mTarget)}</td>
                          <td className="px-2 py-1">
                            {editable ? (
                              <input name={`rev_${m}`} className="input py-1 text-right tabular-nums" inputMode="decimal" defaultValue={v ?? ""} placeholder="—" aria-label={`${MONTH_NAMES[i]} revenue`} />
                            ) : (
                              <span className="block px-3 text-right">—</span>
                            )}
                          </td>
                          <td className={`px-2 py-1.5 text-right tabular-nums ${v != null && mTarget != null ? (v >= mTarget ? "text-emerald-700" : "text-red-700") : ""}`}>
                            {v != null && mTarget != null ? `${v >= mTarget ? "+" : "−"}${usd(Math.abs(v - mTarget))}` : ""}
                          </td>
                          <td className="px-2 py-1.5 text-right">{pct != null && <Badge tone={pctTone(pct)}>{pctText(pct)}</Badge>}</td>
                          <td className="px-2 py-1">{editable && <input name={`note_${m}`} className="input py-1" maxLength={500} defaultValue={notes.get(m) ?? ""} aria-label={`${MONTH_NAMES[i]} note`} />}</td>
                          <td className="py-1.5 pl-2">
                            {s.map((x) => (
                              <a key={x.id} href={`/api/revenue/documents/${x.id}`} target="_blank" rel="noreferrer" className="mr-2 block truncate text-brand hover:underline" title={x.fileName}>
                                {x.title}
                              </a>
                            ))}
                            {editable && (
                              <Link href={`${base}&tab=documents&month=${m}&kind=REVENUE_SHEET`} className="text-xs text-slate-500 hover:text-brand hover:underline">
                                {s.length ? "Add another" : "Attach"}
                              </Link>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="border-t-2 border-slate-200 font-semibold">
                    <tr>
                      <td className="py-2 pr-2">Year to date</td>
                      <td className="px-2 py-2 text-right tabular-nums">{target ? usd(f.ytdTarget) : "—"}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{usd(f.ytdRevenue)}</td>
                      <td className={`px-2 py-2 text-right tabular-nums ${target && done ? (f.gap >= 0 ? "text-emerald-700" : "text-red-700") : ""}`}>{target && done ? `${f.gap >= 0 ? "+" : "−"}${usd(Math.abs(f.gap))}` : ""}</td>
                      <td className="px-2 py-2 text-right">{f.pct != null && <Badge tone={pctTone(f.pct)}>{pctText(f.pct)}</Badge>}</td>
                      <td colSpan={2} className="py-2 pl-2 text-xs font-normal text-slate-500">
                        Full year so far: {usd(f.fullRevenue)}
                        {target ? ` of ${usd(f.annual)}` : ""}
                      </td>
                    </tr>
                  </tfoot>
                </table>
                <div className="mt-3 flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-500">One total per month in USD. Clear a box to remove that month&apos;s figure. Every change is recorded in the audit log.</span>
                  <SubmitButton>Save revenue</SubmitButton>
                </div>
              </ActionForm>
            )}
          </div>
          )}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_24rem]">
          <div className="card overflow-x-auto">
            {docs.length === 0 ? (
              <Empty>No documents for {year} yet.</Empty>
            ) : (
              <table className="w-full text-sm">
                <thead className="border-b border-slate-200 text-left text-[11px] uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-4 py-2">Month</th>
                    <th className="px-2 py-2">Type</th>
                    <th className="px-2 py-2">Title</th>
                    <th className="px-2 py-2">Uploaded</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {docs.map((x) => (
                    <tr key={x.id}>
                      <td className="px-4 py-2 whitespace-nowrap">{x.month ? MONTH_NAMES[x.month - 1] : "—"}</td>
                      <td className="px-2 py-2">
                        <Badge tone={x.kind === "REVENUE_SHEET" ? "blue" : x.kind === "MONTHLY_REPORT" ? "navy" : "gray"}>{UNIT_DOC_KIND_LABEL[x.kind]}</Badge>
                      </td>
                      <td className="px-2 py-2">
                        <a href={`/api/revenue/documents/${x.id}`} target="_blank" rel="noreferrer" className="font-medium text-brand hover:underline">
                          {x.title}
                        </a>
                        <div className="text-xs text-slate-500">
                          {x.fileName} · {fileSize(x.sizeBytes)}
                        </div>
                      </td>
                      <td className="px-2 py-2 text-xs text-slate-500">
                        {fmtDate(x.createdAt)}
                        {x.by && <div>{x.by}</div>}
                      </td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        <a href={`/api/revenue/documents/${x.id}?download=1`} className="mr-3 text-xs text-slate-600 hover:underline">
                          Download
                        </a>
                        <form action={deleteUnitDocument.bind(null, x.id)} className="inline">
                          <ConfirmSubmitButton variant="secondary" title={`Delete ${x.title}?`} body={<p>The file is removed from storage. This can&apos;t be undone.</p>} confirm="Delete">
                            Delete
                          </ConfirmSubmitButton>
                        </form>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="card h-fit p-4">
            <h2 className="mb-3 font-semibold text-navy">Add a document</h2>
            <UnitDocForm
              action={addUnitDocument.bind(null, unit.id)}
              buId={unit.id}
              year={year}
              unitName={unit.name}
              initialKind={UNIT_DOC_KINDS.includes(sp.kind as UnitDocKind) ? (sp.kind as UnitDocKind) : undefined}
              initialMonth={Number(sp.month) >= 1 && Number(sp.month) <= 12 ? Number(sp.month) : undefined}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/** The year by calendar quarter, worked out from the monthly figures (entered on the Monthly revenue tab). */
function QuarterTable({ quarters, hasTarget, f, year, monthlyHref }: { quarters: QuarterRow[]; hasTarget: boolean; f: ReturnType<typeof unitYearFigures>; year: number; monthlyHref: string }) {
  return (
    <div className="card overflow-x-auto p-4">
      <table className="w-full min-w-[48rem] text-sm">
        <thead className="text-left text-[11px] uppercase tracking-wide text-slate-500">
          <tr className="border-b border-slate-200">
            <th className="py-2 pr-2">Quarter</th>
            <th className="px-2 py-2 text-right">Target</th>
            <th className="px-2 py-2 text-right">Revenue</th>
            <th className="px-2 py-2 text-right">Difference</th>
            <th className="px-2 py-2 text-right">Achieved</th>
            <th className="py-2 pl-2">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {quarters.map((x) => {
            const judged = hasTarget && x.doneIn > 0;
            return (
              <tr key={x.q} className={x.state === "ahead" ? "text-slate-400" : ""}>
                <td className="py-2 pr-2 font-medium">
                  {x.label} <span className="text-xs font-normal text-slate-500">{x.span}</span>
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{hasTarget ? usd(x.target) : "—"}</td>
                <td className="px-2 py-2 text-right tabular-nums">{x.state === "ahead" && !x.entered ? "—" : usd(x.revenue)}</td>
                <td className={`px-2 py-2 text-right tabular-nums ${judged ? (x.gap >= 0 ? "text-emerald-700" : "text-red-700") : ""}`}>{judged ? `${x.gap >= 0 ? "+" : "−"}${usd(Math.abs(x.gap))}` : ""}</td>
                <td className="px-2 py-2 text-right">{judged && x.pct != null && <Badge tone={pctTone(x.pct)}>{pctText(x.pct)}</Badge>}</td>
                <td className="py-2 pl-2 text-xs text-slate-500">
                  {x.state === "done" ? "Complete" : x.state === "current" ? (x.doneIn ? `Under way: ${x.doneIn} of 3 months completed, judged on those` : "Under way: no month completed yet") : "Not started"}
                  {x.missing > 0 && <span className="ml-1 font-medium text-amber-700">· {x.missing} month{x.missing === 1 ? "" : "s"} not entered</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot className="border-t-2 border-slate-200 font-semibold">
          <tr>
            <td className="py-2 pr-2">Year to date</td>
            <td className="px-2 py-2 text-right tabular-nums">{hasTarget ? usd(f.ytdTarget) : "—"}</td>
            <td className="px-2 py-2 text-right tabular-nums">{usd(f.ytdRevenue)}</td>
            <td className={`px-2 py-2 text-right tabular-nums ${hasTarget && f.ytdTarget ? (f.gap >= 0 ? "text-emerald-700" : "text-red-700") : ""}`}>{hasTarget && f.ytdTarget ? `${f.gap >= 0 ? "+" : "−"}${usd(Math.abs(f.gap))}` : ""}</td>
            <td className="px-2 py-2 text-right">{f.pct != null && <Badge tone={pctTone(f.pct)}>{pctText(f.pct)}</Badge>}</td>
            <td className="py-2 pl-2 text-xs font-normal text-slate-500">
              Full year so far: {usd(f.fullRevenue)}
              {hasTarget ? ` of ${usd(f.annual)}` : ""}
            </td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-3 text-xs text-slate-500">
        Calendar quarters of {year}, added up from the monthly figures. A quarter&apos;s target is three months&apos; target. To change a figure, use{" "}
        <Link href={monthlyHref} className="text-brand hover:underline">
          Monthly revenue
        </Link>
        .
      </p>
    </div>
  );
}

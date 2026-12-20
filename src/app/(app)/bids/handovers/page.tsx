import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, Empty, fmtDateTime, PageHeader, Tabs } from "@/components/ui";
import { acceptHandover, cancelHandover, declineHandover } from "@/lib/actions/bid-handovers";
import { isAdmin, requireUser } from "@/lib/auth";
import { creditReport, incomingHandovers, outgoingHandovers } from "@/lib/bid-handovers";
import { BID_STAGE_LABEL, BID_STAGE_TONE, usd } from "@/lib/bids";
import { fmtPlainDate } from "@/lib/meetings";

export default async function HandoversPage(props: { searchParams: Promise<{ tab?: string }> }) {
  const sp = await props.searchParams;
  const me = await requireUser();
  const tab = sp.tab === "credit" ? "credit" : "pending";
  const [incoming, outgoing, credit] = await Promise.all([
    tab === "pending" && isAdmin(me) ? incomingHandovers(me) : Promise.resolve([]),
    tab === "pending" ? outgoingHandovers(me) : Promise.resolve([]),
    tab === "credit" ? creditReport(me) : Promise.resolve([]),
  ]);

  return (
    <>
      <PageHeader
        title="Bid handovers"
        subtitle="Leads handed from one business unit to another (e.g. BD to the delivering unit), and the credit for them."
        actions={
          <Link href="/bids" className="btn-secondary">
            All bids
          </Link>
        }
      />
      <Tabs
        active={tab === "credit" ? "/bids/handovers?tab=credit" : "/bids/handovers"}
        items={[
          { href: "/bids/handovers", label: `Waiting${incoming.length + outgoing.length ? ` (${incoming.length + outgoing.length})` : ""}` },
          { href: "/bids/handovers?tab=credit", label: "BD credit" },
        ]}
      />

      {tab === "pending" && (
        <div className="grid gap-4 xl:grid-cols-3">
          <section className="space-y-4 xl:col-span-2">
            <h2 className="font-semibold text-navy">To accept {isAdmin(me) ? "" : "(Admins of the receiving unit)"}</h2>
            {incoming.length === 0 ? (
              <div className="card">
                <Empty>No handovers waiting for your units.</Empty>
              </div>
            ) : (
              incoming.map((x) => (
                <article key={x.id} className="card p-4 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-navy">{x.bid.title}</div>
                      <div className="text-xs text-slate-500">
                        {x.bid.client} · {x.bid.country} · from {x.fromUnit} ({x.fromOwner ?? "no owner"}) to <b>{x.toUnit}</b> · asked by{" "}
                        {x.requestedBy ?? "—"}, {fmtDateTime(x.createdAt)}
                      </div>
                    </div>
                    <div className="text-right">
                      <Badge tone={BID_STAGE_TONE[x.bid.stage]}>{BID_STAGE_LABEL[x.bid.stage]}</Badge>
                      <div className="mt-1 text-xs text-slate-500">
                        {usd(x.bid.value)} · closes {fmtPlainDate(x.bid.closingDate)}
                      </div>
                    </div>
                  </div>
                  {x.note && <p className="mt-2 rounded bg-slate-50 px-3 py-2 text-slate-700">{x.note}</p>}
                  <div className="mt-3 grid gap-4 lg:grid-cols-3">
                    <ActionForm action={acceptHandover.bind(null, x.id)} className="space-y-2 lg:col-span-2">
                      <span className="label">Client record in {x.toUnit}</span>
                      <select
                        name="clientId"
                        className="input"
                        required
                        defaultValue={x.matches.exact ? String(x.matches.exact.id) : x.matches.similar.length ? "" : "new"}
                      >
                        <option value="">Pick…</option>
                        <option value="new">
                          + Add &quot;{x.bid.client}&quot; as a new client of {x.toUnit}
                        </option>
                        {(x.matches.exact || x.matches.similar.length > 0) && (
                          <optgroup label="Same or similar name">
                            {[...(x.matches.exact ? [x.matches.exact] : []), ...x.matches.similar].map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        <optgroup label={`All clients of ${x.toUnit}`}>
                          {x.clients.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                      {x.matches.similar.length > 0 && !x.matches.exact && (
                        <label className="flex items-center gap-2 text-xs text-slate-600">
                          <input type="checkbox" name="confirmDifferent" /> Adding new: it&apos;s a different company from{" "}
                          {x.matches.similar.map((c) => c.name).join(", ")}
                        </label>
                      )}
                      <span className="label">New owner</span>
                      <select name="ownerId" className="input" required defaultValue="">
                        <option value="">Pick…</option>
                        {x.members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                      <input name="note" className="input" maxLength={1000} placeholder="Note back to the sender (optional)" />
                      <SubmitButton>Accept into {x.toUnit}</SubmitButton>
                      <p className="text-xs text-slate-500">
                        The bid&apos;s contact and project are copied to the client record when missing. {x.fromUnit} keeps its own record and a read-only view
                        of the bid.
                      </p>
                    </ActionForm>
                    <ActionForm action={declineHandover.bind(null, x.id)} className="space-y-2 border-slate-100 lg:border-l lg:pl-4">
                      <span className="label">Decline</span>
                      <textarea name="reason" className="input" rows={3} required maxLength={1000} placeholder="Why (sent to the sender)" />
                      <SubmitButton variant="danger">Decline</SubmitButton>
                    </ActionForm>
                  </div>
                </article>
              ))
            )}
          </section>
          <section className="space-y-2">
            <h2 className="font-semibold text-navy">Sent, waiting</h2>
            <div className="card">
              {outgoing.length === 0 ? (
                <Empty>Nothing waiting.</Empty>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {outgoing.map((x) => (
                    <li key={x.id} className="flex items-center justify-between gap-2 px-4 py-2.5">
                      <span className="min-w-0">
                        <Link href={`/bids/${x.bidId}`} className="link block truncate">
                          {x.bidTitle}
                        </Link>
                        <span className="text-xs text-slate-500">
                          {x.fromUnit} → {x.toUnit} · {fmtDateTime(x.createdAt)}
                        </span>
                      </span>
                      <form action={cancelHandover.bind(null, x.id)}>
                        <button className="rounded px-2 py-1 text-xs text-slate-500 hover:bg-red-50 hover:text-red-700">Cancel</button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        </div>
      )}

      {tab === "credit" && (
        <section className="card overflow-x-auto">
          {credit.length === 0 ? (
            <Empty>No handed-over leads among the bids you can see yet.</Empty>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2">Originated by</th>
                  <th className="px-4 py-2">Unit</th>
                  <th className="px-4 py-2 text-right">Bids raised</th>
                  <th className="px-4 py-2 text-right">Waiting</th>
                  <th className="px-4 py-2 text-right">Handed over</th>
                  <th className="px-4 py-2 text-right">Won</th>
                  <th className="px-4 py-2 text-right">Win rate</th>
                  <th className="px-4 py-2 text-right">Won value</th>
                  <th className="px-4 py-2 text-right">Open pipeline</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {credit.map((r) => (
                  <tr key={`${r.personId}-${r.unit}`}>
                    <td className="px-4 py-2 font-medium">{r.person}</td>
                    <td className="px-4 py-2 text-slate-600">{r.unit ?? "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{r.raised}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{r.pending}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{r.handed}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{r.won}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{r.won + r.lost ? `${Math.round((r.won / (r.won + r.lost)) * 100)}%` : "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{usd(r.wonValue)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{usd(r.openValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
            Counts bids you can see. Won, win rate (won ÷ closed) and values are for handed-over bids only. Values in USD, excluding VAT.
          </p>
        </section>
      )}
    </>
  );
}

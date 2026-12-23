"use client";
// Board view for clients (by BD phase) and bids (by stage): one column per stage, cards dragged between columns
// to change the stage. Each movable card also has a "Move to" menu, for touch screens and keyboards. A bid stage
// that needs more (submission date, a reason) asks for it first. The server checks every move again; a refused
// move puts the card back and says why.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { changeBidStage } from "@/lib/actions/bids";
import { updateBdStage } from "@/lib/actions/clients";
import { BID_STAGE_LABEL, NEEDS_REASON, SUBMITTED_STAGES, type BidStage } from "@/lib/bids";

export type BoardColumn = { key: string; label: string; hint?: string };
export type BidMeta = { band: string | null; submittedDate: string | null; issueDate: string; value: number | null };
export type BoardCard = { id: number; column: string; canMove: boolean; title: string; body: React.ReactNode; bid?: BidMeta };

const usdShort = (n: number) => (n >= 1e6 ? `$${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `$${Math.round(n / 1e3)}K` : `$${Math.round(n)}`);

type Ask = { card: BoardCard; to: string; needDate: boolean; needReason: boolean; noValue: boolean };

export function StageBoard({ kind, columns, cards: initial }: { kind: "client" | "bid"; columns: BoardColumn[]; cards: BoardCard[] }) {
  const router = useRouter();
  const [cards, setCards] = useState(initial);
  useEffect(() => setCards(initial), [initial]);
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [pending, start] = useTransition();
  const dialog = useRef<HTMLDialogElement>(null);
  const dragId = useRef<number | null>(null);

  useEffect(() => {
    if (ask) dialog.current?.showModal();
    else dialog.current?.close();
  }, [ask]);

  const place = (id: number, column: string) => setCards((cs) => cs.map((c) => (c.id === id ? { ...c, column } : c)));

  /** Saves a move; the card moves at once and goes back if the server refuses. */
  const save = (card: BoardCard, to: string, extra: { submittedDate?: string; reason?: string } = {}) => {
    const from = card.column;
    place(card.id, to);
    setError(null);
    start(async () => {
      try {
        const fd = new FormData();
        if (kind === "client") {
          fd.set("bdStage", to === "-" ? "" : to);
          await updateBdStage(card.id, fd);
        } else {
          fd.set("stage", to);
          fd.set("probabilityBand", card.bid?.band ?? "");
          if (extra.submittedDate) fd.set("submittedDate", extra.submittedDate);
          if (extra.reason) fd.set("closedReason", extra.reason);
          const r = await changeBidStage(card.id, undefined, fd);
          if (r?.error) throw new Error(r.error);
        }
        router.refresh();
      } catch (e) {
        place(card.id, from);
        setError(`${card.title}: ${(e as Error).message || "the move couldn't be saved."}`);
      }
    });
  };

  const move = (id: number, to: string) => {
    const card = cards.find((c) => c.id === id);
    if (!card || !card.canMove || card.column === to) return;
    if (kind === "bid") {
      const stage = to as BidStage;
      const after = SUBMITTED_STAGES.includes(stage);
      const noValue = after && !card.bid?.value;
      const needDate = after && !card.bid?.submittedDate;
      const needReason = NEEDS_REASON.includes(stage);
      if (noValue || needDate || needReason) return setAsk({ card, to, needDate, needReason, noValue });
    }
    save(card, to);
  };

  return (
    <div>
      {error && (
        <div className="mb-3 flex items-start justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800" role="alert">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-red-700 hover:underline">
            Dismiss
          </button>
        </div>
      )}
      <div className="flex gap-3 overflow-x-auto pb-3" aria-busy={pending}>
        {columns.map((col) => {
          const mine = cards.filter((c) => c.column === col.key);
          const value = kind === "bid" ? mine.reduce((a, c) => a + (c.bid?.value ?? 0), 0) : 0;
          return (
            <section
              key={col.key}
              aria-label={col.label}
              onDragOver={(e) => {
                if (dragId.current == null) return;
                e.preventDefault();
                setOver(col.key);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((o) => (o === col.key ? null : o));
              }}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                if (dragId.current != null) move(dragId.current, col.key);
                dragId.current = null;
              }}
              className={`flex max-h-[calc(100vh-17rem)] min-h-[12rem] w-72 shrink-0 flex-col rounded-lg border bg-slate-50 transition-colors ${over === col.key ? "border-brand bg-brand-50" : "border-slate-200"}`}
            >
              <header className="border-b border-slate-200 px-3 py-2">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-navy">{col.label}</h3>
                  <span className="rounded-full bg-white px-2 text-xs font-semibold tabular-nums text-slate-600 ring-1 ring-slate-200">{mine.length}</span>
                </div>
                {(kind === "bid" || col.hint) && <div className="text-xs text-slate-500">{kind === "bid" ? `${usdShort(value)} total value` : col.hint}</div>}
              </header>
              <div className="flex-1 space-y-2 overflow-y-auto p-2">
                {mine.length === 0 && <p className="py-6 text-center text-xs text-slate-400">{cards.some((c) => c.canMove) ? "Drop a card here" : "None"}</p>}
                {mine.map((c) => (
                  <article
                    key={c.id}
                    draggable={c.canMove}
                    onDragStart={(e) => {
                      dragId.current = c.id;
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", String(c.id));
                    }}
                    onDragEnd={() => {
                      dragId.current = null;
                      setOver(null);
                    }}
                    className={`rounded-md border border-slate-200 bg-white p-2.5 text-sm shadow-sm ${c.canMove ? "cursor-grab active:cursor-grabbing hover:border-brand/40" : ""}`}
                  >
                    {c.body}
                    {c.canMove && (
                      <select
                        value=""
                        onChange={(e) => e.target.value && move(c.id, e.target.value)}
                        className="mt-2 w-full rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-xs text-slate-600"
                        aria-label={`Move ${c.title} to another column`}
                      >
                        <option value="">Move to…</option>
                        {columns
                          .filter((x) => x.key !== c.column)
                          .map((x) => (
                            <option key={x.key} value={x.key}>
                              {x.label}
                            </option>
                          ))}
                      </select>
                    )}
                  </article>
                ))}
              </div>
            </section>
          );
        })}
      </div>

      <dialog ref={dialog} onClose={() => setAsk(null)} className="w-[min(30rem,calc(100vw-2rem))] rounded-lg p-0 shadow-xl backdrop:bg-slate-900/40">
        {ask && (
          <form
            className="space-y-3 p-5 text-sm text-slate-700"
            onSubmit={(e) => {
              e.preventDefault();
              if (ask.noValue) return setAsk(null);
              const f = new FormData(e.currentTarget);
              save(ask.card, ask.to, { submittedDate: String(f.get("submittedDate") ?? "") || undefined, reason: String(f.get("reason") ?? "").trim() || undefined });
              setAsk(null);
            }}
          >
            <h2 className="text-base font-semibold text-navy">
              Move to {BID_STAGE_LABEL[ask.to as BidStage]}: {ask.card.title}
            </h2>
            {ask.noValue ? (
              <p>
                {BID_STAGE_LABEL[ask.to as BidStage]} needs the bid value first.{" "}
                <a href={`/bids/${ask.card.id}?tab=commercial`} className="link">
                  Fill it in on the Commercial tab
                </a>
                , then move the bid.
              </p>
            ) : (
              <>
                {ask.needDate && (
                  <label className="block">
                    <span className="label">Submission date *</span>
                    <input type="date" name="submittedDate" required min={ask.card.bid?.issueDate} className="input" />
                  </label>
                )}
                {ask.needReason && (
                  <label className="block">
                    <span className="label">Reason *</span>
                    <textarea name="reason" required rows={3} maxLength={1000} className="input" placeholder={ask.to === "LOST" ? "e.g. Price higher than the winner" : "Why?"} />
                  </label>
                )}
              </>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" className="btn-secondary" onClick={() => setAsk(null)}>
                {ask.noValue ? "Close" : "Cancel"}
              </button>
              {!ask.noValue && (
                <button type="submit" className="btn-primary">
                  Move bid
                </button>
              )}
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}

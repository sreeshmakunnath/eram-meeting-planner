"use client";
// Step 2 of sending a document: choose the approvers in signing order, then place a signature box for each one
// on the PDF. Select an approver and click the page to put their box there; drag a box to move it and its
// corner to resize it. Boxes are kept in PDF points, so they land in the same spot on any screen.
import type { PageViewport } from "pdfjs-dist";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { PageNav, PdfPage, toPdf, toScreen, usePdf, type PdfRect } from "@/components/pdf-view";
import { saveApprovalSetup } from "@/lib/actions/approvals";
import { APPROVER_COLOURS, MAX_APPROVERS, type BoxSpec, type StepSpec } from "@/lib/approval-labels";

type Person = { id: number; name: string; email: string; designation: string | null };

const DEFAULT_BOX = { width: 170, height: 65 }; // PDF points (about 6 × 2.3 cm)
const MIN_BOX = { width: 40, height: 20 };
const colour = (i: number) => APPROVER_COLOURS[i % APPROVER_COLOURS.length];

export function SetupEditor({
  docId,
  fileUrl,
  pageCount,
  people,
  managerIds,
  initial,
}: {
  docId: number;
  fileUrl: string;
  pageCount: number;
  people: Person[];
  managerIds: number[];
  initial: StepSpec[];
}) {
  const router = useRouter();
  const { pdf, error: pdfError } = usePdf(fileUrl);
  const [steps, setSteps] = useState<StepSpec[]>(initial);
  const [selected, setSelected] = useState<number | null>(initial.length ? 0 : null);
  const [page, setPage] = useState(initial.find((s) => s.box)?.box?.page ?? 1);
  const [query, setQuery] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pending, start] = useTransition();
  const byId = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const pages = pdf?.numPages ?? pageCount;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const update = (next: StepSpec[]) => {
    setSteps(next);
    setDirty(true);
    setMsg(null);
  };
  const setBox = (i: number, box: BoxSpec | null) => update(steps.map((s, j) => (j === i ? { ...s, box } : s)));

  // ---- approvers ----
  const chosen = new Set(steps.map((s) => s.approverId));
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = terms.length
    ? people.filter((p) => !chosen.has(p.id) && terms.every((t) => `${p.name} ${p.email} ${p.designation ?? ""}`.toLowerCase().includes(t))).slice(0, 8)
    : [];
  const suggest = managerIds.filter((id) => !chosen.has(id));
  const add = (id: number) => {
    if (steps.length >= MAX_APPROVERS) return setMsg({ tone: "error", text: `At most ${MAX_APPROVERS} approvers.` });
    update([...steps, { approverId: id, box: null }]);
    setSelected(steps.length);
    setQuery("");
  };
  const move = (i: number, by: -1 | 1) => {
    const j = i + by;
    if (j < 0 || j >= steps.length) return;
    const next = [...steps];
    [next[i], next[j]] = [next[j], next[i]];
    update(next);
    setSelected(j);
  };
  const remove = (i: number) => {
    update(steps.filter((_, j) => j !== i));
    setSelected(steps.length > 1 ? Math.max(0, Math.min(i, steps.length - 2)) : null);
  };

  // ---- boxes ----
  const drag = useRef<{ i: number; mode: "move" | "resize"; x: number; y: number; r: { left: number; top: number; width: number; height: number }; vp: PageViewport } | null>(null);

  const clampScreen = (vp: PageViewport, r: { left: number; top: number; width: number; height: number }) => {
    const minW = MIN_BOX.width * vp.scale,
      minH = MIN_BOX.height * vp.scale;
    const width = Math.max(Math.min(r.width, vp.width), Math.min(minW, vp.width));
    const height = Math.max(Math.min(r.height, vp.height), Math.min(minH, vp.height));
    return { width, height, left: Math.min(Math.max(0, r.left), vp.width - width), top: Math.min(Math.max(0, r.top), vp.height - height) };
  };
  const placeAt = (vp: PageViewport, cx: number, cy: number) => {
    if (selected == null) return setMsg({ tone: "error", text: "Pick an approver on the left first, then click where they sign." });
    const w = DEFAULT_BOX.width * vp.scale,
      h = DEFAULT_BOX.height * vp.scale;
    const r = clampScreen(vp, { left: cx - w / 2, top: cy - h / 2, width: w, height: h });
    setBox(selected, { page, ...round(toPdf(vp, r)) });
    // Move on to the next approver without a box.
    const nextFree = steps.findIndex((s, j) => j !== selected && !s.box);
    if (nextFree >= 0) setSelected(nextFree);
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const dx = e.clientX - d.x,
        dy = e.clientY - d.y;
      const r = d.mode === "move" ? { ...d.r, left: d.r.left + dx, top: d.r.top + dy } : { ...d.r, width: d.r.width + dx, height: d.r.height + dy };
      const box = round(toPdf(d.vp, clampScreen(d.vp, r)));
      setSteps((cur) => cur.map((s, j) => (j === d.i && s.box ? { ...s, box: { ...s.box, ...box } } : s)));
    };
    const onUp = () => {
      if (drag.current) setDirty(true);
      drag.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, []);

  const startDrag = (e: React.PointerEvent, i: number, mode: "move" | "resize", vp: PageViewport, rect: PdfRect) => {
    e.stopPropagation();
    e.preventDefault();
    setSelected(i);
    setMsg(null);
    drag.current = { i, mode, x: e.clientX, y: e.clientY, r: toScreen(vp, rect), vp };
  };

  // ---- save / send ----
  const missing = steps.findIndex((s) => !s.box);
  const save = (send: boolean) =>
    start(async () => {
      const res = await saveApprovalSetup(docId, steps, send);
      if (res.error) return setMsg({ tone: "error", text: res.error });
      setDirty(false);
      if (res.redirect) router.push(res.redirect);
      else setMsg({ tone: "ok", text: res.ok ?? "Saved." });
    });

  return (
    <div className="grid gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
      <aside className="space-y-4">
        <section className="card p-4">
          <h2 className="font-semibold text-navy">1. Approvers, in signing order</h2>
          <p className="mb-3 text-xs text-slate-500">Each approver is asked only after the one above has approved.</p>
          <div className="relative">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (matches[0]) add(matches[0].id);
                }
              }}
              placeholder="Search people to add…"
              className="input"
              aria-label="Search people to add as approvers"
            />
            {matches.length > 0 && (
              <ul className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg">
                {matches.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="block w-full px-3 py-1.5 text-left hover:bg-slate-50" onClick={() => add(p.id)}>
                      <span className="font-medium">{p.name}</span>
                      <span className="block truncate text-xs text-slate-500">{p.designation ? `${p.designation} · ` : ""}{p.email}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {terms.length > 0 && matches.length === 0 && <p className="mt-1 text-xs text-slate-500">No one matches (approvers come from the document&apos;s business unit, your managers and Super Admins).</p>}
          </div>
          {suggest.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1 text-xs">
              <span className="text-slate-500">Your managers:</span>
              {suggest.map((id) => (
                <button key={id} type="button" onClick={() => add(id)} className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-700 hover:bg-slate-200">
                  + {byId.get(id)?.name}
                </button>
              ))}
            </div>
          )}

          <ol className="mt-4 space-y-2">
            {steps.map((s, i) => {
              const p = byId.get(s.approverId);
              return (
                <li
                  key={s.approverId}
                  className={`flex items-center gap-2 rounded-md border p-2 text-sm ${selected === i ? "border-brand bg-brand-50" : "border-slate-200"}`}
                  onClick={() => {
                    setSelected(i);
                    if (s.box) setPage(s.box.page);
                  }}
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white" style={{ background: colour(i) }}>
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{p?.name ?? "Unknown person"}</span>
                    <span className={`block text-xs ${s.box ? "text-slate-500" : "font-medium text-amber-700"}`}>
                      {s.box ? `Box on page ${s.box.page}` : selected === i ? "Click on the page to place the box" : "No box yet"}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center">
                    <IconButton label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                      ↑
                    </IconButton>
                    <IconButton label="Move down" disabled={i === steps.length - 1} onClick={() => move(i, 1)}>
                      ↓
                    </IconButton>
                    {s.box && (
                      <IconButton label="Remove box" onClick={() => setBox(i, null)}>
                        ⌫
                      </IconButton>
                    )}
                    <IconButton label="Remove approver" onClick={() => remove(i)}>
                      ×
                    </IconButton>
                  </span>
                </li>
              );
            })}
          </ol>
          {!steps.length && <p className="mt-3 rounded-md border border-dashed border-slate-300 p-3 text-sm text-slate-500">Add at least one approver.</p>}
        </section>

        <section className="card space-y-3 p-4">
          <h2 className="font-semibold text-navy">2. Send</h2>
          {msg && <p className={`rounded-md border px-3 py-2 text-sm ${msg.tone === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-800"}`}>{msg.text}</p>}
          {steps.length > 0 && missing >= 0 && <p className="text-xs text-amber-700">Every approver needs a signature box before sending.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary" disabled={pending || !steps.length || missing >= 0} onClick={() => save(true)}>
              {pending ? "Saving…" : "Send for approval"}
            </button>
            <button type="button" className="btn-secondary" disabled={pending} onClick={() => save(false)}>
              Save draft
            </button>
            <Link href={`/approvals/${docId}`} className="btn-secondary">
              Back
            </Link>
          </div>
          <p className="text-xs text-slate-500">Once sent, the PDF and boxes are locked. The first approver is notified by email and in the app.</p>
        </section>
      </aside>

      <section className="card min-w-0 space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <PageNav page={page} pages={pages} onPage={setPage} />
          <p className="text-xs text-slate-500">
            {selected != null ? (
              <>
                Placing for <b style={{ color: colour(selected) }}>{byId.get(steps[selected]?.approverId)?.name}</b>: click on the page. Drag a box to move it, or its corner to resize.
              </>
            ) : (
              "Add an approver, then click on the page where they sign."
            )}
          </p>
        </div>
        {pdfError ? (
          <p className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">{pdfError}</p>
        ) : !pdf ? (
          <div className="flex h-96 items-center justify-center text-sm text-slate-500">Loading the PDF…</div>
        ) : (
          <PdfPage
            pdf={pdf}
            pageNo={page}
            onPointerDown={(e, vp) => {
              if (e.button !== 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              placeAt(vp, e.clientX - rect.left, e.clientY - rect.top);
            }}
          >
            {(vp) =>
              steps.map((s, i) => {
                if (!s.box || s.box.page !== page) return null;
                const r = toScreen(vp, s.box);
                const name = byId.get(s.approverId)?.name ?? "";
                const box = s.box;
                return (
                  <div
                    key={s.approverId}
                    role="button"
                    aria-label={`Signature box for ${name}`}
                    className={`absolute cursor-move rounded-sm border-2 ${selected === i ? "ring-2 ring-offset-1" : ""}`}
                    style={{ ...r, borderColor: colour(i), background: `${colour(i)}22`, ["--tw-ring-color" as string]: colour(i) }}
                    onPointerDown={(e) => startDrag(e, i, "move", vp, box)}
                  >
                    <span className="pointer-events-none absolute left-0 top-0 max-w-full truncate rounded-br px-1 text-[10px] font-semibold text-white" style={{ background: colour(i) }}>
                      {i + 1}. {name}
                    </span>
                    <span
                      className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border-2 border-white"
                      style={{ background: colour(i) }}
                      onPointerDown={(e) => startDrag(e, i, "resize", vp, box)}
                      aria-hidden
                    />
                  </div>
                );
              })
            }
          </PdfPage>
        )}
      </section>
    </div>
  );
}

const round = (r: PdfRect) => ({ x: +r.x.toFixed(2), y: +r.y.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) });

function IconButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="rounded px-1.5 py-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-30"
    >
      {children}
    </button>
  );
}

"use client";
// The document as it stands (with the signatures so far) and the outlines of the boxes still to be signed.
import { useState } from "react";
import { PageNav, PdfPage, toScreen, usePdf } from "@/components/pdf-view";
import { APPROVER_COLOURS } from "@/lib/approval-labels";

type Box = { order: number; name: string; page: number; x: number; y: number; width: number; height: number; mine: boolean };

export function DocViewer({ url, boxes, pageCount }: { url: string; boxes: Box[]; pageCount: number }) {
  const { pdf, error } = usePdf(url);
  const first = boxes.find((b) => b.mine)?.page ?? 1;
  const [page, setPage] = useState(first);
  const pages = pdf?.numPages ?? pageCount;
  const onPages = [...new Set(boxes.map((b) => b.page))].sort((a, b) => a - b);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageNav page={page} pages={pages} onPage={setPage} />
        {onPages.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
            Boxes on page{onPages.length > 1 ? "s" : ""}:
            {onPages.map((p) => (
              <button key={p} type="button" onClick={() => setPage(p)} className={`rounded px-1.5 py-0.5 ${p === page ? "bg-brand-50 font-semibold text-navy" : "hover:bg-slate-100"}`}>
                {p}
              </button>
            ))}
          </div>
        )}
      </div>
      {error ? (
        <p className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>
      ) : !pdf ? (
        <div className="flex h-96 items-center justify-center text-sm text-slate-500">Loading the PDF…</div>
      ) : (
        <PdfPage pdf={pdf} pageNo={page}>
          {(vp) =>
            boxes
              .filter((b) => b.page === page)
              .map((b) => {
                const r = toScreen(vp, b);
                const colour = APPROVER_COLOURS[(b.order - 1) % APPROVER_COLOURS.length];
                return (
                  <div
                    key={b.order}
                    className={`pointer-events-none absolute rounded-sm border-2 ${b.mine ? "animate-pulse" : "border-dashed"}`}
                    style={{ ...r, borderColor: colour, background: `${colour}14` }}
                  >
                    <span className="absolute left-0 top-0 max-w-full truncate rounded-br px-1 text-[10px] font-semibold text-white" style={{ background: colour }}>
                      {b.order}. {b.mine ? "You sign here" : b.name}
                    </span>
                  </div>
                );
              })
          }
        </PdfPage>
      )}
    </div>
  );
}

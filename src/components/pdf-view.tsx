"use client";
// Shows one page of a PDF (rendered with pdf.js) with boxes laid over it. Boxes are in PDF user space, so they
// stay on the same spot whatever the screen size; pdf.js's viewport converts between the two.
import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, PageViewport } from "pdfjs-dist";

type Pdfjs = typeof import("pdfjs-dist");
/** pdf.js's own files, copied into public/ by scripts/copy-pdf-worker.mjs on npm install. */
const assets = (version: string) => `/pdfjs/${version}/`;
let lib: Promise<Pdfjs> | null = null;
function loadPdfjs() {
  lib ??= import("pdfjs-dist").then((m) => {
    m.GlobalWorkerOptions.workerSrc = `${assets(m.version)}pdf.worker.min.mjs`;
    return m;
  });
  return lib;
}

/** Loads a PDF from a URL (same origin, cookies sent). */
export function usePdf(url: string) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    let task: { destroy: () => Promise<void> } | null = null;
    setPdf(null);
    setError(null);
    (async () => {
      try {
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(`The PDF couldn't be loaded (${res.status}).`);
        const data = new Uint8Array(await res.arrayBuffer());
        const pdfjs = await loadPdfjs();
        const base = assets(pdfjs.version);
        const loading = pdfjs.getDocument({
          data,
          standardFontDataUrl: `${base}standard_fonts/`,
          cMapUrl: `${base}cmaps/`,
          cMapPacked: true,
          wasmUrl: `${base}wasm/`,
          iccUrl: `${base}iccs/`,
        });
        task = loading;
        const doc = await loading.promise;
        if (live) setPdf(doc);
      } catch (e) {
        if (live) setError((e as Error).message || "The PDF couldn't be shown.");
      }
    })();
    return () => {
      live = false;
      task?.destroy();
    };
  }, [url]);
  return { pdf, error };
}

export type PdfRect = { x: number; y: number; width: number; height: number };

/** A PDF-space rectangle as CSS pixels on the rendered page. */
export function toScreen(vp: PageViewport, r: PdfRect) {
  const [x1, y1] = vp.convertToViewportPoint(r.x, r.y) as number[];
  const [x2, y2] = vp.convertToViewportPoint(r.x + r.width, r.y + r.height) as number[];
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
}

/** CSS pixels on the rendered page back to a PDF-space rectangle. */
export function toPdf(vp: PageViewport, s: { left: number; top: number; width: number; height: number }): PdfRect {
  const [ax, ay] = vp.convertToPdfPoint(s.left, s.top) as number[];
  const [bx, by] = vp.convertToPdfPoint(s.left + s.width, s.top + s.height) as number[];
  return { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
}

/**
 * Renders page `pageNo` to fit the container's width and hands the viewport to `children`, which draws the
 * overlay (boxes) in CSS pixels.
 */
export function PdfPage({
  pdf,
  pageNo,
  maxWidth = 900,
  children,
  onPointerDown,
}: {
  pdf: PDFDocumentProxy;
  pageNo: number;
  maxWidth?: number;
  children?: (vp: PageViewport) => React.ReactNode;
  onPointerDown?: (e: React.PointerEvent<HTMLDivElement>, vp: PageViewport) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [vp, setVp] = useState<PageViewport | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.min(maxWidth, Math.floor(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [maxWidth]);

  useEffect(() => {
    if (!width || !canvas.current) return;
    let live = true;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    (async () => {
      const page = await pdf.getPage(pageNo);
      if (!live) return;
      const base = page.getViewport({ scale: 1 });
      const view = page.getViewport({ scale: width / base.width });
      const ratio = window.devicePixelRatio || 1;
      const c = canvas.current!;
      c.width = Math.floor(view.width * ratio);
      c.height = Math.floor(view.height * ratio);
      c.style.width = `${view.width}px`;
      c.style.height = `${view.height}px`;
      task = page.render({ canvas: c, viewport: view, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
      try {
        await task.promise;
      } catch {
        return; // cancelled by a newer render
      }
      if (live) setVp(view);
    })();
    return () => {
      live = false;
      task?.cancel();
    };
  }, [pdf, pageNo, width]);

  return (
    <div ref={wrap} className="w-full">
      <div
        className="relative mx-auto w-fit touch-none select-none bg-white shadow ring-1 ring-slate-200"
        onPointerDown={vp && onPointerDown ? (e) => onPointerDown(e, vp) : undefined}
      >
        <canvas ref={canvas} className="block" />
        {vp && children?.(vp)}
      </div>
    </div>
  );
}

/** Previous / next page controls. */
export function PageNav({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="flex items-center gap-2 text-sm">
      <button type="button" className="btn-secondary px-2 py-1" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">
        ‹
      </button>
      <span className="tabular-nums text-slate-600">
        Page {page} of {pages}
      </span>
      <button type="button" className="btn-secondary px-2 py-1" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next page">
        ›
      </button>
    </div>
  );
}

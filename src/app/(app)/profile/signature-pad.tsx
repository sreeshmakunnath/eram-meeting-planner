"use client";
// Draw a signature (mouse, finger or pen) or upload a picture of one. Saved as a PNG trimmed to the ink, with a
// transparent background, so it sits cleanly in the boxes on documents.
import { useEffect, useRef, useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { saveSignature } from "@/lib/actions/approvals";

const W = 520,
  H = 180;

export function SignaturePad({ current }: { current: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef<{ x: number; y: number } | null>(null);
  const [data, setData] = useState("");
  const [error, setError] = useState<string | null>(null);

  const ctx = () => canvas.current!.getContext("2d")!;
  useEffect(() => {
    const c = canvas.current!;
    const ratio = window.devicePixelRatio || 1;
    c.width = W * ratio;
    c.height = H * ratio;
    const g = ctx();
    g.scale(ratio, ratio);
    g.lineCap = "round";
    g.lineJoin = "round";
    g.strokeStyle = "#0f1d4a";
    g.lineWidth = 2.4;
  }, []);

  const point = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const clear = () => {
    ctx().clearRect(0, 0, W, H);
    setData("");
  };

  /** The drawing trimmed to its ink (plus a little margin), as a PNG data URL; empty if nothing is drawn. */
  const exportPng = () => {
    const c = canvas.current!;
    const g = ctx();
    const img = g.getImageData(0, 0, c.width, c.height);
    let minX = c.width,
      minY = c.height,
      maxX = -1,
      maxY = -1;
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++)
        if (img.data[(y * c.width + x) * 4 + 3] > 16) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
    if (maxX < 0) return "";
    const pad = 6;
    minX = Math.max(0, minX - pad);
    minY = Math.max(0, minY - pad);
    maxX = Math.min(c.width - 1, maxX + pad);
    maxY = Math.min(c.height - 1, maxY + pad);
    const out = document.createElement("canvas");
    out.width = maxX - minX + 1;
    out.height = maxY - minY + 1;
    out.getContext("2d")!.drawImage(c, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  };

  const upload = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("Choose an image file (PNG or JPG).");
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      clear();
      const g = ctx();
      const scale = Math.min((W - 20) / img.width, (H - 20) / img.height, 1);
      const w = img.width * scale,
        h = img.height * scale;
      g.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      // Make a white paper background transparent so only the ink is kept.
      const c = canvas.current!;
      const px = g.getImageData(0, 0, c.width, c.height);
      for (let i = 0; i < px.data.length; i += 4) if (px.data[i] > 225 && px.data[i + 1] > 225 && px.data[i + 2] > 225) px.data[i + 3] = 0;
      g.putImageData(px, 0, 0);
      URL.revokeObjectURL(url);
      setData(exportPng());
    };
    img.onerror = () => setError("That image couldn't be read.");
    img.src = url;
  };

  return (
    <ActionForm action={saveSignature} className="space-y-3">
      {current && (
        <div>
          <span className="label">Current signature</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={current} alt="Your saved signature" className="h-16 rounded border border-slate-200 bg-white object-contain p-1" />
        </div>
      )}
      <div>
        <span className="label">{current ? "Replace it: draw below or upload a picture" : "Draw your signature below, or upload a picture of it"}</span>
        <canvas
          ref={canvas}
          className="w-full max-w-[520px] touch-none rounded-md border border-dashed border-slate-400 bg-white"
          style={{ aspectRatio: `${W} / ${H}` }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drawing.current = point(e);
            const g = ctx();
            g.beginPath();
            g.arc(drawing.current.x, drawing.current.y, 1.1, 0, Math.PI * 2);
            g.fillStyle = "#0f1d4a";
            g.fill();
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return;
            const p = point(e);
            const g = ctx();
            g.beginPath();
            g.moveTo(drawing.current.x, drawing.current.y);
            g.lineTo(p.x, p.y);
            g.stroke();
            drawing.current = p;
          }}
          onPointerUp={() => {
            drawing.current = null;
            setData(exportPng());
          }}
        />
      </div>
      <input type="hidden" name="signature" value={data} />
      {error && <p className="text-xs font-medium text-red-700">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary" onClick={clear}>
          Clear
        </button>
        <label className="btn-secondary cursor-pointer">
          Upload a picture
          <input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => upload(e.target.files?.[0])} />
        </label>
        <SubmitButton>Save signature</SubmitButton>
      </div>
      <p className="text-xs text-slate-500">It&apos;s stamped, with your name and the date and time, into documents you approve.</p>
    </ActionForm>
  );
}

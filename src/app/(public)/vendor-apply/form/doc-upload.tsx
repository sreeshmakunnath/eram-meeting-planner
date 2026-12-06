"use client";
// Uploads one file for a document type (straight to Vercel Blob, or to the app in local development), then
// attaches it with its dates. The server checks the file's content again before accepting it.
import { upload, uploadPresigned } from "@vercel/blob/client";
import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/components/action-form";
import { MAX_UPLOAD_BYTES } from "@/lib/vendor-app-labels";

const randomName = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
const extOf = (f: File) => {
  const n = f.name.toLowerCase();
  if (f.type === "application/pdf" || n.endsWith(".pdf")) return "pdf";
  if (f.type === "image/png" || n.endsWith(".png")) return "png";
  if (f.type === "image/jpeg" || /\.jpe?g$/.test(n)) return "jpg";
  return null;
};
const MIME = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg" } as const;

function AddButton({ disabled, label }: { disabled: boolean; label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary" disabled={disabled || pending}>
      {pending ? "Saving…" : label}
    </button>
  );
}

export function DocUpload({
  action,
  docType,
  hasExpiry,
  folder,
  blob,
  replace,
}: {
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  docType: string;
  hasExpiry: boolean;
  folder: string;
  /** How files reach Vercel Blob: a client token, a presigned URL, or (local development) through the app. */
  blob: "token" | "oidc" | null;
  replace: boolean;
}) {
  const [state, formAction] = useActionState(action, undefined);
  const [file, setFile] = useState<{ key: string; name: string; size: number } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  // After a successful attach, start over with an empty picker.
  useEffect(() => {
    if (state?.ok) {
      setFile(null);
      setRound((r) => r + 1);
    }
  }, [state]);

  async function pick(f: File | undefined) {
    setError(null);
    setFile(null);
    if (!f) return;
    const ext = extOf(f);
    if (!ext) return setError("Choose a PDF, JPG or PNG file.");
    if (f.size > MAX_UPLOAD_BYTES) return setError("That file is larger than 10 MB.");
    setBusy(0);
    try {
      let key: string;
      if (blob) {
        const send = blob === "oidc" ? uploadPresigned : upload;
        const res = await send(`${folder}/${randomName()}.${ext}`, f, {
          access: "private",
          handleUploadUrl: "/api/vendor-apply/upload",
          contentType: MIME[ext],
          onUploadProgress: (p) => setBusy(Math.round(p.percentage)),
        });
        key = res.pathname;
      } else {
        const fd = new FormData();
        fd.append("file", f);
        const res = await fetch("/api/vendor-apply/upload", { method: "POST", body: fd });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.key) throw new Error(body.error || "Upload failed.");
        key = body.key;
      }
      setFile({ key, name: f.name, size: f.size });
    } catch (e) {
      setError((e as Error).message || "Upload failed. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  const uploading = busy !== null;
  const drop = (e: React.DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (!uploading) pick(e.dataTransfer.files?.[0]);
  };
  const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

  return (
    <form action={formAction} className="mt-3">
      <input type="hidden" name="docType" value={docType} />
      <input type="hidden" name="fileKey" value={file?.key ?? ""} />
      <input type="hidden" name="fileName" value={file?.name ?? ""} />
      <input
        ref={picker}
        key={round}
        type="file"
        accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
        className="sr-only"
        tabIndex={-1}
        onChange={(e) => pick(e.target.files?.[0])}
        disabled={uploading}
      />
      <div className="grid items-end gap-3 xl:grid-cols-[minmax(0,1fr)_auto]">
      {/* Drop zone: drag a file here, or click (or press Enter) to browse. */}
      <div
        role="button"
        tabIndex={uploading ? -1 : 0}
        aria-label={replace ? "Choose a file to replace the current one" : "Choose a file to upload"}
        onClick={() => !uploading && picker.current?.click()}
        onKeyDown={(e) => {
          if (!uploading && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            picker.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={`flex min-h-[3.75rem] cursor-pointer items-center gap-3 rounded-lg border-2 border-dashed px-4 py-2.5 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
          over ? "border-brand bg-brand-50" : file ? "border-emerald-300 bg-emerald-50/50" : "border-slate-300 bg-slate-50 hover:border-brand/60 hover:bg-brand-50/40"
        } ${uploading ? "cursor-wait" : ""}`}
      >
        {uploading ? (
          <div className="w-full">
            <div className="mb-1.5 font-medium text-slate-700">Uploading{busy ? ` ${busy}%` : "…"}</div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-200">
              {busy ? <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${busy}%` }} /> : <div className="h-full w-1/3 animate-pulse rounded-full bg-brand" />}
            </div>
          </div>
        ) : file ? (
          <span className="min-w-0">
            <span className="block truncate font-medium text-emerald-800">✓ {file.name}</span>
            <span className="block text-xs text-slate-500">
              {size(file.size)} · ready. {hasExpiry ? "Add the dates, then press" : "Press"} {replace ? "Replace" : "Add"} to attach it, or click to choose another file.
            </span>
          </span>
        ) : (
          <>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6 shrink-0 text-brand" aria-hidden>
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" />
            </svg>
            <span>
              <span className="block text-slate-700">
                <span className="font-semibold text-brand">{replace ? "Choose a replacement" : "Choose a file"}</span> or drag it here
              </span>
              <span className="block text-xs text-slate-500">PDF, JPG or PNG, up to 10 MB</span>
            </span>
          </>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="w-36">
          <span className="label">Issue date</span>
          <input key={`i${round}`} type="date" name="issuedOn" className="input" />
        </label>
        {hasExpiry && (
          <label className="w-36">
            <span className="label">Expiry date *</span>
            <input key={`e${round}`} type="date" name="expiresOn" className="input" />
          </label>
        )}
        <AddButton disabled={!file || uploading} label={replace ? "Replace" : "Add"} />
      </div>
      </div>
      {(error || state?.error) && (
        <p role="alert" className="mt-2 text-sm font-medium text-red-700">
          {error || state?.error}
        </p>
      )}
    </form>
  );
}

/** "Saved at 14:05" in the vendor's own time zone (rendered after load, so server and browser agree). */
export function SavedAt({ at }: { at: string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    const d = new Date(at);
    const sameDay = d.toDateString() === new Date().toDateString();
    setText(sameDay ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString([], { day: "numeric", month: "short" }));
  }, [at]);
  if (!text) return null;
  return <span className="hidden items-center gap-1 text-xs text-emerald-700 sm:inline-flex">✓ Saved {text}</span>;
}

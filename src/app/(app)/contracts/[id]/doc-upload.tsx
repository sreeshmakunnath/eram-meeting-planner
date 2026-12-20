"use client";
// Uploads a contract document (straight to Vercel Blob, or through the app in local development), then attaches
// it with its type and name. The server checks the file's content again before accepting it.
import { upload, uploadPresigned } from "@vercel/blob/client";
import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/components/action-form";
import { CONTRACT_DOC_KIND_LABEL, CONTRACT_DOC_KINDS, CONTRACT_FILE_TYPES, contractFileExt, contractFolder, MAX_CONTRACT_FILE_BYTES } from "@/lib/contracts";

const randomName = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);
const ACCEPT = ".pdf,.docx,.xlsx,.jpg,.jpeg,.png," + Object.values(CONTRACT_FILE_TYPES).map((t) => t.mime).join(",");

function Submit({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary" disabled={disabled || pending}>
      {pending ? "Saving…" : "Add document"}
    </button>
  );
}

export function ContractDocUpload({
  contractId,
  action,
  blob,
}: {
  contractId: number;
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  /** How files reach Vercel Blob: a client token, a presigned URL, or (local development) through the app. */
  blob: "token" | "oidc" | null;
}) {
  const [state, formAction] = useActionState(action, undefined);
  const [file, setFile] = useState<{ key: string; name: string; size: number } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  // After a successful attach, start over with an empty form.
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
    const ext = contractFileExt(f.name, f.type);
    if (!ext) return setError("Choose a PDF, Word (.docx), Excel (.xlsx), JPG or PNG file.");
    if (f.size > MAX_CONTRACT_FILE_BYTES) return setError("That file is larger than 25 MB.");
    setBusy(0);
    try {
      let key: string;
      if (blob) {
        const send = blob === "oidc" ? uploadPresigned : upload;
        const res = await send(`${contractFolder(contractId)}/${randomName()}.${ext}`, f, {
          access: "private",
          handleUploadUrl: "/api/contracts/upload",
          contentType: CONTRACT_FILE_TYPES[ext].mime,
          onUploadProgress: (p) => setBusy(Math.round(p.percentage)),
        });
        key = res.pathname;
      } else {
        const fd = new FormData();
        fd.append("file", f);
        fd.append("contractId", String(contractId));
        const res = await fetch("/api/contracts/upload", { method: "POST", body: fd });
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
  return (
    <form action={formAction} key={round} className="card space-y-3 p-4">
      <h3 className="font-semibold text-navy">Add a document</h3>
      <input type="hidden" name="fileKey" value={file?.key ?? ""} />
      <input type="hidden" name="fileName" value={file?.name ?? ""} />
      <label className="block">
        <span className="label">Type *</span>
        <select name="kind" className="input" required defaultValue="CONTRACT">
          {CONTRACT_DOC_KINDS.map((k) => (
            <option key={k} value={k}>
              {CONTRACT_DOC_KIND_LABEL[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="label">Name</span>
        <input name="name" className="input" maxLength={200} placeholder="e.g. Signed contract, Amendment 2" />
      </label>
      <input ref={picker} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} onChange={(e) => pick(e.target.files?.[0])} disabled={uploading} />
      {/* Drop zone: drag a file here, or click (or press Enter) to browse. */}
      <div
        role="button"
        tabIndex={uploading ? -1 : 0}
        aria-label="Choose a file to upload"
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
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!uploading) pick(e.dataTransfer.files?.[0]);
        }}
        className={`flex min-h-[3.75rem] cursor-pointer items-center rounded-lg border-2 border-dashed px-4 py-2.5 text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
          over ? "border-brand bg-brand-50" : file ? "border-emerald-300 bg-emerald-50/50" : "border-slate-300 bg-slate-50 hover:border-brand/60 hover:bg-brand-50/40"
        } ${uploading ? "cursor-wait" : ""}`}
      >
        {uploading ? (
          <span className="text-slate-600">Uploading… {busy}%</span>
        ) : file ? (
          <span className="min-w-0">
            <span className="block truncate font-medium text-slate-800">{file.name}</span>
            <span className="text-xs text-slate-500">{size(file.size)} · click to choose another file</span>
          </span>
        ) : (
          <span className="text-slate-600">
            <b className="text-brand">Choose a file</b> or drag it here
            <span className="block text-xs text-slate-500">PDF, Word, Excel, JPG or PNG, up to 25 MB</span>
          </span>
        )}
      </div>
      {(error || state?.error) && <p className="text-sm text-red-600">{error ?? state?.error}</p>}
      {state?.ok && !file && <p className="text-sm text-emerald-700">{state.ok}</p>}
      <Submit disabled={!file || uploading} />
    </form>
  );
}

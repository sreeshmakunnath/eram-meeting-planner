"use client";
// "Add a document" for bids and vendor registrations: upload a file (straight to storage) or paste a link
// (e.g. SharePoint). One server action takes both: a fileKey for an upload, a url for a link.
import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/components/action-form";
import { uploadFile } from "@/components/upload-file";
import { CONTRACT_FILE_TYPES, contractFileExt, MAX_CONTRACT_FILE_BYTES } from "@/lib/contracts";

const ACCEPT = ".pdf,.docx,.xlsx,.jpg,.jpeg,.png," + Object.values(CONTRACT_FILE_TYPES).map((t) => t.mime).join(",");
const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

function Submit({ disabled, variant }: { disabled: boolean; variant: "primary" | "secondary" }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={`btn-${variant}`} disabled={disabled || pending}>
      {pending ? "Saving…" : "Add document"}
    </button>
  );
}

export function DocAddForm({
  action,
  uploadUrl,
  uploadFields,
  compact = false,
  namePlaceholder = "e.g. Technical proposal rev. 2",
}: {
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  /** The route that gives upload permission, and the ids it needs (e.g. { bidId }). */
  uploadUrl: string;
  uploadFields: Record<string, string | number>;
  /** Smaller layout, without the heading (inside a registration card). */
  compact?: boolean;
  namePlaceholder?: string;
}) {
  const [state, formAction] = useActionState(action, undefined);
  const [mode, setMode] = useState<"file" | "link">("file");
  const [file, setFile] = useState<{ key: string; name: string; size: number } | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const picker = useRef<HTMLInputElement>(null);

  // After a successful add, start over with an empty form.
  useEffect(() => {
    if (state?.ok) {
      setFile(null);
      setName("");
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
      const key = await uploadFile(uploadUrl, f, CONTRACT_FILE_TYPES[ext].mime, uploadFields, setBusy);
      setFile({ key, name: f.name, size: f.size });
      setName((n) => n || f.name.replace(/\.[^.]+$/, "").slice(0, 200));
    } catch (e) {
      setError((e as Error).message || "Upload failed. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  const uploading = busy !== null;
  const tab = (m: "file" | "link", label: string) => (
    <button
      type="button"
      onClick={() => {
        setMode(m);
        setError(null);
      }}
      className={`rounded px-2.5 py-1 text-xs font-medium ${mode === m ? "bg-white text-navy shadow-sm" : "text-slate-500 hover:text-navy"}`}
      aria-pressed={mode === m}
    >
      {label}
    </button>
  );

  return (
    <form action={formAction} key={round} className={compact ? "space-y-2 rounded-md bg-slate-50 p-3" : "card space-y-3 p-4"}>
      <div className="flex items-center justify-between gap-2">
        {!compact && <h3 className="font-semibold text-navy">Add a document</h3>}
        <div className="inline-flex rounded-md bg-slate-100 p-0.5" role="group" aria-label="How to add the document">
          {tab("file", "Upload file")}
          {tab("link", "Add link")}
        </div>
      </div>
      {state?.error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{state.error}</div>}
      {state?.ok && <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{state.ok}</div>}

      <label className="block">
        {!compact && <span className="label">Name *</span>}
        <input name="name" className="input" maxLength={200} required value={name} onChange={(e) => setName(e.target.value)} placeholder={compact ? `Document name, ${namePlaceholder}` : namePlaceholder} />
      </label>

      {mode === "file" ? (
        <div>
          <input type="hidden" name="fileKey" value={file?.key ?? ""} />
          <input type="hidden" name="fileName" value={file?.name ?? ""} />
          <input ref={picker} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} onChange={(e) => pick(e.target.files?.[0])} disabled={uploading} />
          <button type="button" className="btn-secondary w-full justify-center" onClick={() => picker.current?.click()} disabled={uploading}>
            {uploading ? `Uploading… ${busy ? `${busy}%` : ""}` : file ? "Choose another file" : "Choose a file"}
          </button>
          <span className="mt-1 block text-xs text-slate-500">{file ? `${file.name} · ${size(file.size)}` : "PDF, Word, Excel, JPG or PNG, up to 25 MB."}</span>
          {error && <span className="mt-1 block text-xs font-medium text-red-700">{error}</span>}
        </div>
      ) : (
        <label className="block">
          {!compact && <span className="label">Link *</span>}
          <input name="url" type="url" className="input" required maxLength={1000} placeholder="https://…sharepoint.com/…" />
        </label>
      )}

      <div className="flex justify-end">
        <Submit disabled={mode === "file" && (!file || uploading)} variant={compact ? "secondary" : "primary"} />
      </div>
    </form>
  );
}

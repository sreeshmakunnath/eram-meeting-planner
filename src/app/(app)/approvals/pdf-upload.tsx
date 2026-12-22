"use client";
// Picks a PDF and uploads it (straight to storage), then puts the stored key in hidden inputs for the surrounding
// form. The server checks the file again when the form is saved.
import { useState } from "react";
import { uploadFile } from "@/components/upload-file";
import { MAX_PDF_BYTES } from "@/lib/approval-labels";

export function PdfUpload({ label = "PDF file" }: { label?: string }) {
  const [state, setState] = useState<{ key: string; name: string } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function pick(file: File | undefined) {
    setError(null);
    setState(null);
    if (!file) return;
    if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) return setError("Choose a PDF file.");
    if (file.size > MAX_PDF_BYTES) return setError("That file is larger than 25 MB.");
    setBusy(0);
    try {
      const key = await uploadFile("/api/approvals/upload", file, "application/pdf", {}, setBusy);
      setState({ key, name: file.name });
    } catch (e) {
      setError((e as Error).message || "Upload failed. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <span className="label">{label}</span>
      <input type="file" accept="application/pdf,.pdf" className="input" onChange={(e) => pick(e.target.files?.[0])} disabled={busy !== null} />
      <input type="hidden" name="fileKey" value={state?.key ?? ""} />
      <input type="hidden" name="fileName" value={state?.name ?? ""} />
      <span className="mt-1 block text-xs text-slate-500">
        {busy !== null ? `Uploading… ${busy ? `${busy}%` : ""}` : state ? `Uploaded: ${state.name}` : "Up to 25 MB. Password-protected PDFs can't be signed."}
      </span>
      {error && <span className="mt-1 block text-xs font-medium text-red-700">{error}</span>}
    </div>
  );
}

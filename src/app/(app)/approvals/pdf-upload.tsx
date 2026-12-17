"use client";
// Picks a PDF and uploads it (straight to Vercel Blob, or to the app in local development), then puts the
// stored key in hidden inputs for the surrounding form. The server checks the file again when the form is saved.
import { upload, uploadPresigned } from "@vercel/blob/client";
import { useState } from "react";
import { MAX_PDF_BYTES } from "@/lib/approval-labels";

const randomName = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

/** `blob`: how files reach Vercel Blob (a client token or a presigned URL), or null in local development. */
export function PdfUpload({ userId, blob, label = "PDF file" }: { userId: number; blob: "token" | "oidc" | null; label?: string }) {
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
      let key: string;
      if (blob) {
        const send = blob === "oidc" ? uploadPresigned : upload;
        const res = await send(`approvals/u${userId}/${randomName()}.pdf`, file, {
          access: "private",
          handleUploadUrl: "/api/approvals/upload",
          contentType: "application/pdf",
          onUploadProgress: (p) => setBusy(Math.round(p.percentage)),
        });
        key = res.pathname;
      } else {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/approvals/upload", { method: "POST", body: fd });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || !body.key) throw new Error(body.error || "Upload failed.");
        key = body.key;
      }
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

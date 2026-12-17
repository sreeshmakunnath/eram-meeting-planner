"use client";
// Upload a PDF to check it against the records and its Eram seal. The file is only checked, not kept.
import Link from "next/link";
import { useState } from "react";

type Result = {
  verdict: "final" | "partial" | "earlier" | "original" | "sealed-unknown" | "added-after" | "altered" | "foreign" | "unknown";
  hash: string;
  seal: { state: string; signer?: string | null; ours?: boolean; at?: string | null };
  throughStep: number | null;
  doc: { code: string | null; href: string | null; canOpen: boolean; id: number; title: string; status: string; sealed: boolean; approvers: number; approved: number } | null;
};

const VERDICT: Record<Result["verdict"], { tone: "ok" | "warn" | "bad"; title: string; body: (r: Result) => string }> = {
  final: {
    tone: "ok",
    title: "Genuine: this is the approved copy on record",
    body: (r) => `It is exactly the final PDF of "${r.doc?.title}", approved by all ${r.doc?.approvers} approver(s)${r.doc?.sealed ? " and sealed by Eram" : ""}.`,
  },
  partial: {
    tone: "warn",
    title: "On record, but not fully approved",
    body: (r) => `It is the latest copy of "${r.doc?.title}", signed by ${r.doc?.approved} of ${r.doc?.approvers} approver(s). The approval is ${r.doc?.status.toLowerCase().replace("_", " ")}.`,
  },
  earlier: {
    tone: "warn",
    title: "An earlier copy",
    body: (r) => `It is the copy of "${r.doc?.title}" after approver ${r.throughStep} signed. A later copy exists; use that one.`,
  },
  original: { tone: "warn", title: "The unsigned original", body: (r) => `It is the file as uploaded for "${r.doc?.title}", before anyone signed.` },
  "sealed-unknown": { tone: "ok", title: "Sealed by Eram, unchanged", body: () => "The seal is valid and the file hasn't changed since sealing, but it isn't in this system's records (it may come from another copy of the system)." },
  "added-after": { tone: "bad", title: "Changed after sealing", body: () => "Eram's seal is valid for the original part, but something was added to the file afterwards. Don't rely on the added content." },
  altered: { tone: "bad", title: "Altered: the seal no longer matches", body: () => "This file carries a signature that doesn't match its content. It was changed after signing." },
  foreign: { tone: "bad", title: "Not sealed by Eram", body: (r) => `It is digitally signed${r.seal.signer ? ` by "${r.seal.signer}"` : ""}, but not with Eram's seal, and it isn't a copy on record.` },
  unknown: { tone: "bad", title: "Not a document from this system", body: () => "No copy on record matches this file exactly, and it has no Eram seal. Even a small change (or re-saving or printing to PDF) makes a copy not match." },
};
const TONE = { ok: "border-emerald-300 bg-emerald-50", warn: "border-amber-300 bg-amber-50", bad: "border-red-300 bg-red-50" };

export function CheckFile() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<(Result & { name: string }) | null>(null);

  const check = async (file: File | undefined) => {
    setError(null);
    setResult(null);
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const res = await fetch("/api/approvals/verify", { method: "POST", body: fd });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json) throw new Error(json?.error ?? "The file couldn't be checked.");
      setResult({ ...json, name: file.name });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const v = result ? VERDICT[result.verdict] : null;
  return (
    <div className="space-y-3">
      <label className="btn-secondary inline-block cursor-pointer">
        {busy ? "Checking..." : "Choose a PDF to check"}
        <input type="file" accept="application/pdf,.pdf" className="sr-only" disabled={busy} onChange={(e) => check(e.target.files?.[0] ?? undefined)} />
      </label>
      {error && <p className="text-sm font-medium text-red-700">{error}</p>}
      {result && v && (
        <div className={`rounded-md border p-3 text-sm ${TONE[v.tone]}`}>
          <p className="font-semibold text-navy">{v.title}</p>
          <p className="mt-1 text-slate-700">{v.body(result)}</p>
          <p className="mt-2 text-xs text-slate-500">
            File: {result.name}
            {result.seal.state === "valid" && result.seal.ours && " · Eram seal: valid"}
            {result.seal.state === "altered" && " · Seal: broken"}
          </p>
          {result.doc?.href && (
            <p className="mt-2 flex flex-wrap gap-3">
              <Link href={result.doc.href} className="link">
                Approval record ({result.doc.code})
              </Link>
              {result.doc.canOpen && (
                <Link href={`/approvals/${result.doc.id}`} className="link">
                  Open the document
                </Link>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

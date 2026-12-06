"use client";
import { useState } from "react";

/** The application reference in a box with a copy button. */
export function CopyRef({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="inline-flex items-center gap-3 rounded-xl border border-slate-200 bg-white py-2 pe-2 ps-4 shadow-sm">
      <span className="font-mono text-lg font-bold tracking-wide text-navy">{value}</span>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            /* clipboard blocked: the reference is still visible to copy by hand */
          }
        }}
        className="rounded-lg bg-brand-50 px-3 py-1.5 text-xs font-semibold text-brand hover:bg-brand hover:text-white"
      >
        {copied ? "Copied ✓" : "Copy"}
      </button>
    </div>
  );
}

"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * A panel sliding in from the right over a list page. It lives in the page's address (e.g. `?peek=12`), so the
 * list's filters and scroll stay as they were; closing goes back to the same list without the panel.
 */
export function SidePanel({ closeHref, title, fullHref, children }: { closeHref: string; title: React.ReactNode; fullHref: string; children: React.ReactNode }) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") router.push(closeHref, { scroll: false });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeHref, router]);
  return (
    <div className="fixed inset-0 z-40 print:hidden" role="dialog" aria-modal="true">
      <Link href={closeHref} scroll={false} aria-label="Close" className="absolute inset-0 bg-slate-900/20" />
      <aside className="absolute inset-y-0 right-0 flex w-full max-w-xl flex-col bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3">
          <h2 className="min-w-0 font-semibold text-navy">{title}</h2>
          <div className="flex shrink-0 items-center gap-3 text-sm">
            <Link href={fullHref} className="link">
              Open full page →
            </Link>
            <Link href={closeHref} scroll={false} className="rounded px-1.5 text-lg leading-none text-slate-500 hover:bg-slate-100" aria-label="Close panel">
              ×
            </Link>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
      </aside>
    </div>
  );
}

/** The comment button on a list row: opens the side panel; shows how many comments there are. */
export function CommentsButton({ href, n }: { href: string; n: number }) {
  return (
    <Link href={href} scroll={false} title={n ? `${n} comment${n === 1 ? "" : "s"}: view details and comments` : "View details and add a comment"} className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs ${n ? "border-brand/40 bg-brand-50 text-navy" : "border-slate-200 text-slate-500"} hover:border-brand`}>
      <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
        <path d="M3 4.5A2.5 2.5 0 0 1 5.5 2h9A2.5 2.5 0 0 1 17 4.5v6a2.5 2.5 0 0 1-2.5 2.5H9l-3.6 3.1A.75.75 0 0 1 4.2 15.5V13A2.5 2.5 0 0 1 3 10.5v-6Z" />
      </svg>
      <span className="tabular-nums">{n}</span>
    </Link>
  );
}

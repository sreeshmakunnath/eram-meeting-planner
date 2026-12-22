import Link from "next/link";

export const PAGE_SIZE = 50;

/**
 * The page asked for in ?page=, clamped to the pages there are; `from` is the first row's index. "all" puts every
 * row on one page: the PDF export (src/components/pdf-export.tsx) asks for it with ?all=1 so the report prints whole.
 */
export function pageOf(raw: string | undefined, total: number, size = PAGE_SIZE) {
  if (raw === "all") return { page: 1, pages: 1, size: Math.max(1, total), from: 0 };
  const pages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(raw)) || 1));
  return { page, pages, size, from: (page - 1) * size };
}

/** The same URL with another page; other search params are kept, page 1 drops the param. */
export function pageHref(path: string, params: Record<string, string | undefined>, page: number) {
  const p = new URLSearchParams(Object.entries(params).filter(([k, v]) => v && k !== "page") as [string, string][]);
  if (page > 1) p.set("page", String(page));
  const s = p.toString();
  return `${path}${s ? `?${s}` : ""}`;
}

/** "Showing 51–100 of 530" with previous / next and a few page numbers. Nothing when everything fits on one page. */
export function Pager({ page, pages, size, total, href }: { page: number; pages: number; size: number; total: number; href: (p: number) => string }) {
  if (pages <= 1) return null;
  const nums = [...new Set([1, page - 2, page - 1, page, page + 1, page + 2, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const btn = "rounded-md border border-slate-200 px-2.5 py-1 text-sm";
  return (
    <nav className="mt-3 flex flex-wrap items-center justify-between gap-3 print:hidden" aria-label="Pages" data-paged="">
      <span className="text-sm text-slate-500">
        Showing {(page - 1) * size + 1}–{Math.min(page * size, total)} of {total}
      </span>
      <div className="flex flex-wrap items-center gap-1">
        {page > 1 ? (
          <Link href={href(page - 1)} className={`${btn} hover:bg-slate-50`}>
            ← Previous
          </Link>
        ) : (
          <span className={`${btn} text-slate-300`}>← Previous</span>
        )}
        {nums.map((n, i) => (
          <span key={n} className="flex items-center gap-1">
            {i > 0 && n - nums[i - 1] > 1 && <span className="px-1 text-slate-400">…</span>}
            {n === page ? (
              <span className={`${btn} border-brand bg-brand text-white`} aria-current="page">
                {n}
              </span>
            ) : (
              <Link href={href(n)} className={`${btn} hover:bg-slate-50`}>
                {n}
              </Link>
            )}
          </span>
        ))}
        {page < pages ? (
          <Link href={href(page + 1)} className={`${btn} hover:bg-slate-50`}>
            Next →
          </Link>
        ) : (
          <span className={`${btn} text-slate-300`}>Next →</span>
        )}
      </div>
    </nav>
  );
}

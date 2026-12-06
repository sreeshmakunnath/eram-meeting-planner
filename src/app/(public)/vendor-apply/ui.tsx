// Shared look for the public vendor pages: icons, page width, step header, field groups and the progress stepper.
// Server components (no client JS). Spacing uses start/end classes so a right-to-left language lays out correctly.
import Link from "next/link";

const paths = {
  building: "M3 21h18M5 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M15 9h2a2 2 0 0 1 2 2v10M8 7h4M8 11h4M8 15h4",
  users: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM22 19v-1a4 4 0 0 0-3-3.87M16 4.13A3 3 0 0 1 16 10",
  tag: "M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01",
  bank: "M3 10h18M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18M12 3l9 5H3l9-5z",
  file: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6zM14 3v6h6M9 13h6M9 17h6",
  check: "M20 6 9 17l-5-5",
  checkCircle: "M22 11.1V12a10 10 0 1 1-5.9-9.1M22 4 12 14l-3-3",
  clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10zM9 12l2 2 4-4",
  save: "M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2zM17 21v-8H7v8M7 3v5h8",
  upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
  clipboard: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2 2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2zM9 14l2 2 4-4",
  mail: "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM22 6l-10 7L2 6",
  lock: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
  arrow: "M5 12h14M13 6l6 6-6 6",
  globe: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20",
  info: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01",
} as const;
export type IconName = keyof typeof paths;

export function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={paths[name]} />
    </svg>
  );
}

export const Container = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <div className={`mx-auto w-full max-w-6xl px-4 md:px-6 ${className}`}>{children}</div>
);

/** Icon, "Step n of 6", title and why we ask for this. */
export function StepHeader({ n, total, icon, title, why }: { n: number; total: number; icon: IconName; title: string; why: string }) {
  return (
    <div className="mb-6 flex items-start gap-4">
      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand">
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold uppercase tracking-wider text-brand">
          Step {n} of {total}
        </div>
        <h1 className="text-xl font-bold text-navy">{title}</h1>
        <p className="mt-0.5 text-sm text-slate-600">{why}</p>
      </div>
      <span className="hidden shrink-0 text-xs text-slate-400 sm:block">* required</span>
    </div>
  );
}

/** A titled group of fields inside a step, separated from the previous group by a light line. */
export function Group({ title, note, children, first }: { title: string; note?: React.ReactNode; children: React.ReactNode; first?: boolean }) {
  return (
    <section className={first ? "" : "mt-6 border-t border-slate-100 pt-6"}>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-2">
        <h2 className="font-semibold text-navy">{title}</h2>
        {note && <span className="text-sm text-slate-500">{note}</span>}
      </div>
      {children}
    </section>
  );
}

type StepState = "done" | "current" | "open" | "locked";

/** Horizontal progress: a bar with the percentage, then a circle per step (labels hidden on small screens). */
export function Stepper({ steps, percent }: { steps: { n: number; label: string; state: StepState }[]; percent: number }) {
  return (
    <nav aria-label="Application steps">
      <div className="mb-4 flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Completed">
          <div className="h-full rounded-full bg-gradient-to-r from-brand to-emerald-500 transition-all" style={{ width: `${percent}%` }} />
        </div>
        <span className="w-24 text-end text-xs font-semibold text-slate-600">{percent}% complete</span>
      </div>
      <ol className="grid grid-cols-6 gap-1">
        {steps.map((s) => {
          const circle = (
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold transition ${
                s.state === "done"
                  ? "border-emerald-500 bg-emerald-500 text-white"
                  : s.state === "current"
                    ? "border-brand bg-brand text-white shadow-md shadow-brand/30 ring-4 ring-brand/15"
                    : s.state === "open"
                      ? "border-brand/40 bg-white text-brand"
                      : "border-slate-200 bg-white text-slate-400"
              }`}
            >
              {s.state === "done" ? <Icon name="check" className="h-4 w-4" /> : s.n}
            </span>
          );
          const label = <span className={`hidden text-center text-xs leading-tight md:block ${s.state === "current" ? "font-semibold text-navy" : s.state === "locked" ? "text-slate-400" : "text-slate-600"}`}>{s.label}</span>;
          const cls = "flex flex-col items-center gap-1.5 rounded-lg px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand";
          return (
            <li key={s.n}>
              {s.state === "locked" ? (
                <span className={`${cls} cursor-not-allowed`}>
                  {circle}
                  {label}
                </span>
              ) : (
                <Link href={`/vendor-apply/form?step=${s.n}`} className={`${cls} hover:bg-slate-50`} aria-current={s.state === "current" ? "step" : undefined} title={s.label}>
                  {circle}
                  {label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Centred card for "nothing to show here" states. */
export function MessageCard({ title, text, href, cta }: { title: string; text: string; href: string; cta: string }) {
  return (
    <Container className="py-16">
      <div className="card mx-auto max-w-xl p-8 text-center">
        <span className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-brand-50 text-brand">
          <Icon name="info" className="h-7 w-7" />
        </span>
        <h1 className="text-lg font-bold text-navy">{title}</h1>
        <p className="mt-2 text-sm text-slate-600">{text}</p>
        <Link href={href} className="btn-primary mt-5">
          {cta}
        </Link>
      </div>
    </Container>
  );
}

import { riyadhParts, todayRiyadh } from "@/lib/meetings";

/** Whole days since `at`, by Riyadh calendar date (0 = today); null when there's no activity. */
export function activityDays(at: Date | null | undefined, today = todayRiyadh()) {
  if (!at) return null;
  return Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${riyadhParts(at).date}T00:00:00Z`)) / 86_400_000));
}

/** "today", "yesterday", "3d ago", "2w ago", "4mo ago", "1y ago". */
export function activityAgo(days: number) {
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days}d ago`;
  if (days < 60) return `${Math.round(days / 7)}w ago`;
  if (days < 365) return `${Math.round(days / 30)}mo ago`;
  return `${Math.round(days / 365)}y ago`;
}

/** Last activity on a client, greyer and then amber / red as it gets older; the exact date on hover. */
export function LastActivity({ at, today }: { at: Date | null | undefined; today?: string }) {
  const days = activityDays(at, today);
  if (days === null) return <span className="text-slate-400">No activity</span>;
  const tone = days > 90 ? "text-red-600" : days > 30 ? "text-amber-700" : days <= 1 ? "font-medium text-emerald-700" : "text-slate-700";
  const exact = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Riyadh" }).format(at!);
  return (
    <span className={`whitespace-nowrap ${tone}`} title={`Last activity ${exact}`}>
      {activityAgo(days)}
    </span>
  );
}

import { getServerSession } from "next-auth";
import { authOptions, isSuperAdmin, type SessionUser } from "@/lib/auth";
import { buildWorkbook, xlsxResponse } from "@/lib/excel";
import { todayRiyadh } from "@/lib/meetings";
import { MONTH_NAMES, MONTHS } from "@/lib/revenue-labels";
import { pickYear, revenueAnalysis, targetGroups } from "@/lib/targets";

export const dynamic = "force-dynamic";

const r2 = (n: number | null) => (n == null ? null : Math.round(n * 100) / 100);
const r1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);

/** Revenue analysis as Excel (Super Admins): one row per group and unit, with targets, each month's revenue and achievement. */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const me = session.user as SessionUser;
  if (!isSuperAdmin(me)) return new Response("Forbidden", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const year = pickYear(sp.get("year") ?? undefined);
  const groups = await targetGroups(year);
  const groupId = groups.some((g) => g.id === Number(sp.get("group"))) ? Number(sp.get("group")) : null;
  // One business unit (the dashboard's Revenue tab): its own row and its group's name.
  const buId = Number(sp.get("bu")) || null;
  const unitName = buId ? groups.flatMap((g) => g.units).find((u) => u.buId === buId)?.name : undefined;
  const a = await revenueAnalysis(year, buId ? null : groupId, buId);

  const row = (group: string, unit: string, share: number | null, f: (typeof a.groups)[number] | (typeof a.groups)[number]["units"][number], months: (number | null)[]) => [
    group,
    unit,
    share,
    r2(f.annual),
    r2(f.monthly),
    // Months not over yet stay blank unless something was entered (group totals add up to 0 there).
    ...months.map((v, i) => (i >= a.done && !v ? null : r2(v))),
    r2(f.ytdTarget),
    r2(f.ytdRevenue),
    r2(f.gap),
    r1(f.pct),
    r2(f.projected),
    f.missing || null,
  ];
  const rows = a.groups.flatMap((g) => [row(g.name, "All units", 100, g, g.months), ...g.units.map((u) => row(g.name, u.name, u.sharePct, u, u.months))]);
  if (a.groups.length > 1) rows.push(["All groups", "", null, r2(a.total.annual), r2(a.total.monthly), ...a.total.months.map((v, i) => (i >= a.done && !v ? null : r2(v))), r2(a.total.ytdTarget), r2(a.total.ytdRevenue), r2(a.total.gap), r1(a.total.pct), r2(a.total.projected), null]);

  const buf = await buildWorkbook({
    sheet: `Revenue ${year}`,
    title: `ERAM HOLDINGS | REVENUE AGAINST TARGET ${year}`,
    subtitle: `USD · ${unitName ?? (buId ? "Unit without a target" : groupId ? groups.find((g) => g.id === groupId)?.name : "All groups")} · year to date = ${a.done ? `January–${MONTH_NAMES[a.done - 1]}` : "no month completed"} · exported ${todayRiyadh()} by ${me.name}`,
    columns: [
      { header: "Group", width: 18 },
      { header: "Unit", width: 22 },
      { header: "Share %", width: 8 },
      { header: "Annual target", width: 14 },
      { header: "Monthly target", width: 13 },
      ...MONTHS.map((m) => ({ header: m, width: 11 })),
      { header: "Target to date", width: 14 },
      { header: "Revenue to date", width: 14 },
      { header: "Gap", width: 13 },
      { header: "Achieved %", width: 10 },
      { header: "Projected year", width: 14 },
      { header: "Months missing", width: 9 },
    ],
    rows,
  });
  return xlsxResponse(buf, `ERAM_Revenue_${year}_${todayRiyadh()}.xlsx`);
}

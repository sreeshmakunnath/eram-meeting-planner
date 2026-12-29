import { AutoSubmitSelect } from "@/components/auto-submit-select";
import { RevenueAnalysisView, type AnalysisLink } from "@/components/revenue-analysis";
import { PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth";
import { MONTH_NAMES } from "@/lib/revenue-labels";
import { pickYear, revenueAnalysis, targetGroups, yearOptions } from "@/lib/targets";

export const dynamic = "force-dynamic";

/** Super Admin: revenue against target across groups and units, by month, with the units that haven't reported. */
export default async function RevenueAnalysisPage(props: { searchParams: Promise<{ year?: string; group?: string; tab?: string; chart?: string }> }) {
  await requireSuperAdmin();
  const sp = await props.searchParams;
  const year = pickYear(sp.year);
  const allGroups = await targetGroups(year);
  const groupId = allGroups.some((g) => g.id === Number(sp.group)) ? Number(sp.group) : null;
  const a = await revenueAnalysis(year, groupId);
  const tab = sp.tab === "months" ? "months" : sp.tab === "quarters" ? "quarters" : "overview";
  const byQuarter = sp.chart === "quarter";
  const period = a.done ? `January–${MONTH_NAMES[a.done - 1]}` : "no month completed yet";
  const href = (to: AnalysisLink) =>
    `/targets/analysis?${new URLSearchParams({ year: String(year), ...((to.group ?? groupId) ? { group: String(to.group ?? groupId) } : {}), ...(to.view ? { tab: to.view } : {}), ...(to.chart ? { chart: to.chart } : {}) })}`;

  return (
    <div>
      <PageHeader
        title="Revenue analysis"
        subtitle={`Revenue against target, ${year}. Year-to-date figures count completed months (${period}).`}
        actions={
          <>
            <a href={`/api/targets/export?year=${year}${groupId ? `&group=${groupId}` : ""}`} className="btn-secondary">
              Export to Excel
            </a>
            <form className="flex gap-2">
              <AutoSubmitSelect name="group" defaultValue={groupId ? String(groupId) : ""} className="input w-auto" aria-label="Group">
                <option value="">All groups</option>
                {allGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </AutoSubmitSelect>
              <AutoSubmitSelect name="year" defaultValue={String(year)} className="input w-auto" aria-label="Year">
                {yearOptions().map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </AutoSubmitSelect>
              {tab !== "overview" && <input type="hidden" name="tab" value={tab} />}
              {tab === "overview" && byQuarter && <input type="hidden" name="chart" value="quarter" />}
            </form>
          </>
        }
      />

      <RevenueAnalysisView a={a} year={year} groupId={groupId} view={tab} byQuarter={byQuarter} href={href} />
    </div>
  );
}

import { AutoSubmitSelect } from "@/components/auto-submit-select";
import { PERIOD_PRESETS, recentMonths, type Period } from "@/lib/people";

/**
 * Period choice for reports: presets (this month, last year…), one month, or a custom range. Changing the choice
 * submits the form; a custom range shows two dates and an Apply button. `keep` carries the page's other filters.
 */
export function PeriodPicker({ period, keep = {} }: { period: Period; keep?: Record<string, string | undefined> }) {
  const months = recentMonths();
  const isMonth = /^\d{4}-\d{2}$/.test(period.key);
  return (
    <form className="flex flex-wrap items-end gap-2">
      {Object.entries(keep).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <label className="flex flex-col gap-1">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Period</span>
        <AutoSubmitSelect name="period" defaultValue={period.key} className="input w-auto min-w-[11rem]">
          {PERIOD_PRESETS.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
          <optgroup label="One month">
            {isMonth && !months.some((m) => m.key === period.key) && <option value={period.key}>{period.label}</option>}
            {months.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </optgroup>
          <option value="custom">Custom dates…</option>
        </AutoSubmitSelect>
      </label>
      {period.key === "custom" && (
        <>
          <input type="date" name="from" defaultValue={period.from} className="input w-auto" aria-label="From" />
          <input type="date" name="to" defaultValue={period.to} className="input w-auto" aria-label="To" />
          <button className="btn-secondary">Apply</button>
        </>
      )}
    </form>
  );
}

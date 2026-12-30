import { ActionForm, SubmitButton } from "@/components/action-form";
import { setBidFollowUp } from "@/lib/actions/bids";
import { fmtPlainDate } from "@/lib/meetings";

/** How far off a follow-up is, for people: "3 days overdue", "Today", "in 5 days". */
export function followUpDue(date: string, today: string) {
  const left = Math.round((Date.parse(date) - Date.parse(today)) / 86400_000);
  return {
    left,
    label: left < 0 ? `${-left} day${left === -1 ? "" : "s"} overdue` : left === 0 ? "Today" : left === 1 ? "Tomorrow" : `in ${left} days`,
    tone: left < 0 ? "font-semibold text-red-600" : left <= 1 ? "font-semibold text-amber-700" : "text-slate-500",
  };
}

/** The follow-up date and note form: on the bid page, in the list's side panel and in the list's pop-up. */
export function FollowUpForm({ id, date, note }: { id: number; date: string | null; note: string | null }) {
  return (
    <ActionForm action={setBidFollowUp.bind(null, id)} className="space-y-2">
      <label className="block text-xs font-medium text-slate-600">
        Next follow-up
        <input type="date" name="nextFollowUpDate" defaultValue={date ?? ""} required className="input mt-1" />
      </label>
      <label className="block text-xs font-medium text-slate-600">
        What to follow up
        <textarea name="nextFollowUpNote" defaultValue={note ?? ""} rows={3} maxLength={1000} placeholder="e.g. Call the procurement manager about the clarification reply" className="input mt-1" />
      </label>
      <div className="flex items-center gap-2">
        <SubmitButton>Save follow-up</SubmitButton>
        {date && (
          <button type="submit" name="clear" value="1" formNoValidate className="rounded px-2 py-1 text-xs text-slate-500 hover:bg-red-50 hover:text-red-700">
            Clear
          </button>
        )}
      </div>
    </ActionForm>
  );
}

/**
 * The list's follow-up cell: the date (red when overdue) and the note, with a pop-up to set it for people who
 * can edit the bid. The pop-up uses the browser's popover layer, so the table's scroll box doesn't clip it.
 */
export function FollowUpCell({ id, title, date, note, today, canEdit }: { id: number; title: string; date: string | null; note: string | null; today: string; canEdit: boolean }) {
  const due = date ? followUpDue(date, today) : null;
  const pop = `follow-up-${id}`;
  return (
    <div className="min-w-[9rem] max-w-[14rem]">
      {date && due ? (
        <>
          <span className="whitespace-nowrap">{fmtPlainDate(date)}</span>
          <span className={`ml-1 whitespace-nowrap text-xs ${due.tone}`}>{due.label}</span>
          {note && (
            <span className="block truncate text-xs text-slate-500" title={note}>
              {note}
            </span>
          )}
        </>
      ) : (
        <span className="text-slate-400">—</span>
      )}
      {canEdit && (
        <>
          <button type="button" popoverTarget={pop} className="block text-xs font-medium text-brand hover:underline">
            {date ? "Change" : "Set follow-up"}
          </button>
          <div id={pop} popover="auto" className="w-[22rem] max-w-[92vw] rounded-lg border border-slate-200 bg-white p-4 text-sm shadow-xl backdrop:bg-slate-900/20">
            <div className="mb-3 flex items-start justify-between gap-3">
              <h3 className="font-semibold text-navy">Follow-up: {title}</h3>
              <button type="button" popoverTarget={pop} popoverTargetAction="hide" className="text-slate-400 hover:text-slate-600" aria-label="Close">
                ✕
              </button>
            </div>
            <FollowUpForm id={id} date={date} note={note} />
          </div>
        </>
      )}
    </div>
  );
}

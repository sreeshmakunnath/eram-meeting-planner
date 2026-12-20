import { ActionForm, SubmitButton } from "@/components/action-form";
import type { ActionState } from "@/components/action-form";
import { Field } from "@/components/ui";
import { CONTRACT_STATUS_HINT, CONTRACT_STATUS_LABEL, CONTRACT_STATUSES, PRICE_STRUCTURE_LABEL, PRICE_STRUCTURES } from "@/lib/contracts";

/** The fields a contract form shows; for a new contract they come pre-filled from the bid. */
export type ContractValues = {
  title: string;
  contractNo: string | null;
  poNo: string | null;
  status: (typeof CONTRACT_STATUSES)[number];
  awardedValue: number | null;
  priceStructure: string | null;
  retentionPct: number | null;
  paymentTerms: string | null;
  awardDate: string | null;
  startDate: string | null;
  endDate: string | null;
  optionMonths: number | null;
  completedDate: string | null;
  plannedHeadcount: number | null;
  rotation: boolean;
  rotationPattern: string | null;
  notes: string | null;
};

const Card = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="card p-4">
    <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h3>
    <div className="grid gap-3 sm:grid-cols-2">{children}</div>
  </section>
);
const Wide = ({ children }: { children: React.ReactNode }) => <div className="sm:col-span-2">{children}</div>;
const DateIn = ({ name, value }: { name: string; value: string | null }) => <input type="date" name={name} className="input" defaultValue={value ?? ""} />;

/** References, value and terms, dates and workforce as side-by-side cards. Read only when `canEdit` is false. */
export function ContractForm({
  values: v,
  action,
  canEdit,
  submitLabel,
}: {
  values: ContractValues;
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  canEdit: boolean;
  submitLabel: string;
}) {
  return (
    <ActionForm action={action}>
      <fieldset disabled={!canEdit} className="space-y-4">
        <div className="grid gap-4 xl:grid-cols-3">
          <Card title="Contract">
            <Wide>
              <Field label="Title *">
                <input name="title" className="input" required maxLength={200} defaultValue={v.title} />
              </Field>
            </Wide>
            <Field label="Contract no.">
              <input name="contractNo" className="input" maxLength={100} defaultValue={v.contractNo ?? ""} />
            </Field>
            <Field label="PO no.">
              <input name="poNo" className="input" maxLength={100} defaultValue={v.poNo ?? ""} />
            </Field>
            <Wide>
              <Field label="Status" hint={CONTRACT_STATUS_HINT[v.status]}>
                <select name="status" className="input" defaultValue={v.status}>
                  {CONTRACT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {CONTRACT_STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </Field>
            </Wide>
          </Card>
          <Card title="Value and terms">
            <Field label="Contract value (USD)" hint="Excluding VAT.">
              <input name="awardedValue" className="input" inputMode="decimal" defaultValue={v.awardedValue ?? ""} />
            </Field>
            <Field label="Retention %">
              <input name="retentionPct" className="input" inputMode="decimal" defaultValue={v.retentionPct ?? ""} />
            </Field>
            <Wide>
              <Field label="Price structure">
                <select name="priceStructure" className="input" defaultValue={v.priceStructure ?? ""}>
                  <option value="">—</option>
                  {PRICE_STRUCTURES.map((p) => (
                    <option key={p} value={p}>
                      {PRICE_STRUCTURE_LABEL[p]}
                    </option>
                  ))}
                </select>
              </Field>
            </Wide>
            <Wide>
              <Field label="Payment terms">
                <textarea name="paymentTerms" className="input" rows={2} maxLength={2000} defaultValue={v.paymentTerms ?? ""} />
              </Field>
            </Wide>
          </Card>
          <Card title="Dates and workforce">
            <Field label="Award date">
              <DateIn name="awardDate" value={v.awardDate} />
            </Field>
            <Field label="Option (months)" hint="Extension the client may take up.">
              <input name="optionMonths" className="input" inputMode="numeric" defaultValue={v.optionMonths ?? ""} />
            </Field>
            <Field label="Start date">
              <DateIn name="startDate" value={v.startDate} />
            </Field>
            <Field label="End date">
              <DateIn name="endDate" value={v.endDate} />
            </Field>
            <Field label="Completion date" hint="When completed or terminated.">
              <DateIn name="completedDate" value={v.completedDate} />
            </Field>
            <Field label="Planned headcount">
              <input name="plannedHeadcount" className="input" inputMode="numeric" defaultValue={v.plannedHeadcount ?? ""} />
            </Field>
            <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
              <input type="checkbox" name="rotation" defaultChecked={v.rotation} /> Rotation job
            </label>
            <Field label="Rotation pattern">
              <input name="rotationPattern" className="input" maxLength={20} placeholder="e.g. 28/28" defaultValue={v.rotationPattern ?? ""} />
            </Field>
          </Card>
        </div>
        <section className="card p-4">
          <Field label="Notes">
            <textarea name="notes" className="input" rows={2} maxLength={5000} defaultValue={v.notes ?? ""} />
          </Field>
        </section>
        {canEdit && (
          <div className="flex justify-end">
            <SubmitButton>{submitLabel}</SubmitButton>
          </div>
        )}
      </fieldset>
    </ActionForm>
  );
}

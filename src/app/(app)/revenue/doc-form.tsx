"use client";
// Upload a revenue sheet, monthly report or other document for a unit: the file goes straight to storage, then
// the form attaches it with its type, month and title.
import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import type { ActionState } from "@/components/action-form";
import { uploadFile } from "@/components/upload-file";
import { MAX_UNIT_DOC_BYTES, MONTH_NAMES, UNIT_DOC_KIND_LABEL, UNIT_DOC_KINDS, UNIT_DOC_TYPES, unitDocExt, type UnitDocKind } from "@/lib/revenue-labels";

const ACCEPT = ".pdf,.docx,.xlsx,.xls,.jpg,.jpeg,.png," + Object.values(UNIT_DOC_TYPES).map((t) => t.mime).join(",");
const size = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

function Submit({ disabled }: { disabled: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn-primary" disabled={disabled || pending}>
      {pending ? "Saving…" : "Add document"}
    </button>
  );
}

export function UnitDocForm({
  action,
  buId,
  year,
  unitName,
  initialKind = "REVENUE_SHEET",
  initialMonth,
}: {
  action: (s: ActionState, fd: FormData) => Promise<ActionState>;
  buId: number;
  year: number;
  unitName: string;
  initialKind?: UnitDocKind;
  initialMonth?: number;
}) {
  const [state, formAction] = useActionState(action, undefined);
  const [kind, setKind] = useState<UnitDocKind>(initialKind);
  const [month, setMonth] = useState(initialMonth ? String(initialMonth) : "");
  const [title, setTitle] = useState("");
  const [titleTouched, setTitleTouched] = useState(false);
  const [file, setFile] = useState<{ key: string; name: string; size: number } | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const picker = useRef<HTMLInputElement>(null);

  // A suggested title from the type and month, until the person types their own.
  useEffect(() => {
    if (titleTouched) return;
    setTitle(kind === "OTHER" ? "" : `${UNIT_DOC_KIND_LABEL[kind]}${month ? ` ${MONTH_NAMES[Number(month) - 1]} ${year}` : ""}`);
  }, [kind, month, year, titleTouched]);

  useEffect(() => {
    if (state?.ok) {
      setFile(null);
      setTitleTouched(false);
      setRound((r) => r + 1);
    }
  }, [state]);

  async function pick(f: File | undefined) {
    setError(null);
    setFile(null);
    if (!f) return;
    const ext = unitDocExt(f.name, f.type);
    if (!ext) return setError("Choose a PDF, Word (.docx), Excel (.xlsx or .xls), JPG or PNG file.");
    if (f.size > MAX_UNIT_DOC_BYTES) return setError("That file is larger than 25 MB.");
    setBusy(0);
    try {
      const key = await uploadFile("/api/revenue/upload", f, UNIT_DOC_TYPES[ext].mime, { buId }, setBusy);
      setFile({ key, name: f.name, size: f.size });
      if (kind === "OTHER" && !titleTouched) setTitle(f.name.replace(/\.[^.]+$/, "").slice(0, 200));
    } catch (e) {
      setError((e as Error).message || "Upload failed. Please try again.");
    } finally {
      setBusy(null);
    }
  }

  const uploading = busy !== null;
  return (
    <form action={formAction} key={round} className="space-y-3">
      <input type="hidden" name="year" value={year} />
      {state?.error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{state.error}</div>}
      {state?.ok && <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{state.ok}</div>}
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="label">Type *</span>
          <select name="kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as UnitDocKind)}>
            {UNIT_DOC_KINDS.map((k) => (
              <option key={k} value={k}>
                {UNIT_DOC_KIND_LABEL[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Month {kind === "OTHER" ? "" : "*"}</span>
          <select name="month" className="input" value={month} onChange={(e) => setMonth(e.target.value)} required={kind !== "OTHER"}>
            <option value="">{kind === "OTHER" ? "Not about one month" : "Pick a month"}</option>
            {MONTH_NAMES.map((m, i) => (
              <option key={m} value={i + 1}>
                {m} {year}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="block">
        <span className="label">Title *</span>
        <input
          name="title"
          className="input"
          required
          maxLength={200}
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            setTitleTouched(true);
          }}
          placeholder="e.g. Audit report Q3"
        />
      </label>
      <div>
        <input type="hidden" name="fileKey" value={file?.key ?? ""} />
        <input type="hidden" name="fileName" value={file?.name ?? ""} />
        <input ref={picker} type="file" accept={ACCEPT} className="sr-only" tabIndex={-1} onChange={(e) => pick(e.target.files?.[0])} disabled={uploading} />
        <button type="button" className="btn-secondary w-full justify-center" onClick={() => picker.current?.click()} disabled={uploading}>
          {uploading ? `Uploading… ${busy ? `${busy}%` : ""}` : file ? "Choose another file" : "Choose a file"}
        </button>
        <span className="mt-1 block text-xs text-slate-500">{file ? `${file.name} · ${size(file.size)}` : "PDF, Word, Excel, JPG or PNG, up to 25 MB."}</span>
        {error && <span className="mt-1 block text-xs font-medium text-red-700">{error}</span>}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-slate-500">Filed under {unitName}, {year}.</span>
        <Submit disabled={!file || uploading} />
      </div>
    </form>
  );
}

"use client";
// Choosing vendors on the Vendors list for a bulk email. The row checkboxes belong to the (empty) form
// id="vendor-pick" through their `form` attribute, so the list's own filter form isn't affected; submitting it
// opens the compose page with the chosen vendors (?v=1&v=2…).
import { useEffect, useState } from "react";

export const PICK_FORM = "vendor-pick";
const boxes = () => Array.from(document.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name=v][form=${PICK_FORM}]`));

function useCount() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const update = () => setN(boxes().filter((b) => b.checked).length);
    document.addEventListener("change", update);
    update();
    return () => document.removeEventListener("change", update);
  }, []);
  return n;
}

/** Header checkbox: selects or clears every vendor shown. */
export function SelectAll() {
  const n = useCount();
  const [total, setTotal] = useState(0);
  useEffect(() => setTotal(boxes().length), []);
  return (
    <input
      type="checkbox"
      aria-label="Select all vendors shown"
      checked={total > 0 && n === total}
      ref={(el) => {
        if (el) el.indeterminate = n > 0 && n < total;
      }}
      onChange={(e) => {
        for (const b of boxes()) b.checked = e.target.checked;
        document.dispatchEvent(new Event("change"));
      }}
    />
  );
}

/** "Email selected (n)" button, shown above the list. */
export function EmailSelected({ max }: { max: number }) {
  const n = useCount();
  return (
    <div className="flex items-center gap-3">
      {n > max && <span className="text-xs text-red-700">At most {max} at a time.</span>}
      <button type="submit" form={PICK_FORM} className="btn-primary" disabled={n === 0 || n > max}>
        Email selected{n ? ` (${n})` : ""}
      </button>
    </div>
  );
}

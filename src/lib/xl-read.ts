// Helpers for reading cells from uploaded Excel sheets.
import type ExcelJS from "exceljs";

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");

export const text = (v: ExcelJS.CellValue): string => {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString();
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return String(v.text);
    if ("result" in v) return String(v.result ?? "");
  }
  return String(v).trim();
};
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
export const asDate = (v: ExcelJS.CellValue): string | null => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const s = text(v);
  const iso = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return iso[0];
  const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  // "10 Dec 2026", "10-Dec-2026", "Dec 10, 2026"
  const named = s.match(/^(\d{1,2})[\s-]+([a-z]{3,9})\.?[\s,-]+(\d{4})$/i) ?? s.match(/^([a-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/i);
  if (named) {
    const [day, mon] = /^\d/.test(named[1]) ? [named[1], named[2]] : [named[2], named[1]];
    const m = MONTHS.indexOf(mon.slice(0, 3).toLowerCase()) + 1;
    if (m && Number(day) <= 31) return `${named[3]}-${String(m).padStart(2, "0")}-${day.padStart(2, "0")}`;
  }
  return null;
};
export const asTime = (v: ExcelJS.CellValue): string | null => {
  if (v instanceof Date) return v.toISOString().slice(11, 16);
  const m = text(v).match(/(\d{1,2})[:.](\d{2})\s*(am|pm)?/i);
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]?.toLowerCase() === "pm" && h < 12) h += 12;
  if (m[3]?.toLowerCase() === "am" && h === 12) h = 0;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
};
export const splitNames = (s: string) =>
  s
    .split(/[,;/&\n]| and /i)
    .map((x) => x.trim())
    .filter(Boolean);


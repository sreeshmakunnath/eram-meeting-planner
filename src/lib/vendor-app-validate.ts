// Field checks for vendor applications. Pure functions (no database): the server actions use them on every save
// and again on submit, and the reviewer screen uses them for its warnings.
import { DIAL_CODES, IBAN_LENGTHS } from "./countries";
import { FormError, isEmail, str } from "./form";

/** Upper case, letters and digits only: how registration numbers and tax IDs are compared. */
export const normId = (s: string | null | undefined) => (s ? s.toUpperCase().replace(/[^0-9A-Z]/g, "") : null);

/** Registration number / tax ID as entered: 4 to 30 letters, digits, spaces, hyphens, dots or slashes. */
export function checkGenericId(value: string, label: string) {
  if (!/^[\p{L}\p{N} .\-/]{4,30}$/u.test(value)) throw new FormError(`${label}: use 4 to 30 letters, digits, spaces, hyphens, dots or slashes.`);
  return value;
}

/** Spaces removed, upper case. */
export const compact = (s: string) => s.replace(/\s+/g, "").toUpperCase();

export const looksLikeIban = (s: string) => /^[A-Z]{2}[0-9]{2}[A-Z0-9]{1,30}$/.test(compact(s));

/** ISO 13616: right length for the country (when known) and mod-97 checksum of 1. */
export function ibanProblem(raw: string): string | null {
  const iban = compact(raw);
  if (!looksLikeIban(iban)) return "That isn't an IBAN.";
  const len = IBAN_LENGTHS[iban.slice(0, 2)];
  if (len && iban.length !== len) return `IBANs from ${iban.slice(0, 2)} have ${len} characters; this one has ${iban.length}.`;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1 ? null : "The IBAN's check digits don't match: please check it for typos.";
}

/** SWIFT/BIC: 4 letters (bank), 2 letters (country), 2 letters/digits (location), optional 3 (branch). */
export const bicOk = (s: string) => /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(compact(s));

/** Local account numbers: 4 to 34 letters or digits (spaces and hyphens allowed in between). */
export const localAccountOk = (s: string) => /^[A-Z0-9]{4,34}$/.test(compact(s).replace(/-/g, ""));

/**
 * A phone number from a dial-code select (`<key>Dial`, an ISO country code) and the number field (`<key>`).
 * Returns E.164, e.g. +966501234567. A number typed with its own "+" prefix is taken as it is.
 */
export function phone(fd: FormData, key: string, label: string, required: boolean) {
  const raw = str(fd, key);
  if (!raw) {
    if (required) throw new FormError(`${label} is required.`);
    return null;
  }
  let digits = raw.replace(/[\s().-]/g, "");
  if (digits.startsWith("00")) digits = "+" + digits.slice(2);
  if (!digits.startsWith("+")) {
    const dial = DIAL_CODES[str(fd, `${key}Dial`) ?? ""];
    if (!dial) throw new FormError(`${label}: choose the country code.`);
    digits = `+${dial}${digits.replace(/^0+/, "")}`;
  }
  if (!/^\+[1-9][0-9]{6,14}$/.test(digits)) throw new FormError(`${label} doesn't look like a valid phone number.`);
  return digits;
}

export function email(fd: FormData, key: string, label: string, required: boolean) {
  const s = str(fd, key)?.toLowerCase() ?? null;
  if (!s) {
    if (required) throw new FormError(`${label} is required.`);
    return null;
  }
  if (s.length > 150 || !isEmail(s)) throw new FormError(`${label} isn't a valid email address.`);
  return s;
}

/** Text with a length limit (any script). */
export function text(fd: FormData, key: string, label: string, max: number, required: boolean) {
  const s = str(fd, key)?.normalize("NFC") ?? null;
  if (!s) {
    if (required) throw new FormError(`${label} is required.`);
    return null;
  }
  if (s.length > max) throw new FormError(`${label} is too long (at most ${max} characters).`);
  return s;
}

const todayIso = () => new Date().toISOString().slice(0, 10);

/** A yyyy-mm-dd date. `future`: it must not be in the past (expiry dates). */
export function dateField(fd: FormData, key: string, label: string, opts: { required?: boolean; future?: boolean; past?: boolean } = {}) {
  const s = str(fd, key);
  if (!s) {
    if (opts.required) throw new FormError(`${label} is required.`);
    return null;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new FormError(`${label} isn't a valid date.`);
  if (opts.future && s < todayIso()) throw new FormError(`${label} has already passed.`);
  if (opts.past && s > todayIso()) throw new FormError(`${label} can't be in the future.`);
  return s;
}

export const isExpired = (d: string | null | undefined) => !!d && d < todayIso();

/** Website: adds https:// when missing; must look like a host name. */
export function website(fd: FormData, key: string) {
  let s = str(fd, key);
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".")) throw new Error();
    return s.slice(0, 300);
  } catch {
    throw new FormError("Website doesn't look like a web address.");
  }
}

/** Country validators: the configured pattern, tested on the normalized value. */
export function validatorResult(v: { pattern: string; message: string }, value: string | null) {
  if (!value) return null;
  try {
    return new RegExp(v.pattern).test(value) ? null : v.message;
  } catch {
    return null; // a broken pattern in the configuration never blocks a vendor
  }
}

/** File type from its first bytes. */
export function sniffType(b: Uint8Array): "pdf" | "jpg" | "png" | null {
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return "pdf"; // %PDF-
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "png";
  return null;
}

/** Safe file name for display and downloads. */
export const cleanFileName = (n: string | null | undefined) =>
  (n ?? "document").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim().slice(0, 200) || "document";

// ---------- what the payload column holds ----------
export type Address = { line1: string; line2: string | null; city: string; region: string | null; postalCode: string | null; country: string };
export type Person = { name: string | null; title?: string | null; email: string | null; phone: string | null };
export type VendorAppPayload = {
  address?: Address;
  operatingAddress?: Address | null;
  contacts?: { primary: Person; finance: Person | null; additional: Person | null };
  regionsServed?: string[];
  services?: string | null;
  certifications?: string[];
  certificationsOther?: string | null;
};

// Small form pieces for the vendor wizard (server components; uncontrolled fields with saved values).
import { COUNTRIES, DIAL_CODES } from "@/lib/countries";
import type { Address, Person } from "@/lib/vendor-app-validate";

export function CountrySelect({ name, value, required = true, placeholder = "Choose…" }: { name: string; value?: string | null; required?: boolean; placeholder?: string }) {
  return (
    <select name={name} className="input" required={required} defaultValue={value ?? ""}>
      <option value="">{placeholder}</option>
      {COUNTRIES.map((c) => (
        <option key={c.code} value={c.code}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

/** Country code + number. A saved E.164 number is shown whole (with its +), which the server accepts as it is. */
export function PhoneInput({ name, value, country, required }: { name: string; value?: string | null; country: string; required?: boolean }) {
  return (
    <div className="flex gap-2">
      <select name={`${name}Dial`} className="input w-28 shrink-0" defaultValue={country} aria-label="Country code">
        {COUNTRIES.map((c) => (
          <option key={c.code} value={c.code}>
            {c.code} +{DIAL_CODES[c.code]}
          </option>
        ))}
      </select>
      <input name={name} type="tel" className="input" defaultValue={value ?? ""} required={required} maxLength={25} placeholder="Number" autoComplete="tel" />
    </div>
  );
}

export function Label({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <>
      <span className="label">{children}</span>
      {hint && <span className="-mt-1 mb-1 block text-xs text-slate-500">{hint}</span>}
    </>
  );
}

export function AddressFields({ prefix, value, country }: { prefix: string; value?: Address | null; country: string }) {
  return (
    <div className="grid gap-3 md:grid-cols-6">
      <label className="md:col-span-3">
        <Label>Address line 1 *</Label>
        <input name={`${prefix}Line1`} className="input" defaultValue={value?.line1 ?? ""} maxLength={200} />
      </label>
      <label className="md:col-span-3">
        <Label>Address line 2</Label>
        <input name={`${prefix}Line2`} className="input" defaultValue={value?.line2 ?? ""} maxLength={200} />
      </label>
      <label className="md:col-span-2">
        <Label>City *</Label>
        <input name={`${prefix}City`} className="input" defaultValue={value?.city ?? ""} maxLength={100} />
      </label>
      <label className="md:col-span-2">
        <Label>State, province or region</Label>
        <input name={`${prefix}Region`} className="input" defaultValue={value?.region ?? ""} maxLength={100} />
      </label>
      <label>
        <Label>Postal code</Label>
        <input name={`${prefix}PostalCode`} className="input" defaultValue={value?.postalCode ?? ""} maxLength={20} />
      </label>
      <label>
        <Label>Country *</Label>
        <CountrySelect name={`${prefix}Country`} value={value?.country ?? country} required={false} />
      </label>
    </div>
  );
}

export function PersonFields({ prefix, value, country, required, withTitle }: { prefix: string; value?: Person | null; country: string; required?: boolean; withTitle?: boolean }) {
  return (
    <div className={`grid gap-3 ${withTitle ? "md:grid-cols-4" : "md:grid-cols-3"}`}>
      <label>
        <Label>Full name{required ? " *" : ""}</Label>
        <input name={`${prefix}Name`} className="input" defaultValue={value?.name ?? ""} required={required} maxLength={100} />
      </label>
      {withTitle && (
        <label>
          <Label>Job title *</Label>
          <input name={`${prefix}Title`} className="input" defaultValue={value?.title ?? ""} required maxLength={100} />
        </label>
      )}
      <label>
        <Label>Email{required ? " *" : ""}</Label>
        <input name={`${prefix}Email`} type="email" className="input" defaultValue={value?.email ?? ""} required={required} maxLength={150} />
      </label>
      <label>
        <Label>Phone{required ? " *" : ""}</Label>
        <PhoneInput name={`${prefix}Phone`} value={value?.phone} country={country} required={required} />
      </label>
    </div>
  );
}

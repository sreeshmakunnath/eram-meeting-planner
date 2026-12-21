import { COUNTRY_NAMES, normalizeCountry } from "@/lib/countries";

/**
 * Country picker for clients and bids (they store the country's name). A saved value that isn't on the list
 * stays selectable as "(old)" until someone picks a country from the list.
 */
export function CountrySelect({ name = "country", value, required, empty = "—" }: { name?: string; value?: string | null; required?: boolean; empty?: string }) {
  const current = value ? (normalizeCountry(value) ?? value) : "";
  const old = current && !COUNTRY_NAMES.includes(current);
  return (
    <select name={name} className="input" defaultValue={current} required={required}>
      {!required && <option value="">{empty}</option>}
      {required && !current && (
        <option value="" disabled>
          Choose a country…
        </option>
      )}
      {old && <option value={current}>{current} (old)</option>}
      {COUNTRY_NAMES.map((c) => (
        <option key={c}>{c}</option>
      ))}
    </select>
  );
}

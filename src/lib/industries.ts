// Client industries (also a bid's sector): one short list for the forms, filters and reports. Spreadsheets often carry a more
// detailed description ("Operator (IOC)", "Refining (base oils)"); normalizeIndustry maps those onto the list.

/** The industries, in the order shown on the form. */
export const INDUSTRIES = [
  "Oil & Gas – Operators",
  "Energy",
  "Midstream & Gas Processing",
  "Refining & Petrochemicals",
  "Chemicals & Industrial Gases",
  "Power, Utilities & Electrical",
  "Renewables & Hydrogen",
  "EPC & Construction",
  "Engineering",
  "Oilfield Services & Drilling",
  "Subsea & Offshore",
  "Marine & Shipyards",
  "Mining & Metals",
  "Aviation & Aerospace",
  "Technology & Automation",
  "Manufacturing",
  "Automotive",
  "Logistics",
  "Travel & Tourism",
  "Consulting",
  "Facility & Industrial Services",
  "Government, Regulators & Research",
  "Other",
] as const;
export type Industry = (typeof INDUSTRIES)[number];

/** Detailed descriptions (and the industries used before December 2026) that belong to each industry. */
const ALIASES: Partial<Record<Industry, string[]>> = {
  "Oil & Gas – Operators": [
    "Oil & Gas", "Oil and gas", "Oil & Gas (offshore)", "Operator", "Operator (NOC)", "Operator (IOC)", "Operator (Eni–BP JV)", "Operator (oil & gas)",
    "Operator (upstream)", "Gas holding (NOC)", "NOC", "IOC", "Upstream",
  ],
  Energy: ["Integrated energy", "Oil & Gas / Energy", "Energy contractor / operator", "Engineering & Energy", "Energy & facility services"],
  "Midstream & Gas Processing": ["Midstream", "Gas processing", "Pipelines", "LNG"],
  "Refining & Petrochemicals": ["Refining", "Refining (base oils)", "Refining & petrochemicals", "Petrochemicals", "Petrochemical"],
  "Chemicals & Industrial Gases": ["Chemicals", "Chemical", "Energy & chemicals", "Industrial gases", "Industrial gases & engineering"],
  "Power, Utilities & Electrical": [
    "Power", "Energy Power", "Power utility", "Power transmission", "Power EPC", "Power EPC & cables", "Power equipment", "Power & water utility",
    "Power & water developer", "Water utility", "Energy and electrical", "Power & Utilities", "Power & Energy", "Power & Water", "Infrastructure/Power",
  ],
  "Renewables & Hydrogen": ["Renewables developer", "Green hydrogen developer", "Renewables", "Hydrogen"],
  "EPC & Construction": [
    "EPC", "EPC contractor", "Engineering / EPC", "Construction", "Construction / EPC", "Fabrication / EPC", "Fabrication yard", "Pipelines / EPC",
    "Industrial services / EPC", "Infrastructure", "Infrastructure/Energy",
  ],
  "Oilfield Services & Drilling": ["Oilfield services", "Oilfield services & equipment", "Drilling", "Energy/Oilfield Services", "nergy/Oilfield Services"],
  "Subsea & Offshore": ["Subsea", "Subsea / offshore", "Subsea EPC and EPCI", "Offshore", "Offshore and Rigging", "Offshore & rigging", "Rigging"],
  "Marine & Shipyards": ["Shipyard / marine", "Marine services", "Marine EPC / dredging", "Marine & offshore", "Marine"],
  "Mining & Metals": ["Mining & metals", "Mining & chemicals", "Mining (copper)", "Mining (gold & copper)", "Power (coal) & mining", "Mining"],
  "Aviation & Aerospace": [
    "Aviation", "Aviation & Aerospace", "Aviation services", "Aviation MRO", "Travel Aviation", "Defense Aerospace", "Defence Aerospace", "Defense", "Defence",
    "Aerospace",
  ],
  "Technology & Automation": ["Technology", "Automation & electrification", "IT", "Information technology"],
  Manufacturing: ["Manufacturer", "Industrial manufacturing", "Food", "Food & beverage"],
  Automotive: ["Automobile", "Automobiles", "Auto"],
  Logistics: ["Transport", "Transportation", "Shipping & logistics", "Supply chain"],
  "Travel & Tourism": ["Tourism", "Travel", "Hospitality"],
  Consulting: ["Consultancy", "Consultant", "Procurement", "Advisory"],
  "Facility & Industrial Services": ["Services", "Facility services", "Industrial services", "Facility Management", "Industrial"],
  "Government, Regulators & Research": ["Government", "Regulator / concessionaire", "Research university", "Regulator", "Public Sector"],
};

/** Case, spaces, dashes and "and" vs "&" don't matter. */
const key = (s: string) => s.toLowerCase().replace(/\band\b/g, "&").replace(/[^a-z0-9&]/g, "");
const LOOKUP = new Map<string, Industry>();
for (const i of INDUSTRIES) LOOKUP.set(key(i), i);
for (const [i, list] of Object.entries(ALIASES) as [Industry, string[]][]) for (const a of list) LOOKUP.set(key(a), i);

/** The industry for a name or a detailed description, or null when it isn't recognised. */
export const normalizeIndustry = (s: string | null | undefined): Industry | null => (s?.trim() ? (LOOKUP.get(key(s)) ?? null) : null);

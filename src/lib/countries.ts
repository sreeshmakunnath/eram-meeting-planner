// Countries (ISO 3166-1 alpha-2) with dialling codes, currencies (ISO 4217) and IBAN lengths.
// Names come from the browser's / Node's own locale data, so only the codes are kept here.
// No database imports: used by client components too.

const DIAL =
  "AD376 AE971 AF93 AG1 AI1 AL355 AM374 AO244 AR54 AS1 AT43 AU61 AW297 AX358 AZ994 BA387 BB1 BD880 BE32 BF226 BG359 BH973 BI257 " +
  "BJ229 BL590 BM1 BN673 BO591 BQ599 BR55 BS1 BT975 BW267 BY375 BZ501 CA1 CC61 CD243 CF236 CG242 CH41 CI225 CK682 CL56 CM237 CN86 " +
  "CO57 CR506 CU53 CV238 CW599 CX61 CY357 CZ420 DE49 DJ253 DK45 DM1 DO1 DZ213 EC593 EE372 EG20 EH212 ER291 ES34 ET251 FI358 FJ679 " +
  "FK500 FM691 FO298 FR33 GA241 GB44 GD1 GE995 GF594 GG44 GH233 GI350 GL299 GM220 GN224 GP590 GQ240 GR30 GT502 GU1 GW245 GY592 " +
  "HK852 HN504 HR385 HT509 HU36 ID62 IE353 IL972 IM44 IN91 IO246 IQ964 IR98 IS354 IT39 JE44 JM1 JO962 JP81 KE254 KG996 KH855 KI686 " +
  "KM269 KN1 KP850 KR82 KW965 KY1 KZ7 LA856 LB961 LC1 LI423 LK94 LR231 LS266 LT370 LU352 LV371 LY218 MA212 MC377 MD373 ME382 MF590 " +
  "MG261 MH692 MK389 ML223 MM95 MN976 MO853 MP1 MQ596 MR222 MS1 MT356 MU230 MV960 MW265 MX52 MY60 MZ258 NA264 NC687 NE227 NF672 " +
  "NG234 NI505 NL31 NO47 NP977 NR674 NU683 NZ64 OM968 PA507 PE51 PF689 PG675 PH63 PK92 PL48 PM508 PR1 PS970 PT351 PW680 PY595 QA974 " +
  "RE262 RO40 RS381 RU7 RW250 SA966 SB677 SC248 SD249 SE46 SG65 SH290 SI386 SJ47 SK421 SL232 SM378 SN221 SO252 SR597 SS211 ST239 " +
  "SV503 SX1 SY963 SZ268 TC1 TD235 TG228 TH66 TJ992 TK690 TL670 TM993 TN216 TO676 TR90 TT1 TV688 TW886 TZ255 UA380 UG256 US1 UY598 " +
  "UZ998 VA39 VC1 VE58 VG1 VI1 VN84 VU678 WF681 WS685 XK383 YE967 YT262 ZA27 ZM260 ZW263";

export const DIAL_CODES: Record<string, string> = Object.fromEntries(DIAL.split(" ").map((e) => [e.slice(0, 2), e.slice(2)]));
export const COUNTRY_CODES = Object.keys(DIAL_CODES);

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
export const countryName = (code: string | null | undefined) => {
  if (!code) return "—";
  try {
    return regionNames.of(code) ?? code;
  } catch {
    return code;
  }
};

/** All countries, sorted by name: [{ code, name, dial }]. */
export const COUNTRIES = COUNTRY_CODES.map((code) => ({ code, name: countryName(code), dial: DIAL_CODES[code] })).sort((a, b) => a.name.localeCompare(b.name));
export const isCountry = (code: string | null | undefined): code is string => !!code && code in DIAL_CODES;

/** Total IBAN length per country (ISO 13616 registry). Countries not listed still get the checksum test. */
const IBAN =
  "AD24 AE23 AL28 AT20 AZ28 BA20 BE16 BG22 BH22 BI27 BR29 BY28 CH21 CR22 CY28 CZ24 DE22 DJ27 DK18 DO28 EE20 EG29 ES24 FI18 FK18 " +
  "FO18 FR27 GB22 GE22 GI23 GL18 GR27 GT28 HR21 HU28 IE22 IL23 IQ23 IS26 IT27 JO30 KW30 KZ20 LB28 LC32 LI21 LT20 LU20 LV21 LY25 " +
  "MC27 MD24 ME22 MK19 MN20 MR27 MT31 MU30 NI28 NL18 NO15 OM23 PK24 PL28 PS29 PT25 QA29 RO24 RS22 RU33 SA24 SC31 SD18 SE24 SI19 " +
  "SK24 SM27 SO23 ST25 SV28 TL23 TN24 TR26 UA29 VA22 VG24 XK20 YE30";
export const IBAN_LENGTHS: Record<string, number> = Object.fromEntries(IBAN.split(" ").map((e) => [e.slice(0, 2), Number(e.slice(2))]));

const currencyNames = new Intl.DisplayNames(["en"], { type: "currency" });
/** Currencies in common use first, then every other ISO 4217 code the runtime knows. */
const COMMON = ["USD", "EUR", "GBP", "SAR", "AED", "QAR", "KWD", "BHD", "OMR", "INR", "EGP", "JOD", "CNY", "JPY"];
const all = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("currency");
  } catch {
    return COMMON;
  }
})();
export const CURRENCIES = [...COMMON, ...all.filter((c) => !COMMON.includes(c)).sort()].map((code) => {
  let name = code;
  try {
    name = currencyNames.of(code) ?? code;
  } catch {}
  return { code, name };
});
export const isCurrency = (code: string | null | undefined) => !!code && /^[A-Z]{3}$/.test(code) && CURRENCIES.some((c) => c.code === code);

// Country names for clients and bids, which store the name (not the code). The short forms people already use
// win over the locale's long names, so existing data matches the list as it is.
const SHORT: Record<string, string> = {
  US: "USA",
  GB: "UK",
  AE: "UAE",
  TR: "Turkey",
  CI: "Côte d'Ivoire",
  CD: "DR Congo",
  CG: "Congo",
  HK: "Hong Kong",
  MO: "Macau",
  PS: "Palestine",
};
export const COUNTRY_NAMES: string[] = COUNTRY_CODES.map((code) => SHORT[code] ?? countryName(code)).sort((a, b) => a.localeCompare(b));

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[’'.]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
const ALIASES: Record<string, string> = {
  ksa: "Saudi Arabia",
  saudi: "Saudi Arabia",
  "kingdom of saudi arabia": "Saudi Arabia",
  uae: "UAE",
  emirates: "UAE",
  dubai: "UAE",
  "abu dhabi": "UAE",
  sharjah: "UAE",
  "united states of america": "USA",
  america: "USA",
  us: "USA",
  "great britain": "UK",
  britain: "UK",
  england: "UK",
  scotland: "UK",
  korea: "South Korea",
  "republic of korea": "South Korea",
  "ivory coast": "Côte d'Ivoire",
  turkiye: "Turkey",
  holland: "Netherlands",
  "the netherlands": "Netherlands",
  "russian federation": "Russia",
};
const lookup = new Map<string, string>();
for (const code of COUNTRY_CODES) {
  const name = SHORT[code] ?? countryName(code);
  for (const k of [code, name, countryName(code)]) lookup.set(fold(k), name);
}
for (const [k, v] of Object.entries(ALIASES)) lookup.set(k, v);

/** The list name for what someone typed ("ksa", "United Arab Emirates", "GABON", "AE" → "Saudi Arabia", "UAE", "Gabon", "UAE"); null if unknown. */
export const normalizeCountry = (input: string | null | undefined) => (input ? (lookup.get(fold(input)) ?? null) : null);

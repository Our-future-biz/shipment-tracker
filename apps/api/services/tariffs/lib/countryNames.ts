import { COUNTRIES } from "../../../lib/geo/countries";

// The country a tariff's cell names: price lists write "SK", "SVK", "Slovensko", "Slovakia" or
// "Slowakei" for the same one. What is not recognised is told, never guessed. Pure.

// Kosovo has no ISO code of its own; carriers and the EU use XK.
const CODES = [...COUNTRIES.map((c) => c.code), "XK"];

// ISO 3166-1 alpha-3, in pairs with alpha-2.
const ISO3 =
  "AF AFG AX ALA AL ALB DZ DZA AS ASM AD AND AO AGO AI AIA AQ ATA AG ATG AR ARG AM ARM AW ABW AU AUS AT AUT AZ AZE BS BHS BH BHR BD BGD BB BRB " +
  "BY BLR BE BEL BZ BLZ BJ BEN BM BMU BT BTN BO BOL BQ BES BA BIH BW BWA BV BVT BR BRA IO IOT BN BRN BG BGR BF BFA BI BDI CV CPV KH KHM CM CMR " +
  "CA CAN KY CYM CF CAF TD TCD CL CHL CN CHN CX CXR CC CCK CO COL KM COM CG COG CD COD CK COK CR CRI CI CIV HR HRV CU CUB CW CUW CY CYP CZ CZE " +
  "DK DNK DJ DJI DM DMA DO DOM EC ECU EG EGY SV SLV GQ GNQ ER ERI EE EST SZ SWZ ET ETH FK FLK FO FRO FJ FJI FI FIN FR FRA GF GUF PF PYF TF ATF " +
  "GA GAB GM GMB GE GEO DE DEU GH GHA GI GIB GR GRC GL GRL GD GRD GP GLP GU GUM GT GTM GG GGY GN GIN GW GNB GY GUY HT HTI HM HMD VA VAT HN HND " +
  "HK HKG HU HUN IS ISL IN IND ID IDN IR IRN IQ IRQ IE IRL IM IMN IL ISR IT ITA JM JAM JP JPN JE JEY JO JOR KZ KAZ KE KEN KI KIR KP PRK KR KOR " +
  "KW KWT KG KGZ LA LAO LV LVA LB LBN LR LBR LY LBY LI LIE LT LTU LU LUX MO MAC MG MDG MW MWI MY MYS MV MDV ML MLI MT MLT MH MHL MQ MTQ MR MRT " +
  "MU MUS YT MYT MX MEX FM FSM MD MDA MC MCO MN MNG ME MNE MS MSR MA MAR MZ MOZ MM MMR NA NAM NR NRU NP NPL NL NLD NC NCL NZ NZL NI NIC NE NER " +
  "NG NGA NU NIU NF NFK MK MKD MP MNP NO NOR OM OMN PK PAK PW PLW PS PSE PA PAN PG PNG PY PRY PE PER PH PHL PN PCN PL POL PT PRT PR PRI QA QAT " +
  "RE REU RO ROU RU RUS RW RWA BL BLM SH SHN KN KNA LC LCA MF MAF PM SPM VC VCT WS WSM SM SMR ST STP SA SAU SN SEN RS SRB SC SYC SL SLE SG SGP " +
  "SX SXM SK SVK SI SVN SB SLB SO SOM ZA ZAF GS SGS SS SSD ES ESP LK LKA SD SDN SR SUR SJ SJM SE SWE CH CHE SY SYR TW TWN TJ TJK TZ TZA TH THA " +
  "TL TLS TG TGO TK TKL TO TON TT TTO TN TUN TR TUR TM TKM TC TCA TV TUV UG UGA UA UKR AE ARE GB GBR UM UMI US USA UY URY UZ UZB VU VUT VE VEN " +
  "VN VNM VG VGB VI VIR WF WLF EH ESH YE YEM ZM ZMB ZW ZWE XK XKX";

// The letters on vehicles, where they are no ISO code of the country already; and other short forms in use.
const VEHICLE_CODES: Record<string, string> = {
  A: "AT",
  B: "BE",
  D: "DE",
  E: "ES",
  F: "FR",
  H: "HU",
  I: "IT",
  L: "LU",
  M: "MT",
  N: "NO",
  P: "PT",
  S: "SE",
  FL: "LI",
  SLO: "SI",
  RSM: "SM",
  ROM: "RO",
  RKS: "XK",
  GER: "DE",
  UK: "GB",
  EL: "GR",
};

// Names people write that no language's official list has.
const OTHER_NAMES: Record<string, string> = {
  "czech rep": "CZ",
  "czech republic": "CZ",
  "ceska republika": "CZ",
  "ceska rep": "CZ",
  czechien: "CZ",
  "tschechische republik": "CZ",
  "republika czeska": "CZ",
  "slovak republic": "SK",
  "slovenska republika": "SK",
  "slovenska rep": "SK",
  "slowakische republik": "SK",
  "federal republic of germany": "DE",
  "bundesrepublik deutschland": "DE",
  "spolkova republika nemecko": "DE",
  brd: "DE",
  srn: "DE",
  nsr: "DE",
  holland: "NL",
  holandsko: "NL",
  "the netherlands": "NL",
  "great britain": "GB",
  "velka britanie": "GB",
  anglie: "GB",
  england: "GB",
  "united states of america": "US",
  "spojene staty americke": "US",
  "republic of austria": "AT",
  "republic of poland": "PL",
  turkey: "TR",
  macedonia: "MK",
};

// The languages whose names of countries are read: English, Czech and German first, then the
// countries' own around Czechia and at the ports.
const LANGUAGES = ["en", "cs", "de", "sk", "pl", "hu", "sl", "hr", "sr", "bs", "ro", "bg", "it", "fr", "nl", "es", "pt", "da", "sv", "nb", "fi", "et", "lv", "lt", "el", "tr", "uk", "ru"];

/** A name as compared: lower case, without accents and punctuation. */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const ISO2 = new Set(CODES);

const SHORT = new Map(Object.entries(VEHICLE_CODES));
ISO3.split(" ").forEach((code, i, all) => {
  if (i % 2) SHORT.set(code, all[i - 1]!);
});

const NAMES = new Map<string, string>();
const addName = (name: string, code: string) => {
  const key = plain(name);
  // The first language wins a name two countries share.
  if (key && !NAMES.has(key)) NAMES.set(key, code);
};
for (const [name, code] of Object.entries(OTHER_NAMES)) addName(name, code);
for (const c of COUNTRIES) addName(c.name, c.code);
for (const language of LANGUAGES) {
  const names = new Intl.DisplayNames(language, { type: "region", fallback: "none" });
  for (const code of CODES) addName(names.of(code) ?? "", code);
}

// What Czech price lists write for the two countries. Without its accent, "CR" is also the ISO code of
// Costa Rica, as "SR" is Suriname's.
const CZECH_SHORT: Record<string, string> = { ČR: "CZ", CR: "CZ", SR: "SK" };

const shortForm = (text: string) => text.normalize("NFC").trim().replace(/\.$/, "").toUpperCase();

function countryOf(text: string): string | null {
  const code = shortForm(text);
  if (code === "ČR") return "CZ";
  if (ISO2.has(code)) return code;
  return SHORT.get(code) ?? NAMES.get(plain(text)) ?? null;
}

const inlandCountryOf = (text: string): string | null => CZECH_SHORT[shortForm(text)] ?? countryOf(text);

// The country every part of "Slovakia (SK)" or "DE - Germany" names; null when they differ or one names none.
function countryOfParts(text: string, read: (part: string) => string | null): string | null {
  const parts = text.split(/[()/,;:–—-]+/).filter((p) => p.trim());
  if (parts.length < 2) return null;
  const named = new Set(parts.map(read));
  return named.size === 1 ? [...named][0]! : null;
}

/**
 * The ISO alpha-2 code of the country a text names: by its code, ISO3 code, vehicle code or common
 * name in English, Czech, German or its own language; "Slovakia (SK)" and "DE - Germany" too, when
 * both parts name the same one. Null when it is none known.
 */
export function readCountry(text: string): string | null {
  // In "Slovensko (SR)" the name beside it says which country the abbreviation is.
  return countryOf(text) ?? countryOfParts(text, countryOf) ?? countryOfParts(text, inlandCountryOf);
}

/**
 * The country a rail or haulage price list names, as readCountry, but with "SR" and "CR" as Czech
 * lists mean them: Slovakia and Czechia. No train or truck from here goes to Suriname or Costa Rica.
 */
export function readInlandCountry(text: string): string | null {
  return inlandCountryOf(text) ?? countryOfParts(text, inlandCountryOf);
}

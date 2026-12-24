// Countries as holiday lists name them: by a two-letter code, a three-letter one, or a name in one of
// the languages the lists come in. Working days are counted by the two-letter code, so a row without a
// known one would count nowhere. Pure helpers (no I/O).

// ISO 3166-1: every two-letter code with its three-letter one.
const ISO = `AD AND AE ARE AF AFG AG ATG AI AIA AL ALB AM ARM AO AGO AQ ATA AR ARG AS ASM AT AUT AU AUS AW ABW AX ALA AZ AZE
BA BIH BB BRB BD BGD BE BEL BF BFA BG BGR BH BHR BI BDI BJ BEN BL BLM BM BMU BN BRN BO BOL BQ BES BR BRA BS BHS BT BTN BV BVT BW BWA BY BLR BZ BLZ
CA CAN CC CCK CD COD CF CAF CG COG CH CHE CI CIV CK COK CL CHL CM CMR CN CHN CO COL CR CRI CU CUB CV CPV CW CUW CX CXR CY CYP CZ CZE
DE DEU DJ DJI DK DNK DM DMA DO DOM DZ DZA EC ECU EE EST EG EGY EH ESH ER ERI ES ESP ET ETH FI FIN FJ FJI FK FLK FM FSM FO FRO FR FRA
GA GAB GB GBR GD GRD GE GEO GF GUF GG GGY GH GHA GI GIB GL GRL GM GMB GN GIN GP GLP GQ GNQ GR GRC GS SGS GT GTM GU GUM GW GNB GY GUY
HK HKG HM HMD HN HND HR HRV HT HTI HU HUN ID IDN IE IRL IL ISR IM IMN IN IND IO IOT IQ IRQ IR IRN IS ISL IT ITA JE JEY JM JAM JO JOR JP JPN
KE KEN KG KGZ KH KHM KI KIR KM COM KN KNA KP PRK KR KOR KW KWT KY CYM KZ KAZ LA LAO LB LBN LC LCA LI LIE LK LKA LR LBR LS LSO LT LTU LU LUX LV LVA LY LBY
MA MAR MC MCO MD MDA ME MNE MF MAF MG MDG MH MHL MK MKD ML MLI MM MMR MN MNG MO MAC MP MNP MQ MTQ MR MRT MS MSR MT MLT MU MUS MV MDV MW MWI MX MEX MY MYS MZ MOZ
NA NAM NC NCL NE NER NF NFK NG NGA NI NIC NL NLD NO NOR NP NPL NR NRU NU NIU NZ NZL OM OMN PA PAN PE PER PF PYF PG PNG PH PHL PK PAK PL POL PM SPM PN PCN PR PRI PS PSE PT PRT PW PLW PY PRY
QA QAT RE REU RO ROU RS SRB RU RUS RW RWA SA SAU SB SLB SC SYC SD SDN SE SWE SG SGP SH SHN SI SVN SJ SJM SK SVK SL SLE SM SMR SN SEN SO SOM SR SUR SS SSD ST STP SV SLV SX SXM SY SYR SZ SWZ
TC TCA TD TCD TF ATF TG TGO TH THA TJ TJK TK TKL TL TLS TM TKM TN TUN TO TON TR TUR TT TTO TV TUV TW TWN TZ TZA UA UKR UG UGA UM UMI US USA UY URY UZ UZB
VA VAT VC VCT VE VEN VG VGB VI VIR VN VNM VU VUT WF WLF WS WSM YE YEM YT MYT ZA ZAF ZM ZMB ZW ZWE`.split(/\s+/);

const CODES = ISO.filter((_, i) => i % 2 === 0);
const KNOWN = new Set(CODES);
const BY_THREE = new Map(CODES.map((code, i) => [ISO[2 * i + 1]!, code]));

// Two letters in everyday use that ISO gives to nobody.
const USUAL: Record<string, string> = { UK: "GB", EL: "GR", XK: "XK" };
/** Every two-letter code that is another country's: a row with none of them may be this one's, by its name. */
export const otherCodesThan = (code: string): string[] => [...CODES, ...Object.keys(USUAL)].filter((c) => (USUAL[c] ?? c) !== code);

// How the app names a country where the standard English name is another (the year calendar says "Czech Republic").
const NAMES: Record<string, string> = {
  CZ: "Czech Republic",
  TR: "Turkey",
  HK: "Hong Kong",
  MO: "Macao",
  MM: "Myanmar",
  BA: "Bosnia and Herzegovina",
  XK: "Kosovo",
};

const ENGLISH = new Intl.DisplayNames(["en"], { type: "region" });
// The languages lists come in, the first that has a name deciding.
const LANGUAGES = ["en", "cs", "sk", "de", "pl", "hu", "sl", "hr", "fr", "it", "es", "pt", "nl", "da", "sv", "ro"];

const ALSO: Record<string, string> = {
  czechia: "CZ", czechrepublic: "CZ", ceskarepublika: "CZ", tschechischerepublik: "CZ", slovakrepublic: "SK", slovenskarepublika: "SK",
  usa: "US", us: "US", unitedstatesofamerica: "US", america: "US", uk: "GB", greatbritain: "GB", britain: "GB", velkabritanie: "GB",
  holland: "NL", bundesrepublikdeutschland: "DE", federalrepublicofgermany: "DE", brd: "DE",
  uae: "AE", emirates: "AE", turkiye: "TR", russianfederation: "RU", korea: "KR", republicofkorea: "KR", koreasouth: "KR", koreanorth: "KP",
  vietnam: "VN", hongkong: "HK", macau: "MO", macao: "MO", ivorycoast: "CI", macedonia: "MK", republicofnorthmacedonia: "MK", burma: "MM", myanmar: "MM",
  peoplesrepublicofchina: "CN", prchina: "CN", prc: "CN", moldovarepublicof: "MD", republicofmoldova: "MD", kosovo: "XK", capeverde: "CV", swaziland: "SZ",
  republicofireland: "IE", bosnia: "BA", iranislamicrepublicof: "IR", tanzaniaunitedrepublicof: "TZ",
  holysee: "VA", laopeoplesdemocraticrepublic: "LA", syrianarabrepublic: "SY", taiwanprovinceofchina: "TW", palestinestateof: "PS", koreademocraticpeoplesrepublicof: "KP", korearepublicof: "KR",
  democraticrepublicofthecongo: "CD", congodemocraticrepublicofthe: "CD", drcongo: "CD", unitedkingdomofgreatbritainnorthernireland: "GB",
};

// Letters only, without diacritics: "Česká republika" and "Ceska Republika" are one name. So are "The
// Netherlands" and "Netherlands (Kingdom of the)", "Saint Lucia" and "St. Lucia", "and" and "&".
const letters = (text: string) =>
  text.normalize("NFD").toLowerCase().replace(/\([^)]*\)/g, "").replace(/^\s*the\s+/, "").replace(/\band\b/g, "").replace(/\bsaint\b/g, "st").replace(/ß/g, "ss").replace(/ł/g, "l").replace(/ø/g, "o").replace(/đ/g, "d").replace(/ı/g, "i").replace(/[^a-z]/g, "");

let byName: Map<string, string> | undefined;
function names(): Map<string, string> {
  if (byName) return byName;
  byName = new Map([...Object.entries(ALSO), ...Object.entries(NAMES).map(([code, name]) => [letters(name), code] as const)]);
  for (const language of LANGUAGES) {
    const of = new Intl.DisplayNames([language], { type: "region", fallback: "none" });
    for (const code of CODES) {
      const name = letters(of.of(code) ?? "");
      if (name && !byName.has(name)) byName.set(name, code);
    }
  }
  return byName;
}

/** The two-letter code a written code stands for (AT, AUT, UK); "" for one that is nobody's. */
export function codeOfCode(written: string): string {
  const code = written.trim().toUpperCase();
  if (KNOWN.has(code)) return code;
  return USUAL[code] ?? BY_THREE.get(code) ?? "";
}

/** The two-letter code of a country by its name, or by a code written in the place of one; "" when not known. */
export function codeOfName(name: string): string {
  if (!name.trim()) return "";
  return names().get(letters(name)) ?? codeOfCode(name);
}

/** The code a saved row counts under: its own, else the one its country's name says; "" when neither is known. */
export const codeOfRow = (row: { country: string; countryCode: string }): string => codeOfCode(row.countryCode) || codeOfName(row.country);

/** The one name the app picks and groups a country by, whatever a list calls it ("Deutschland", "DE" → "Germany"). */
export function countryName(row: { country: string; countryCode: string }): string {
  const code = codeOfRow(row);
  if (code) return NAMES[code] ?? ENGLISH.of(code) ?? code;
  return row.country.trim() || row.countryCode.trim().toUpperCase();
}

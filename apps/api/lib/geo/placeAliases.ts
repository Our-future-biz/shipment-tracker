// The English names of places whose UN/LOCODE name is another one ("Prague" for Praha, CZPRG), so
// the place pickers find them by either, as they find a carrier code by its port's name
// (carrierPorts carrierPortsNamed). Only names the search does not find already: "Rome (Roma)",
// "Kyiv", "Milano" (Milan) and "Antwerpen" (Antwerp) are found by their English name as they are.
// The location table keeps the release's names.
export const ENGLISH_PLACE_NAMES: Readonly<Record<string, readonly string[]>> = {
  CZPRG: ["Prague"],
  CZPLZ: ["Pilsen"],
  ATVIE: ["Vienna"],
  DEMUC: ["Munich"],
  DENUE: ["Nuremberg"],
  DECGN: ["Cologne"],
  DEHAJ: ["Hanover"],
  PLWAW: ["Warsaw"],
  PLKRK: ["Cracow"],
  ITFLR: ["Florence"],
  ITNAP: ["Naples"],
  ITVCE: ["Venice"],
  ITTRN: ["Turin"],
  ITGOA: ["Genoa"],
  PTLIS: ["Lisbon"],
  ESSVQ: ["Seville"],
  BEBRU: ["Brussels"],
  SEGOT: ["Gothenburg"],
  DKCPH: ["Copenhagen"],
  ROBUH: ["Bucharest"],
  GRATH: ["Athens"],
  RUMOW: ["Moscow"],
  UAIEV: ["Kiev"],
  CHGVA: ["Geneva"],
};

/** The codes of the places whose English name starts with the typed text (ASCII-folded, as the pickers search names). */
export function placesNamedInEnglish(query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return Object.entries(ENGLISH_PLACE_NAMES)
    .filter(([, names]) => names.some((name) => name.toLowerCase().startsWith(q)))
    .map(([code]) => code);
}

/** The codes of the places whose English name is the whole typed text (any case): listed before the places of that very name. */
export function placesWithEnglishName(query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return Object.entries(ENGLISH_PLACE_NAMES)
    .filter(([, names]) => names.some((name) => name.toLowerCase() === q))
    .map(([code]) => code);
}

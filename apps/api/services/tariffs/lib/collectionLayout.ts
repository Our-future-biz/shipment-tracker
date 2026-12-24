import { z } from "zod";
import type { CollectionLayout } from "../interfaces/interfaces";
import { asArray, conditionList, countryCode, currencyCode, isRecord, isoDate, letter, linkList, parseLayout, rowNumber, sheetName, tidyConditions, tidyLinks } from "./layoutSchema";

// The layout of a collections tariff's file, checked the same way whether the AI proposed it or a
// user corrected it: letters upper case, dates real, the tables a zone needs there, the bands in
// order. Pure.

const country = countryCode("CZ");

// More refuse the layout: one left out without a word would be money lost.
const MAX_SURCHARGES = 200;

const firstRow = rowNumber;
const lastRow = rowNumber.nullable();

const zone = z.object({
  column: letter,
  label: z.string().trim().min(1).max(100),
  kmTo: z.number().positive().max(5000).nullable(),
  zone: z.string().trim().min(1).max(30).nullable(),
});

const matrix = z
  .object({
    label: z.string().trim().min(1).max(100),
    country,
    sheet: sheetName,
    headerRow: firstRow,
    firstDataRow: firstRow,
    lastDataRow: lastRow,
    weightTo: letter,
    volumeTo: letter.nullable(),
    zones: z.array(zone).min(1).max(30),
  })
  .refine((m) => m.firstDataRow > m.headerRow, { message: "must come after the headings row", path: ["firstDataRow"] })
  .refine((m) => m.lastDataRow === null || m.lastDataRow >= m.firstDataRow, { message: "comes before the first price row", path: ["lastDataRow"] })
  .refine((m) => new Set(m.zones.map((z) => z.column)).size === m.zones.length, { message: "name the same column twice", path: ["zones"] });

const regions = z.object({
  sheet: sheetName,
  firstDataRow: firstRow,
  lastDataRow: lastRow,
  postcode: letter,
  region: letter,
  country: letter.nullable(),
  place: letter.nullable(),
  countryCodes: z
    .record(z.string().trim().min(1).max(50), country)
    .refine((codes) => Object.keys(codes).length <= 50, "lists more than 50 country codes"),
  defaultCountry: country,
});

const distances = z.object({
  sheet: sheetName,
  firstDataRow: firstRow,
  lastDataRow: lastRow,
  fromRegion: letter,
  toRegion: letter,
  km: letter,
});

const areas = z.object({
  sheet: sheetName,
  firstDataRow: firstRow,
  lastDataRow: lastRow,
  postcodeFrom: letter,
  postcodeTo: letter.nullable(),
  zone: letter,
  country: letter.nullable(),
  defaultCountry: country,
});

const surcharge = z
  .object({
    kind: z.enum(["oversize", "percent", "flat"]),
    label: z.string().trim().min(1).max(100),
    overLengthCm: z.number().positive().max(10_000).nullable(),
    percent: z.number().min(-100).max(1000).nullable(),
    amount: z.number().min(0).nullable(),
  })
  .refine((s) => s.kind !== "oversize" || (s.overLengthCm !== null && s.percent !== null), { message: "needs a length and a %, as it is for a long piece" })
  .refine((s) => s.kind !== "percent" || s.percent !== null, { message: "needs its %" })
  .refine((s) => s.kind !== "flat" || s.amount !== null, { message: "needs its amount" });

const increasing = (values: number[]) => values.every((v, i) => i === 0 || v > values[i - 1]!);

const layoutSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    currency: currencyCode("CZK"),
    validFrom: isoDate.nullable(),
    validTo: isoDate.nullable(),
    zoneBy: z.enum(["distance", "postcode"]),
    matrices: z.array(matrix).min(1).max(10),
    kgPerCbm: z.number().positive().max(10_000).nullable(),
    regions: regions.nullable(),
    distances: distances.nullable(),
    sameRegionKm: z.number().min(0).max(1000).nullable(),
    areas: areas.nullable(),
    surcharges: z.array(surcharge).max(MAX_SURCHARGES, `list more than ${MAX_SURCHARGES} surcharges`),
    conditions: conditionList(30),
    links: linkList,
  })
  .refine((l) => !l.validFrom || !l.validTo || l.validTo >= l.validFrom, { message: "is before Valid from", path: ["validTo"] })
  .refine((l) => l.zoneBy !== "distance" || (l.regions !== null && l.distances !== null), {
    message: "and the distance list are both needed for zones by distance",
    path: ["regions"],
  })
  .refine((l) => l.zoneBy !== "postcode" || l.areas !== null, { message: "are needed for zones by postcode", path: ["areas"] })
  .refine((l) => l.zoneBy !== "distance" || l.matrices.every((m) => m.zones.every((z) => z.kmTo !== null) && increasing(m.zones.map((z) => z.kmTo!))), {
    message: "need the km of every zone column, each further than the one before",
    path: ["matrices"],
  })
  .refine((l) => l.zoneBy !== "postcode" || l.matrices.every((m) => m.zones.every((z) => z.zone !== null)), {
    message: "need the zone of every zone column, as the postcode areas name it",
    path: ["matrices"],
  });

/**
 * The AI's answer made fit for checking where it only falls short in small things: links and terms
 * as for rail, a missing table or factor as none, a zone without km or code as none, a missing
 * name or default country filled in. What it says about sheets, rows and columns is left as it is.
 */
export function tidyCollectionLayout(input: unknown): unknown {
  if (!isRecord(input)) return input;
  const orNull = (v: unknown) => (v === undefined ? null : v);
  // A table's fields over its defaults; a field the AI left undefined keeps the default.
  const given = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined));
  const table = (v: unknown, defaults: Record<string, unknown>) => (isRecord(v) ? { ...defaults, ...given(v) } : null);
  const name = String(input.name ?? "").trim();
  return {
    ...input,
    name: (name || "Collections tariff").slice(0, 200),
    kgPerCbm: orNull(input.kgPerCbm),
    sameRegionKm: orNull(input.sameRegionKm),
    matrices: asArray(input.matrices).map((m) =>
      isRecord(m)
        ? {
            ...m,
            lastDataRow: orNull(m.lastDataRow),
            volumeTo: orNull(m.volumeTo),
            zones: asArray(m.zones).map((z) => (isRecord(z) ? { ...z, kmTo: orNull(z.kmTo), zone: z.zone == null ? null : String(z.zone) } : z)),
          }
        : m,
    ),
    regions: table(input.regions, { lastDataRow: null, country: null, place: null, countryCodes: {}, defaultCountry: "CZ" }),
    distances: table(input.distances, { lastDataRow: null }),
    areas: table(input.areas, { lastDataRow: null, postcodeTo: null, country: null, defaultCountry: "CZ" }),
    surcharges: asArray(input.surcharges)
      .filter(isRecord)
      .map((s) => ({ overLengthCm: null, percent: null, amount: null, ...given(s) })),
    conditions: tidyConditions(input.conditions),
    links: tidyLinks(input.links),
  };
}

// The layout's fields as the form labels them, so a refusal names what the user sees.
const FIELDS: Record<string, string> = {
  name: "Name",
  currency: "Currency",
  validFrom: "Valid from",
  validTo: "Valid to",
  zoneBy: "Price column found",
  matrices: "Price tables",
  kgPerCbm: "kg per m³",
  regions: "Postcode → region list",
  distances: "Distance list",
  sameRegionKm: "km within one region",
  areas: "Postcode areas",
  surcharges: "Surcharges",
  conditions: "Conditions",
  links: "Links",
};
const MATRIX_FIELDS: Record<string, string> = {
  label: "name",
  headerRow: "headings row",
  firstDataRow: "first price row",
  lastDataRow: "last price row",
  weightTo: "weight column",
  volumeTo: "volume column",
};
const ZONE_FIELDS: Record<string, string> = { label: "heading", kmTo: "km", zone: "code" };
// Of the three lists: the same key means the same in each.
const LIST_FIELDS: Record<string, string> = {
  firstDataRow: "first row",
  lastDataRow: "last row",
  postcode: "postcode column",
  region: "region column",
  country: "country column",
  place: "place column",
  countryCodes: "country codes",
  defaultCountry: "default country",
  fromRegion: "from region column",
  toRegion: "to region column",
  km: "km column",
  postcodeFrom: "postcode (from) column",
  postcodeTo: "postcode to column",
  zone: "zone column",
};
const SURCHARGE_FIELDS: Record<string, string> = { label: "name", overLengthCm: "longer than", percent: "percent" };

// A refused field as the user sees it: "Table 1 zone 2 km", "Distance list km column", "Surcharge 1 percent"; null for one the form does not have.
function fieldName([field, key, part, zoneNo, zonePart]: (string | number)[]): string | null {
  const named = (what: string, names: Record<string, string>, p: string | number | undefined) => (p === undefined ? what : `${what} ${names[p] ?? p}`);
  if (typeof key === "number") {
    const nth = key + 1;
    if (field === "matrices") return part === "zones" && typeof zoneNo === "number" ? named(`Table ${nth} zone ${zoneNo + 1}`, ZONE_FIELDS, zonePart) : named(`Table ${nth}`, MATRIX_FIELDS, part);
    if (field === "surcharges") return named(`Surcharge ${nth}`, SURCHARGE_FIELDS, part);
    if (field === "links") return named(`Link ${nth}`, { url: "address" }, part);
    if (field === "conditions") return `Condition ${nth}`;
  }
  if (field === undefined || !FIELDS[field]) return null;
  return named(FIELDS[field], LIST_FIELDS, key);
}

/** A layout as checked and tidied; one that does not hold is refused with the first problem found. */
export function parseCollectionLayout(input: unknown): CollectionLayout {
  return parseLayout(layoutSchema, input, fieldName);
}

/** Whether the layout can be read from the file at all: every sheet it names is there and long enough. */
export function collectionLayoutProblem(layout: CollectionLayout, sheets: { name: string; rowCount: number }[]): string | null {
  const tables: { what: string; sheet: string; firstDataRow: number }[] = [
    ...layout.matrices.map((m) => ({ what: `the price table "${m.label}"`, sheet: m.sheet, firstDataRow: m.firstDataRow })),
    ...(layout.regions ? [{ what: "the postcode → region list", ...layout.regions }] : []),
    ...(layout.distances ? [{ what: "the distance list", ...layout.distances }] : []),
    ...(layout.areas ? [{ what: "the postcode areas", ...layout.areas }] : []),
  ];
  for (const t of tables) {
    const sheet = sheets.find((s) => s.name === t.sheet);
    if (!sheet) return `The file has no sheet "${t.sheet}" (${t.what})`;
    if (t.firstDataRow > sheet.rowCount) return `Sheet "${t.sheet}" has only ${sheet.rowCount} rows (${t.what})`;
  }
  return null;
}

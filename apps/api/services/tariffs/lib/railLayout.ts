import { z } from "zod";
import type { RailLayout } from "../interfaces/interfaces";
import { readInlandCountry } from "./countryNames";
import { asArray, conditionList, countryCode, currencyCode, isRecord, isoDate, letter, linkList, parseLayout, rowNumber, sheetName, tidyConditions, tidyLinks } from "./layoutSchema";

// The layout of a rail tariff's sheet, checked the same way whether the AI proposed it or a user
// corrected it: letters upper case, dates real, lengths and weights sensible. Pure.

const band = z
  .object({
    column: letter,
    label: z.string().trim().min(1).max(100),
    minLengthFt: z.number().positive().max(60),
    maxLengthFt: z.number().positive().max(60),
    // To the kg, as a band's prices are kept (bandCode): 14 and 14.0001 t are one weight.
    maxGrossTonnes: z
      .number()
      .positive()
      .max(100)
      .transform((t) => Number(t.toFixed(3)))
      .nullable(),
  })
  .refine((b) => b.minLengthFt <= b.maxLengthFt, "has a shortest length above its longest");

const optionalLetter = letter.nullable();

const layoutSchema = z
  .object({
    sheet: sheetName,
    headerRow: rowNumber,
    firstDataRow: rowNumber,
    lastDataRow: rowNumber.nullable(),
    columns: z.object({
      country: optionalLetter,
      postcode: optionalLetter,
      place: letter,
      region: optionalLetter,
      via: optionalLetter,
      emptyDepot: optionalLetter,
      note: optionalLetter,
      validFrom: optionalLetter,
      validTo: optionalLetter,
    }),
    bands: z.array(band).max(100),
    currency: currencyCode("EUR"),
    validFrom: isoDate.nullable(),
    validTo: isoDate.nullable(),
    defaultCountry: countryCode("CZ"),
    conditions: conditionList(30),
    links: linkList,
    name: z.string().trim().min(1).max(200),
  })
  .refine((l) => l.firstDataRow > l.headerRow, { message: "must come after the headings row", path: ["firstDataRow"] })
  .refine((l) => l.lastDataRow === null || l.lastDataRow >= l.firstDataRow, { message: "comes before the first price row", path: ["lastDataRow"] })
  .refine((l) => !l.validFrom || !l.validTo || l.validTo >= l.validFrom, { message: "is before Valid from", path: ["validTo"] })
  .refine((l) => new Set(l.bands.map((b) => b.column)).size === l.bands.length, { message: "name the same column twice", path: ["bands"] });

/**
 * The AI's answer made fit for checking where it only falls short in small things, so a mail link
 * in the sheet or one long remark does not refuse the whole upload: links that are no web links are
 * dropped ("www." ones get https://), conditions are cut to their limits, a missing last price row
 * means the end of the sheet, and a missing country is Czechia. What it says about columns, rows, dates and prices is left as it is.
 */
export function tidyAiLayout(input: unknown): unknown {
  if (!isRecord(input)) return input;
  const links = tidyLinks(input.links);
  const conditions = tidyConditions(input.conditions);
  const country = String(input.defaultCountry ?? "").trim();
  const name = String(input.name ?? "").trim();
  return {
    ...input,
    lastDataRow: input.lastDataRow ?? null,
    bands: asArray(input.bands),
    links,
    conditions,
    defaultCountry: country ? (readInlandCountry(country) ?? country) : "CZ",
    name: (name || "Rail tariff").slice(0, 200),
  };
}

// The layout's fields as the form labels them, so a refusal names what the user sees.
const FIELDS: Record<string, string> = {
  sheet: "Sheet",
  headerRow: "Headings row",
  firstDataRow: "First price row",
  lastDataRow: "Last price row",
  columns: "Columns",
  bands: "Price columns",
  currency: "Currency",
  validFrom: "Valid from",
  validTo: "Valid to",
  defaultCountry: "Country of the places",
  conditions: "Conditions",
  links: "Links",
  name: "Name",
};
const COLUMN_FIELDS: Record<string, string> = {
  country: "Country",
  postcode: "Postcode",
  place: "Place",
  region: "Region",
  via: "Via terminal",
  emptyDepot: "Empty depot",
  note: "Note",
  validFrom: "Valid from",
  validTo: "Valid to",
};
const BAND_FIELDS: Record<string, string> = { column: "column", label: "label", minLengthFt: "length from", maxLengthFt: "length to", maxGrossTonnes: "max gross tonnes" };

// A refused field as the user sees it: "Price column 2 label", "Link 1 address"; null for one the form does not have.
function fieldName([field, key, part]: (string | number)[]): string | null {
  if (field === "columns" && typeof key === "string") return `${COLUMN_FIELDS[key] ?? key} column`;
  if (typeof key === "number") {
    const nth = key + 1;
    if (field === "bands") return `Price column ${nth}${part === undefined ? "" : ` ${BAND_FIELDS[part] ?? part}`}`;
    if (field === "links") return `Link ${nth}${part === "url" ? " address" : part === "label" ? " label" : ""}`;
    if (field === "conditions") return `Condition ${nth}`;
  }
  return field === undefined ? null : (FIELDS[field] ?? null);
}

/** A layout as checked and tidied; one that does not hold is refused with the first problem found. */
export function parseRailLayout(input: unknown): RailLayout {
  return parseLayout(layoutSchema, input, fieldName);
}

/** Whether `layout` can be read from the file's sheets at all: its sheet is there and long enough. */
export function layoutProblem(layout: RailLayout, sheets: { name: string; rowCount: number }[]): string | null {
  const sheet = sheets.find((s) => s.name === layout.sheet);
  if (!sheet) return `The file has no sheet "${layout.sheet}"`;
  if (layout.firstDataRow > sheet.rowCount) return `Sheet "${layout.sheet}" has only ${sheet.rowCount} rows`;
  return null;
}

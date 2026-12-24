import type { interfaces } from "@/lib/api/client";
import { asSentence, currencyProblem, isCountryCode, rowProblem, termsProblems } from "./commonLayoutForm";

// Pure helpers of the "How the file was read" form of a rail tariff draft: the columns a sheet has,
// named after their headings, what each field of the layout means, and the layout as it is sent.

type Layout = interfaces.RailLayout;
type ColumnField = keyof interfaces.RailLayoutColumns;

/** The fields of the column mapping, in the order the form shows them. */
export const COLUMN_FIELDS: readonly { key: ColumnField; label: string }[] = [
  { key: "country", label: "Country" },
  { key: "postcode", label: "Postcode" },
  { key: "place", label: "Place" },
  { key: "region", label: "Region" },
  { key: "via", label: "Via terminal" },
  { key: "emptyDepot", label: "Empty depot" },
  { key: "note", label: "Note" },
  { key: "validFrom", label: "Valid from" },
  { key: "validTo", label: "Valid to" },
];

/** The most price columns a layout has (the server's limit). */
export const MAX_BANDS = 100;
const MAX_LABEL_LENGTH = 100;
const MAX_CONDITIONS = 30;

/** A column letter's position: "A" → 1, "AA" → 27. */
export function letterIndex(letter: string): number {
  let n = 0;
  for (const ch of letter.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

/** The letter at a position, letterIndex's other way: 27 → "AA". */
function letterAt(index: number): string {
  let letter = "";
  for (let n = index; n > 0; n = Math.floor((n - 1) / 26)) letter = String.fromCharCode(65 + ((n - 1) % 26)) + letter;
  return letter;
}

// The preview holds a sheet's first rows only, so a column filled further down is not in it: the choice goes
// on past the last column seen, and to Z at least.
const MORE_COLUMNS = 10;
function lettersToChoose(known: Iterable<string>): string[] {
  const last = Math.max(0, ...[...known].map(letterIndex));
  return Array.from({ length: Math.max(26, last + MORE_COLUMNS) }, (_, i) => letterAt(i + 1));
}

/** The preview of the named sheet, if the file had it. */
export const previewSheet = (preview: readonly interfaces.SheetPreview[], sheet: string) => preview.find((p) => p.name === sheet) ?? null;

/** The heading of each column of the sheet: the text in its headings row, "" when there is none. */
export function columnHeadings(preview: interfaces.SheetPreview | null, headerRow: number): Map<string, string> {
  const headings = new Map<string, string>();
  if (!preview) return headings;
  for (const row of preview.rows) {
    for (const letter of Object.keys(row.cells)) if (!headings.has(letter)) headings.set(letter, "");
  }
  const header = preview.rows.find((r) => r.rowNo === headerRow);
  for (const [letter, text] of Object.entries(header?.cells ?? {})) headings.set(letter, text);
  return new Map([...headings].sort(([a], [b]) => letterIndex(a) - letterIndex(b)));
}

/** "D — Via/Depot", or "D" when the column has no heading. */
export const columnLabel = (letter: string, heading: string | undefined) => (heading ? `${letter} — ${heading}` : letter);

/** The columns to choose from, those of the preview named after their headings. */
export function columnOptions(headings: Map<string, string>, layout: Layout): { value: string; label: string }[] {
  const named = [...Object.values(layout.columns), ...layout.bands.map((b) => b.column)].filter((l): l is string => !!l);
  return lettersToChoose([...headings.keys(), ...named]).map((letter) => ({ value: letter, label: columnLabel(letter, headings.get(letter)) }));
}

/**
 * The columns of a sheet to choose from, named after the sheet's headings row; `named` are the letters
 * the layout uses. For a layout of several tables on any sheet.
 */
export function sheetColumnOptions(preview: readonly interfaces.SheetPreview[], sheet: string, headingRow: number, named: (string | null)[]): { value: string; label: string }[] {
  const headings = columnHeadings(previewSheet(preview, sheet), headingRow);
  return lettersToChoose([...headings.keys(), ...named.filter((l): l is string => !!l)]).map((l) => ({ value: l, label: columnLabel(l, headings.get(l)) }));
}

/** A new price column: the first column right of the last band, with the preview's heading as label. */
export function newBand(layout: Layout, headings: Map<string, string>): interfaces.RailBand {
  const last = layout.bands.reduce((max, b) => Math.max(max, letterIndex(b.column)), 0);
  const next = [...headings.keys()].find((l) => letterIndex(l) > last) ?? "";
  return { column: next, label: (headings.get(next) || next).slice(0, MAX_LABEL_LENGTH), minLengthFt: 20, maxLengthFt: 20, maxGrossTonnes: null };
}

/** The layout as sent: text trimmed, empty condition lines and links dropped. */
export function cleanLayout(layout: Layout): Layout {
  return {
    ...layout,
    name: layout.name.trim(),
    currency: layout.currency.trim().toUpperCase(),
    defaultCountry: layout.defaultCountry.trim().toUpperCase(),
    bands: layout.bands.map((b) => ({ ...b, label: b.label.trim() })),
    conditions: layout.conditions.map((c) => c.trim()).filter(Boolean),
    links: layout.links.map((l) => ({ label: l.label.trim(), url: l.url.trim() })).filter((l) => l.label || l.url),
  };
}

// A weight as the prices are kept by it: three decimals (the server's bandCode), so 14 and 14.0001 t are one.
const weightKey = (tonnes: number | null) => (tonnes === null ? "any" : Number(tonnes.toFixed(3)));

/** What keeps the form from being sent, in words; empty when it can be. The server checks the rest. */
export function layoutProblems(layout: Layout): string[] {
  const problems: string[] = [];
  if (!layout.columns.place) problems.push("Choose the column of the place");
  const row = rowProblem([layout.headerRow, layout.firstDataRow, layout.lastDataRow]);
  if (row) problems.push(asSentence(row));
  if (!(layout.firstDataRow > layout.headerRow)) problems.push("The first price row must come after the headings row");
  if (layout.lastDataRow !== null && layout.lastDataRow < layout.firstDataRow) problems.push("The last price row comes before the first");
  if (!layout.bands.length) problems.push("Add at least one price column");
  if (layout.bands.length > MAX_BANDS) problems.push(`At most ${MAX_BANDS} price columns`);
  if (layout.bands.some((b) => !b.column || !b.label.trim())) problems.push("Every price column needs its column and a label");
  if (layout.bands.some((b) => !(b.minLengthFt > 0) || !(b.maxLengthFt >= b.minLengthFt))) problems.push("A price column's lengths are not right");
  const chosen = layout.bands.map((b) => b.column).filter(Boolean);
  if (new Set(chosen).size !== chosen.length) problems.push("A column is used for two price columns");
  // Prices are kept by container length and weight, so two price columns must differ in one of them.
  if (new Set(layout.bands.map((b) => `${b.minLengthFt}-${b.maxLengthFt}-${weightKey(b.maxGrossTonnes)}`)).size !== layout.bands.length) {
    problems.push("Two price columns have the same lengths and weight");
  }
  const currency = currencyProblem(layout.currency, "EUR");
  if (currency) problems.push(asSentence(currency));
  if (!isCountryCode(layout.defaultCountry)) problems.push("The country is a 2-letter country code in use, e.g. CZ");
  if (layout.validFrom && layout.validTo && layout.validTo < layout.validFrom) problems.push("The validity ends before it starts");
  if (!layout.name.trim()) problems.push("The layout needs a name");
  problems.push(...termsProblems(layout, MAX_CONDITIONS));
  return problems;
}

/** "rows 22, 45, 61 …": the rows a finding names, with an ellipsis when it has more. */
export function findingRowsText(finding: Pick<interfaces.TariffFinding, "rows" | "count">): string {
  if (!finding.rows.length) return "";
  const more = finding.count > finding.rows.length ? " …" : "";
  return `${finding.rows.length === 1 && !more ? "row" : "rows"} ${finding.rows.join(", ")}${more}`;
}

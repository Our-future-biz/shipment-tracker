// Holiday rows as read from a file: the columns of the World Holidays spreadsheet.
// Pure helpers (no I/O) so they can be unit-tested.

import type { HolidayPreviewRow, HolidayRowInput } from "../interfaces/interfaces";
import { codeOfCode, codeOfName, codeOfRow, countryName } from "./countries";

export type HolidayRow = HolidayRowInput;
export type RawRow = Partial<Record<keyof HolidayRow, unknown>>;

export const HOLIDAY_KEYS: (keyof HolidayRow)[] = [
  "country",
  "countryCode",
  "nationalHoliday",
  "nationalStart",
  "nationalEnd",
  "regionalHoliday",
  "regionalStart",
  "regionalEnd",
  "regions",
];

export const DATE_KEYS: (keyof HolidayRow)[] = ["nationalStart", "nationalEnd", "regionalStart", "regionalEnd"];
const isDateKey = (key: keyof HolidayRow) => DATE_KEYS.includes(key);

/** Which number of 02/03/2027 is the day. Dates with dots are always day first. */
export type DateOrder = "day" | "month";

const pad = (n: number) => String(n).padStart(2, "0");
// Outside these years it is no holiday but a misread cell: the bare year 2027 is Excel's 19.07.1905.
const FIRST_YEAR = 1950;
const LAST_YEAR = 2200;
const iso = (y: number, m: number, d: number): string => {
  if (y < FIRST_YEAR || y > LAST_YEAR) return "";
  const date = new Date(Date.UTC(y, m - 1, d));
  // Reject impossible dates such as 31.02.
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return "";
  return `${y}-${pad(m)}-${pad(d)}`;
};

const DMY = /^(\d{1,2})([./-])\s*(\d{1,2})[./-]\s*(\d{4})$/;

// Any date the files bring — a JS Date (Excel cell), an Excel serial number, yyyy-mm-dd,
// dd.mm.yyyy, or dd/mm/yyyy and dd-mm-yyyy (mm/dd/yyyy in a file that writes them so) — as
// yyyy-mm-dd; "" when not a date.
export function normalizeDate(value: unknown, order: DateOrder = "day"): string {
  if (value == null || value === "") return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    return iso(value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate());
  }
  if (typeof value === "number") {
    // Excel serial date (days since 1899-12-30); what is after the point is the time of day.
    if (value < 1 || value > 2958465) return "";
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const s = String(value).trim();
  // With a time after it, but nothing else: "2027-02-05 – 2027-02-07" is not one day.
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ]\d{1,2}:\d{2}\S*)?$/);
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!);
  m = s.match(DMY);
  if (!m) return "";
  return order === "month" && m[2] !== "." ? iso(+m[4]!, +m[1]!, +m[3]!) : iso(+m[4]!, +m[3]!, +m[1]!);
}

export interface DateOrderFound {
  order: DateOrder;
  /** What to tell the user about it: a guess, or a file read the American way */
  warning?: string;
}

/**
 * How a file writes its dates with slashes or dashes, judged by all of them: a date that can only be
 * month/day (12/25/2027) makes the whole file American, unless another can only be day/month. With
 * nothing to tell by, day first, and the user is told.
 */
export function dateOrderOf(values: readonly unknown[]): DateOrderFound {
  let american = "";
  let dayFirst = "";
  let unclear = "";
  for (const v of values) {
    const m = typeof v === "string" ? v.trim().match(DMY) : null;
    if (!m || m[2] === ".") continue;
    const [first, second] = [+m[1]!, +m[3]!];
    if (first > 12 && second <= 12) dayFirst ||= v as string;
    else if (second > 12 && first <= 12) american ||= v as string;
    else if (first !== second) unclear ||= v as string;
  }
  const read = (text: string, order: DateOrder) => normalizeDate(text, order).split("-").reverse().join(".");
  if (american && dayFirst) return { order: "day", warning: `The dates are written in two ways (${dayFirst} and ${american}): they were read as day/month/year. Check them.` };
  if (american) return { order: "month", warning: `The dates were read the American way, month/day/year, as ${american} shows.` };
  if (unclear && !dayFirst) return { order: "day", warning: `It is not clear which number is the day: ${unclear} was read as ${read(unclear, "day")}, day/month/year. Check the dates.` };
  return { order: "day" };
}

// What Excel shows in a cell whose formula failed.
const EXCEL_ERROR = /^#(N\/A|REF!|VALUE!|NAME\?|DIV\/0!|NULL!|NUM!|SPILL!|CALC!|GETTING_DATA)$/i;
const textOf = (v: unknown): string => {
  const text = v == null ? "" : v instanceof Date ? normalizeDate(v) : String(v).replace(/\s+/g, " ").trim();
  return EXCEL_ERROR.test(text) ? "" : text;
};

// A row from anything (AI JSON, spreadsheet) with every field a trimmed string and dates
// normalised. A one-day holiday gets its start date as end date.
export function cleanRow(raw: RawRow, order: DateOrder = "day"): HolidayRow {
  const row = {} as HolidayRow;
  for (const key of HOLIDAY_KEYS) row[key] = isDateKey(key) ? normalizeDate(raw[key], order) : textOf(raw[key]);
  row.countryCode = row.countryCode.toUpperCase();
  if (row.nationalStart && !row.nationalEnd) row.nationalEnd = row.nationalStart;
  if (row.regionalStart && !row.regionalEnd) row.regionalEnd = row.regionalStart;
  return row;
}

const hasNational = (row: HolidayRow) => !!(row.nationalHoliday && row.nationalStart);
const hasRegional = (row: HolidayRow) => !!(row.regionalHoliday && row.regionalStart);

// A row worth keeping names a country and at least one dated holiday.
export function isUsableRow(row: HolidayRow): boolean {
  return !!(row.country || row.countryCode) && (hasNational(row) || hasRegional(row));
}

/** The row with the two-letter code its country's name (or its own three-letter code) says, and what was changed. */
export function withKnownCode(row: HolidayRow): { row: HolidayRow; note?: string } {
  const written = row.countryCode;
  const code = codeOfName(row.country) || codeOfCode(written);
  if (!code) {
    const what = written ? `country code “${written}”` : `country “${row.country}”`;
    return { row, note: `The ${what} is not known: working days don't count this holiday.` };
  }
  if (code === written) return { row };
  const name = countryName({ country: row.country, countryCode: code });
  return { row: { ...row, countryCode: code }, note: written ? `Country code ${written} changed to ${code} (${name}).` : `Country code ${code} (${name}) filled in.` };
}

const daysOf = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
const dmy = (day: string) => day.split("-").reverse().join(".");
const MAX_COUNTRY = 100;

/** Why a row can't be saved; "" when it can: an end before its start would show on no day, one years later on every day until then. */
export function rowProblem(row: HolidayRow): string {
  for (const [start, end] of [[row.nationalStart, row.nationalEnd], [row.regionalStart, row.regionalEnd]] as const) {
    if (!start || !end) continue;
    if (end < start) return `The end date ${dmy(end)} is before the start date ${dmy(start)}.`;
    if (daysOf(start, end) > 366) return `It lasts more than a year (${dmy(start)} – ${dmy(end)}): check the year of the end date.`;
  }
  return row.country.length > MAX_COUNTRY ? `The country's name is longer than ${MAX_COUNTRY} characters.` : "";
}

const LONG_HOLIDAY_DAYS = 31;

/** A usable row as the preview shows it: `raw` is what the file had, to say what could not be read of it. */
export function previewRow(clean: HolidayRow, raw: RawRow, order: DateOrder = "day", extra: readonly string[] = []): HolidayPreviewRow {
  const { row, note } = withKnownCode(clean);
  const notes = [...extra];
  if (note) notes.push(note);
  const parts = [
    { kind: "national", name: row.nationalHoliday, start: row.nationalStart, end: row.nationalEnd, rawStart: raw.nationalStart, rawEnd: raw.nationalEnd },
    { kind: "regional", name: row.regionalHoliday, start: row.regionalStart, end: row.regionalEnd, rawStart: raw.regionalStart, rawEnd: raw.regionalEnd },
  ];
  for (const p of parts) {
    if (p.name && !p.start) notes.push(`The ${p.kind} holiday “${p.name}” has ${unreadDate(p.rawStart, order) ? `a start date that could not be read (“${shown(p.rawStart)}”)` : "no start date"}: it won't show.`);
    else if (!p.name && p.start) notes.push(`The ${p.kind} date ${dmy(p.start)} has no holiday name: it won't show or count.`);
    else if (p.start && unreadDate(p.rawEnd, order)) notes.push(`The end date “${shown(p.rawEnd)}” could not be read: “${p.name}” is taken as one day.`);
    else if (p.start && p.end > p.start && daysOf(p.start, p.end) > LONG_HOLIDAY_DAYS) notes.push(`“${p.name}” lasts ${daysOf(p.start, p.end)} days: check the dates.`);
  }
  if (hasNational(row) && row.regions && !row.regionalHoliday) notes.push(`Only in ${row.regions}: it shows as a regional holiday, and working days don't count it.`);
  const problem = rowProblem(row);
  return { ...row, ...(problem ? { problem } : {}), notes };
}

const shown = (v: unknown) => {
  const text = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim();
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
};
/** Something is written where a date belongs, and it is none in the order the file's dates are read. */
const unreadDate = (v: unknown, order: DateOrder) => v != null && String(v).trim() !== "" && !normalizeDate(v, order);

/** Whether the file has anything in this row. */
export const isBlankRow = (raw: RawRow) => HOLIDAY_KEYS.every((k) => raw[k] == null || String(raw[k]).trim() === "");

/** Why a row that is not usable was left out, and what it says, to find it by. */
export function leftOutReason(row: HolidayRow, raw: RawRow): { holiday: string; reason: string } {
  const holiday = [row.country || row.countryCode, row.nationalHoliday || row.regionalHoliday].filter(Boolean).join(" · ");
  if (!row.country && !row.countryCode) return { holiday, reason: "no country" };
  if (!row.nationalHoliday && !row.regionalHoliday) return { holiday, reason: "no holiday name" };
  const start = row.nationalHoliday ? raw.nationalStart : raw.regionalStart;
  if (start == null || String(start).trim() === "") return { holiday, reason: "no start date" };
  return { holiday, reason: `the start date “${shown(start)}” could not be read` };
}

// Identity of a holiday, for skipping rows that are already in the list. The country goes by its code,
// so a list that calls it otherwise, or had no code before, brings no second copy.
export function rowKey(row: HolidayRow): string {
  const country = codeOfRow(row) || `${row.country}|${row.countryCode}`;
  return [country, ...HOLIDAY_KEYS.slice(2).map((k) => row[k])].map((v) => v.toLowerCase()).join("|");
}

// Spreadsheet header → field. Headers are compared as lowercase letters only, by prefix,
// so "Country cod…", "National start date" and "Region(s) / subdivision(s)" all match.
const HEADER_PREFIXES: [string, keyof HolidayRow][] = [
  ["countrycod", "countryCode"],
  ["country", "country"],
  ["nationalholiday", "nationalHoliday"],
  ["nationalstart", "nationalStart"],
  ["nationalend", "nationalEnd"],
  ["regionalholiday", "regionalHoliday"],
  ["regionalstart", "regionalStart"],
  ["regionalend", "regionalEnd"],
  ["region", "regions"],
  ["subdivision", "regions"],
];

export function headerField(header: string): keyof HolidayRow | null {
  const h = header.toLowerCase().replace(/[^a-z]/g, "");
  if (!h) return null;
  // "ISO code", "Country ISO code", "ISO country code", "Country (ISO)".
  if (/^(country)?iso/.test(h)) return "countryCode";
  for (const [prefix, field] of HEADER_PREFIXES) if (h.startsWith(prefix)) return field;
  return null;
}

// Column index → field for a header row, or null when it doesn't look like the holiday
// sheet (it needs a country column and a holiday name and start date). A field's first column
// counts, except the regions: a list may have a region and a subdivision column, both are read.
export function mapHeaders(headers: string[]): Map<number, keyof HolidayRow> | null {
  const map = new Map<number, keyof HolidayRow>();
  const seen = new Set<keyof HolidayRow>();
  headers.forEach((h, i) => {
    const field = headerField(h);
    if (field && (field === "regions" || !seen.has(field))) {
      map.set(i, field);
      seen.add(field);
    }
  });
  const hasCountry = seen.has("country") || seen.has("countryCode");
  const hasHoliday =
    (seen.has("nationalHoliday") && seen.has("nationalStart")) || (seen.has("regionalHoliday") && seen.has("regionalStart"));
  return hasCountry && hasHoliday ? map : null;
}

const objects = (list: unknown[]): RawRow[] => list.filter((r): r is RawRow => !!r && typeof r === "object" && !Array.isArray(r));

// The model's reply as rows: the first JSON array in the text (code fences allowed). Of a reply cut
// off before its end, the rows that are whole.
export function parseRowsJson(text: string): RawRow[] {
  const start = text.indexOf("[");
  if (start < 0) return [];
  const end = text.lastIndexOf("]");
  if (end > start) {
    try {
      const parsed: unknown = JSON.parse(text.slice(start, end + 1));
      if (Array.isArray(parsed)) return objects(parsed);
    } catch {
      // Cut off, or not JSON to the end: read row by row below.
    }
  }
  return objects(wholeObjects(text.slice(start + 1)));
}

function wholeObjects(text: string): unknown[] {
  const found: unknown[] = [];
  let depth = 0;
  let from = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === "\\") i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === "{" && depth++ === 0) from = i;
    else if (ch === "}" && depth > 0 && --depth === 0) {
      try {
        found.push(JSON.parse(text.slice(from, i + 1)));
      } catch {
        // Not a row.
      }
    }
  }
  return found;
}

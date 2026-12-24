import ExcelJS from "exceljs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { zipUnpackedBytes } from "../../../lib/zipSize";
import type { HolidayLeftOut, HolidayPreviewRow } from "../interfaces/interfaces";
import { DATE_KEYS, type RawRow, cleanRow, dateOrderOf, isBlankRow, isUsableRow, leftOutReason, mapHeaders, previewRow } from "./rows";

// Spreadsheet files (xlsx, csv) as plain tables of cell values.

export interface SheetRow {
  /** Its number in the file, as Excel shows it */
  line: number;
  cells: unknown[];
  hidden?: boolean;
}

export interface SheetTable {
  /** The sheet's name; "" for a CSV */
  name: string;
  rows: SheetRow[];
  hidden?: boolean;
  /** Whether a hidden column holds something */
  hiddenColumns?: boolean;
}

/** A file that can't be opened, with what the user can do about it. */
export class UnreadableFileError extends Error {}

const LOCKED_OR_OLD =
  "The file is protected with a password, or it is an old Excel file (.xls) under a new name. Open it in Excel, remove the password, save it as Excel Workbook (.xlsx) and upload that.";
const DAMAGED = "The file could not be opened as an Excel workbook: it is damaged, or another kind of file renamed to .xlsx. Open it in Excel, save it as Excel Workbook (.xlsx) and upload that.";
const TOO_LARGE = "The workbook unpacks to more than 200 MB. Remove pictures and the sheets it does not need, save it and upload it again.";
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;

// Cell value as plain data: dates stay Dates, formulas/rich text give their result, a failed formula
// its error ("#N/A"), as Excel shows it.
function cellValue(v: ExcelJS.CellValue | undefined): unknown {
  if (v == null) return "";
  if (v instanceof Date || typeof v === "number" || typeof v === "string" || typeof v === "boolean") return v;
  if ("error" in v) return String(v.error);
  if ("result" in v) return cellValue(v.result as ExcelJS.CellValue);
  if ("richText" in v) return v.richText.map((t) => t.text).join("");
  // A link's text may itself be formatted.
  if ("text" in v) return cellValue(v.text as ExcelJS.CellValue);
  // A formula saved without its result.
  return "";
}

// What a holiday list does not need and the reader fails on when a program other than Excel wrote it:
// comments, pictures, charts and formatted tables, with the marks in a sheet that point to them.
const EXTRAS = /^xl\/(drawings|charts|media|tables|comments|threadedComments|persons|ctrlProps|embeddings|printerSettings)|^xl\/worksheets\/_rels\//i;
const EXTRA_MARKS = /<(drawing|legacyDrawing|legacyDrawingHF|picture)\b[^>]*\/>|<(tableParts|hyperlinks|oleObjects|controls)\b(?:[^>]*\/>|[\s\S]*?<\/\2>)/g;

function withoutExtras(buffer: Buffer): Uint8Array {
  const files = unzipSync(new Uint8Array(buffer));
  for (const name of Object.keys(files)) {
    if (EXTRAS.test(name)) delete files[name];
    else if (/^xl\/worksheets\/[^/]+\.xml$/i.test(name)) files[name] = strToU8(strFromU8(files[name]!).replace(EXTRA_MARKS, ""));
  }
  return zipSync(files, { level: 0 });
}

async function openWorkbook(buffer: Buffer): Promise<ExcelJS.Workbook> {
  if (buffer.length >= 4 && buffer.readUInt32BE(0) === 0xd0cf11e0) throw new UnreadableFileError(LOCKED_OR_OLD);
  const unpacked = zipUnpackedBytes(buffer, { maxEntries: 5000, maxBytes: MAX_UNPACKED_BYTES });
  if (unpacked === null) throw new UnreadableFileError(DAMAGED);
  if (unpacked > MAX_UNPACKED_BYTES) throw new UnreadableFileError(TOO_LARGE);
  const load = async (bytes: Uint8Array) => {
    const wb = new ExcelJS.Workbook();
    // ExcelJS types load() with its own Buffer; a fresh ArrayBuffer copy fits it without a cast.
    await wb.xlsx.load(new Uint8Array(bytes).buffer);
    return wb;
  };
  try {
    return await load(buffer);
  } catch {
    try {
      return await load(withoutExtras(buffer));
    } catch {
      throw new UnreadableFileError(DAMAGED);
    }
  }
}

export async function readWorkbook(buffer: Buffer): Promise<SheetTable[]> {
  const wb = await openWorkbook(buffer);
  if (!wb.worksheets.length) throw new UnreadableFileError(DAMAGED);
  return wb.worksheets.map((ws) => {
    const rows: SheetRow[] = [];
    let hiddenColumns = false;
    ws.eachRow({ includeEmpty: false }, (row, line) => {
      const values = row.values as ExcelJS.CellValue[]; // 1-based
      const cells = Array.from(values.slice(1), cellValue);
      if (cells.every((c) => c === "" || (typeof c === "string" && !c.trim()))) return;
      hiddenColumns ||= cells.some((c, i) => c !== "" && ws.getColumn(i + 1).hidden);
      rows.push({ line, cells, ...(row.hidden ? { hidden: true } : {}) });
    });
    return { name: ws.name, rows, ...(ws.state !== "visible" ? { hidden: true } : {}), ...(hiddenColumns ? { hiddenColumns } : {}) };
  });
}

/**
 * A CSV file's text: UTF-16 by its byte order mark, else UTF-8; one that is not (Excel on a Czech
 * Windows saves .csv in windows-1250) shows as replacement characters, and is read as windows-1250.
 */
export function textOfFile(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder("utf-16le").decode(buffer);
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder("utf-16be").decode(buffer);
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  return utf8.includes("\uFFFD") ? new TextDecoder("windows-1250").decode(buffer) : utf8;
}

// The end of the quoted value that starts at `from`: the quote before a separator or the end of the
// line; -1 when none closes it, and the quote is then only a letter. A quote with a letter after it is
// not doubled as it should be: such a value ends on its own line, or the next lines would be part of it.
function closingQuote(text: string, from: number, sep: string): number {
  let lone = false;
  let nextLine = false;
  for (let i = from + 1; i < text.length; i++) {
    if (text[i] === "\n") nextLine = true;
    if (text[i] === "\n" && lone) return -1;
    if (text[i] !== '"') continue;
    if (text[i + 1] === '"') i++;
    else if (i + 1 >= text.length || text[i + 1] === sep || text[i + 1] === "\n") return i;
    // The opening quote of another value: this one was never closed.
    else if (nextLine || text[i - 1] === sep) return -1;
    else lone = true;
  }
  return -1;
}

function splitCsv(text: string, sep: string): SheetRow[] {
  const rows: SheetRow[] = [];
  let cells: string[] = [];
  let line = 1;
  let started = 1;
  let i = 0;
  const endRow = () => {
    if (cells.some((c) => c.trim())) rows.push({ line: started, cells });
    cells = [];
  };
  while (i <= text.length) {
    const close = text[i] === '"' ? closingQuote(text, i, sep) : -1;
    let next: number;
    if (close >= 0) {
      const value = text.slice(i + 1, close);
      line += value.split("\n").length - 1;
      cells.push(value.replace(/""/g, '"'));
      next = close + 1;
    } else {
      next = i;
      while (next < text.length && text[next] !== sep && text[next] !== "\n") next++;
      cells.push(text.slice(i, next));
    }
    if (next >= text.length) break;
    if (text[next] === "\n") {
      endRow();
      line++;
      started = line;
    }
    i = next + 1;
  }
  endRow();
  return rows;
}

const HEADER_ROWS = 10;
const headerOf = (rows: readonly SheetRow[]) => {
  for (let h = 0; h < Math.min(rows.length, HEADER_ROWS); h++) {
    const map = mapHeaders(rows[h]!.cells.map((c) => (c instanceof Date ? "" : String(c ?? ""))));
    if (map) return { at: h, map };
  }
  return null;
};

/** The table of a CSV text: split by the separator that gives the holiday columns, else by the one that splits its first lines most. */
export function parseCsv(text: string): SheetTable {
  const lines = text.replace(/\r\n?/g, "\n");
  const ways = [",", ";", "\t"].map((sep) => splitCsv(lines, sep));
  const widest = (rows: SheetRow[]) => Math.max(0, ...rows.slice(0, HEADER_ROWS).map((r) => r.cells.length));
  const rows = ways.find((w) => headerOf(w)) ?? ways.reduce((a, b) => (widest(b) > widest(a) ? b : a));
  return { name: "", rows };
}

export interface TablesRead {
  rows: HolidayPreviewRow[];
  leftOut: HolidayLeftOut[];
  warnings: string[];
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/**
 * The rows of the sheets whose header row matches the holiday columns, read as they are (no AI
 * needed), with everything that was not read said; null when no sheet matches.
 */
export function readTables(tables: readonly SheetTable[]): TablesRead | null {
  const filled = tables.filter((t) => t.rows.length);
  const matching = filled.filter((t) => !t.hidden).flatMap((table) => {
    const header = headerOf(table.rows);
    return header ? [{ table, ...header }] : [];
  });
  if (!matching.length) return null;

  const data = matching.flatMap(({ table, at, map }) =>
    table.rows.slice(at + 1).map((r) => {
      const raw: RawRow = {};
      for (const [i, field] of map) {
        const value = r.cells[i];
        const before = raw[field];
        raw[field] = field === "regions" && before && value ? `${String(before)}, ${String(value)}` : before || value;
      }
      return { raw, hidden: r.hidden, place: matching.length > 1 ? `${table.name}, row ${r.line}` : `row ${r.line}` };
    }),
  ).filter((r) => !isBlankRow(r.raw));

  const { order, warning } = dateOrderOf(data.flatMap((r) => DATE_KEYS.map((k) => r.raw[k])));
  const out: TablesRead = { rows: [], leftOut: [], warnings: warning ? [warning] : [] };
  for (const { raw, hidden, place } of data) {
    const row = cleanRow(raw, order);
    if (isUsableRow(row)) out.rows.push(previewRow(row, raw, order, hidden ? ["This row is hidden in the file."] : []));
    else out.leftOut.push({ place, ...leftOutReason(row, raw) });
  }

  const read = new Set(matching.map((m) => m.table));
  const others = filled.filter((t) => !read.has(t) && !t.hidden);
  const hiddenSheets = filled.filter((t) => t.hidden);
  const names = (list: SheetTable[]) => list.map((t) => `“${t.name}”`).join(", ");
  if (others.length) out.warnings.push(`Not read: ${names(others)}. ${others.length === 1 ? "It doesn't" : "They don't"} have the World Holidays columns. To have the AI read ${others.length === 1 ? "it, save it" : "them, save them"} as a file of ${others.length === 1 ? "its" : "their"} own.`);
  if (hiddenSheets.length) out.warnings.push(`Hidden in the file and not read: ${names(hiddenSheets)}.`);
  const hiddenRows = data.filter((r) => r.hidden).length;
  if (hiddenRows) out.warnings.push(`${plural(hiddenRows, "row")} hidden in the file ${hiddenRows === 1 ? "was" : "were"} read too: check ${hiddenRows === 1 ? "it" : "them"}.`);
  if (matching.some((m) => m.table.hiddenColumns)) out.warnings.push("Columns hidden in the file were read too.");
  return out;
}

export const toText = (rows: readonly SheetRow[]) =>
  rows.map((r) => r.cells.map((c) => (c instanceof Date ? c.toISOString().slice(0, 10) : String(c ?? ""))).join("\t")).join("\n");

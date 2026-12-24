import ExcelJS from "exceljs";
import { APIError } from "encore.dev/api";
import { zipUnpackedBytes } from "../../../lib/zipSize";
import type { ColumnLetter, SheetPreview, TariffFinding } from "../interfaces/interfaces";
import { formatCurrency, splitPrice } from "./cellCurrency";

// An uploaded tariff file as sheets of cells by row number and column letter, the way the layout
// names them. Empty cells are left out. A merged range keeps its value in its first cell, and down
// its first column: a place or terminal merged over several price rows belongs to each of them. A
// figure merged across columns (one price for 40' and 40' HC) belongs to each column too, unless the
// row starts with it, as a title does.
// A workbook is opened only when what it unpacks to is of a tariff's size, and read only up to a
// tariff's number of cells: a zip bomb or a sheet of a million rows is refused, not read.

export type CellValue = string | number | boolean | Date;

export interface Sheet {
  name: string;
  /** The last row number that holds a value */
  rowCount: number;
  rows: Map<number, Record<ColumnLetter, CellValue>>;
  links: { address: string; text: string; url: string }[];
  /** A sheet Excel does not show; read only when asked for (readSheets' hidden option) */
  hidden?: boolean;
  /** The formulas of cells that have one, as Excel writes them ("=IF(B6>350,…)"), for the AI to see the tariff's rules */
  formulas?: Map<number, Record<ColumnLetter, string>>;
  /** The currency a number cell's format shows ("$"#,##0 → USD, #,##0 [$€-407] → EUR): a tariff may say it nowhere else */
  currencies?: Map<number, Record<ColumnLetter, string>>;
  /** Number cells shown as a percentage: 0.12 is "12%" to the reader */
  percents?: Map<number, Set<ColumnLetter>>;
  /** Cells whose text is crossed out, and cells with a comment: what they hold may not count, or not as it stands */
  crossedOut?: Map<number, Set<ColumnLetter>>;
  commented?: Map<number, Set<ColumnLetter>>;
}

export interface ReadOptions {
  /** Hidden sheets too: a tariff may keep its postcode or distance lists there. */
  hidden?: boolean;
}

/** 1 → "A", 27 → "AA". */
export function columnLetter(n: number): ColumnLetter {
  let letter = "";
  for (let i = n; i > 0; i = Math.floor((i - 1) / 26)) letter = String.fromCharCode(65 + ((i - 1) % 26)) + letter;
  return letter;
}

/** "A" → 1, "AA" → 27. */
export function columnIndex(letter: ColumnLetter): number {
  return [...letter.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
}

/** A cell as one line of text: dates as YYYY-MM-DD, line breaks as spaces, a number to 15 digits as Excel shows it (880, not 880.0000000000001). */
export function cellText(v: CellValue | undefined): string {
  if (v === undefined) return "";
  if (typeof v === "number") return String(Number(v.toPrecision(15)));
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).replace(/\s*\r?\n\s*/g, " ").trim();
}

/** Whether a cell holds one of Excel's errors (#REF!, #N/A …) instead of a value. */
export const isErrorCell = (v: CellValue | undefined): boolean => typeof v === "string" && /^#(?:REF!|N\/A|VALUE!|NAME\?|DIV\/0!|NUM!|NULL!|SPILL!|CALC!)$/i.test(v.trim());

// A cell's value as plain data: formulas give their result, rich text and links their text. Of rich
// text partly crossed out, only the rest counts: an old price struck through beside the new one.
function cellValue(v: ExcelJS.CellValue): CellValue | undefined {
  if (v == null) return undefined;
  if (v instanceof Date || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "string") return v.trim() ? v : undefined;
  if (typeof v === "object") {
    if ("result" in v) return cellValue(v.result as ExcelJS.CellValue);
    if ("richText" in v) {
      const text = (runs: ExcelJS.RichText[]) => runs.map((t) => t.text).join("");
      return cellValue(text(v.richText.filter((t) => !t.font?.strike))) ?? cellValue(text(v.richText));
    }
    if ("text" in v) return cellValue(typeof v.text === "string" ? v.text : (v.text as ExcelJS.CellValue));
    if ("error" in v) return String(v.error);
  }
  return undefined;
}

// A formula's result comes from the cell: ExcelJS leaves a result of 0 out of the cell's value.
const valueOf = (cell: ExcelJS.Cell): CellValue | undefined => cellValue(cell.type === ExcelJS.ValueType.Formula ? (cell.result as ExcelJS.CellValue) : cell.value);

const isCrossedOut = (cell: ExcelJS.Cell): boolean => {
  const v = cell.value;
  return !!cell.font?.strike || (typeof v === "object" && v !== null && "richText" in v && v.richText.some((t) => t.font?.strike && t.text.trim()));
};

// Whether a number format shows a percentage: a % that is not part of a quoted text.
const isPercentFormat = (numFmt: string | undefined): boolean => !!numFmt && numFmt.replace(/"[^"]*"|\\./g, "").includes("%");

// A cell's formula as Excel writes it; a shared one as its master cell's.
function cellFormula(v: ExcelJS.CellValue): string | undefined {
  if (v && typeof v === "object" && !(v instanceof Date)) {
    if ("formula" in v && v.formula) return `=${v.formula}`;
    if ("sharedFormula" in v && v.sharedFormula) return `=(as ${v.sharedFormula})`;
  }
  return undefined;
}

/** What a workbook may unpack to, as its zip directory declares it: a tariff is a few MB unpacked. */
export const MAX_UNPACKED_BYTES = 100 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 5000;
/** The most cells a file is read into: many times any tariff's, few enough to keep the server well. */
const MAX_CELLS = 2_000_000;
/** The most links kept of a sheet; the AI is shown them, and a tariff has a handful. */
const MAX_LINKS = 50;

const OLD_XLS = "This is an old Excel 97–2003 (.xls) file. Open it in Excel, save it as Excel Workbook (.xlsx) and upload that.";
const PROTECTED = "The workbook is protected by a password. Open it in Excel, remove the password under File → Info → Protect Workbook → Encrypt with Password, save it and upload it again.";
const NOT_A_WORKBOOK = "The file could not be read as a spreadsheet. Save it as .xlsx in Excel and upload it again.";

const isOldContainer = (buffer: Buffer) => buffer.length >= 4 && buffer.readUInt32BE(0) === 0xd0cf11e0;
const isZip = (buffer: Buffer) => buffer.length >= 4 && buffer.readUInt32BE(0) === 0x504b0304;

/** Refuses a file that is no .xlsx, or one that would unpack to far more than a tariff does. */
function checkWorkbookSize(buffer: Buffer): void {
  // Excel wraps an encrypted .xlsx in the container old .xls files have, with the workbook as its "EncryptedPackage".
  if (isOldContainer(buffer)) throw APIError.invalidArgument(buffer.includes(Buffer.from("EncryptedPackage", "utf16le")) ? PROTECTED : OLD_XLS);
  const unpacked = isZip(buffer) ? zipUnpackedBytes(buffer, { maxEntries: MAX_ZIP_ENTRIES, maxBytes: MAX_UNPACKED_BYTES }) : null;
  if (unpacked === null) throw APIError.invalidArgument(NOT_A_WORKBOOK);
  if (unpacked > MAX_UNPACKED_BYTES) {
    throw APIError.invalidArgument("The workbook unpacks to more than 100 MB. Remove pictures and the sheets the tariff does not need, save it again and upload it.");
  }
}

const tooManyCells = () =>
  APIError.invalidArgument(`The file has more than ${MAX_CELLS.toLocaleString("en-US")} filled cells. Remove the sheets the tariff does not need and upload it again.`);

const mark = (marks: Map<number, Set<ColumnLetter>>, rowNo: number, column: ColumnLetter) => marks.set(rowNo, (marks.get(rowNo) ?? new Set()).add(column));

async function readWorkbook(buffer: Buffer, options: ReadOptions): Promise<Sheet[]> {
  checkWorkbookSize(buffer);
  const wb = new ExcelJS.Workbook();
  // ExcelJS types load() with its own Buffer; a fresh ArrayBuffer copy fits it without a cast.
  // Its tables are not needed (their cells are read as any other), and ExcelJS fails on those of a
  // workbook another program wrote, which names their files in its own way.
  await wb.xlsx.load(new Uint8Array(buffer).buffer, { ignoreNodes: ["tableParts"] });
  let cellCount = 0;
  const sheets = wb.worksheets
    .filter((ws) => ws.state === "visible" || options.hidden)
    .map((ws) => {
      const sheet: Sheet = { name: ws.name, rowCount: 0, rows: new Map(), links: [], ...(ws.state !== "visible" ? { hidden: true } : {}) };
      const formulas = new Map<number, Record<ColumnLetter, string>>();
      const currencies = new Map<number, Record<ColumnLetter, string>>();
      const percents = new Map<number, Set<ColumnLetter>>();
      const crossedOut = new Map<number, Set<ColumnLetter>>();
      const commented = new Map<number, Set<ColumnLetter>>();
      ws.eachRow({ includeEmpty: false }, (row, rowNo) => {
        const cells: Record<ColumnLetter, CellValue> = {};
        row.eachCell({ includeEmpty: false }, (cell, colNo) => {
          if (++cellCount > MAX_CELLS) throw tooManyCells();
          const copy = cell.isMerged && cell.master.address !== cell.address;
          const source = copy ? cell.master : cell;
          const column = columnLetter(colNo);
          const formula = copy ? undefined : cellFormula(cell.value);
          if (formula) formulas.set(rowNo, { ...formulas.get(rowNo), [column]: formula });
          const value = valueOf(source);
          if (value === undefined) return;
          // Merged across: a figure is each column's, a title or a remark only the first's.
          const across = copy && cell.master.col !== cell.col;
          if (across && typeof value !== "number" && !(typeof value === "string" && splitPrice(value))) return;
          // A price has its place, port or weight before it: a figure merged from the row's first cell on is a title ("2027").
          if (across && Object.keys(cells)[0] === columnLetter(Number(source.col))) return;
          cells[column] = value;
          if (typeof value === "number") {
            const currency = formatCurrency(source.numFmt);
            if (currency) currencies.set(rowNo, { ...currencies.get(rowNo), [column]: currency });
            if (isPercentFormat(source.numFmt)) mark(percents, rowNo, column);
          }
          if (isCrossedOut(source)) mark(crossedOut, rowNo, column);
          if (source.note) mark(commented, rowNo, column);
          if (cell.hyperlink && !copy && sheet.links.length < MAX_LINKS) sheet.links.push({ address: cell.address, text: cellText(value), url: cell.hyperlink });
        });
        if (Object.keys(cells).length) {
          sheet.rows.set(rowNo, cells);
          sheet.rowCount = rowNo;
        }
      });
      if (formulas.size) sheet.formulas = formulas;
      if (currencies.size) sheet.currencies = currencies;
      if (percents.size) sheet.percents = percents;
      if (crossedOut.size) sheet.crossedOut = crossedOut;
      if (commented.size) sheet.commented = commented;
      return sheet;
    })
    .filter((sheet) => sheet.rows.size > 0);
  if (!sheets.length && !options.hidden) {
    const hidden = wb.worksheets.filter((ws) => ws.state !== "visible" && ws.actualRowCount > 0).map((ws) => `"${ws.name}"`);
    if (hidden.length) {
      throw APIError.invalidArgument(
        `The file has rows only on ${hidden.length === 1 ? `a hidden sheet (${hidden[0]})` : `hidden sheets (${hidden.slice(0, 5).join(", ")})`}. Unhide it in Excel, save the file and upload it again.`,
      );
    }
  }
  return sheets;
}

// The separator of a CSV file, from its first lines: ; (what Czech Excel writes), a tab or a comma.
// Not from the first line alone: a title above the table may hold commas and no separator.
function csvSeparator(body: string): string {
  const lines = body.split(/\r\n|\r|\n/, 500).filter((l) => l.trim());
  const having = (sep: string) => lines.filter((l) => l.includes(sep));
  const tabs = having("\t").length;
  if (tabs > 0 && tabs * 2 >= lines.length) return "\t";
  // A decimal comma in every cell of a ; file makes at most one comma more than there are
  // semicolons on a line; a remark with a ; in a comma file leaves far more commas than that.
  const semicolons = having(";");
  const count = (sep: string) => semicolons.reduce((n, l) => n + l.split(sep).length - 1, 0);
  const common = semicolons.length * 2 >= lines.length || semicolons.length >= having(",").length;
  return semicolons.length > 0 && common && count(",") <= count(";") + semicolons.length ? ";" : ",";
}

// A quoted cell starting at `start` (its opening quote): its text and where it ends, or null when
// its closing quote is missing or text follows it - then the quote is a character like any other.
function quotedCell(body: string, start: number, sep: string): { text: string; end: number } | null {
  let text = "";
  for (let i = start + 1; ; ) {
    const quote = body.indexOf('"', i);
    if (quote < 0) return null;
    text += body.slice(i, quote);
    if (body[quote + 1] === '"') {
      text += '"';
      i = quote + 2;
      continue;
    }
    let end = quote + 1;
    while (body[end] === " ") end++;
    const next = body[end];
    return next === undefined || next === sep || next === "\n" || next === "\r" ? { text, end } : null;
  }
}

// A CSV file into rows of cells, one per line as Excel numbers them (blank ones too): "" quotes
// around a cell, line breaks inside them kept. A quote inside a cell (40" for inches) is text.
function parseCsv(text: string): string[][] {
  const body = text.replace(/^\ufeff/, "");
  const sep = csvSeparator(body);
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    const quoted = ch === '"' && !cur.trim() ? quotedCell(body, i, sep) : null;
    if (quoted) {
      cur = quoted.text;
      i = quoted.end - 1;
    } else if (ch === sep) {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && body[i + 1] === "\n") i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = "";
    } else cur += ch;
  }
  if (cur || row.length) rows.push([...row, cur]);
  return rows;
}

// The characters 0x80–0xFF of Mac OS Central European, which Excel for Mac saves a "CSV (Macintosh)" in; TextDecoder does not know it.
const MAC_CENTRAL_EUROPEAN =
  "ÄĀāÉĄÖÜáąČäčĆćéŹźĎíďĒēĖóėôöõúĚěü†°Ę£§•¶ß®©™ę¨≠ģĮįĪ≤≥īĶ∂∑łĻļĽľĹĺŅņŃ¬√ńŇ∆«»…\u00a0ňŐÕőŌ–—“”‘’÷◊ōŔŕŘ‹›řŖŗŠ‚„šŚśÁŤťÍŽžŪÓÔūŮÚůŰűŲųÝýķŻŁżĢˇ";

const macText = (buffer: Buffer) => Array.from(buffer, (byte) => (byte < 0x80 ? String.fromCharCode(byte) : MAC_CENTRAL_EUROPEAN[byte - 0x80]!)).join("");

const EXPECTED_CHARS = /[áäčćďéěëíĺľňóôöőŕřšťúůüűýžąęłńśźżßăâîşţđ€£§°×–—„“”‘’…]/i;

// How badly a text reads as Central European words: characters they do not have, a capital or a
// sign in the middle of a word - what a wrong code page leaves.
const oddities = (text: string) =>
  (text.match(/[^\p{ASCII}\s]/gu) ?? []).filter((ch) => !EXPECTED_CHARS.test(ch)).length + (text.match(/\p{Ll}(?:[^\p{ASCII}\p{L}\s]\p{L}|(?!\p{ASCII})\p{Lu})/gu) ?? []).length;

const NOT_TEXT = "The file could not be read as a CSV file. Open it in Excel, save it as Excel Workbook (.xlsx) and upload that.";

// A CSV file's text: UTF-16 as Excel's "Unicode Text", UTF-8, or else the code page Czech Excel
// saves in: Windows-1250, or a Mac's own - told by what reads as words, else by the Mac's line ends.
function csvText(buffer: Buffer): string {
  const bom = buffer.length >= 2 ? buffer.readUInt16BE(0) : 0;
  const start = buffer.subarray(0, 1000);
  const zeros = (odd: number) => start.filter((byte, i) => byte === 0 && i % 2 === odd).length;
  if (bom === 0xfffe || (bom !== 0xfeff && zeros(1) * 4 > start.length)) return textOnly(new TextDecoder("utf-16le").decode(buffer));
  if (bom === 0xfeff || zeros(0) * 4 > start.length) return textOnly(new TextDecoder("utf-16be").decode(buffer));
  try {
    return textOnly(new TextDecoder("utf-8", { fatal: true }).decode(buffer));
  } catch (err) {
    if (err instanceof APIError) throw err;
  }
  const windows = textOnly(new TextDecoder("windows-1250").decode(buffer));
  const mac = macText(buffer);
  const macLines = /\r(?!\n)/.test(windows) && !windows.includes("\n");
  const [oddWindows, oddMac] = [windows, mac].map((text) => oddities(text.slice(0, 200_000))) as [number, number];
  return oddMac < oddWindows || (oddMac === oddWindows && macLines) ? mac : windows;
}

// A text with a NUL in it is no text (the database would refuse it).
function textOnly(text: string): string {
  if (text.includes("\0")) throw APIError.invalidArgument(NOT_TEXT);
  return text;
}

function csvSheet(name: string, table: string[][]): Sheet {
  const sheet: Sheet = { name, rowCount: 0, rows: new Map(), links: [] };
  let cellCount = 0;
  table.forEach((values, i) => {
    const cells: Record<ColumnLetter, CellValue> = {};
    values.forEach((v, c) => {
      if (!v.trim()) return;
      if (++cellCount > MAX_CELLS) throw tooManyCells();
      cells[columnLetter(c + 1)] = v.trim();
    });
    if (Object.keys(cells).length) {
      sheet.rows.set(i + 1, cells);
      sheet.rowCount = i + 1;
    }
  });
  return sheet;
}

/** The visible (with `hidden`, all), non-empty sheets of an uploaded .xlsx/.xlsm or .csv file. */
export async function readSheets(buffer: Buffer, fileName: string, options: ReadOptions = {}): Promise<Sheet[]> {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (ext === "xlsx" || ext === "xlsm") return readWorkbook(buffer, options);
  if (ext === "csv" || ext === "txt") {
    // A workbook renamed to .csv is read as the workbook it is.
    if (isZip(buffer) || isOldContainer(buffer)) return readWorkbook(buffer, options);
    const sheet = csvSheet(fileName.replace(/\.[^.]+$/, ""), parseCsv(csvText(buffer)));
    return sheet.rows.size ? [sheet] : [];
  }
  throw APIError.invalidArgument("Upload the tariff as an Excel file (.xlsx) or a CSV file. An old .xls file can be saved as .xlsx in Excel first.");
}

const sortedRowNos = (sheet: Sheet) => [...sheet.rows.keys()].sort((a, b) => a - b);

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

// A row's cells as text, left to right: at most `maxCells` of them, each of at most `maxChars`.
const rowTexts = (sheet: Sheet, rowNo: number, maxCells: number, maxChars: number): Record<ColumnLetter, string> => {
  const cells = sheet.rows.get(rowNo)!;
  const percents = sheet.percents?.get(rowNo);
  const out: Record<ColumnLetter, string> = {};
  const columns = Object.keys(cells).sort((a, b) => columnIndex(a) - columnIndex(b));
  for (const col of columns.slice(0, maxCells)) {
    const value = cells[col];
    const text = typeof value === "number" && percents?.has(col) ? `${cellText(value * 100)}%` : cellText(value);
    if (text) out[col] = clip(text, maxChars);
  }
  return out;
};

// A preview row: a price table's columns are well within these; a sheet far wider is cut.
const PREVIEW_CELLS = 100;
const PREVIEW_CELL_CHARS = 500;

// A preview row: its cells as text, a number formatted as money with its currency ("1000 CZK").
function previewCells(sheet: Sheet, rowNo: number): Record<ColumnLetter, string> {
  const cells = rowTexts(sheet, rowNo, PREVIEW_CELLS, PREVIEW_CELL_CHARS);
  for (const [col, currency] of Object.entries(sheet.currencies?.get(rowNo) ?? {})) if (cells[col]) cells[col] = `${cells[col]} ${currency}`;
  return cells;
}

/** The first rows as text, for setting up the layout by hand. */
export function sheetPreview(sheet: Sheet, maxRows = 30): SheetPreview {
  return {
    name: sheet.name,
    rowCount: sheet.rowCount,
    rows: sortedRowNos(sheet)
      .slice(0, maxRows)
      .map((rowNo) => ({ rowNo, cells: previewCells(sheet, rowNo) })),
  };
}

const HEAD_ROWS = 40;
const SAMPLED_ROWS = 15;
const RARE_ROWS = 10;
// What one row shows the AI: the cells of a tariff's widest table, each cut short.
const EXCERPT_CELLS = 60;
const MAX_CELL_CHARS = 200;
const MAX_FORMULA_CHARS = 120;

// A row as the AI reads it; with `formulas`, a computed cell also shows its formula: {=…}; a
// number formatted as money shows its currency: [USD].
const rowLine = (sheet: Sheet, rowNo: number, withFormulas = false) => {
  const currencies = sheet.currencies?.get(rowNo);
  const formulas = withFormulas ? sheet.formulas?.get(rowNo) : undefined;
  const cells = Object.entries(rowTexts(sheet, rowNo, EXCERPT_CELLS, MAX_CELL_CHARS)).map(
    ([col, text]) => `${col}=${text}${currencies?.[col] ? ` [${currencies[col]}]` : ""}${formulas?.[col] ? ` {${clip(formulas[col]!, MAX_FORMULA_CHARS)}}` : ""}`,
  );
  return `R${rowNo}: ${cells.join(" | ")}`;
};

/**
 * What the AI reads to work out a sheet's layout: its size, the first rows (title, terms, headings,
 * the first prices), rows sampled from the rest, rows using a column that is nearly always empty
 * (notes), and the links. Short, as it is sent to the model. With `formulas`, the first rows' computed
 * cells show their formulas too: a calculator sheet keeps the tariff's rules in them.
 */
export function sheetExcerpt(sheet: Sheet, options: { formulas?: boolean } = {}): string {
  const rowNos = sortedRowNos(sheet);
  const head = rowNos.slice(0, HEAD_ROWS);
  const rest = rowNos.slice(HEAD_ROWS);

  const step = rest.length / SAMPLED_ROWS;
  const sampled = new Set(rest.length <= SAMPLED_ROWS ? rest : Array.from({ length: SAMPLED_ROWS }, (_, i) => rest[Math.floor(i * step)]!));

  // A column filled in fewer than 10% of the rows (a notice, a remark) shows where the exceptions are.
  const filled = new Map<ColumnLetter, number>();
  for (const r of rowNos) for (const col of Object.keys(sheet.rows.get(r)!)) filled.set(col, (filled.get(col) ?? 0) + 1);
  const lastColumn = [...filled.keys()].reduce((last, col) => Math.max(last, columnIndex(col)), 1);
  const rare = new Set([...filled].filter(([, n]) => n < rowNos.length * 0.1).map(([col]) => col));
  const rareRows = rest.filter((r) => !sampled.has(r) && Object.keys(sheet.rows.get(r)!).some((col) => rare.has(col))).slice(0, RARE_ROWS);

  const lines = [`Sheet "${sheet.name}"${sheet.hidden ? " (hidden)" : ""}: ${sheet.rowCount} rows, columns A–${columnLetter(lastColumn)}`];
  lines.push(...head.map((r) => rowLine(sheet, r, options.formulas)));
  if (rest.length) {
    lines.push(`… rows ${rest[0]}–${rest[rest.length - 1]}: a sample, and the rows using rarely filled columns:`);
    const more = [...new Set([...sampled, ...rareRows])].sort((a, b) => a - b);
    lines.push(...more.map((r) => rowLine(sheet, r)));
  }
  if (sheet.links.length) {
    lines.push("Links:");
    lines.push(...sheet.links.map((l) => `${l.address}: ${clip(l.text, MAX_CELL_CHARS)} → ${clip(l.url, MAX_CELL_CHARS)}`));
  }
  return lines.join("\n");
}

/** How many sheets of a file the AI is shown; a tariff file rarely has more than one or two, a calculator workbook around ten. */
export const MAX_AI_SHEETS = 20;

/** What the AI could not see of a file with very many sheets, so its layout may name the wrong one. */
export const sheetsNotShown = (sheets: Sheet[]): TariffFinding[] =>
  sheets.length > MAX_AI_SHEETS
    ? [
        {
          level: "warning",
          code: "sheets_not_shown",
          message: `The file has ${sheets.length} sheets and the AI was shown the first ${MAX_AI_SHEETS}. If the prices are on a later one, choose it in "How the file was read".`,
          count: 1,
          rows: [],
        },
      ]
    : [];

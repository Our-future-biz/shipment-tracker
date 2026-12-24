import Anthropic from "@anthropic-ai/sdk";
import { secret } from "encore.dev/config";
import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import type { HolidayLeftOut, HolidayPreviewRow, HolidayReadResult as ReadResult } from "../interfaces/interfaces";
import { HOLIDAY_KEYS, cleanRow, isBlankRow, isUsableRow, leftOutReason, parseRowsJson, previewRow } from "../lib/rows";
import { UnreadableFileError, parseCsv, readTables, readWorkbook, textOfFile, toText, type SheetTable, type TablesRead } from "../lib/spreadsheet";

const anthropicApiKey = secret("ANTHROPIC_API_KEY");
const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";

const IMAGE_TYPES: Record<string, "image/png" | "image/jpeg" | "image/gif" | "image/webp"> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

/** The largest file read, as the Upload tab says; past it the AI and the server's memory are the limit. */
const MAX_FILE_MB = 20;
/** The largest picture: the AI provider takes 10 MB of base64, which is 7.5 MB of file. */
const MAX_PICTURE_MB = 7;
/** The most rows left out that are listed one by one; the count says how many there are. */
const LISTED_LEFT_OUT = 200;
const COLUMNS =
  "Country, Country code, National holiday, National start date, National end date, Regional holiday, Regional start date, Regional end date, Region(s)";

const PROMPT = `You read public holiday lists (tables, calendars, screenshots, spreadsheets) and return them as data.
Return ONLY a JSON array. One object per holiday, with exactly these keys:
${HOLIDAY_KEYS.map((k) => `- "${k}"`).join("\n")}
Rules:
- A holiday observed in the whole country goes in nationalHoliday / nationalStart / nationalEnd; leave the regional fields "".
- A holiday observed only in some regions goes in regionalHoliday / regionalStart / regionalEnd, with the region names (comma separated) in "regions"; leave the national fields "".
- Dates as YYYY-MM-DD. A one-day holiday has the same start and end date. If a date has no year, use the year the document says it is about; if it says none, leave the dates "": never assume a year.
- "country" is the country name in English, "countryCode" its ISO 3166-1 alpha-2 code.
- Holiday names in English where the source gives them in English; otherwise as written.
- Use "" for anything not given. Do not invent holidays that are not in the source.`;

function client(): Anthropic {
  return new Anthropic({ apiKey: anthropicApiKey() || process.env.ANTHROPIC_API_KEY });
}

interface AiRead {
  rows: HolidayPreviewRow[];
  leftOut: HolidayLeftOut[];
  truncated: boolean;
}

async function askModel(content: Anthropic.ContentBlockParam[], advice: string): Promise<AiRead> {
  let message: Anthropic.Message;
  try {
    message = await client()
      .messages.stream({ model: MODEL, max_tokens: 32000, system: PROMPT, messages: [{ role: "user", content }] })
      .finalMessage();
  } catch (err) {
    log.error(err, "holiday file: AI read failed", { model: MODEL });
    throw APIError.unavailable(`The AI could not read the file. Try again, or ${advice}.`);
  }
  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");
  const read: AiRead = { rows: [], leftOut: [], truncated: message.stop_reason === "max_tokens" };
  for (const raw of parseRowsJson(text)) {
    const row = cleanRow(raw);
    if (isUsableRow(row)) read.rows.push(previewRow(row, raw));
    else if (!isBlankRow(raw)) read.leftOut.push({ place: "", ...leftOutReason(row, raw) });
  }
  return read;
}

const result = (method: ReadResult["method"], read: TablesRead): ReadResult => ({
  rows: read.rows,
  method,
  warnings: read.warnings,
  leftOut: read.leftOut.slice(0, LISTED_LEFT_OUT),
  leftOutCount: read.leftOut.length,
});

const CUT_OFF = "The list was too long for the AI to finish: the rows after the last one here are missing. Split the file and upload the rest.";

// Tables the headers didn't match are sent to the model as text, in chunks it can answer in full.
async function rowsViaModelFromTables(tables: SheetTable[]): Promise<ReadResult> {
  const read: TablesRead = { rows: [], leftOut: [], warnings: [] };
  const filled = tables.filter((t) => t.rows.length);
  const visible = filled.filter((t) => !t.hidden);
  if (!visible.length) throw APIError.invalidArgument(filled.length ? "Every sheet with something in it is hidden. Show it in Excel, save the file and upload it again." : "The file is empty: it has no rows.");
  let truncated = false;
  for (const { rows } of visible) {
    for (let i = 0; i < rows.length; i += 150) {
      const chunk = (i > 0 ? [rows[0]!] : []).concat(rows.slice(i, i + 150));
      const res = await askModel([{ type: "text", text: `Spreadsheet rows (tab separated):\n${toText(chunk)}` }], `give the table these columns, and it is read without the AI: ${COLUMNS}`);
      read.rows.push(...res.rows);
      read.leftOut.push(...res.leftOut);
      truncated ||= res.truncated;
    }
  }
  if (truncated) read.warnings.push("The list was too long for the AI to finish in one part of it: some rows are missing. Split the file into shorter ones and upload them again.");
  const hidden = filled.filter((t) => t.hidden).map((t) => `“${t.name}”`);
  if (hidden.length) read.warnings.push(`Hidden in the file and not read: ${hidden.join(", ")}.`);
  return result("ai", read);
}

async function rowsOfTables(tables: SheetTable[]): Promise<ReadResult> {
  const direct = readTables(tables);
  return direct ? result("spreadsheet", direct) : rowsViaModelFromTables(tables);
}

async function rowsOfDocument(block: Anthropic.ContentBlockParam, what: string): Promise<ReadResult> {
  const res = await askModel([block, { type: "text", text: `Extract every holiday in this ${what}.` }], "upload the list as a spreadsheet");
  return result("ai", { ...res, warnings: res.truncated ? [CUT_OFF] : [] });
}

export async function readHolidayFile(fileBase64: string, fileName: string): Promise<ReadResult> {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  const buffer = Buffer.from(fileBase64, "base64");
  if (!buffer.length) throw APIError.invalidArgument("The file is empty.");
  if (buffer.length > MAX_FILE_MB * 1024 * 1024) throw APIError.invalidArgument(`The file is larger than ${MAX_FILE_MB} MB.`);

  if (ext === "xlsx" || ext === "xlsm") {
    let tables: SheetTable[];
    try {
      tables = await readWorkbook(buffer);
    } catch (err) {
      if (err instanceof UnreadableFileError) throw APIError.invalidArgument(err.message);
      throw err;
    }
    return rowsOfTables(tables);
  }
  if (ext === "csv" || ext === "txt") return rowsOfTables([parseCsv(textOfFile(buffer))]);
  if (ext === "pdf") return rowsOfDocument({ type: "document", source: { type: "base64", media_type: "application/pdf", data: fileBase64 } }, "document");
  const picture = IMAGE_TYPES[ext];
  if (picture) {
    if (buffer.length > MAX_PICTURE_MB * 1024 * 1024) throw APIError.invalidArgument(`The picture is larger than ${MAX_PICTURE_MB} MB, the most the AI takes. Save it smaller (a lower resolution or a JPG), or as a PDF.`);
    return rowsOfDocument({ type: "image", source: { type: "base64", media_type: picture, data: fileBase64 } }, "image");
  }
  throw APIError.invalidArgument("Unsupported file. Use Excel (.xlsx), CSV, PDF, PNG, JPG, GIF or WEBP.");
}

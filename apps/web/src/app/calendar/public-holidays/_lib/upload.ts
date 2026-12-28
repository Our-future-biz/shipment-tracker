import type { interfaces } from "@/lib/api/client";
import { AI_PICTURE_TOO_LARGE, tooLargeForAi } from "@/lib/aiPicture";
import type { HolidayRow } from "./holidays";

// What the Upload tab does with files and the rows read from them, apart from the screen.

export const MAX_MB = 20;
/** The files that can be read, by name. */
export const READABLE = /\.(xlsx|xlsm|csv|txt|pdf|png|jpe?g|gif|webp)$/i;

/** A row read from a file, waiting to be saved. */
export interface PreviewRow extends interfaces.HolidayPreviewRow {
  key: string;
  /** Which read it came from: two files can share a name */
  fileId: string;
  source: string;
}

/** Why the file is not sent to be read; null when it is. */
export function refusalOf(file: Pick<File, "name" | "size">): string | null {
  if (/\.xls$/i.test(file.name)) return "The old Excel format (.xls) can't be read. Open it in Excel and save it as .xlsx.";
  if (!READABLE.test(file.name)) return "This kind of file can't be read. Use Excel (.xlsx), CSV, text, PDF, PNG, JPG, GIF or WEBP.";
  if (file.size === 0) return "The file is empty.";
  if (file.size > MAX_MB * 1024 * 1024) return `Larger than ${MAX_MB} MB.`;
  // The AI takes a smaller picture than a file: said before a large one is uploaded for nothing.
  if (tooLargeForAi(file)) return AI_PICTURE_TOO_LARGE;
  return null;
}

/** How many holidays the rows hold: a row can have a national and a regional one. */
export const holidaysIn = (rows: readonly HolidayRow[]) =>
  rows.reduce((n, r) => n + Number(!!(r.nationalHoliday && r.nationalStart)) + Number(!!(r.regionalHoliday && r.regionalStart)), 0);

const weight = (r: PreviewRow) => (r.problem ? 0 : r.notes.length ? 1 : 2);
/** The rows that can't be saved on top, then those with something to look at, each group as in the file. */
export const toCheckFirst = (rows: readonly PreviewRow[]) => [...rows].sort((a, b) => weight(a) - weight(b));

// The holiday columns of a preview row, without what is only for the table.
const holidayFields = (r: PreviewRow): HolidayRow => ({
  country: r.country,
  countryCode: r.countryCode,
  nationalHoliday: r.nationalHoliday,
  nationalStart: r.nationalStart,
  nationalEnd: r.nationalEnd,
  regionalHoliday: r.regionalHoliday,
  regionalStart: r.regionalStart,
  regionalEnd: r.regionalEnd,
  regions: r.regions,
});

/** The rows by the file they came from, in the order they were read: each file is saved on its own. */
export function batchesOf(rows: readonly PreviewRow[]): { fileId: string; source: string; rows: HolidayRow[] }[] {
  const byFile = new Map<string, { fileId: string; source: string; rows: HolidayRow[] }>();
  for (const r of rows) {
    const batch = byFile.get(r.fileId) ?? { fileId: r.fileId, source: r.source, rows: [] };
    batch.rows.push(holidayFields(r));
    byFile.set(r.fileId, batch);
  }
  return [...byFile.values()];
}

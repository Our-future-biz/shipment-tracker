// One row of the World Holidays list, as read from a file. Dates are yyyy-mm-dd or "".
export interface HolidayRowInput {
  country: string;
  countryCode: string;
  nationalHoliday: string;
  nationalStart: string;
  nationalEnd: string;
  regionalHoliday: string;
  regionalStart: string;
  regionalEnd: string;
  regions: string;
}

export interface HolidayItem extends HolidayRowInput {
  id: string;
  /** The country as the app names and groups it, whatever the list calls it: "Germany" for "Deutschland" or DE */
  countryName: string;
  /** Its two-letter code, worked out from the name where the row has none; "" when not known: working days don't count it */
  knownCode: string;
  /** The file it was read from */
  source: string;
  createdAt: string;
  /** Who added it; "" for the holidays added before that was kept */
  createdByName: string;
}

export interface HolidayImportResult {
  added: number;
  skipped: number;
}

// "spreadsheet" when the file's columns matched and were read directly, "ai" otherwise.
export type HolidayReadMethod = "spreadsheet" | "ai";

// A row read from a file, for checking before it is saved.
export interface HolidayPreviewRow extends HolidayRowInput {
  /** Why it can't be saved as it is (its end is before its start): saving waits until it is removed */
  problem?: string;
  /** What to look at, e.g. a country code corrected or an end date that could not be read */
  notes: string[];
}

// A row of the file that is not in the preview.
export interface HolidayLeftOut {
  /** Where it is in the file ("row 5", "2027, row 5"); "" when the AI read it */
  place: string;
  /** What it says, to recognise it by */
  holiday: string;
  reason: string;
}

export interface HolidayReadResult {
  rows: HolidayPreviewRow[];
  method: HolidayReadMethod;
  /** What the user should know about the whole file */
  warnings: string[];
  /** The rows that could not be read, the first ones of a long list */
  leftOut: HolidayLeftOut[];
  leftOutCount: number;
}

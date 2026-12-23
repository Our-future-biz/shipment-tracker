import { isRealYmd } from "../../../lib/businessDate";
import type { ReadingWarning } from "../interfaces/interfaces";
import { plainAmount } from "./invoiceLines";

// What is read off a document, brought into one form where the text makes it clear and handed back as printed,
// and named, where it does not: a day and month that could be swapped, a weight in kilograms under a label in
// tons, a dot or comma that may group thousands. Nothing unclear is guessed at. Pure.

/** The labels that hold a date, of every reader but the quote's (lib/quoteFields has its own forms). */
const DATE_LABELS: ReadonlySet<string> = new Set([
  "Estimated Departure", "Estimated Arrival", "ETS", "ETA", "Cargo Closing", "VGM Closing", "SI Closing",
  "Loaded On Board", "ATD", "Transhipment Arrived", "Transhipment Departed", "ATA", "Discharged", "Gate Out", "Delivered", "Empty Returned",
  "New ETD", "New ETA", "Available From", "Last Free Day",
  "invoice_date", "due_date",
]);
/** Those kept with their hour: a master job has a time beside each (closingTime, vgmClosingTime, siClosingTime). */
const CLOSING_LABELS: ReadonlySet<string> = new Set(["Cargo Closing", "VGM Closing", "SI Closing"]);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number | string) => String(n).padStart(2, "0");

/** The time in what follows a date ("12:00", "5:30 PM", "17:00hrs", "T12:00:00Z") as "HH:MM"; "" when there is none. */
function timeIn(rest: string): string {
  // Midnight to the second is how a bare date is written as a timestamp, not an hour somebody printed.
  if (/^\s*T00:00:00/i.test(rest)) return "";
  const m = /(?:^|[^\d:])(\d{1,2}):(\d{2})(?!\d)(?::\d{2})?\s*(?:h(?:(?:ou)?rs?)?\b|([ap])?\.?m?\b)/i.exec(rest);
  if (!m) return "";
  const half = m[3]?.toLowerCase();
  const hour = half ? (Number(m[1]) % 12) + (half === "p" ? 12 : 0) : Number(m[1]);
  return hour < 24 && Number(m[2]) < 60 ? `${pad(hour)}:${m[2]}` : "";
}

export interface ReadDate {
  /** "YYYY-MM-DD"; "" when the text is no full date, or an ambiguous one. */
  day: string;
  /** "HH:MM" printed after it; "" when none is. */
  time: string;
  /** An hour follows the date and is no clear one ("17.00", "1700", "5 PM", "noon"). */
  hourUnclear?: boolean;
  /** Day and month could be swapped ("05/04/2027"): not guessed. */
  ambiguous: boolean;
}

/** The years a date of a shipment or an invoice may have: "20-NOV 1800" is a time, not a year. */
const isYear = (day: string) => day >= "2000" && day < "2101";

/**
 * A date as printed. With dots it is day.month.year; with a month name that settles it; with slashes or dashes
 * the part over 12 is the day, and two parts of 12 or less that differ are ambiguous.
 */
export function readDate(text: string): ReadDate {
  const s = text.trim();
  const none: ReadDate = { day: "", time: "", ambiguous: false };
  const made = (y: string, month: number, d: string, rest: string): ReadDate => {
    const day = `${y.length === 2 ? `20${y}` : y}-${pad(month)}-${pad(d)}`;
    if (!isRealYmd(day) || !isYear(day)) return none;
    const time = timeIn(rest);
    return { day, time, ambiguous: false, ...(!time && /\d|noon|midday|midnight/i.test(rest) && !/^\s*T00:00:00/i.test(rest) ? { hourUnclear: true } : {}) };
  };
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)(.*)$/s.exec(s);
  if (iso) return made(iso[1]!, Number(iso[2]), iso[3]!, iso[4]!);
  const named = /^(\d{1,2})(?:st|nd|rd|th)?[-\s./]+([a-z]{3,9})[-\s./,]+(\d{4}|\d{2})(?![\d:])(.*)$/is.exec(s);
  if (named) return made(named[3]!, MONTHS.indexOf(named[2]!.slice(0, 3).toLowerCase()) + 1, named[1]!, named[4]!);
  const monthFirst = /^([a-z]{3,9})[.\s]+(\d{1,2})(?:st|nd|rd|th)?[\s,]+(\d{4})(?![\d:])(.*)$/is.exec(s);
  if (monthFirst) return made(monthFirst[3]!, MONTHS.indexOf(monthFirst[1]!.slice(0, 3).toLowerCase()) + 1, monthFirst[2]!, monthFirst[4]!);
  const dots = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4}|\d{2})(?![\d:])(.*)$/s.exec(s);
  if (dots) return made(dots[3]!, Number(dots[2]), dots[1]!, dots[4]!);
  const numeric = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4}|\d{2})(?![\d:])(.*)$/s.exec(s);
  if (!numeric) return none;
  const [, first, , second, year, rest] = numeric as unknown as [string, string, string, string, string, string];
  if (Number(first) <= 12 && Number(second) <= 12 && Number(first) !== Number(second)) return { day: "", time: timeIn(rest), ambiguous: true };
  return Number(second) > 12 ? made(year, Number(first), second, rest) : made(year, Number(second), first, rest);
}

/** Whether a dot stands before exactly three digits after 1 to 999: "12.500" is 12.5, or 12 500 as a Czech or German document groups it. */
export const dotMayGroup = (text: string): boolean => /^[1-9]\d{0,2}\.\d{3}$/.test(text.trim());

/** A figure as a number, or null when it is none or its dot or comma could be either mark. `dotIsDecimal`: a lone dot is known to be the decimal one. */
function clearFigure(text: string, dotIsDecimal: boolean): number | null {
  // Spaces only between groups of three digits.
  const s = /^\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?$/.test(text) ? text.replace(/[ \u00a0\u202f]/g, "") : text;
  if (/^\d+(?:\.\d+)?$/.test(s)) return !dotIsDecimal && dotMayGroup(s) ? null : Number(s);
  if (/^\d+,\d+$/.test(s)) return /^[1-9]\d{0,2},\d{3}$/.test(s) ? null : Number(s.replace(",", "."));
  if (/^\d{1,3}(?:,\d{3})+\.\d+$/.test(s) || /^\d{1,3}(?:,\d{3}){2,}$/.test(s)) return Number(s.replace(/,/g, ""));
  if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(s) || /^\d{1,3}(?:\.\d{3}){2,}$/.test(s)) return Number(s.replace(/\./g, "").replace(",", "."));
  return null;
}

const plain = (n: number) => String(Math.round(n * 1_000_000) / 1_000_000);
const KG = /\s*(?:kgs?|kgm|kilograms?|kilos?)\.?$/i;
const TONS = /\s*(?:t|to|tons?|tonnes?|mts?|metric tons?)\.?$/i;
const CBM = /\s*(?:cbm|m3|m³)\.?$/i;
/** From here a weight printed with no unit is far more often kilograms than tons. */
const TONS_TO_CHECK = 100;

type Figure = { value: string; warning?: string };

function figure(label: string, text: string, unclear: string, negative: string): Figure {
  if (/^[-–−]\s*\d/.test(text)) return { value: "", warning: negative };
  if (label === "Total Volume In CBM") {
    const cbm = clearFigure(text.replace(CBM, "").trim(), true);
    return cbm === null ? { value: text, warning: unclear } : { value: plain(cbm) };
  }
  if (KG.test(text)) {
    const kg = clearFigure(text.replace(KG, "").trim(), false);
    return kg === null ? { value: text, warning: unclear } : { value: plain(kg / 1000) };
  }
  const tons = clearFigure(text.replace(TONS, "").trim(), true);
  if (tons === null) return { value: text, warning: unclear };
  if (tons >= TONS_TO_CHECK && !TONS.test(text)) return { value: plain(tons), warning: `${label} was read as ${text} with no unit. If that is kilograms, it is ${plain(tons / 1000)} tons.` };
  return { value: plain(tons) };
}

const FIGURE_LABELS: ReadonlySet<string> = new Set(["Total Weight In Tons", "Total Volume In CBM"]);

/** What of a reading a person must look at; both absent when there is nothing. */
export interface ReadingNotes {
  ambiguousDates?: string[];
  warnings?: ReadingWarning[];
}

/**
 * Brings the dates and the weight and volume of a reading into one form, in place, and says what could not be:
 * an ambiguous date, a closing whose hour is not clear and an unclear figure stay as printed, a negative figure
 * is taken out.
 */
export function cleanReading(record: Record<string, string>): ReadingNotes {
  const ambiguousDates: string[] = [];
  const warnings: ReadingWarning[] = [];
  for (const [label, text] of Object.entries(record)) {
    if (DATE_LABELS.has(label)) {
      const { day, time, ambiguous, hourUnclear } = readDate(text);
      if (ambiguous) ambiguousDates.push(label);
      // The hour is never dropped in silence: the review asks for it.
      else if (day && !(hourUnclear && CLOSING_LABELS.has(label))) record[label] = time && CLOSING_LABELS.has(label) ? `${day} ${time}` : day;
    } else if (label === "MRN Number") {
      // One MRN printed on every page is one: only different ones are a person's to choose from.
      record[label] = [...new Set(text.split(/\s*[,;]\s*/).filter(Boolean))].join(", ");
    } else if (FIGURE_LABELS.has(label)) {
      const read = figure(label, text, `${label} was read as "${text}", which is not a clear figure. Check it and correct it.`, `${label} was read as "${text}". It can't be negative, so it was left out.`);
      if (read.warning) warnings.push({ field: label, text: read.warning });
      if (read.value) record[label] = read.value;
      else delete record[label];
    }
  }
  return { ...(ambiguousDates.length ? { ambiguousDates } : {}), ...(warnings.length ? { warnings } : {}) };
}

/**
 * A notice's days, in place: those its containers have one by one ("MSCU4839205 | Last Free Day | 20.04.2027") in
 * the form of the others, and what is no clear day named - it is not offered to be kept, so a person records it.
 */
export function noticeDates(record: Record<string, string>): ReadingWarning[] {
  const warnings: ReadingWarning[] = [];
  const unclear = (field: string, text: string, box = "") =>
    warnings.push({ field, text: `${field}${box ? ` of ${box}` : ""} was read as "${text}", ${readDate(text).ambiguous ? "which can be read two ways" : "which is not a full date"}, so it is not offered here. Record it by hand.` });
  for (const [label, text] of Object.entries(record)) if (DATE_LABELS.has(label) && !isRealYmd(text)) unclear(label, text);
  const byBox = record["Container Dates"];
  if (byBox !== undefined) {
    record["Container Dates"] = byBox
      .split(/[;\n]/)
      .map((entry) => {
        const [box = "", field = "", text = "", ...more] = entry.split("|").map((v) => v.trim());
        if (!field || !text || more.length > 0) return entry.trim();
        const { day } = readDate(text);
        if (!day) unclear(field, text, box);
        return `${box} | ${field} | ${day || text}`;
      })
      .filter(Boolean)
      .join("; ");
  }
  return warnings;
}

const FREIGHT_MODES: [RegExp, string][] = [
  [/\bair/i, "Air Freight"],
  [/break[\s-]?bulk/i, "Sea Break Bulk"],
  [/\b(?:sea|ocean)/i, "Sea Freight"],
  [/\brail/i, "Rail Freight"],
  [/\b(?:road|truck)/i, "Road Freight"],
];

/** The Freight Mode of a shipment's reading as the app names it (DROPDOWN_OPTIONS in the web's columnConfig); any other answer is dropped. */
export function settleFreightMode(record: Record<string, string>): void {
  const text = record["Freight Mode"];
  if (text === undefined) return;
  const mode = FREIGHT_MODES.find(([word]) => word.test(text))?.[1];
  if (mode) record["Freight Mode"] = mode;
  else delete record["Freight Mode"];
}

const cents = (text: string | undefined): number | null => {
  // plainAmount answers null for a zero as for no amount.
  if (/^\s*-?0+(?:[.,]0+)?\s*$/.test(text ?? "")) return 0;
  const amount = plainAmount(text);
  return amount === null ? null : Math.round(Number(amount) * 100);
};
/** An invoice's total may be rounded to the whole crown beside its net and VAT. */
const ROUNDING_CENTS = 100;

/**
 * An invoice's net and VAT beside its total, in place. With no VAT the total is the net. A net that, with the
 * VAT, does not make the total was misread: both are left out and said, so the net is asked for and never guessed.
 */
export function settleInvoiceNet(record: Record<string, string>): ReadingWarning[] {
  const total = cents(record.total_amount);
  const vat = cents(record.vat_amount);
  const net = cents(record.total_net);
  const wrong = net !== null && total !== null && (vat !== null ? Math.abs(net + vat - total) > ROUNDING_CENTS : Math.abs(net) > Math.abs(total) + ROUNDING_CENTS);
  if (wrong) {
    const text = `The total without VAT was read as ${record.total_net}${vat !== null ? ` and the VAT as ${record.vat_amount}` : ""}, which does not fit the total ${record.total_amount}. Check the invoice and write the total without VAT.`;
    delete record.total_net;
    delete record.vat_amount;
    return [{ field: "total_net", text }];
  }
  if (vat === 0 && total !== null) record.total_net = record.total_amount!;
  else if (net === null) delete record.total_net;
  return [];
}

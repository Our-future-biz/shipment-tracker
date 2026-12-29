import { formatNumber } from "./number";
/**
 * Shared money helpers: parsing what users type, rounding and formatting amounts.
 *
 * Users type Czech style ("1 234,50") as well as English style ("1,234.50"), so plain
 * parseFloat is never used for amounts - it reads "1 250,50" as 1.
 */

// The minus the app prints ("−500", formatAmount) and a dash a text editor makes of one: copied back into a
// box, each is still a minus.
const withPlainMinus = (text: string) => text.replace(/[\u2212\u2013]/g, "-");

/**
 * Tolerant number parsing. Handles a decimal comma or dot, including thousands separators:
 * "1 234,56" and "1,234.56" -> 1234.56. When both separators appear, the last one is the
 * decimal one. Anything that is not a number gives 0.
 */
export function num(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;

  const cleaned = withPlainMinus(String(v ?? "")).replace(/[^0-9.,-]/g, "");
  if (!cleaned) return 0;

  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");
  let normalised: string;
  if (lastComma > -1 && lastDot > -1) {
    // both separators - the last one is the decimal one, the other separates thousands
    const decimalAt = Math.max(lastComma, lastDot);
    normalised =
      cleaned.slice(0, decimalAt).replace(/[.,]/g, "") + "." + cleaned.slice(decimalAt + 1).replace(/[.,]/g, "");
  } else {
    // only one separator - it is the decimal one (the usual input here)
    normalised = cleaned.replace(",", ".");
  }

  const parsed = parseFloat(normalised);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Whether an amount is filled in: anything but nothing or blank text - a 0 typed is filled in. A cost line's real
 * cost counts once its amount is, even when it comes to 0, and so does its estimate as one to compare against (the
 * server's invoicing lib/jobCostTotals filledIn).
 */
export function amountFilledIn(v: string | number | null | undefined): boolean {
  return v !== null && v !== undefined && String(v).trim() !== "";
}

/**
 * Strict amount parsing for validating input. Empty text is 0; text that is not a clean
 * amount (letters, two decimal separators of the same kind, more than 2 decimals) is null,
 * so the caller can show an error instead of silently saving a wrong number.
 */
export function parseMoney(text: string | null | undefined): number | null {
  let t = withPlainMinus(String(text ?? "")).replace(/[\s  ]/g, "");
  if (t === "") return 0;
  const lastComma = t.lastIndexOf(",");
  const lastDot = t.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = lastComma > lastDot ? "," : ".";
    const thousands = decimal === "," ? "." : ",";
    t = t.split(thousands).join("").replace(decimal, ".");
  } else if (lastComma >= 0) {
    // Figures are written 1,250.50: commas in threes separate thousands; any other single comma is the decimal one.
    // A thousands figure never starts with 0, so "0,500" is a decimal comma (and has too many decimals).
    t = /^-?[1-9]\d{0,2}(,\d{3})+$/.test(t) ? t.replace(/,/g, "") : t.replace(",", ".");
  }
  return /^-?\d{1,12}(\.\d{1,2})?$/.test(t) ? Number(t) : null;
}

/**
 * Turns a typed amount into the form the API stores ("4 999,50" -> "4999.5").
 * Empty text stays "" (clears the field); text that is not a valid amount gives null.
 */
export function normaliseAmount(text: string | null | undefined): string | null {
  if (String(text ?? "").trim() === "") return "";
  const n = parseMoney(text);
  return n === null ? null : String(n);
}

/** An amount as an entry box shows it, "12,222,222.00"; text that is no amount stays as it is, nothing stays nothing. */
export function amountInBox(value: string | null | undefined): string {
  const text = String(value ?? "");
  if (text.trim() === "") return "";
  const n = parseMoney(text);
  return n === null ? text : money(n);
}

/** Whether what is in an entry box is another amount than the one stored. */
export function amountEdited(typed: string, stored: string | null | undefined): boolean {
  return (typed.trim() === "") !== (String(stored ?? "").trim() === "") || parseMoney(typed) !== parseMoney(stored);
}

/**
 * Whether `typed` may be typed into an amount or quantity field holding `value`, with the caret or
 * selection at `selStart`..`selEnd`: digits, the separators parseMoney reads ("." and ","; a space as
 * thousands) and one minus in front (a discount). Only typing is filtered this way: pasted text goes
 * in as it is, so "2 x 40HC" or "1e5" is refused by parseMoney when the field is saved instead of
 * being stripped to a different number (240, 15).
 */
export function amountTypingAllowed(typed: string, value: string, selStart: number, selEnd: number): boolean {
  if (!/^[\d.,\s\u00a0\u202f-]+$/.test(typed)) return false;
  const minus = typed.indexOf("-");
  if (minus === -1) return true;
  return (
    minus === 0 && typed.lastIndexOf("-") === 0 && value.slice(0, selStart).trim() === "" && !value.slice(selEnd).includes("-")
  );
}

/**
 * Rounds to 2 decimals, half away from zero (1.005 -> 1.01, -1.005 -> -1.01).
 * The toPrecision step removes binary noise first: 1.005 * 100 is 100.49999999999999.
 */
export function round2(v: number): number {
  if (!Number.isFinite(v)) return 0;
  const scaled = Number((Math.abs(v) * 100).toPrecision(15));
  return (Math.sign(v) * Math.round(scaled)) / 100;
}

/** Sums amounts rounded to 2 decimals, so a total always equals the sum of its printed lines. */
export function sumRounded(values: number[]): number {
  return round2(values.reduce((s, v) => s + round2(v), 0));
}

/** Two decimals with thousands separators, English style: 1,234.50 (Costs tab, Quotes). */
export function money(v: number): string {
  const text = (Number.isFinite(v) ? v : 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  // The VAT of a discount at 0 % is -0: nothing, not "-0.00".
  return text === "-0.00" ? "0.00" : text;
}

// ── Display and input helpers of the customer pages and Sales ──

// "12,345 EUR"; cents are shown only when the amount has them, and then always as two digits ("1,234.50 EUR").
// A document lists amounts one under another: with `alwaysCents` each shows them ("12,345.00 EUR"),
// so a column of prices lines up.
export function fmtMoney(n: number | null | undefined, currency = "EUR", alwaysCents = false): string {
  // Whole cents first: sums of amounts carry float residue (500.20000000000005), which must not
  // decide whether cents are shown nor print as "-0".
  const cents = typeof n === "number" && Number.isFinite(n) ? Math.round(n * 100) : 0;
  const value = cents / 100 || 0;
  const showCents = alwaysCents || cents % 100 !== 0;
  return `${value.toLocaleString("en-US", { minimumFractionDigits: showCents ? 2 : 0, maximumFractionDigits: 2 })} ${currency}`;
}

// A difference of two amounts, rounded to cents so float residue never reads as "below zero".
export function roundCents(amount: number): number {
  return Math.round(amount * 100) / 100 || 0;
}

// A figure whose one comma may separate thousands: up to three digits, the comma, exactly three digits ("1,250").
const THOUSANDS_FIGURE = /^-?[1-9]\d{0,2},\d{3}$/;

/** Why "1,250" is not taken where money or a quantity is entered: commas in threes read as thousands, a Czech reader's as 1.25. */
export const AMBIGUOUS_FIGURE = "Write 1234 or 1.23: 1,234 can be read both ways";
/** The reason when a typed figure can be read two ways (one comma, exactly three digits after it); null when it is clear. */
export const ambiguousFigure = (typed: string | null | undefined): string | null =>
  THOUSANDS_FIGURE.test(withPlainMinus(String(typed ?? "")).trim()) ? AMBIGUOUS_FIGURE : null;

// The digits and separators of a typed figure. A 0 in front of a whole figure is one the field held before the
// typing ("0" and then "1,250"): it counts for nothing, and kept it hid the thousands ("01,250" read as 1.25).
const figureTyped = (typed: string) => typed.replace(/[^\d.,-]+/g, "").replace(/^(-?)0+(?=[1-9]\d{0,2},\d{3}$)/, "$1");

// Amounts are typed with a decimal comma ("1234,56") but shown with comma thousands ("12,345"), so a
// comma is the decimal mark when it follows a dot, or when it is the only comma and the text cannot
// be a thousands figure. That figure has one shape - up to three digits, the comma, exactly three
// digits ("1,250") - so a single comma anywhere else keeps its decimals: "0,125", "1250,555".
//
// Text that is no one figure - a word, "2 x 6050", "1e5" - gives "NaN", at which a number field keeps the
// figure it had: without its letters it read as another number (26050, 15), or as an emptied field. A
// currency or a unit before or after the figure is left out. To save a typed amount, or say what is wrong
// with it, use normaliseAmount or parseMoney.
export function normalizeMoneyInput(text: string | undefined): string {
  const typed = withPlainMinus(text ?? "");
  if (/\d[^\d]*[^\d\s.,'’-][^\d]*\d/.test(typed) || (!/\d/.test(typed) && /\p{L}/u.test(typed))) return "NaN";
  const cleaned = figureTyped(typed);
  const lastComma = cleaned.lastIndexOf(",");
  if (lastComma === -1) return cleaned;
  const lastDot = cleaned.lastIndexOf(".");
  const thousands = THOUSANDS_FIGURE.test(cleaned);
  const commaIsDecimal = lastDot === -1 ? cleaned.indexOf(",") === lastComma && !thousands : lastComma > lastDot;
  if (!commaIsDecimal) return cleaned.replace(/,/g, "");
  return `${cleaned.slice(0, lastComma).replace(/[.,]/g, "")}.${cleaned.slice(lastComma + 1)}`;
}

// For antd InputNumber's `parser`. It is typed as returning the value type, but the component parses
// the returned text itself (its default parser returns text too), which keeps an emptied field empty.
export const moneyInputParser = (text: string | undefined) => normalizeMoneyInput(text) as unknown as number;

/**
 * What a number field with a range (components/DecimalInput) reads in the typed text, as text in
 * the form antd's InputNumber parses: Czech ("2 592,45", "12,5", "-3,25") and English ("2,592.45")
 * alike, as normalizeMoneyInput. A lone comma before three digits ("1,250") reads as thousands
 * there - unless that figure is outside the field's range while the decimal one is in it: a
 * latitude typed "50,087", an ROE of "101,125" % or a surcharge of "12,500" % keeps its decimal
 * comma instead of being clamped to the maximum.
 */
export function decimalInputText(text: string | undefined, min?: number, max?: number): string {
  const normal = normalizeMoneyInput(text);
  if (normal === "NaN") return normal;
  const cleaned = figureTyped(withPlainMinus(text ?? ""));
  if (!THOUSANDS_FIGURE.test(cleaned)) return normal;
  const fits = (n: number) => (min === undefined || n >= min) && (max === undefined || n <= max);
  const decimal = cleaned.replace(",", ".");
  return !fits(Number(normal)) && fits(Number(decimal)) ? decimal : normal;
}

/**
 * What a volume field reads in the typed text: cubic metres are written with decimals, often three, so a lone
 * comma is always the decimal mark ("1,250" is 1.25 m³). Anything else as decimalInputText.
 */
export function volumeInputText(text: string | undefined): string {
  // The unit's own 3 ("2,5 m3") is no digit of the figure.
  const figure = (text ?? "").replace(/\s*(?:m3|m³|cbm)\s*$/i, "");
  if (normalizeMoneyInput(figure) === "NaN") return "NaN";
  const cleaned = figure.replace(/[^\d.,-]+/g, "");
  return /^\d*,\d+$/.test(cleaned) ? cleaned.replace(",", ".") : decimalInputText(figure, 0);
}

// For antd InputNumber's `parser`, as moneyInputParser.
export const volumeInputParser = (text: string | undefined) => volumeInputText(text) as unknown as number;

/** "1,250 CZK", "1,250.50 EUR" (cents only when there are some); "—" for none. */
export function formatAmount(amount: number | null | undefined, currency: string): string {
  if (amount == null || !Number.isFinite(amount)) return "—";
  const cents = Math.round(amount * 100);
  const value = cents / 100 || 0;
  const text = formatNumber(Math.abs(value), cents % 100 !== 0 ? 2 : 0);
  return `${value < 0 ? "−" : ""}${text} ${currency}`;
}

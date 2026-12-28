import type { ColumnLetter } from "../interfaces/interfaces";
import type { Sheet } from "./sheet";

// The currency a price names itself: a sign or a code written with the figure ("1000 USD", "€ 1046",
// "360 Kč"), or the one its cell's format shows. Pure.

// Codes that are also words or abbreviations price lists use: "1000 all" is no price in Albanian lek.
const WORDS = new Set(["ALL", "CUP", "GEL", "MOP", "PEN", "SOS", "TOP"]);

const ISO_CODES = new Set(Intl.supportedValuesOf("currency"));

/**
 * The currencies a tariff may be in: CZK and those of the Czech National Bank's daily fixing, the only
 * rates the fx service imports, so a price can be converted on a quote. Not BGN, which ČNB stopped
 * publishing after 2025, nor RUB (stopped in 2022), nor XDR, which is no currency a price is in. The
 * web's twin is CURRENCY_CODES in apps/web/src/app/tariffs/_lib/commonLayoutForm.ts: keep the two the same.
 */
const TARIFF_CURRENCIES: ReadonlySet<string> = new Set([
  "CZK", "AUD", "BRL", "CAD", "CHF", "CNY", "DKK", "EUR", "GBP", "HKD", "HUF", "IDR", "ILS", "INR", "ISK",
  "JPY", "KRW", "MXN", "MYR", "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "TRY", "USD", "ZAR",
]);

export const isTariffCurrency = (code: string): boolean => TARIFF_CURRENCIES.has(code);

// Signs and names that mean one currency wherever they stand. "¥" and "kr" mean several: not here.
const NAMES: Record<string, string> = {
  "€": "EUR",
  EURO: "EUR",
  EUROS: "EUR",
  KČ: "CZK",
  KC: "CZK",
  $: "USD",
  US$: "USD",
  "£": "GBP",
  ZŁ: "PLN",
  FT: "HUF",
  SFR: "CHF",
  RMB: "CNY",
  "CN¥": "CNY",
  "JP¥": "JPY",
  C$: "CAD",
  CA$: "CAD",
  A$: "AUD",
  AU$: "AUD",
  NZ$: "NZD",
  HK$: "HKD",
  S$: "SGD",
  NT$: "TWD",
  R$: "BRL",
  MX$: "MXN",
  "₽": "RUB",
  "₺": "TRY",
  "₹": "INR",
  "₩": "KRW",
  "₪": "ILS",
  "₴": "UAH",
  "₫": "VND",
  "฿": "THB",
};

/** The currency a sign, code or name means; null when it means none, or more than one. */
function currencyOf(word: string): string | null {
  const w = word.normalize("NFC").toUpperCase().replace(/\.$/, "");
  if (Object.hasOwn(NAMES, w)) return NAMES[w]!;
  return ISO_CODES.has(w) && !WORDS.has(w) ? w : null;
}

// "20 ft", "40 ft." and "45ft" head a price column: a container's length, no price in forints.
const CONTAINER_LENGTH = /^(?:20|40|45)\s*ft\.?$/i;

// Spaces or apostrophes inside a figure part its thousands ("1 046,50"). Anything else is two figures in
// one cell: "250" above "280", or "1250 1350".
const PARTED = /\d[\s'’]+\d/;
const THOUSANDS_PARTED = /^\d{1,3}(?:(?:[^\S\r\n]+|['’])\d{3})+(?!\d)/;
const isOneFigure = (digits: string) => !PARTED.test(digits.replace(THOUSANDS_PARTED, "0"));

const CURRENCY_WORD = /[\p{L}\p{Sc}]+\.?/gu;

/**
 * A price's text as its figure ("1.046,50", a minus kept) and the currency written with it; null
 * when the text is anything else than one figure with at most its currency.
 */
export function splitPrice(text: string): { figure: string; currency: string | null } | null {
  if (CONTAINER_LENGTH.test(text.trim())) return null;
  // ",-" after whole money is written for "no cents".
  const parts = /^(\D*)(\d(?:[\d\s.,'’]*\d)?)(\D*)$/u.exec(text.normalize("NFC").trim());
  if (!parts) return null;
  const [, before, digits, after] = parts as unknown as [string, string, string, string];
  if (!isOneFigure(digits)) return null;
  const words = [...before.matchAll(CURRENCY_WORD), ...after.matchAll(CURRENCY_WORD)].map(([w]) => w);
  const currencies = new Set(words.map(currencyOf));
  if (currencies.has(null)) return null;
  // "$730 CAD": the sign of the code beside it.
  if (currencies.size === 2 && words.includes("$")) currencies.delete("USD");
  if (currencies.size > 1) return null;
  const sign = before.replace(CURRENCY_WORD, "").replace(/\s/g, "");
  const tail = after.replace(CURRENCY_WORD, "").replace(/\s/g, "");
  if (!/^[-−]?$/.test(sign) || !/^(?:[.,][-–—]+)?$/.test(tail)) return null;
  return { figure: `${sign ? "-" : ""}${digits.replace(/[\s'’]/g, "")}`, currency: [...currencies][0] ?? null };
}

/** The ISO code of the currency written with a price in a text cell; null when there is none, or the cell is no price. */
export function writtenCurrency(value: unknown): string | null {
  return typeof value === "string" ? (splitPrice(value)?.currency ?? null) : null;
}

/** The currency a price cell names: the one written with the price, else the one its cell's format shows; null when neither does. */
export function priceCurrency(sheet: Sheet, rowNo: number, column: ColumnLetter): string | null {
  return writtenCurrency(sheet.rows.get(rowNo)?.[column]) ?? sheet.currencies?.get(rowNo)?.[column] ?? null;
}

// What a sign shared by several countries means with the locale a format names beside it (Windows
// language ids, hex): [$¥-804] is Chinese, [$¥-411] Japanese.
const LOCALE_SIGNS: Record<string, Record<string, string>> = {
  "¥": { "804": "CNY", "411": "JPY" },
  $: { "1009": "CAD", C0C: "CAD", C09: "AUD", "1409": "NZD", C04: "HKD", "1004": "SGD", "404": "TWD", "80A": "MXN", "2C0A": "ARS", "340A": "CLP", "240A": "COP" },
  KR: { "41D": "SEK", "81D": "SEK", "406": "DKK", "414": "NOK", "814": "NOK", "40F": "ISK" },
  "KR.": { "406": "DKK", "40F": "ISK" },
  "FR.": { "807": "CHF", "100C": "CHF" },
  LEI: { "418": "RON" },
  "ЛВ.": { "402": "BGN" },
};

/**
 * The currency a number format shows: "$"#,##0 → USD, #,##0 [$€-407] → EUR, [$CHF-807] #,##0 → CHF.
 * A format naming only a locale ([$-409]) shows none; undefined then.
 */
export function formatCurrency(numFmt: string | undefined): string | undefined {
  if (!numFmt) return undefined;
  // The part for positive numbers; "_x" and "*x" are blanks as wide as x, not x.
  const format = numFmt.split(";")[0]!.replace(/[_*]./gu, "");
  for (const [, sign, locale] of format.matchAll(/\[\$([^\]-]*)(?:-([0-9A-F]+))?[^\]]*\]/giu)) {
    const text = sign!.trim();
    if (!text) continue;
    // The id's last digits are the language; more of them before it set the calendar and numerals.
    const byLocale = LOCALE_SIGNS[text.toUpperCase()]?.[(locale ?? "").toUpperCase().slice(-4).replace(/^0+/, "")];
    const code = byLocale ?? currencyOf(text);
    if (code) return code;
  }
  const literal = format.replace(/\[[^\]]*\]/g, "").replace(/["\\]/g, "");
  for (const [word] of literal.matchAll(CURRENCY_WORD)) {
    const code = currencyOf(word);
    if (code) return code;
  }
  return undefined;
}

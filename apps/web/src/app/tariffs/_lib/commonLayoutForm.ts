import type { interfaces } from "@/lib/api/client";
import { COUNTRIES } from "@/lib/countries";
import { formatNumber } from "@/lib/number";
import { validityText } from "./railTariffs";

// What the "How the file was read" forms of every kind of tariff check alike, with the limits of the
// server (services/tariffs/lib/layoutSchema): rows, countries, currencies, terms and links. A problem is
// said in the form's own words, before the file is sent to be read again.

/** Excel's last row. */
export const MAX_SHEET_ROW = 1_048_576;
export const MAX_LINKS = 10;
const MAX_TERM_LENGTH = 500;

const COUNTRY_CODES: ReadonlySet<string> = new Set([...COUNTRIES.map((c) => c.code), "XK"]);

/** Whether the text is the 2-letter code of a country there is: "cz", not "UK" or "XX". */
export const isCountryCode = (text: string) => COUNTRY_CODES.has(text.trim().toUpperCase());

/** Whether the text is a UN/LOCODE as far as it can be told here: its form, and a country there is. The server knows the places. */
export const isLocode = (text: string) => /^[A-Z]{2}[A-Z0-9]{3}$/.test(text) && isCountryCode(text.slice(0, 2));

// The currencies a tariff may be in: CZK and those of the Czech National Bank's daily fixing, the only rates
// the app imports, so a price can be converted on a quote. Not BGN (no longer published after 2025), RUB
// (stopped in 2022) or XDR (no currency a price is in). The server's twin is TARIFF_CURRENCIES in
// apps/api/services/tariffs/lib/cellCurrency.ts: keep the two the same.
const CURRENCY_CODES: ReadonlySet<string> = new Set([
  "CZK", "AUD", "BRL", "CAD", "CHF", "CNY", "DKK", "EUR", "GBP", "HKD", "HUF", "IDR", "ILS", "INR", "ISK",
  "JPY", "KRW", "MXN", "MYR", "NOK", "NZD", "PHP", "PLN", "RON", "SEK", "SGD", "THB", "TRY", "USD", "ZAR",
]);

/** Why the text is not a currency, as the end of a sentence; null when it is one. */
export function currencyProblem(text: string, example: string): string | null {
  const code = text.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(code)) return `the currency is a 3-letter code, e.g. ${example}`;
  return CURRENCY_CODES.has(code) ? null : `${code} is not a currency the app can convert`;
}

/** A problem as a sentence of its own: "The currency is …". */
export const asSentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Why a row is none a sheet can have; null when it is one (or not given). */
export const rowProblem = (rows: readonly (number | null)[]): string | null =>
  rows.some((r) => r !== null && !(r >= 1 && r <= MAX_SHEET_ROW)) ? `a row is a number from 1 to ${formatNumber(MAX_SHEET_ROW)}` : null;

/** The words of a text list that are not what the list holds, quoted: '"CHINA", "XX"'. */
export const quoted = (words: readonly string[]) => words.map((w) => `"${w}"`).join(", ");

function isWebLink(url: string): boolean {
  try {
    new URL(url);
    return /^https?:\/\//i.test(url);
  } catch {
    return false;
  }
}

/** What keeps a layout's terms and links from being sent, in words. Empty lines and links are dropped when sent. */
export function termsProblems(layout: { conditions: readonly string[]; links: readonly { label: string; url: string }[] }, maxConditions: number): string[] {
  const problems: string[] = [];
  const conditions = layout.conditions.map((c) => c.trim()).filter(Boolean);
  if (conditions.length > maxConditions) problems.push(`At most ${maxConditions} conditions, one per line (now ${conditions.length})`);
  const long = conditions.findIndex((c) => c.length > MAX_TERM_LENGTH);
  if (long >= 0) problems.push(`Condition ${long + 1} is longer than ${MAX_TERM_LENGTH} characters`);

  layout.links.forEach((l, i) => {
    const label = l.label.trim();
    const url = l.url.trim();
    if (!label && !url) return;
    if (!label) problems.push(`Link ${i + 1} needs a label`);
    if (!isWebLink(url)) problems.push(`Link ${i + 1} needs a web address that starts with https://`);
  });
  if (layout.links.filter((l) => l.label.trim() || l.url.trim()).length > MAX_LINKS) problems.push(`At most ${MAX_LINKS} links`);
  return problems;
}

type Dates = Pick<interfaces.SupplierTariffVersion, "validFrom" | "validTo">;

/** A version's validity: its own dates (a manager may have changed them), and the file's where they differ. */
export function versionValidityText(version: Dates & { layout: Dates }): string {
  const own = validityText(version);
  const read = validityText(version.layout);
  return own === read ? own : `${own} (in the file: ${read})`;
}

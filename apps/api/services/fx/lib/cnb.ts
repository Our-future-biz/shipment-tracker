// ČNB exchange-rate API client (https://api.cnb.cz/cnbapi, public, no key).
// Rates are CZK per `amount` units; the fixing a row belongs to is its `validFor`,
// which is the date to store it under — never the date that was asked for.

import { isIsoDate } from "./dates";

const BASE = "https://api.cnb.cz/cnbapi";
const TIMEOUT_MS = 10_000;

export interface CnbRow {
  validDate: string;
  currency: string;
  amount: number;
  rate: number;
  fixingNo: number | null;
}

interface CnbApiRate {
  validFor?: unknown;
  order?: unknown;
  currencyCode?: unknown;
  amount?: unknown;
  rate?: unknown;
}

/** How many of the rows that could not be read an error names. */
const NAMED_ROWS = 3;

/**
 * The rows of a ČNB answer. One that cannot be read fails the whole answer: skipped, a changed format
 * would pass for "nothing new", and a currency whose row is garbled for one ČNB stopped publishing.
 */
export function parseRates(body: unknown): CnbRow[] {
  const list = (body as { rates?: unknown } | null)?.rates;
  if (!Array.isArray(list)) throw new Error("Unexpected ČNB response: no rates list");
  const rows: CnbRow[] = [];
  const unread: string[] = [];
  for (const r of list as (CnbApiRate | null)[]) {
    const validDate = typeof r?.validFor === "string" ? r.validFor : "";
    const currency = typeof r?.currencyCode === "string" ? r.currencyCode.toUpperCase() : "";
    const amount = Number(r?.amount);
    const rate = Number(r?.rate);
    const readable = isIsoDate(validDate) && /^[A-Z]{3}$/.test(currency) && Number.isFinite(amount) && amount > 0 && Number.isFinite(rate) && rate > 0;
    if (!readable) {
      unread.push(/^[A-Z]{3}$/.test(currency) ? currency : "?");
      continue;
    }
    rows.push({ validDate, currency, amount, rate, fixingNo: Number.isInteger(r?.order) ? (r!.order as number) : null });
  }
  if (unread.length) {
    const named = [...new Set(unread)].slice(0, NAMED_ROWS).join(", ");
    throw new Error(`Unexpected ČNB response: ${unread.length} of ${list.length} rows could not be read (${named})`);
  }
  return rows;
}

async function getJson(path: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}${path}`, {
      signal: controller.signal,
      headers: { Accept: "application/json", "User-Agent": "shipment-tracker/fx (CNB rate import)" }, // headers must be ASCII
    });
    if (!res.ok) throw new Error(`ČNB answered ${res.status} for ${path}`);
    return await res.json();
  } catch (err) {
    if (controller.signal.aborted) throw new Error(`ČNB did not answer within ${TIMEOUT_MS / 1000} s`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// The fixing valid for `date` (yyyy-mm-dd): the latest one on or before it.
export async function fetchDaily(date: string): Promise<CnbRow[]> {
  return parseRates(await getJson(`/exrates/daily?date=${date}&lang=EN`));
}

// Every fixing of a year in one call (about 0.5 MB) — used to fill gaps and backfill.
export async function fetchYear(year: number): Promise<CnbRow[]> {
  return parseRates(await getJson(`/exrates/daily-year?year=${year}&lang=EN`));
}

/**
 * What the import log and "Sync now" show for a failed import: this client's own wording
 * (no internals in it), anything else — network or library errors — generically. The full
 * error is logged by the caller.
 */
export function publicImportError(err: unknown): string {
  const message = err instanceof Error ? err.message : "";
  return /^(ČNB |Unexpected ČNB )/.test(message) ? message.slice(0, 300) : "Could not reach ČNB";
}

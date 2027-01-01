// The Co-Loading sailing a Sea LCL quote is made for (Council Outlay 19, S6), and what the service wants a shipment on it
// to earn (S7). The quote keeps the sailing's dates as they were when it was picked: what the customer is told. Pure.

import { toChargeCode } from "@/lib/chargeCodes";
import { formatDate } from "@/lib/date";
import type { ExchangeRates } from "@/lib/exchangeRates";
import { formatNumber } from "@/lib/number";
import { cutoffState, cutoffText, sailingTitle, stageHasLeft, stageOf } from "@/lib/sailingWords";
import { computeCargo, computeTotals, convertLine, isWonRevision, quoteCurrencyFactor, type LivePricing } from "./salesQuote";
import { AWAITING_QUOTE_STATUSES, type QuotedSailing, type SalesQuoteData } from "./types";

/** A sailing as Co-Loading has it now. */
interface LiveSailing {
  id: string;
  serviceId: string;
  vessel: string;
  voyage: string;
  stage?: string | null;
  cutoffDate: string | null;
  cutoffTime?: string;
  departureDate: string | null;
}

/** The sailing the quote is made for; null for none. One of another service than the quote names now is none. The server reads it the same (api lib/coLoadingQuoted). */
export function quotedSailing(data: Pick<SalesQuoteData, "serviceType" | "coLoadingServiceId" | "coLoadingSailing">): QuotedSailing | null {
  const s = data.coLoadingSailing;
  return s && data.serviceType === "Sea LCL" && !!data.coLoadingServiceId && s.serviceId === data.coLoadingServiceId ? s : null;
}

/** What the quote keeps of a sailing picked for it. */
export const pickSailing = (s: LiveSailing): QuotedSailing => ({ id: s.id, serviceId: s.serviceId, name: sailingTitle(s), cutoffDate: s.cutoffDate, cutoffTime: s.cutoffTime ?? "", departureDate: s.departureDate });

/** The line on the customer's quotation. */
export function quotedSailingWords(s: QuotedSailing): string {
  const dates = [s.cutoffDate ? `cargo in by ${cutoffText(s.cutoffDate, s.cutoffTime, formatDate)}` : "", s.departureDate ? `departure ${formatDate(s.departureDate)}` : ""].filter(Boolean);
  return `Quoted for sailing ${s.name}: ${[...dates, "subject to space"].join(", ")}.`;
}

/** What is no longer as the quote says. `moved`: the sailing still takes cargo, so the quote can take its new dates. */
export interface SailingChange {
  text: string;
  moved: boolean;
}

/** What is no longer as the quote says; null while it is. `cancelled`: the sailing is gone because it was cancelled. */
export function quotedSailingChange(s: QuotedSailing, live: LiveSailing | null, today: string, cancelled = false, now?: string): SailingChange | null {
  if (!live) return { text: cancelled ? `${s.name} was cancelled.` : `${s.name} is no longer there.`, moved: false };
  const name = sailingTitle(live);
  if (stageHasLeft(live)) return { text: `${name} has left.`, moved: false };
  if (stageOf(live) !== "open") return { text: `${name} is closed for cargo.`, moved: false };
  if (cutoffState(live.cutoffDate, today, live.cutoffTime, now) === "passed") return { text: `The cut-off of ${name} has passed.`, moved: false };
  const cut = (d: { cutoffDate: string | null; cutoffTime?: string }) => cutoffText(d.cutoffDate, d.cutoffTime, formatDate) || "none";
  const leaves = (d: { departureDate: string | null }) => formatDate(d.departureDate) || "none";
  const changed = [
    name !== s.name ? `it is now ${name}` : "",
    cut(live) !== cut(s) ? `cut-off ${cut(live)}, was ${cut(s)}` : "",
    leaves(live) !== leaves(s) ? `departure ${leaves(live)}, was ${leaves(s)}` : "",
  ].filter(Boolean);
  return changed.length > 0 ? { text: `${s.name} has changed since it was picked: ${changed.join("; ")}.`, moved: true } : null;
}

/** What a quote that can still be changed says of it. */
export const draftChangeWords = (c: SailingChange): string => (c.moved ? c.text : `${c.text} Pick another sailing for this quote.`);

/** What a quote the customer has says of it: the quote stays as it went out, so only its revision gives the change. */
export const sentChangeWords = (c: SailingChange, canRevise: boolean): string =>
  `${c.text} The customer has the quote as it was.${canRevise ? ` Revise it to ${c.moved ? "bring it up to date" : "name another sailing"}.` : ""}`;

/**
 * The sailing of a quote the customer has and may still act on, which is watched for them: one Quoted or in Feedback, or Won
 * with no shipment made from it yet - from then on the shipment is on a sailing of its own, and its customer is told from
 * there. Null for any other, and for a revision of a Won quote, which can be changed.
 */
export const sentQuoteSailing = (quote: { effectiveStatus: string; shipmentId: string | null }, data: SalesQuoteData): QuotedSailing | null =>
  AWAITING_QUOTE_STATUSES.includes(quote.effectiveStatus) || (quote.effectiveStatus === "won" && !quote.shipmentId && !isWonRevision("won", data)) ? quotedSailing(data) : null;

/**
 * The charges a box itself pays for: a quote's buying line under one of these is no cost of the shipment's own. The
 * server's list for the Earnings tab (invoicing lib/coLoadingMoney BOX_COVERED_CODES); a test holds the two together.
 */
export const BOX_COVERED_CODES: readonly string[] = [
  "ocean_freight",
  "fcl_baf",
  "lcl_fuel",
  "bb_bunker",
  "air_freight",
  "air_fuel",
  "air_security",
  "rail_freight",
  "rail_wagon",
  "freight",
  "fcl_thc_origin",
  "fcl_thc_destination",
  "cfs_origin",
  "cfs_destination",
  "lcl_terminal_handling",
  "bb_terminal_handling",
  "air_export_handling",
  "air_import_handling",
  "rail_thc_origin",
  "rail_thc_destination",
  "thc_origin",
  "thc_destination",
  "locals",
];

/**
 * What the quote earns per W/M after the shipment's own costs, before the box, in EUR: as the sailing's Earnings tab will
 * judge it. Null while it cannot be told: nothing sold yet, no weight and volume, or a rate missing.
 */
export function quoteEarnsPerWm(data: SalesQuoteData, sheet: ExchangeRates, live?: LivePricing): number | null {
  const { selling, missingRates } = computeTotals(data, sheet, live);
  const wm = computeCargo(data).weightMeasure;
  const perEur = quoteCurrencyFactor("EUR", data, sheet);
  if (!(data.sellingLines ?? []).length || !(selling > 0) || missingRates.length > 0 || !(wm > 0) || perEur === null) return null;
  let own = 0;
  for (const line of data.buyingLines ?? []) {
    if (BOX_COVERED_CODES.includes(toChargeCode(line.chargeCode || line.type))) continue;
    own += convertLine(line, data, sheet, { live }) ?? 0;
  }
  return Math.round(((selling - own) / perEur / wm) * 100) / 100;
}

const eur = (v: number) => `EUR ${formatNumber(v, Number.isInteger(v) ? 0 : 2)}`;

/** What the service wants a shipment to earn, with the quote's own figure beside it; null where no minimum is set. */
export function floorWords(minimum: number | null, earns: number | null): { text: string; below: boolean } | null {
  if (minimum === null) return null;
  const rule = `A shipment on this service must earn at least ${eur(minimum)} per W/M after its own costs.`;
  if (earns === null) return { text: rule, below: false };
  const below = earns < minimum;
  return { text: `${rule} This quote earns ${eur(earns)}${below ? ": below it" : ""}.`, below };
}

/** The line over the folded card of free LCL space: how many sailings, and the next cut-off. */
export function freeSpaceWords(sailings: readonly { cutoffDate: string | null; cutoffTime?: string }[]): string {
  const next = sailings.find((s) => s.cutoffDate);
  return [`${sailings.length} sailing${sailings.length === 1 ? "" : "s"} with room`, next ? `next cut-off ${cutoffText(next.cutoffDate, next.cutoffTime, formatDate)}` : ""].filter(Boolean).join(", ");
}

/** The room left, each figure that is known. */
export const roomWords = (free: { cbm: number | null; kg: number | null }): string => [free.cbm === null ? "" : `${formatNumber(free.cbm, 1)} cbm`, free.kg === null ? "" : `${formatNumber(free.kg, 0)} kg`].filter(Boolean).join(" · ") || "—";
export { eur as eurWords };

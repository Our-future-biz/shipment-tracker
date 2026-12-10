import { containerType } from "@/lib/cargo";
import { toChargeCode } from "@/lib/chargeCodes";
import { quoteContainerCount, withRate } from "./salesQuote";
import type { CostLine, SalesQuoteData } from "./types";

// What the suppliers' tariffs that price a quote's buying lines (rail, collections, ocean) have in
// common on a quote: the line a tariff can price, the tariff version a priced line came from, the
// ranking and narrowing of the offers, and how a picked offer's lines take the place of the line
// it was picked on.

/** Whether a line is for the charge `code`: by its charge code, or by the label of an older line. */
export const isChargeLine = (line: Pick<CostLine, "chargeCode" | "type">, code: string) => (line.chargeCode || toChargeCode(line.type)) === code;

/** Whether a line was priced from a tariff whose tariffRef starts with `prefix` ("rail:", "ocean:"). */
export const hasTariffRef = (line: Pick<CostLine, "tariffRef">, prefix: string) => !!line.tariffRef?.startsWith(prefix);

/** The tariff version of a line priced with `prefix` ("<prefix><versionId>[:<rateId>]"), or null for any other line. */
export function tariffRefVersionId(line: Pick<CostLine, "tariffRef">, prefix: string): string | null {
  if (!line.tariffRef || !hasTariffRef(line, prefix)) return null;
  return line.tariffRef.slice(prefix.length).split(":")[0] || null;
}

/**
 * `line` with the last valid day of the tariff it is priced from (tariffValidTo), or without one when
 * the tariff has no end - so a day an earlier pick on the line left does not stay behind.
 */
export function withTariffValidity(line: CostLine, validTo: string | null | undefined): CostLine {
  const next: CostLine = { ...line };
  if (validTo) next.tariffValidTo = validTo;
  else delete next.tariffValidTo;
  return next;
}

/** A postcode written in an address: three and two digits, with or without a space between. */
export const ADDRESS_POSTCODE = /(?:^|\D)(\d{3}) ?(\d{2})(?!\d)/;

/** An amount in the quote's currency; null when there is no rate for the currency. */
export type ToQuoteCurrency = (amount: number, currency: string) => number | null;

/** The offers from the cheapest in the quote's currency, so offers in other currencies compare fairly; one without a rate goes last. */
export function rankOffers<T>(offers: readonly T[], inQuoteCurrency: (offer: T) => number | null): T[] {
  return [...offers].sort((a, b) => (inQuoteCurrency(a) ?? Infinity) - (inQuoteCurrency(b) ?? Infinity));
}

/** An offer's total in the quote's currency; null when there is no rate for the offer's currency. */
export const offerInQuoteCurrency = (offer: { total: number; currency: string }, quoteCurrency: string, toQuoteCurrency: ToQuoteCurrency) =>
  offer.currency === quoteCurrency ? offer.total : toQuoteCurrency(offer.total, offer.currency);

/** The terminals (transshipment ports) the offers run via, by name, with how many offers run via each. */
export function offerTerminals(offers: readonly { via: string }[]): { via: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const o of offers) counts.set(o.via, (counts.get(o.via) ?? 0) + 1);
  return [...counts].map(([via, count]) => ({ via, count })).sort((a, b) => a.via.localeCompare(b.via, "cs"));
}

/** The offers via the chosen terminals, in their order; all of them while none of the chosen is among them. */
export function viaTerminals<T extends { via: string }>(offers: T[], chosen: string[]): T[] {
  const wanted = new Set(chosen.filter((via) => offers.some((o) => o.via === via)));
  return wanted.size ? offers.filter((o) => wanted.has(o.via)) : offers;
}

/** What an offer asks for the containers of one type. */
interface ContainerPrice {
  type: string;
  qty: number;
  price: number;
  amount: number;
}

/**
 * The freight lines a picked offer makes of `base` (the picked line with the offer's supplier,
 * currency and tariffRef on it): one per container type, charged per container of that type
 * (containerType) at its price, even when the sizes cost the same or there is only one, as its
 * rate is that size's and stays with it when another size is added. Only the first keeps the
 * pairing with a selling line the picked line had. A line for all of the quote's containers needs
 * no count in its description: the quotation says it from the cargo as it is then.
 */
export function containerFreightLines(base: CostLine, description: string, prices: readonly ContainerPrice[], quote: SalesQuoteData): CostLine[] {
  const whole = prices.length === 1 && prices[0]!.qty === quoteContainerCount(quote);
  return prices.map((l, i) => {
    const type = containerType(l.type);
    const sized = withRate({ ...base, description: whole ? description : `${description} - ${l.qty} × ${type}`, basis: "container", containerType: type }, l.price, l.qty);
    if (i > 0) delete sized.pairId;
    return sized;
  });
}

/** The buying lines after a pick, and where they changed, so the rows' React keys can follow. */
export interface TariffPick {
  lines: CostLine[];
  /** Indexes (in the lines before) of the lines an earlier pick on the line made, now gone */
  removed: number[];
  /** Where the offer's lines start in the new lines, and how many there are */
  at: number;
  count: number;
}

/** A new id for the lines of one pick of a tariff. */
const newPickId = (): string => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `pick-${Date.now()}-${Math.random().toString(36).slice(2)}`);

/**
 * The other lines the pick on line `index` made (their indexes): those sharing its pickId. A line priced
 * before picks were told apart has none: its pick's lines are the ones beside it priced from the same
 * tariff row, as a pick puts its lines together. Another pick of the same row - other containers priced
 * on another line - is not among them (group run 10 Dec: picking again took its lines away too).
 */
export function pickLinesOf(lines: readonly CostLine[], index: number, prefix: string): number[] {
  const picked = lines[index];
  if (!picked || !hasTariffRef(picked, prefix)) return [];
  if (picked.pickId) return lines.flatMap((l, i) => (i !== index && l.pickId === picked.pickId ? [i] : []));
  const beside = (l: CostLine | undefined) => !!l && !l.pickId && l.tariffRef === picked.tariffRef;
  const out: number[] = [];
  for (let i = index - 1; i >= 0 && beside(lines[i]); i--) out.unshift(i);
  for (let i = index + 1; i < lines.length && beside(lines[i]); i++) out.push(i);
  return out;
}

/** Every other line priced from the tariff row of line `index`, whichever pick made it. */
function rowLinesOf(lines: readonly CostLine[], index: number, prefix: string): number[] {
  const picked = lines[index];
  if (!picked || !hasTariffRef(picked, prefix)) return [];
  return lines.flatMap((l, i) => (i !== index && l.tariffRef === picked.tariffRef ? [i] : []));
}

export interface TariffPickOptions {
  /** The offer is for all of the quote's cargo (an approved new rate): every line of the old tariff row goes, not one pick's. */
  whole?: boolean;
  /** A line of the earlier pick that stays after all, as it is given back (null: it goes). */
  keep?: (line: CostLine, others: readonly CostLine[]) => CostLine | null;
}

/**
 * The buying lines with an offer's lines (`priced`, made of the picked line and told the lines they
 * replace) put on line `index`: they take that line's place, and the lines an earlier pick on it made
 * (pickLinesOf, of a tariff with `prefix`) go, so picking again replaces them. The offer's lines share a
 * pickId - the earlier pick's, or a new one.
 */
export function withTariffLines(
  lines: CostLine[],
  index: number,
  prefix: string,
  priced: (picked: CostLine, replaced: readonly CostLine[]) => CostLine[],
  options: TariffPickOptions = {},
): TariffPick {
  const picked = lines[index];
  if (!picked) return { lines, removed: [], at: index, count: 0 };
  const earlier = options.whole ? rowLinesOf(lines, index, prefix) : pickLinesOf(lines, index, prefix);
  const others = lines.filter((_, i) => i !== index && !earlier.includes(i));
  const stays = new Map<number, CostLine>();
  for (const i of earlier) {
    const kept = options.keep?.(lines[i]!, others);
    if (kept) stays.set(i, kept);
  }
  const removed = earlier.filter((i) => !stays.has(i));
  const pickId = picked.pickId ?? newPickId();
  const offerLines = priced(picked, [picked, ...removed.map((i) => lines[i]!)]).map((l) => ({ ...l, pickId }));
  const rest = (from: number, to: number) => lines.slice(from, to).flatMap((l, k) => (removed.includes(from + k) ? [] : [stays.get(from + k) ?? l]));
  const before = rest(0, index);
  return { lines: [...before, ...offerLines, ...rest(index + 1, lines.length)], removed, at: before.length, count: offerLines.length };
}

/**
 * A tariff is for import, export or both (Tariffs): it prices a quote only in the quote's Trade
 * Direction, so the tariffs are not asked before the quote has one.
 */
export const TRADE_DIRECTION_FIRST = "Choose the Trade Direction in Shipment details first: each tariff is for import, export or both";

/** The quote's Trade Direction as the tariffs take it; null while the quote has none. */
export function tradeDirectionOf(data: Pick<SalesQuoteData, "direction">): "import" | "export" | null {
  return data.direction === "Import" ? "import" : data.direction === "Export" ? "export" : null;
}

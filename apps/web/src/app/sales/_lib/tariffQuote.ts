import { containerType } from "@/lib/cargo";
import { toChargeCode } from "@/lib/chargeCodes";
import { isContainerQuote, quoteContainerCount, withRate } from "./salesQuote";
import type { CostLine, QuoteContainerLine, SalesQuoteData } from "./types";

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
 * The places of the quote's container lines a tariff is asked for: those with a type and a number.
 * A route's containers are these lines, in this order; `cargoLines` on a route names the ones ticked.
 */
export function pricedCargoLines(data: SalesQuoteData): number[] {
  if (!isContainerQuote(data)) return [];
  return (data.containers ?? []).flatMap((c, i) => (containerType(c.type) && Math.floor(Number(c.qty) || 0) > 0 ? [i] : []));
}

/** An offer's prices as its freight lines take them: the boxes of one type at one price. */
interface PricedBoxes extends Pick<ContainerPrice, "type" | "qty" | "price"> {
  /** The container lines (their ids) the price is for; absent when it is for every box of the type. */
  only?: string[];
}

/** What an offer prices, and the quote's container lines with the ids that name some of them (absent when none is needed). */
export interface OfferBoxes {
  boxes: PricedBoxes[];
  containers?: QuoteContainerLine[];
}

/**
 * The prices of an offer, given for the quote's container lines at `cargoLines` in their order, put
 * together per type and price: two lines of 40' HC at one rate are one price for all of their boxes. A
 * price that is not for every line of its type - the others left out, or at another price - names its
 * own lines, so it is charged for their boxes only (two tariffs for 2 and 1 × 40' HC each counted all 3).
 */
export function offerBoxes(quote: SalesQuoteData, prices: readonly ContainerPrice[], cargoLines: readonly number[]): OfferBoxes {
  const groups: { type: string; price: number; qty: number; lines: number[] }[] = [];
  prices.forEach((p, i) => {
    const type = containerType(p.type);
    const group = groups.find((g) => g.type === type && g.price === p.price) ?? groups[groups.push({ type, price: p.price, qty: 0, lines: [] }) - 1]!;
    group.qty += p.qty;
    if (cargoLines[i] !== undefined) group.lines.push(cargoLines[i]!);
  });
  const all = pricedCargoLines(quote);
  const partly = (g: { type: string; lines: number[] }) => all.some((i) => containerType(quote.containers![i]!.type) === g.type && !g.lines.includes(i));
  const named = new Set(groups.filter(partly).flatMap((g) => g.lines));
  const containers = (quote.containers ?? []).map((c, i) => (named.has(i) && !c.id ? { ...c, id: newPickId() } : c));
  return {
    boxes: groups.map((g) => ({ type: g.type, qty: g.qty, price: g.price, ...(g.lines.length && partly(g) ? { only: g.lines.map((i) => containers[i]!.id!) } : {}) })),
    ...(containers.some((c, i) => c !== quote.containers![i]) ? { containers } : {}),
  };
}

/**
 * The freight lines a picked offer makes of `base` (the picked line with the offer's supplier,
 * currency and tariffRef on it): one per container type and price (offerBoxes), charged per container
 * of that type (containerType) at its price, even when the sizes cost the same or there is only one,
 * as its rate is that size's and stays with it when another size is added; a price for some of the
 * type's container lines is charged for the boxes of those (containerLines). Only the first keeps the
 * pairing with a selling line the picked line had. The description names the size, never how many: that
 * is the line's quantity, and the quotation says it from the cargo as it is then.
 */
export function containerFreightLines(base: CostLine, description: string, boxes: readonly PricedBoxes[], quote: SalesQuoteData): CostLine[] {
  const whole = boxes.length === 1 && boxes[0]!.qty === quoteContainerCount(quote);
  return boxes.map((l, i) => {
    const sized = withRate({ ...base, description: whole ? description : `${description} - ${l.type}`, basis: "container", containerType: l.type }, l.price, l.qty);
    if (l.only) sized.containerLines = l.only;
    else delete sized.containerLines;
    if (i > 0) delete sized.pairId;
    return sized;
  });
}

/**
 * The buying lines priced for some of the quote's boxes only (containerLines) against its cargo, in
 * words: a box charged the same freight by more than one line, and a box no line prices (its container
 * line was added, or its tariff not picked yet). Lines from tariffs picked before a line kept its boxes
 * each count every box of their type, so two of them are told of too. And a line left with no box at all,
 * its container line having been deleted or given another type. Empty when each box is priced once.
 */
export function containerCoverageWarnings(data: SalesQuoteData): string[] {
  const freights = new Map<string, CostLine[]>();
  for (const line of data.buyingLines ?? []) {
    if (line.basis !== "container" || !line.containerType || (Number(line.unitPrice) || 0) === 0) continue;
    const key = `${line.chargeCode || toChargeCode(line.type)}|${containerType(line.containerType)}`;
    freights.set(key, [...(freights.get(key) ?? []), line]);
  }
  const cargo = pricedCargoLines(data).map((i) => data.containers![i]!);
  return [...freights.values()].flatMap((lines) => {
    // Charges typed beside each other for every box (two kinds of one charge) are the user's own; one
    // typed beside a tariff's is counted, as the tariff prices all of its boxes.
    const counted = lines.some((l) => l.containerLines || l.tariffRef) ? lines : [];
    const type = containerType(lines[0]!.containerType);
    const charge = lines[0]!.type;
    const pricedBy = (c: QuoteContainerLine) => counted.filter((l) => !l.containerLines || (!!c.id && l.containerLines.includes(c.id))).length;
    const ofType = cargo.filter((c) => containerType(c.type) === type);
    const boxes = (some: QuoteContainerLine[]) => `${some.reduce((n, c) => n + Math.floor(Number(c.qty)), 0)} × ${type}`;
    const twice = ofType.filter((c) => pricedBy(c) > 1);
    const without = ofType.filter((c) => counted.length > 0 && pricedBy(c) === 0);
    const left = lines.some((l) => (l.containerLines ? !ofType.some((c) => !!c.id && l.containerLines!.includes(c.id)) : !!l.tariffRef && !ofType.length));
    return [
      ...(left ? [`${charge} is priced for ${type} containers the quote no longer has: remove the line, or pick its tariff again`] : []),
      ...(twice.length ? [`${charge} is charged more than once for ${boxes(twice)}: ${Math.max(...twice.map(pricedBy))} lines count the same containers`] : []),
      ...(without.length ? [`${charge} is not priced for ${boxes(without)}: its tariff was picked for the other containers`] : []),
    ];
  });
}

/**
 * The surcharges of an ocean tariff left on the quote without the freight they came with, in words: a
 * line of the pick was removed and the rest stayed. Empty when every pick has its freight.
 */
export function surchargesWithoutFreight(data: SalesQuoteData): string[] {
  const picks = new Map<string, CostLine[]>();
  for (const line of data.buyingLines ?? []) {
    if (!hasTariffRef(line, "ocean:")) continue;
    const key = `${line.tariffRef}|${line.pickId ?? ""}`;
    picks.set(key, [...(picks.get(key) ?? []), line]);
  }
  return [...picks.values()]
    .filter((lines) => !lines.some((l) => isChargeLine(l, "ocean_freight")))
    .map((lines) => `${lines.map((l) => l.description?.trim() || l.type).join(", ")} of the ${lines[0]!.supplier?.trim() || "ocean"} tariff ${lines.length === 1 ? "is" : "are"} on the quote without its ocean freight`);
}

/** The buying lines after a pick, and where they changed, so the rows' React keys can follow. */
export interface TariffPick {
  lines: CostLine[];
  /** Indexes (in the lines before) of the lines an earlier pick on the line made, now gone */
  removed: number[];
  /** Where the offer's lines start in the new lines, and how many there are */
  at: number;
  count: number;
  /** The quote's container lines with the ids the offer's lines name some of them by; absent when they stay. */
  containers?: QuoteContainerLine[];
}

/** A new id for the lines of one pick of a tariff. */
export const newPickId = (): string => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `pick-${Date.now()}-${Math.random().toString(36).slice(2)}`);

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

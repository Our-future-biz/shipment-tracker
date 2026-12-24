import { containerType } from "@/lib/cargo";
import { fmtMoney, roundCents } from "@/lib/money";
import { formatPostcode } from "@/lib/postcode";
import type { CollectionRoute } from "./collectionQuote";
import { oceanPlaceCode, withOceanOffer, type OceanOffer, type OceanRoute } from "./oceanQuote";
import { sellingAfterOffer } from "./pickSelling";
import type { RailRoute } from "./railQuote";
import { withTariffValidity, type TariffPick } from "./tariffQuote";
import { boxesOfPick, inputsKey } from "./tariffRecheck";
import type { CostLine, FclProfit, PricedInputs, SalesQuoteData, TariffUpdate } from "./types";

// A new rate the overnight tariff check found for a lapsed tariff (the server's lib/tariffOvernight).
// It waits for the user to approve it knowingly in Pricing. A rate whose buying lines are gone -
// approved, another tariff picked, the lines removed - no longer waits; a selling line copied from
// one may keep the old tag, and does not hold it. A road rate is settled by pricing the road transport
// again, which also takes it off the quote.

const isRoadLine = (line: CostLine) => !!line.tariffRef?.startsWith("trucking:");

/** Whether a buying line is one a waiting rate is for: priced from its lapsed tariff, by the pick it names (one of two deliveries). */
export const isLineOfUpdate = (line: CostLine, update: Pick<TariffUpdate, "oldRef" | "pickId">): boolean =>
  line.tariffRef === update.oldRef && (!update.pickId || line.pickId === update.pickId);

const sameUpdate = (a: TariffUpdate, b: TariffUpdate) => a.oldRef === b.oldRef && (a.pickId ?? "") === (b.pickId ?? "");

/** Names a waiting rate among the quote's: two picks of one tariff can each wait. */
export const updateKey = (update: TariffUpdate): string => `${update.oldRef}|${update.pickId ?? ""}`;

type Quote = Pick<SalesQuoteData, "tariffUpdates" | "buyingLines" | "sellingLines">;

/** The new rates still waiting for approval. Twin of the server's tariffUpdateGateMessage. */
export function waitingTariffUpdates(data: Quote): TariffUpdate[] {
  const hasRoadLine = [...(data.buyingLines ?? []), ...(data.sellingLines ?? [])].some(isRoadLine);
  return (data.tariffUpdates ?? []).filter((u) => (u.kind === "road" ? hasRoadLine : (data.buyingLines ?? []).some((l) => isLineOfUpdate(l, u))));
}

/** The indexes of the buying lines a waiting rate is for. */
export function linesWaitingForRate(data: Quote): number[] {
  const waiting = waitingTariffUpdates(data);
  const road = waiting.some((u) => u.kind === "road");
  return (data.buyingLines ?? []).flatMap((l, i) => (waiting.some((u) => isLineOfUpdate(l, u)) || (road && isRoadLine(l)) ? [i] : []));
}

/** Why the quote can't be sent while a new rate waits, in the server's words; null when none does. */
export function tariffUpdateBlock(data: Quote): string | null {
  const waiting = waitingTariffUpdates(data).length;
  if (!waiting) return null;
  return `${waiting === 1 ? "A tariff has" : `${waiting} tariffs have`} a new rate — approve it in Pricing, or pick another tariff, before the quote goes out`;
}

/** The rates still waiting once `update` is approved: it leaves the quote in the same change as its lines. */
export function withoutTariffUpdate(data: Quote, update: TariffUpdate): TariffUpdate[] | undefined {
  const left = (data.tariffUpdates ?? []).filter((u) => !sameUpdate(u, update));
  return left.length ? left : undefined;
}

const amounts = (totals: TariffUpdate["now"]) => totals.map((t) => fmtMoney(t.amount, t.currency)).join(" + ");

function totalsOf(lines: readonly CostLine[]): TariffUpdate["now"] {
  const sums = new Map<string, number>();
  for (const l of lines) sums.set(l.currency, (sums.get(l.currency) ?? 0) + (Number(l.amount) || 0));
  return [...sums].map(([currency, amount]) => ({ currency, amount: roundCents(amount) })).sort((a, b) => a.currency.localeCompare(b.currency));
}

// The terminals of the two rates, when they differ; one of them can be direct, or not known.
function viaChange({ viaWas, viaNow }: TariffUpdate): string {
  if ((viaWas ?? "") === (viaNow ?? "")) return "";
  return viaNow ? ` The new rate runs via ${viaNow}${viaWas ? `, the old one via ${viaWas}` : ""}.` : ` The old rate ran via ${viaWas}, the new one names no terminal.`;
}

/**
 * "Was USD 1,200.00, now USD 1,350.00." - on a road quote, for selling and buying. What it was is
 * summed from the lines the quote has now (`buying`), as some can have been removed or changed since
 * the check. A price agreed by hand is said to be one, and another terminal is named.
 */
export function tariffUpdateChange(update: TariffUpdate, buying: readonly CostLine[] = []): string {
  if (update.kind === "road") {
    const road = update.buyWas && update.buyNow ? ` Buying was ${amounts(update.buyWas)}, now ${amounts(update.buyNow)}.` : "";
    return `Selling was ${amounts(update.was)}, now ${amounts(update.now)}.${road}`;
  }
  const lines = buying.filter((l) => isLineOfUpdate(l, update));
  const was = lines.length ? totalsOf(lines) : update.was;
  const before = amounts(was);
  const now = amounts(update.now);
  const change = update.byHand
    ? `The quote has ${before}, agreed by hand; the tariff's new rate is ${now}.`
    : before === now
      ? `The same ${now} in all, split differently between its lines.`
      : `Was ${before}, now ${now}.`;
  const others = before === amounts(update.was) ? "" : " Its lines were changed since the overnight check: the new rate puts back all the tariff charges.";
  return `${change}${viaChange(update)}${others}`;
}

/**
 * What approving a rate does to the selling price, in words. A road rate sets the selling too; a
 * quote in the FCL layout sells each charge at its buying plus its own profit, so its selling follows
 * the new buying; any other quote keeps its selling lines as they are.
 */
export const tariffUpdateSelling = (update: TariffUpdate, fclLayout: boolean) =>
  update.kind === "road"
    ? "Approving changes the selling price too."
    : fclLayout
      ? "The selling price has not changed yet: approving moves it with the new buying, each charge keeping its profit."
      : "The selling price has not changed.";

/** Whether an offer is the new rate that waits. */
export const isOfferOfUpdate = (offer: { versionId: string; rateId?: string }, update: TariffUpdate) =>
  offer.versionId === update.newVersionId && (update.newRateId === null || offer.rateId === update.newRateId);

/** The road input to price an approved rate with: a pickup date already past would price the old day's rate. */
export function roadForToday<T extends { pickupDate?: string | null }>(road: T, today: string): T {
  return road.pickupDate && road.pickupDate < today ? { ...road, pickupDate: null } : road;
}

/**
 * The buying line a new rate is approved on: the first of its freight lines (the line its tariff is
 * picked on), else the first line it is for; -1 when none is left.
 */
export function approvalLineOf(lines: readonly CostLine[], update: TariffUpdate, isFreight: (line: CostLine) => boolean): number {
  const freight = lines.findIndex((l) => isLineOfUpdate(l, update) && isFreight(l));
  return freight >= 0 ? freight : lines.findIndex((l) => isLineOfUpdate(l, update));
}

/**
 * The route an approved rate is asked for: only the containers its old lines are priced for (tariffRecheck
 * boxesOfPick, as the overnight check chose them). The others keep their own tariff, which would
 * otherwise be charged beside it.
 */
export function routeOfUpdate<T extends { containers: unknown[]; cargoLines?: number[] }>(route: T, quote: SalesQuoteData, update: TariffUpdate): T {
  if (!route.cargoLines) return route;
  const own = boxesOfPick((quote.buyingLines ?? []).filter((l) => isLineOfUpdate(l, update)), quote);
  const kept = route.cargoLines.map((at) => own.includes(quote.containers![at]!));
  if (kept.every(Boolean)) return route;
  return { ...route, containers: route.containers.filter((_, i) => kept[i]), cargoLines: route.cargoLines.filter((_, i) => kept[i]) };
}

/**
 * The route an approved rate is asked for, to the place the old rate was picked for (`inputs`, of the
 * line it goes on) where the user corrected it as it was picked: the overnight check asked for that one.
 * The cargo is the quote's now.
 */
export function railRouteFor(route: RailRoute, inputs: PricedInputs | undefined): RailRoute {
  if (!inputs) return route;
  const country = inputs.country || route.country;
  return {
    ...route,
    port: (inputs.port as RailRoute["port"]) || route.port,
    ...(inputs.place ? { place: /^\d{5}$/.test(inputs.place) ? formatPostcode(inputs.place, country) : inputs.place, country } : {}),
  };
}

export const collectionRouteFor = (route: CollectionRoute, inputs: PricedInputs | undefined): CollectionRoute =>
  inputs?.postcode ? { ...route, customerPostcode: formatPostcode(inputs.postcode, inputs.country || "CZ"), customerCountry: inputs.country ?? "" } : route;

/** As railRouteFor; the ports are kept by code, and `names` (the offer's, once it is here) says how the line reads them. */
export function oceanRouteFor(route: OceanRoute, inputs: PricedInputs | undefined, names: { polName?: string; podName?: string } = {}): OceanRoute {
  const port = (place: string, code: string | undefined, name: string | undefined) => (code && oceanPlaceCode(place) !== code ? `${name || code} (${code})` : place);
  return { ...route, pol: port(route.pol, inputs?.pol, names.polName), pod: port(route.pod, inputs?.pod, names.podName) };
}

/**
 * The lines of a waiting rate kept at the price agreed by hand (`offer`: the new rate as of today): they
 * are of the tariff in force now, so the rate no longer waits, and their price stays marked as changed by hand.
 */
export function withPriceKept(lines: readonly CostLine[], update: TariffUpdate, offer: { versionId: string; rateId?: string; validTo?: string | null }, today: string): CostLine[] {
  const tariffRef = [update.kind, offer.versionId, ...(offer.rateId ? [offer.rateId] : [])].join(":");
  return lines.map((l) => (isLineOfUpdate(l, update) ? { ...withTariffValidity(l, offer.validTo), tariffRef, pricedOn: today, priceByHand: true } : l));
}

// The charge a line is, and the containers it is for.
const chargeKey = (line: CostLine) => `${line.chargeCode || line.type}|${containerType(line.containerType)}`;

// The profit that makes what those of the lines do together - per container on freight, a sum on a
// surcharge; null when they can't be added up.
function profitTogether(lines: readonly CostLine[]): FclProfit | null {
  const freight = lines[0]!.basis === "container";
  const times = (l: CostLine) => (freight ? Number(l.qty) || 0 : 1);
  const shared = freight ? lines.reduce((sum, l) => sum + times(l), 0) : 1;
  if (shared <= 0 || lines.some((l) => l.chargeProfit?.mode !== "sum")) return null;
  return { mode: "sum", value: roundCents(lines.reduce((sum, l) => sum + l.chargeProfit!.value * times(l), 0) / shared) };
}

// Whether two lines are the same charge for the same container type; a surcharge also by its name, as several share a code.
const sameCharge = (a: CostLine, b: CostLine) => chargeKey(a) === chargeKey(b) && a.basis === b.basis && (a.basis === "container" || (a.description ?? "") === (b.description ?? ""));

/**
 * The lines an approved rate makes, each with what the user set on the charge it replaces: the old
 * line of the same charge and container type (of the same description first) gives its profit, its
 * "All in" tick and its pairing with a selling line. A charge the old rate did not have starts with
 * none of them, and gives up a pairing another line kept.
 */
export function keepChargeSettings(old: readonly CostLine[], priced: readonly CostLine[]): CostLine[] {
  const unused = [...old];
  const take = (line: CostLine) => {
    let i = unused.findIndex((o) => chargeKey(o) === chargeKey(line) && (o.description ?? "") === (line.description ?? ""));
    if (i < 0) i = unused.findIndex((o) => chargeKey(o) === chargeKey(line));
    return i < 0 ? undefined : unused.splice(i, 1)[0];
  };
  const taken = priced.map((line) => ({ line, from: take(line) }));
  // Two picks of one rate come back as one line: its profit is theirs together, not the first one's alone.
  const matched = taken.map(({ line, from }) => {
    const more = from ? unused.filter((o) => sameCharge(o, line)) : [];
    const alone = taken.filter((t) => sameCharge(t.line, line)).length === 1;
    const chargeProfit = from && more.length && alone ? profitTogether([from, ...more]) : null;
    return { line, from: chargeProfit ? { ...from!, chargeProfit } : from };
  });
  const kept = new Set(matched.flatMap(({ from }) => (from?.pairId ? [from.pairId] : [])));
  return matched.map(({ line, from }) => {
    const next: CostLine = { ...line };
    delete next.chargeProfit;
    delete next.inAllIn;
    if (from) {
      if (from.chargeProfit) next.chargeProfit = from.chargeProfit;
      if (from.inAllIn !== undefined) next.inAllIn = from.inAllIn;
      if (from.pairId) next.pairId = from.pairId;
      else delete next.pairId;
    } else if (next.pairId && kept.has(next.pairId)) {
      delete next.pairId;
    }
    return next;
  });
}

/**
 * The lines an approved rate makes, still held where the user said the rate holds for other details
 * (pricedHeld): approving asks the new rate for what the old one was asked for, and the answer stays.
 * Not when the new one was asked for something else, as the cargo changed since.
 */
export function keepHeld(old: readonly CostLine[], priced: readonly CostLine[]): CostLine[] {
  return priced.map((l) => {
    const held = l.pricedInputs && old.find((o) => o.pricedHeld && o.pricedInputs && inputsKey(o.pricedInputs) === inputsKey(l.pricedInputs!));
    return held ? { ...l, pricedHeld: held.pricedHeld } : l;
  });
}

/** A pick of an approved rate, its lines keeping what the user set on the charges (keepChargeSettings) and said of them (keepHeld). */
export function withApprovedRate(pick: TariffPick, old: readonly CostLine[]): TariffPick {
  const offered = pick.lines.slice(pick.at, pick.at + pick.count);
  return { ...pick, lines: [...pick.lines.slice(0, pick.at), ...keepHeld(old, keepChargeSettings(old, offered)), ...pick.lines.slice(pick.at + pick.count)] };
}

/**
 * What approving a lapsed ocean tariff's new rate puts on the quote: the offer's lines in the place of
 * the old rate's from buying line `at` (withApprovedRate, `old` its lines; `whole`: every line of the old
 * tariff row, not one pick's among others), and the selling lines as a pick of the tariff leaves them (sellingAfterOffer) - the new freight is described without the
 * shipping line, so its selling line drops the name too and the customer's document no longer shows
 * it (mock council S2-4, system-21 review). `sellingLines` null when no selling line changes.
 */
export function approvedOceanRate(
  quote: SalesQuoteData,
  at: number,
  offer: OceanOffer,
  route: OceanRoute,
  old: readonly CostLine[],
  whole = true,
): { pick: TariffPick; sellingLines: CostLine[] | null } {
  const buying = quote.buyingLines ?? [];
  const pick = withApprovedRate(withOceanOffer(buying, at, offer, route, quote, { whole }), old);
  return { pick, sellingLines: sellingAfterOffer(quote.sellingLines ?? [], buying, at, pick) };
}

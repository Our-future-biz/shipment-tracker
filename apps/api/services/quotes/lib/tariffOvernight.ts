// The overnight check of the tariffs behind the buying lines of quotes not yet sent. A line whose
// tariff is still valid stays. One whose tariff has lapsed is moved to the rate now in force of the
// same tariff: quietly when every line of it costs the same, and only after the user's approval when
// one does not (tariffUpdates, the Approve button in Pricing). With no such rate the lines go, with
// the selling lines made from them. A quote whose route can't be asked for today's rates keeps its
// lines, and the user is told once (tariffUnchecked). Either way Pricing shows what is left without a
// valid price (tariffMissing), and a quote Ready to Send goes back to Draft. A price agreed by hand is
// never changed quietly nor removed.
//
// A road quote is priced by the trucking tariffs on both sides. It is held for approval only once
// the tariff versions it was priced on have lapsed. While they still hold, a rating that comes out
// otherwise today (a new fuel index, another haulier, a discount) only refreshes its buying, quietly,
// and the user is told once; its selling stays the quote's, as a change of buying leaves it in either
// layout of Pricing (the FCL layout leaves the trucking lines out of its charges).

import { isWonRevision } from "../utils/quoteDocument.utils";
import { replaceTruckingLines, type PricedCostLine } from "./roadPricing";
import { cargoLinesOf, containerType, legOf, linesOf, offersRequestOf, pricedInputsOf, tariffKindOf, type Line, type TariffKind } from "./tariffRoute";

export const TARIFF_CHECK_AUTHOR_ID = "00000000-0000-0000-0000-000000000000";
export const TARIFF_CHECK_AUTHOR_NAME = "Tariff check";

/** The statuses of a quote not yet sent, whose prices the check may still move. */
export const TARIFF_CHECK_STATUSES: readonly string[] = ["draft", "ready_to_send", "revised"];

/**
 * Whether the check may move a quote's prices: one not sent yet, or the revision of a Won quote,
 * which stays Won with its prices open (web QuoteWorkflow's wonRevision). A Won quote that is no
 * such revision is decided, and never touched.
 */
export const isTariffCheckable = (status: string, data: unknown): boolean => TARIFF_CHECK_STATUSES.includes(status) || isWonRevision(status, data);

export const ROAD_REF_PREFIX = "trucking:";
export interface Money {
  currency: string;
  amount: number;
}

/** A new rate waiting for the user's approval. Twin of TariffUpdate in the web's Sales types. */
export interface TariffUpdate {
  oldRef: string;
  kind: TariffKind | "road";
  newVersionId: string;
  newRateId: string | null;
  supplierName: string;
  /** On a road quote the selling price, which its tariff also sets */
  was: Money[];
  now: Money[];
  /** On a road quote with a haulier: its buying price */
  buyWas?: Money[];
  buyNow?: Money[];
  /** The pick (a line's pickId) the rate is for, when it is not for every line of the old rate */
  pickId?: string;
  /** The terminals of the old and the new rate, when they differ; absent for a direct one */
  viaWas?: string;
  viaNow?: string;
  /** A price of the old rate was agreed by hand: `was` is that price */
  byHand?: boolean;
}

/** Transport the check left without a valid price, shown in Pricing. Twin of TariffMissing in the web's Sales types. */
export interface TariffMissing {
  ref: string;
  /** The pick (a line's pickId) it is about, when its lines have one: two deliveries from one tariff each have a notice */
  pickId?: string;
  kind: TariffKind | "road";
  name: string;
  /** Its lines were taken off the quote, or kept without a price for today */
  why: "removed" | "unchecked";
  reason: string;
}

/**
 * The buying lines the check takes together: those of a tariff, or only one pick of it (pickId) when
 * its picks are for different places.
 */
export interface LinePick {
  ref: string;
  pickId?: string;
}

/** The tariff side of a road pricing (data.roadPricing): only what a quiet move to a new version changes. */
export interface RoadSide {
  tariffVersionId: string;
  versionNo: number;
  currency: string;
  total: number;
}

/** The buying side of a road pricing as data.roadPricing.buy records it: also its haulier. */
export interface RoadBuySide extends RoadSide {
  haulierCustomerId?: string;
  haulierName?: string;
}

/**
 * A road quote rated today as the Sales editor would rate it (lib/roadPricing roadPricingOf):
 * each side as the pricing records it, and the buying lines today's buy price makes.
 */
export interface RoadRated {
  sell: RoadSide;
  buy: RoadBuySide | null;
  buyLines: PricedCostLine[];
}

/** One line an offer makes on a quote: a rate per container of its type, or (null) any other line. */
export interface OfferLine {
  containerType: string | null;
  currency: string;
  amount: number;
}

export interface OfferSummary {
  versionId: string;
  rateId: string | null;
  tariffId: string;
  supplierName: string;
  via: string;
  /** The tariff's last valid day; null when open. The quote's lines moved to it keep it (tariffValidTo) */
  validTo?: string | null;
  totals: Money[];
  /** The buying lines the web makes of the offer, in its order (tariffs lib/quoteOfferSummary) */
  lines: OfferLine[];
}

/**
 * What the tariffs answer for a route: their offers, and the tariffs that can't price it for a reason
 * other than having no rate (our hub is not set, the consignment is over the heaviest band). `refused`
 * is why the whole route was refused when no tariff is named in `refusals`; with refusals it is only the
 * first of them (tariffs _quoteTariffs.controller).
 */
export interface OffersAsked {
  offers: OfferSummary[];
  refused: string | null;
  refusals?: { tariffId: string; reason: string }[];
}

export type TariffAction =
  // `validTo`: the tariff's last valid day as it is now, which its lines keep - its end date can be
  // moved after the line was priced (null: it has none; absent: not known).
  | (LinePick & { do: "keep"; validTo?: string | null })
  // `validTo`: the new rate's last valid day, which its lines keep (null: it has none; absent: not known).
  | (LinePick & { do: "swap"; newRef: string; validTo?: string | null })
  | (LinePick & { do: "update"; update: TariffUpdate })
  | (LinePick & { do: "remove" })
  // `stillValid`: the tariff has not lapsed, but no longer serves the port or direction.
  | (LinePick & { do: "unchecked"; reason: string; stillValid?: boolean })
  | { ref: string; do: "roadRemove" }
  | { ref: string; do: "roadSwap"; sell: RoadSide; buy: RoadSide | null }
  // The quote's tariffs still hold, its rating today does not: the buying (null when it is the
  // same) is refreshed with `buyLines`, and today's selling is only told.
  | { ref: string; do: "roadRefresh"; buy: RoadBuySide | null; buyLines: PricedCostLine[]; sell: RoadSide };

type Doc = Record<string, unknown>;

const isObject = (v: unknown): v is Doc => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => Number(v) || 0;
const cents = (n: number) => Math.round(n * 100) / 100;

/** Every tariff behind the quote's buying lines, once. */
export function tariffRefsOf(data: Doc): string[] {
  return [...new Set(linesOf(data, "buyingLines").map((l) => text(l.tariffRef)).filter((ref) => tariffKindOf(ref) !== null))];
}

const inPick = (pick: LinePick) => (l: Line) => text(l.tariffRef) === pick.ref && (pick.pickId === undefined || text(l.pickId) === pick.pickId);
const linesOfPick = (data: Doc, pick: LinePick) => linesOf(data, "buyingLines").filter(inPick(pick));

/**
 * The quote with each of several collections lines of one tariff given a pickId of its own: each is a
 * delivery or collection by itself, and has to be told apart from the others. As it is when none needs one.
 */
export function withPickIds(data: Doc, newId: () => string): Doc {
  const lines = linesOf(data, "buyingLines");
  const seen = new Set<string>();
  let changed = false;
  const buyingLines = lines.map((l) => {
    const ref = text(l.tariffRef);
    if (tariffKindOf(ref) !== "collection" || lines.filter((o) => text(o.tariffRef) === ref).length < 2) return l;
    const id = text(l.pickId);
    if (id && !seen.has(id)) {
      seen.add(id);
      return l;
    }
    changed = true;
    return { ...l, pickId: newId() };
  });
  return changed ? { ...data, buyingLines } : data;
}

// The place a line's tariff was asked for.
const pricedPlace = (l: Line) => {
  const own = pricedInputsOf(l);
  return own && [own.port, own.pol, own.pod, own.place, own.country].join("|");
};

/**
 * How the lines of a tariff are checked: each collections line by itself (withPickIds), a rail or an ocean
 * rate as a whole - it is for one route, and what one pick of it was priced without (a B/L fee) another
 * has - unless its picks were priced for different places.
 */
export function picksOf(data: Doc, ref: string): LinePick[] {
  const lines = linesOf(data, "buyingLines").filter((l) => text(l.tariffRef) === ref);
  const places = new Set(lines.map(pricedPlace).filter((place) => place !== null));
  const apart = tariffKindOf(ref) === "collection" ? lines.length > 1 : places.size > 1;
  if (!apart || lines.some((l) => !text(l.pickId))) return [{ ref }];
  return [...new Set(lines.map((l) => text(l.pickId)))].map((pickId) => ({ ref, pickId }));
}

/** What to ask the tariffs for the lines of a pick today; or why they can't be asked, in words. */
export function requestOfPick(data: Doc, pick: LinePick, date: string): { request: Doc } | { reason: string } {
  const kind = tariffKindOf(pick.ref)!;
  const lines = linesOfPick(data, pick);
  const own = lines.map(pricedInputsOf).find((inputs) => inputs !== null) ?? null;
  const leg = legOf(lines[0], data);
  // Of two deliveries at most one goes to the quote's address: which, a line from before its place was kept can't
  // say. Whatever tariff or version the other is from: priced again, it has moved to another one.
  if (kind === "collection" && !own && linesOf(data, "buyingLines").filter((l) => tariffKindOf(text(l.tariffRef)) === "collection" && legOf(l, data) === leg).length > 1) {
    return { reason: `the quote has more than one ${leg} price, and which place this one is for is not known` };
  }
  const request = offersRequestOf(kind, data, date, { only: kind === "collection" ? null : cargoLinesOf(data, lines), leg, own });
  return request ? { request } : { reason: unaskableReason(kind) };
}

// ─── What becomes of a lapsed tariff ───

function totalsOf(lines: Line[]): Money[] {
  const byCurrency = new Map<string, number>();
  for (const line of lines) {
    const currency = text(line.currency);
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + num(line.amount));
  }
  return [...byCurrency].map(([currency, amount]) => ({ currency, amount: cents(amount) })).sort((a, b) => a.currency.localeCompare(b.currency));
}

const sorted = (totals: Money[]) => totals.map((t) => ({ currency: t.currency, amount: cents(t.amount) })).sort((a, b) => a.currency.localeCompare(b.currency));
// Money compared in whole cents, currency by currency.
const inCents = (totals: Money[]) => sorted(totals).map((t) => `${t.currency} ${Math.round(t.amount * 100)}`);
const sameMoney = (a: Money[], b: Money[]) => {
  const [x, y] = [inCents(a), inCents(b)];
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

// Whole cents per key, added up.
function centsBy(rows: { key: string; amount: number }[]): Map<string, number> {
  const sums = new Map<string, number>();
  for (const r of rows) sums.set(r.key, (sums.get(r.key) ?? 0) + Math.round(r.amount * 100));
  return sums;
}

const sameSums = (a: Map<string, number>, b: Map<string, number>) => a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);

// A rate per container whose containers were all taken off the quote: it charges nothing, and no offer has it.
const withoutBoxes = (l: Line) => l.basis === "container" && !num(l.qty) && !num(l.amount);

/**
 * Whether the quote's lines of a tariff are what the offer prices, line by line: the rates per
 * container by their container type (all types as one when a line was priced for all the quote's
 * containers), the other lines in the order the offer gives them. Totals that agree are not enough:
 * a dearer 20' and a cheaper 40' can add up to the same.
 */
export function sameLines(all: Line[], offered: readonly OfferLine[]): boolean {
  const lines = all.filter((l) => !withoutBoxes(l));
  const boxes = lines.filter((l) => l.basis === "container");
  const allTypes = boxes.some((l) => !containerType(l.containerType));
  const boxKey = (type: unknown, currency: string) => `${allTypes ? "*" : containerType(type)}|${currency}`;
  const ours = centsBy(boxes.map((l) => ({ key: boxKey(l.containerType, text(l.currency)), amount: num(l.amount) })));
  const theirs = centsBy(offered.filter((o) => o.containerType !== null).map((o) => ({ key: boxKey(o.containerType, o.currency), amount: o.amount })));
  if (!sameSums(ours, theirs)) return false;
  const rest = lines.filter((l) => l.basis !== "container");
  // A rate picked twice, for different containers, has a surcharge in two lines where the offer has one.
  const together = centsBy(rest.map((l) => ({ key: `${text(l.currency)}|${text(l.chargeCode) || text(l.type)}|${text(l.description)}`, amount: num(l.amount) })));
  const others = offered.filter((o) => o.containerType === null).map((o) => `${o.currency} ${Math.round(o.amount * 100)}`);
  const asOffered = (charges: string[]) => charges.length === others.length && charges.every((c, i) => c === others[i]);
  return asOffered(rest.map((l) => `${text(l.currency)} ${Math.round(num(l.amount) * 100)}`)) || asOffered([...together].map(([key, sum]) => `${key.split("|")[0]} ${sum}`));
}

// The terminal in the description a pick gave its line: "Rail Hamburg → Brno via Cetr - 2 × 40' HC".
const VIA = / via (.+?)(?: - \d+ × .+| - \d\d' .+)?(?: \([^)]*\))?$/;

// Whether a new rate runs via another terminal than the old one, and both, as the update keeps them; a
// description typed by hand says nothing of the old one.
function viaChange(lines: Line[], offer: OfferSummary): Pick<TariffUpdate, "viaWas" | "viaNow"> {
  const description = text((lines.find((l) => l.basis === "container") ?? lines[0])?.description);
  if (!description.includes("→") || (offer.via && description.includes(offer.via))) return {};
  const viaWas = VIA.exec(description)?.[1] ?? "";
  if (viaWas === offer.via) return {};
  return { ...(viaWas ? { viaWas } : {}), ...(offer.via ? { viaNow: offer.via } : {}) };
}

/**
 * The action for a tariff that is no longer valid: the current rate of the same tariff, removal when
 * there is none, or - when the route could not be asked at all (`asked` null) or the tariffs refused
 * it - nothing but telling the user (`reason`). A price agreed by hand is changed only with the
 * user's approval, and stays when there is no new rate.
 */
export function actionForLapsed(pick: LinePick, data: Doc, tariffId: string | null, asked: OffersAsked | null, reason = ""): TariffAction {
  const kind = tariffKindOf(pick.ref)!;
  const lines = linesOfPick(data, pick);
  const freight = lines.filter((l) => l.basis === "container");
  // Every container it was priced for is gone from the quote: there is nothing to price again.
  if (tariffId && freight.length && freight.every(withoutBoxes)) return { ...pick, do: "keep" };
  // `refused` is the whole route's refusal only when no tariff is named: with refusals it is just the
  // first of them, and another tariff's reason says nothing of this one.
  const refusal = asked?.refusals?.length ? (asked.refusals.find((r) => r.tariffId === tariffId)?.reason ?? null) : (asked?.refused ?? null);
  if (tariffId && (!asked || refusal !== null)) return { ...pick, do: "unchecked", reason: refusal || reason };
  const byHand = lines.some((l) => l.priceByHand === true);
  const same = tariffId && asked ? asked.offers.filter((o) => o.tariffId === tariffId) : [];
  const description = lines.map((l) => text(l.description)).join(" ");
  const offer = same.find((o) => o.via && description.includes(o.via)) ?? same[0];
  if (!offer) return byHand ? { ...pick, do: "unchecked", reason: "the tariff has no rate for it today, and its price was agreed by hand" } : { ...pick, do: "remove" };
  const newRef = offer.rateId ? `${kind}:${offer.versionId}:${offer.rateId}` : `${kind}:${offer.versionId}`;
  const was = totalsOf(lines.filter((l) => !withoutBoxes(l)));
  const via = viaChange(lines, offer);
  if (!Object.keys(via).length && sameMoney(was, offer.totals) && sameLines(lines, offer.lines)) {
    return { ...pick, do: "swap", newRef, ...(offer.validTo !== undefined ? { validTo: offer.validTo } : {}) };
  }
  return {
    ...pick,
    do: "update",
    update: {
      oldRef: pick.ref,
      kind,
      newVersionId: offer.versionId,
      newRateId: offer.rateId,
      supplierName: offer.supplierName,
      was,
      now: sorted(offer.totals),
      ...(pick.pickId ? { pickId: pick.pickId } : {}),
      ...via,
      ...(byHand ? { byHand: true } : {}),
    },
  };
}

/**
 * Whether the lines of a pick were priced for the time a tariff that only starts on `start` is for
 * (pricedOn, the day the web asked their price for): "later" when each was; "unknown" for lines from
 * before that day was kept. "sooner" is a tariff whose start was moved after they were priced: it no
 * longer has a price for the day they are for.
 */
export function pricedForStart(data: Doc, pick: LinePick, start: string): "later" | "sooner" | "unknown" {
  const days = linesOfPick(data, pick).map((l) => text(l.pricedOn)).filter(Boolean);
  if (!days.length) return "unknown";
  return days.every((day) => day >= start) ? "later" : "sooner";
}

/** What a tariff is for now, where it has it (rail: ports and directions, ocean: directions, collections: freight modes). */
export interface TariffServes {
  ports?: string[];
  directions?: string[];
  freightModes?: string[];
}

const FREIGHT_NAMES: Record<string, string> = { sea_lcl: "Sea LCL", air: "Air" };

/** Why a tariff still valid no longer serves the lines priced from it - a port, a direction or a freight mode was taken off it; null when it does. */
export function notServedReason(data: Doc, pick: LinePick, serves: TariffServes): string | null {
  const lines = linesOfPick(data, pick);
  const direction = text(lines.find((l) => text(l.pricedDirection))?.pricedDirection);
  if (direction && serves.directions?.length && !serves.directions.includes(direction)) return `it is no longer for ${direction}`;
  const port = lines.map((l) => text(pricedInputsOf(l)?.port)).find(Boolean);
  if (port && serves.ports?.length && !serves.ports.includes(port)) return `it no longer serves the port ${port}`;
  const mode = lines.map((l) => text(pricedInputsOf(l)?.mode)).find(Boolean);
  if (mode && serves.freightModes?.length && !serves.freightModes.includes(mode)) return `it is no longer for ${FREIGHT_NAMES[mode] ?? mode}`;
  return null;
}

/** Why a quote's route can't be asked for today's rates of a kind of tariff, in words. */
export function unaskableReason(kind: TariffKind): string {
  if (kind === "ocean") return "the quote needs its Trade Direction, ports of loading and discharge with their UN/LOCODE, and its containers";
  if (kind === "rail") return "the quote needs its Trade Direction, the port, the inland place and its containers";
  return "the quote needs to be Sea LCL or Air, with the pickup or delivery postcode and the weight or volume";
}

// "3,640 EUR", "1,234.50 EUR": as the quote shows it (web lib/money fmtMoney).
const money = (totals: Money[]) =>
  totals
    .map((t) => {
      const amount = cents(t.amount);
      return `${amount.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(amount) ? 0 : 2, maximumFractionDigits: 2 })} ${t.currency}`;
    })
    .join(" + ");

// ─── Road: both sides of the price come from the trucking tariffs ───

interface StoredRoadPricing {
  serviceLevel: string;
  sell: RoadSide & { tariffName?: string };
  buy: RoadBuySide | null;
  /** Today's selling the user was last told of, while the quote keeps another (roadRefresh) */
  sellNoted?: Money[];
}

/** The road pricing of a quote that still has lines priced from it; null otherwise. */
export function roadPricingOf(data: Doc): StoredRoadPricing | null {
  const pricing = data.roadPricing;
  if (!isObject(pricing) || !isObject(pricing.sell) || !isObject(data.road)) return null;
  const priced = [...linesOf(data, "buyingLines"), ...linesOf(data, "sellingLines")].some((l) => text(l.tariffRef).startsWith(ROAD_REF_PREFIX));
  return priced ? (pricing as unknown as StoredRoadPricing) : null;
}

/** The day to rate a road quote on: its pickup date, or today once that has passed or when it has none. */
export const roadRatingDay = (pickupDate: unknown, today: string) => (typeof pickupDate === "string" && pickupDate > today ? pickupDate : today);

const sideMoney = (side: Pick<RoadSide, "currency" | "total">): Money[] => [{ currency: side.currency, amount: cents(side.total) }];
const sameSide = (a: RoadSide | null, b: RoadSide | null) => (!a || !b ? !a && !b : sameMoney(sideMoney(a), sideMoney(b)));

// Whether today's buying is another than the quote's: its money or its haulier. Another version at
// the same money is only a new tag on the lines (roadSwap).
const buyMoved = (stored: RoadBuySide | null, today: RoadBuySide | null) =>
  !!stored && !!today && (!sameSide(stored, today) || (stored.haulierCustomerId ?? "") !== (today.haulierCustomerId ?? ""));

/**
 * What becomes of a road quote's pricing. `rated` is what the tariffs give today, null when they
 * can't price it; `versionsValid` whether the versions it was priced from are still binding. Only a
 * lapsed version holds the quote for approval of a new rate (or, with no rate, takes its road lines
 * away); while its versions hold, a rate that came out otherwise today refreshes the buying alone.
 * A quote that can't be rated for any other reason than a lapsed tariff is left alone.
 */
export function roadActionFor(pricing: StoredRoadPricing, rated: RoadRated | null, versionsValid: boolean): TariffAction {
  const ref = "road";
  if (!rated) return versionsValid ? { ref, do: "keep" } : { ref, do: "roadRemove" };
  const buy = pricing.buy ? rated.buy : null;
  const sameVersions = rated.sell.tariffVersionId === pricing.sell.tariffVersionId && buy?.tariffVersionId === pricing.buy?.tariffVersionId;
  const sameRates = sameSide(rated.sell, pricing.sell) && sameSide(buy, pricing.buy);
  if (versionsValid) {
    const moved = buyMoved(pricing.buy, buy);
    // A selling told of before, the quote's again today: what was told is forgotten (roadRefresh).
    const told = Array.isArray(pricing.sellNoted) && pricing.sellNoted.length > 0;
    if (sameRates && !moved && !(sameVersions && told)) return sameVersions ? { ref, do: "keep" } : { ref, do: "roadSwap", sell: rated.sell, buy };
    return { ref, do: "roadRefresh", buy: moved ? buy : null, buyLines: moved ? rated.buyLines : [], sell: rated.sell };
  }
  if (sameRates) return sameVersions ? { ref, do: "keep" } : { ref, do: "roadSwap", sell: rated.sell, buy };
  return {
    ref,
    do: "update",
    update: {
      oldRef: `${ROAD_REF_PREFIX}${pricing.sell.tariffVersionId}:${pricing.serviceLevel}`,
      kind: "road",
      newVersionId: rated.sell.tariffVersionId,
      newRateId: null,
      supplierName: pricing.sell.tariffName || "road",
      was: sideMoney(pricing.sell),
      now: sideMoney(rated.sell),
      ...(pricing.buy && buy ? { buyWas: sideMoney(pricing.buy), buyNow: sideMoney(buy) } : {}),
    },
  };
}

function roadChange(update: TariffUpdate): string {
  const buying = update.buyWas && update.buyNow ? `. Buying was ${money(update.buyWas)}, now ${money(update.buyNow)}` : "";
  return `Selling was ${money(update.was)}, now ${money(update.now)}${buying}`;
}

function roadUpdateMessage(update: TariffUpdate): string {
  return `The road tariff "${update.supplierName}" has a new rate. ${roadChange(update)}. Approve it in Pricing: the quote can't be sent until then. Approving changes the selling price too.`;
}

// Two waiting rates the same, field by field: the stored one comes back from jsonb with its keys in
// an order of its own, so their JSON text can differ when nothing does.
function sameUpdate(a: TariffUpdate, b: TariffUpdate | undefined): boolean {
  if (!b) return false;
  return (
    a.oldRef === b.oldRef &&
    a.kind === b.kind &&
    a.newVersionId === b.newVersionId &&
    a.newRateId === b.newRateId &&
    a.supplierName === b.supplierName &&
    a.pickId === b.pickId &&
    a.viaWas === b.viaWas &&
    a.viaNow === b.viaNow &&
    !!a.byHand === !!b.byHand &&
    sameMoney(a.was, b.was ?? []) &&
    sameMoney(a.now, b.now ?? []) &&
    sameMoney(a.buyWas ?? [], b.buyWas ?? []) &&
    sameMoney(a.buyNow ?? [], b.buyNow ?? [])
  );
}

// What approving a new rate does to the selling price. A Sea FCL quote sells each charge at its
// buying plus its own profit (web fclPricing.ts), so its selling follows the new buying.
const sellingAfterApproval = (data: Doc) =>
  data.serviceType === "Sea FCL"
    ? "The selling price has not changed yet: approving moves it with the new buying, each charge keeping its profit."
    : "The selling price has not changed.";

// "was 3,640 EUR, now 3,900 EUR, via Ostrava instead of Česká Třebová"
function updateChange(update: TariffUpdate): string {
  const { viaWas, viaNow } = update;
  const other = viaWas !== undefined || viaNow !== undefined;
  const via = other ? `, ${viaNow ? `via ${viaNow}` : "direct"}${viaWas ? ` instead of ${viaNow ? "" : "via "}${viaWas}` : " instead of direct"}` : "";
  if (update.byHand) return `the price agreed by hand is ${money(update.was)}, the tariff's now ${money(update.now)}${via}`;
  if (!sameMoney(update.was, update.now)) return `was ${money(update.was)}, now ${money(update.now)}${via}`;
  return `the same ${money(update.now)} in all, ${other ? via.slice(2) : "split differently between its lines"}`;
}

function updateMessage(update: TariffUpdate, name: string, data: Doc): string {
  return `The ${update.supplierName} tariff behind "${name}" has a new rate: ${updateChange(update)}. Approve it in Pricing: the quote can't be sent until then. ${sellingAfterApproval(data)}`;
}

const without = (doc: Doc, key: string): Doc => Object.fromEntries(Object.entries(doc).filter(([k]) => k !== key));

/**
 * A road quote whose trucking tariffs still hold, rated otherwise today: its buying refreshed when
 * that is what moved (the trucking buying lines and the pricing's buy side), and today's selling
 * told while the quote keeps its own (pricing.sellNoted), each said once. `pricing` is null when
 * the road pricing stays as stored, `buyLines` when the buying lines do.
 */
function roadRefresh(data: Doc, action: Extract<TariffAction, { do: "roadRefresh" }>): { buyLines: PricedCostLine[] | null; pricing: Doc | null; message: string | null; buying: string | null } {
  const stored = data.roadPricing as Doc;
  const storedSell = stored.sell as RoadSide;
  const storedBuy = (stored.buy ?? null) as RoadBuySide | null;
  let pricing: Doc = stored;
  const told: string[] = [];
  let buying: string | null = null;
  if (action.buy && storedBuy) {
    pricing = { ...pricing, buy: { ...(storedBuy as unknown as Doc), ...action.buy } };
    const otherHaulier = (storedBuy.haulierCustomerId ?? "") !== (action.buy.haulierCustomerId ?? "");
    const from = otherHaulier && action.buy.haulierName ? ` (now from ${action.buy.haulierName})` : "";
    buying = sameSide(storedBuy, action.buy)
      ? `Buying${from} stays ${money(sideMoney(action.buy))}; the road buying lines were updated`
      : `Buying${from} was ${money(sideMoney(storedBuy))}, now ${money(sideMoney(action.buy))}; the road buying lines were updated`;
    told.push(`${buying}.`);
  }
  const sellNow = sideMoney(action.sell);
  const noted = Array.isArray(stored.sellNoted) ? (stored.sellNoted.filter(isObject) as unknown as Money[]) : null;
  if (!sameMoney(sellNow, sideMoney(storedSell))) {
    if (!noted || !sameMoney(noted, sellNow)) {
      pricing = { ...pricing, sellNoted: sellNow };
      told.push(`Selling from the tariff would now be ${money(sellNow)}; the quote keeps its ${money(sideMoney(storedSell))} - price the road transport again in Pricing to take today's.`);
    }
  } else if (noted) {
    pricing = without(pricing, "sellNoted");
  }
  return {
    buyLines: action.buy ? action.buyLines : null,
    pricing: pricing === stored ? null : pricing,
    buying,
    message: told.length ? `The road rates of this quote came out otherwise today, while its trucking tariffs still hold, so no approval of a new rate is needed. ${told.join(" ")}` : null,
  };
}

// A line with the last valid day of its tariff (tariffValidTo): `validTo` null takes it away, undefined
// (not known) leaves the line's as it is.
function withValidTo(line: Line, validTo: string | null | undefined): Line {
  if (validTo === undefined) return line;
  if (validTo) return { ...line, tariffValidTo: validTo };
  return without(line, "tariffValidTo") as Line;
}

/**
 * A save of a quote's document from a page loaded before the night noted its tariffs' last valid day: that note
 * makes no new version (mock council S2-6, keepVersion), so a colleague's page left open still saves - and its copy
 * has no day on the lines, or the day from before the night moved it (mock council M4, system-21 review). The night
 * gives every buying line of a tariff (tariffRef) the same day, so the tariff alone says which day a line keeps: an
 * incoming line of a tariff the stored lines noted a day for keeps that day when it carries none or a later one.
 * The earlier day wins because the day is there to warn of a quote valid longer than its buying (web
 * sales/_lib/tariffRecheck tariffValidityWarning). It is what a save falls back on when the tariffs can't be read:
 * else the day they have now, later or earlier, is put on the lines after it (withCurrentValidTo). A line priced
 * again from another tariff keeps none. `incoming` as it is when there is nothing to keep.
 */
export function keepNotedValidTo(incoming: Doc, stored: Doc): Doc {
  if (!Array.isArray(incoming.buyingLines)) return incoming;
  // The earliest day the stored lines of each tariff keep.
  const noted = new Map<string, string>();
  for (const l of linesOf(stored, "buyingLines")) {
    const [ref, day] = [text(l.tariffRef), text(l.tariffValidTo)];
    const earlier = noted.get(ref);
    if (ref && day && (!earlier || day < earlier)) noted.set(ref, day);
  }
  if (!noted.size) return incoming;
  let kept = false;
  const buyingLines = incoming.buyingLines.map((l: unknown) => {
    if (!isObject(l)) return l;
    const day = noted.get(text(l.tariffRef));
    const sent = text(l.tariffValidTo);
    if (!day || (sent && sent <= day)) return l;
    kept = true;
    return { ...l, tariffValidTo: day };
  });
  return kept ? { ...incoming, buyingLines } : incoming;
}

/**
 * The document with the last valid day its lines' tariffs have now (`checks`: the tariffs as they are): the
 * end of a tariff can be moved after the night noted it. As it is when every day is right. Of a tariff no
 * longer valid only an earlier day is taken: a rail rate that ended is told by its version's day.
 */
export function withCurrentValidTo(data: Doc, checks: readonly { ref: string; valid: boolean; tariffId: string | null; validTo: string | null }[]): Doc {
  const known = new Map(checks.filter((c) => c.tariffId).map((c) => [c.ref, c]));
  let changed = false;
  const buyingLines = linesOf(data, "buyingLines").map((l) => {
    const check = known.get(text(l.tariffRef));
    if (!check || (!check.valid && !(check.validTo && check.validTo < text(l.tariffValidTo)))) return l;
    const { validTo } = check;
    if ((text(l.tariffValidTo) || null) === validTo) return l;
    changed = true;
    return withValidTo(l, validTo);
  });
  return changed ? { ...data, buyingLines } : data;
}

/**
 * A copy of a quote with what the check already told of the lines it copies (tariffUnchecked), when the
 * caller leaves it out: the copy is not told of it again, nor set back for a notice the user dismissed.
 */
export function keepToldUnchecked(copy: Doc, source: Doc): Doc {
  if (Array.isArray(copy.tariffUnchecked)) return copy;
  const lines = linesOf(copy, "buyingLines");
  const told = textList(source.tariffUnchecked).filter((key) => {
    const [ref, pickId] = key.split("#");
    return lines.some((l) => text(l.tariffRef) === ref && (!pickId || text(l.pickId) === pickId));
  });
  return told.length ? { ...copy, tariffUnchecked: told } : copy;
}

const refCount = (data: Doc, ref: string) => linesOf(data, "buyingLines").filter(inPick({ ref })).length;

/**
 * The new rates a save approves, each as the quote's history says it: a rate that waited in the stored
 * quote no longer does, and lines priced from it are there. A road rate's approval is a pricing of its own.
 */
export function approvedRates(stored: Doc, saved: Doc): string[] {
  const list = (doc: Doc) => (Array.isArray(doc.tariffUpdates) ? (doc.tariffUpdates.filter(isObject) as unknown as TariffUpdate[]) : []);
  const waits = (u: TariffUpdate) => list(saved).some((s) => s.oldRef === u.oldRef && s.pickId === u.pickId);
  return list(stored).flatMap((u) => {
    if (u.kind === "road" || waits(u) || !Array.isArray(u.was) || !Array.isArray(u.now)) return [];
    const newRef = `${u.kind}:${u.newVersionId}${u.newRateId ? `:${u.newRateId}` : ""}`;
    if (refCount(saved, newRef) <= refCount(stored, newRef)) return [];
    const name = nameOf(linesOfPick(stored, { ref: u.oldRef, ...(u.pickId ? { pickId: u.pickId } : {}) }));
    // The user may keep a price agreed by hand on the tariff now in force instead.
    const kept = linesOf(saved, "buyingLines").some((l) => inPick({ ref: newRef })(l) && l.priceByHand === true);
    return [`New rate of the ${u.supplierName} tariff behind "${name}" ${kept ? "looked at, the price kept" : "approved"}: ${updateChange(u)}`];
  });
}

const nameOf = (lines: Line[]) => text(lines[0]?.description) || text(lines[0]?.type) || "a buying line";

const textList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * The quote after the night's actions, what to tell the user, and whether anything changed.
 * `stampsOnly`: all that changed is the last valid day its lines keep of tariffs still valid (a
 * "keep") - nothing the user priced or reads in Pricing, so it is written without a new version.
 * `history`: the lines the quote's history gets; `leftWithout`: transport was left without a valid price
 * now, so a quote Ready to Send is no longer ready.
 */
export function applyTariffActions(
  data: Doc,
  actions: TariffAction[],
): { data: Doc; messages: string[]; changed: boolean; stampsOnly: boolean; history: string[]; leftWithout: boolean } {
  let buying = linesOf(data, "buyingLines");
  let selling = linesOf(data, "sellingLines");
  const before = Array.isArray(data.tariffUpdates) ? (data.tariffUpdates.filter(isObject) as unknown as TariffUpdate[]) : [];
  const updates: TariffUpdate[] = [];
  // The lapsed tariffs the route could not be checked for: told once, while they stay so.
  const toldUnchecked = textList(data.tariffUnchecked);
  const unchecked: string[] = [];
  const messages: string[] = [];
  const history: string[] = [];
  const shown = Array.isArray(data.tariffMissing) ? (data.tariffMissing.filter(isObject) as unknown as TariffMissing[]) : [];
  const missing: TariffMissing[] = [];
  let leftWithout = false;
  const sameNotice = (a: TariffMissing) => (b: TariffMissing) =>
    a.ref === b.ref && (a.pickId ?? "") === (b.pickId ?? "") && a.why === b.why && a.name === b.name && a.reason === b.reason;
  const leave = (notice: TariffMissing) => {
    leftWithout = true;
    if (![...shown, ...missing].some(sameNotice(notice))) missing.push(notice);
  };
  let linesChanged = false;
  // Lines that only took a still-valid tariff's last valid day (a "keep").
  let stamped = false;
  let road: Doc | null | undefined;

  const isRoad = (l: Line) => text(l.tariffRef).startsWith(ROAD_REF_PREFIX);
  for (const action of actions) {
    if (action.do === "roadRemove") {
      const gone = [...buying, ...selling].filter(isRoad);
      const reason = "Its tariff is no longer valid and no current rate replaces it";
      leave({ ref: text(gone[0]?.tariffRef), kind: "road", name: "Road transport", why: "removed", reason });
      history.push(`Road transport removed from buying and selling: its tariff is no longer valid and no current rate replaces it`);
      buying = buying.filter((l) => !isRoad(l));
      selling = selling.filter((l) => !isRoad(l));
      linesChanged = true;
      road = null;
      messages.push("The road tariff of this quote is no longer valid and no current rate replaces it, so its road buying and selling lines were removed. Price the road transport again in Pricing.");
      continue;
    }
    if (action.do === "roadSwap") {
      const level = text((data.roadPricing as Doc).serviceLevel);
      const moved = (side: RoadSide | null) => (l: Line) => (isRoad(l) && side ? { ...l, tariffRef: `${ROAD_REF_PREFIX}${side.tariffVersionId}:${level}` } : l);
      buying = buying.map(moved(action.buy));
      selling = selling.map(moved(action.sell));
      linesChanged = true;
      const stored = data.roadPricing as Doc;
      const version = (side: RoadSide) => ({ tariffVersionId: side.tariffVersionId, versionNo: side.versionNo });
      // Today's selling is the quote's again: nothing is left to tell of it.
      road = { ...without(stored, "sellNoted"), sell: { ...(stored.sell as Doc), ...version(action.sell) }, ...(action.buy ? { buy: { ...(stored.buy as Doc), ...version(action.buy) } } : {}) };
      continue;
    }
    if (action.do === "roadRefresh") {
      const refreshed = roadRefresh(data, action);
      if (refreshed.buyLines) {
        buying = replaceTruckingLines(buying, refreshed.buyLines) as Line[];
        linesChanged = true;
      }
      if (refreshed.pricing) road = refreshed.pricing;
      if (refreshed.message) messages.push(refreshed.message);
      if (refreshed.buying) history.push(refreshed.buying);
      continue;
    }
    const picked = inPick(action);
    const lines = buying.filter(picked);
    const name = nameOf(lines);
    // The lines' own pick, when they are of one.
    const ownPick = text(lines[0]?.pickId);
    const pickId = action.pickId ?? (ownPick && lines.every((l) => text(l.pickId) === ownPick) ? ownPick : undefined);
    const about = { ref: action.ref, ...(pickId ? { pickId } : {}), kind: tariffKindOf(action.ref)!, name };
    if (action.do === "keep") {
      // A tariff still valid whose end date was moved since: its lines take the new day, or the web
      // keeps warning of a quote valid longer than its buying (web sales/_lib/tariffRecheck
      // tariffValidityWarning). Written only when a day differs, so a quote that is as it was stays unsaved.
      const stale = (l: Line) => picked(l) && action.validTo !== undefined && (text(l.tariffValidTo) || null) !== action.validTo;
      if (buying.some(stale)) {
        buying = buying.map((l) => (stale(l) ? withValidTo(l, action.validTo) : l));
        stamped = true;
      }
    } else if (action.do === "swap") {
      // The lines keep the new rate's last valid day, not the lapsed one's: the web warns of a quote
      // valid longer than it (web sales/_lib/tariffRecheck tariffValidityWarning).
      buying = buying.map((l) => (picked(l) ? withValidTo({ ...l, tariffRef: action.newRef }, action.validTo) : l));
      linesChanged = true;
    } else if (action.do === "remove") {
      const pairs = new Set(lines.map((l) => text(l.pairId)).filter(Boolean));
      buying = buying.filter((l) => !picked(l));
      selling = selling.filter((l) => !pairs.has(text(l.pairId)));
      linesChanged = true;
      messages.push(`The tariff behind "${name}" is no longer valid and no current rate replaces it, so its buying and selling lines were removed from this quote. Pick a new tariff under Tariffs available.`);
      leave({ ...about, why: "removed", reason: "Its tariff is no longer valid and no current rate replaces it" });
      history.push(`"${name}" (${money(totalsOf(lines))}) removed from buying, with its selling: its tariff is no longer valid and no current rate replaces it`);
    } else if (action.do === "unchecked") {
      const why = action.stillValid ? `no longer covers it: ${action.reason}` : `is no longer valid, and it could not be priced again: ${action.reason}`;
      const notice: TariffMissing = { ...about, why: "unchecked", reason: `Its tariff ${why}` };
      const pickKey = pickId ? `${action.ref}#${pickId}` : action.ref;
      // Lines told of before by their tariff alone stay noted that way.
      const key = toldUnchecked.includes(action.ref) ? action.ref : pickKey;
      if (!unchecked.includes(key)) unchecked.push(key);
      // Told once, and shown in Pricing until the user dismisses it: a notice taken away does not come back.
      if (!toldUnchecked.includes(key) && !shown.some(sameNotice(notice))) {
        messages.push(`The tariff behind "${name}" ${why}. Its lines were kept - check them under Tariffs available.`);
        leave(notice);
        history.push(`"${name}" kept without a valid tariff: ${action.reason}`);
      }
    } else if (action.do === "update") {
      updates.push(action.update);
      const known = before.find((u) => u.oldRef === action.update.oldRef && u.pickId === action.update.pickId);
      const buyMoved = !sameMoney(known?.buyNow ?? [], action.update.buyNow ?? []);
      if (!known || known.newVersionId !== action.update.newVersionId || known.newRateId !== action.update.newRateId || !sameMoney(known.now ?? [], action.update.now) || buyMoved) {
        history.push(
          action.update.kind === "road"
            ? `New rate of the road tariff "${action.update.supplierName}" waits for approval: ${roadChange(action.update)}`
            : `New rate of the ${action.update.supplierName} tariff behind "${name}" waits for approval: ${updateChange(action.update)}`,
        );
        messages.push(action.update.kind === "road" ? roadUpdateMessage(action.update) : updateMessage(action.update, name, data));
      }
    }
  }

  const next: Doc = { ...data };
  if (linesChanged || stamped) {
    next.buyingLines = buying;
    next.sellingLines = selling;
  }
  if (road === null) {
    delete next.roadPricing;
    delete next.marginApproval;
  } else if (road) {
    next.roadPricing = road;
  }
  if (updates.length) next.tariffUpdates = updates;
  else delete next.tariffUpdates;
  if (unchecked.length) next.tariffUnchecked = unchecked;
  else delete next.tariffUnchecked;
  // What was left before stays shown - a removed transport until it is priced again or the notice is
  // dismissed (the web), one kept unchecked while it still is.
  const stillUnchecked = (m: TariffMissing) => unchecked.some((key) => key === m.ref || (m.pickId ? key === `${m.ref}#${m.pickId}` : key.split("#")[0] === m.ref));
  const kept = shown.filter((m) => m.why !== "unchecked" || stillUnchecked(m));
  if (kept.length || missing.length) next.tariffMissing = [...kept, ...missing];
  else delete next.tariffMissing;
  const missingChanged = missing.length > 0 || kept.length !== (Array.isArray(data.tariffMissing) ? data.tariffMissing.length : 0);
  const updatesChanged = updates.length !== before.length || updates.some((u, i) => !sameUpdate(u, before[i]));
  const otherChange = linesChanged || road !== undefined || updatesChanged || missingChanged || !sameSet(unchecked, toldUnchecked);
  return { data: next, messages, changed: otherChange || stamped, stampsOnly: stamped && !otherChange && !messages.length, history, leftWithout };
}

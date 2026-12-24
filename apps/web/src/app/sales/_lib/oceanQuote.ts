import type { controllers, interfaces } from "@/lib/api/client";
import { containerType } from "@/lib/cargo";
import { chargeLabel } from "@/lib/chargeCodes";
import { linesInQuoteCurrency, pickedBoxes, pickedLine, withChargeSettings } from "./tariffPick";
import { containerFreightLines, hasTariffRef, isChargeLine, pricedCargoLines, tariffRefVersionId, TRADE_DIRECTION_FIRST, tradeDirectionOf, withTariffLines, withTariffValidity, type OfferBoxes, type ToQuoteCurrency, type TariffPick } from "./tariffQuote";
import type { CostLine, PricedInputs, SalesQuoteData } from "./types";

// Pure helpers of shipping lines' ocean tariffs on a quote (Pricing → "Tariffs available" on the
// Ocean freight line of a Sea FCL quote): the route and containers the tariffs are asked for, as
// the quote gives them and the user corrects them, and the buying lines an offer the user picked
// becomes - the freight, and a line per surcharge.

export type OceanOffer = interfaces.OceanOffer;

/** The charge a line has to be for the ocean tariffs to be offered on it. */
const OCEAN_FREIGHT = "ocean_freight";

/** The prefix of the tariffRef of every line priced from an ocean tariff: "ocean:<versionId>:<rateId>". */
const OCEAN_REF_PREFIX = "ocean:";

export const isOceanLine = (line: Pick<CostLine, "tariffRef">) => hasTariffRef(line, OCEAN_REF_PREFIX);

/** The tariff version an ocean line was priced from, or null for any other line. */
export const oceanVersionId = (line: Pick<CostLine, "tariffRef">) => tariffRefVersionId(line, OCEAN_REF_PREFIX);

/** Whether a line is ocean freight, which the shipping lines' tariffs can price. */
export const isOceanFreightLine = (line: Pick<CostLine, "chargeCode" | "type">) => isChargeLine(line, OCEAN_FREIGHT);

/** What the ocean tariffs are asked for: the direction, the two ports, the day, the containers. */
export interface OceanRoute {
  /** Whether the quote is a Sea FCL one, the only kind the tariffs price */
  fcl: boolean;
  direction: interfaces.RailDirection;
  /** The port of loading as places are stored, "Hamburg (DEHAM)"; "" when none */
  pol: string;
  /** The port of discharge, the same way */
  pod: string;
  /** Every port of loading the tariffs have to the port of discharge, not only `pol` */
  comparePols: boolean;
  /** YYYY-MM-DD */
  date: string;
  containers: { type: string; qty: number }[];
  /** The places in Cargo details of those container lines (tariffQuote pricedCargoLines): the lines a pick is charged for. */
  cargoLines?: number[];
  dangerous: boolean;
  /** False while the quote has no Trade Direction: no tariff is asked (railQuote TRADE_DIRECTION_FIRST). */
  directionChosen?: boolean;
}

const LOCODE = /\(([A-Z]{2}[A-Z0-9]{3})\)\s*$/;

/** The UN/LOCODE of a stored place, "Hamburg (DEHAM)" → "DEHAM"; null when it carries none. */
export const oceanPlaceCode = (value: string | undefined): string | null => LOCODE.exec(value ?? "")?.[1] ?? null;

/** The name of a stored place, "Hamburg (DEHAM)" → "Hamburg". */
const placeName = (value: string) => value.replace(LOCODE, "").trim();

/** The quote's container lines as the tariffs are asked for them: those with a type and a number. */
export function oceanContainersOf(data: SalesQuoteData): { type: string; qty: number }[] {
  return pricedCargoLines(data).map((i) => ({ type: containerType(data.containers![i]!.type), qty: Math.floor(Number(data.containers![i]!.qty)) }));
}

/**
 * The route as the quote gives it: its ports of loading and discharge, an import when the quote
 * says so (else an export), today as the day the rates are valid on (the user can pick another
 * in the drawer), the containers of Cargo details,
 * and whether the cargo is dangerous goods (IMO surcharges).
 */
export function oceanRouteOf(data: SalesQuoteData, today: string): OceanRoute {
  return {
    fcl: data.serviceType === "Sea FCL",
    direction: data.direction === "Import" ? "import" : "export",
    directionChosen: tradeDirectionOf(data) !== null,
    pol: oceanPlaceCode(data.pol) ? (data.pol ?? "").trim() : "",
    pod: oceanPlaceCode(data.pod) ? (data.pod ?? "").trim() : "",
    comparePols: false,
    date: today,
    containers: oceanContainersOf(data),
    cargoLines: pricedCargoLines(data),
    dangerous: !!data.dangerous,
  };
}

/**
 * What an ocean tariff is asked for, as the lines priced from it remember it (CostLine.pricedInputs): the
 * two ports by their code, dangerous goods, and the boxes, "1x20' DC, 2x40' HC". Twin of the server's.
 */
export function inputsOfOceanRoute(route: OceanRoute): PricedInputs {
  return {
    pol: oceanPlaceCode(route.pol) ?? "",
    pod: oceanPlaceCode(route.pod) ?? "",
    dangerous: String(route.dangerous),
    boxes: route.containers.map((c) => `${c.qty}x${c.type}`).sort().join(", "),
  };
}

/** What keeps the route from being asked for, in words; null when it can be. */
export function oceanRouteProblem(route: OceanRoute): string | null {
  if (route.directionChosen === false) return TRADE_DIRECTION_FIRST;
  if (!route.fcl) return "Shipping lines' tariffs price Sea FCL quotes";
  if (!route.containers.length) return "Add the containers in Cargo details first";
  if (!route.comparePols && !oceanPlaceCode(route.pol)) return "Choose the Port of Loading";
  if (!oceanPlaceCode(route.pod)) return "Choose the Port of Discharge";
  return null;
}

/** The route as the API takes it; null while it cannot be asked for. */
export function oceanOffersRequest(route: OceanRoute): controllers.OceanOffersRequest | null {
  if (oceanRouteProblem(route)) return null;
  return {
    direction: route.direction,
    polCode: oceanPlaceCode(route.pol) ?? "",
    podCode: oceanPlaceCode(route.pod)!,
    comparePols: route.comparePols,
    date: route.date,
    containers: route.containers,
    dangerous: route.dangerous,
  };
}

// A port of an offer as people read it: the route's own name when it is that port, else the
// tariff's name - or the code, where the tariff writes a short code ("HAM").
function portLabel(name: string, code: string, routePlace: string): string {
  if (code && oceanPlaceCode(routePlace) === code) return placeName(routePlace);
  return /^[A-Z]{3}$/.test(name) && code ? code : name;
}

/** The two ports of an offer, "Hamburg" and "Shanghai", as the route names them where it can. */
export function offerPorts(offer: Pick<OceanOffer, "polName" | "polCode" | "podName" | "podCode">, route: Pick<OceanRoute, "pol" | "pod">): [string, string] {
  return [portLabel(offer.polName, offer.polCode, route.pol), portLabel(offer.podName, offer.podCode, route.pod)];
}

/**
 * "Ocean freight Hamburg → Shanghai via Kaohsiung". The shipping line is not named: the description
 * is what the customer reads on a line not in the all-in price, and no supplier's name goes to the
 * customer (owner's answer Q27, User Council 20 Nov 2026). The line's Supplier column names it.
 */
export function oceanDescription(offer: OceanOffer, route: Pick<OceanRoute, "pol" | "pod">): string {
  const [from, to] = offerPorts(offer, route);
  return `Ocean freight ${from} → ${to}${offer.via ? ` via ${offer.via}` : ""}`;
}

/** The unit a surcharge line is counted in; never "container", which the per-container basis owns. */
const SURCHARGE_UNIT: Record<interfaces.OceanSurchargeBasis, string> = { teu: "TEU", container: "ctr", bl: "B/L", booking: "booking" };

const MAPPED_CHARGES = new Set<string>(["fcl_baf", "ams_ens", "fcl_documentation"]);

/** The buying line a surcharge of an offer becomes: a lump sum of units × rate, on its own charge where the quote has one. */
function oceanSurchargeLine(s: interfaces.OceanOfferSurcharge, offer: OceanOffer, tariffRef: string, pricedInputs: PricedInputs, pricedOn: string): CostLine {
  const code = MAPPED_CHARGES.has(s.charge) ? s.charge : "other";
  return withTariffValidity(
    {
      type: chargeLabel(code),
      chargeCode: code,
      description: `${s.code} – ${s.name}`,
      supplier: offer.supplierName,
      supplierCustomerId: offer.supplierCustomerId,
      currency: s.currency,
      basis: "lumpsum",
      amount: s.total,
      qty: s.units,
      unit: SURCHARGE_UNIT[s.basis],
      unitPrice: s.rate,
      tariffRef,
      pricedInputs,
      pricedOn,
    },
    offer.validTo,
  );
}

/**
 * The buying lines a picked offer makes of the line it was picked on: the freight - one line per
 * container or one per container type (containerFreightLines) - and then a line per surcharge. The
 * shipping line is the supplier of each, and each is tagged with the tariff row and keeps the
 * tariff's last valid day, which a quote valid longer is warned of (tariffRecheck tariffValidityWarning),
 * and what the tariff was asked for (inputsOfOceanRoute). A freight line is in its own container type's
 * currency: a tariff can price a 20' in USD and a 40' in EUR. A surcharge keeps the profit and "All in"
 * tick set on the one it replaces (withChargeSettings).
 */
function oceanOfferLines(line: CostLine, offer: OceanOffer, route: OceanRoute, quote: SalesQuoteData, replaced: readonly CostLine[], { boxes }: OfferBoxes): CostLine[] {
  const tariffRef = `${OCEAN_REF_PREFIX}${offer.versionId}:${offer.rateId}`;
  // The boxes the offer prices, and its own port of loading: "Compare other Ports of Loading" offers more than the route's.
  const inputs: PricedInputs = {
    ...inputsOfOceanRoute({ ...route, containers: offer.lines.map((l) => route.containers[l.index]!) }),
    pol: offer.polCode || (oceanPlaceCode(route.pol) ?? ""),
  };
  const base: CostLine = withTariffValidity(
    {
      ...pickedLine(line, inputs, route.date),
      supplier: offer.supplierName,
      supplierCustomerId: offer.supplierCustomerId,
      currency: offer.currency,
      tariffRef,
    },
    offer.validTo,
  );
  const currencyOf = (type: string | undefined) => offer.lines.find((l) => containerType(l.type) === containerType(type))?.currency ?? offer.currency;
  const freight = containerFreightLines(base, oceanDescription(offer, route), boxes, quote).map((l) => ({ ...l, currency: currencyOf(l.containerType) }));
  const surcharges = offer.surcharges.flatMap((s) => (chargedAlready(s, offer, replaced, quote) ? [] : [oceanSurchargeLine(s, offer, tariffRef, inputs, route.date)]));
  return [...freight, ...withChargeSettings(surcharges, replaced)];
}

const sameSupplier = (l: CostLine, supplier: { supplierCustomerId?: string | null; supplierName?: string }) =>
  supplier.supplierCustomerId ? l.supplierCustomerId === supplier.supplierCustomerId : l.supplier === supplier.supplierName;

/** A surcharge line charged once per B/L or per booking, whatever the containers. */
const oncePerShipment = (l: CostLine) => isOceanLine(l) && (l.unit === SURCHARGE_UNIT.bl || l.unit === SURCHARGE_UNIT.booking);

// A surcharge per B/L or per booking the quote already pays the same shipping line, from the same
// line's tariff picked for other containers (the drawer prices the containers ticked, the rest can
// be priced on another line): one B/L, one charge. The lines this pick replaces don't count.
function chargedAlready(s: interfaces.OceanOfferSurcharge, offer: OceanOffer, replaced: readonly CostLine[], quote: SalesQuoteData): boolean {
  if (s.basis !== "bl" && s.basis !== "booking") return false;
  const description = `${s.code} – ${s.name}`;
  return (quote.buyingLines ?? []).some((l) => !replaced.includes(l) && isOceanLine(l) && l.unit === SURCHARGE_UNIT[s.basis] && l.description === description && sameSupplier(l, offer));
}

/**
 * The buying lines with an offer put on line `index`: its lines take that line's place, and the
 * lines the earlier pick on it made (its freight and surcharges, tariffQuote pickLinesOf) go, so picking
 * again replaces them - and no line of another pick, also one priced from the same tariff row for other
 * containers. A charge per B/L or per booking of the earlier pick stays when another shipping line is
 * picked here while the earlier one still carries other containers of the quote, which were priced
 * without it (chargedAlready): it goes over to that pick. `whole`: the offer is for all of the quote's
 * containers (an approved new rate), so every line of the old tariff row goes.
 */
export function withOceanOffer(lines: CostLine[], index: number, offer: OceanOffer, route: OceanRoute, quote: SalesQuoteData, options: { whole?: boolean } = {}): TariffPick {
  const keep = (line: CostLine, others: readonly CostLine[]): CostLine | null => {
    if (!oncePerShipment(line) || sameSupplier(line, offer)) return null;
    const supplier = { supplierCustomerId: line.supplierCustomerId, supplierName: line.supplier };
    const carrier = others.find((o) => isOceanLine(o) && sameSupplier(o, supplier) && !oncePerShipment(o));
    if (!carrier || others.some((o) => oncePerShipment(o) && sameSupplier(o, supplier) && o.unit === line.unit && o.description === line.description)) return null;
    const next = withTariffValidity({ ...line, tariffRef: carrier.tariffRef }, carrier.tariffValidTo);
    if (carrier.pickId) next.pickId = carrier.pickId;
    else delete next.pickId;
    // It is now part of what that pick was asked for.
    if (carrier.pricedInputs) next.pricedInputs = carrier.pricedInputs;
    else delete next.pricedInputs;
    if (carrier.pricedOn) next.pricedOn = carrier.pricedOn;
    else delete next.pricedOn;
    if (carrier.pricedHeld) next.pricedHeld = carrier.pricedHeld;
    else delete next.pricedHeld;
    return next;
  };
  // The tariff can have no price for some of the containers asked for: each price names the one it is for.
  const asked = route.cargoLines ?? pricedCargoLines(quote);
  const priced = pickedBoxes(quote, offer.lines, offer.lines.map((l) => asked[l.index]!));
  const pick = withTariffLines(lines, index, OCEAN_REF_PREFIX, (picked, replaced) => oceanOfferLines(picked, offer, route, quote, replaced, priced), options.whole ? { whole: true } : { keep });
  return priced.containers ? { ...pick, containers: priced.containers } : pick;
}

/**
 * The selling lines after an ocean offer was picked again on buying line `before`: the selling line
 * that sells it (its pair) takes the new freight's text when it still has the text the buying line
 * had, or ends with the old shipping line's name in brackets, as lines were described before the
 * supplier left the text (owner's answer Q27). Picking the tariff again so clears the supplier's
 * name from what the customer reads (mock council S2-4); a stored quote is changed only when
 * someone picks again. A selling text written by hand stays. Null when nothing changes.
 */
export function sellingAfterOceanPick(selling: readonly CostLine[], before: CostLine | undefined, freight: CostLine | undefined): CostLine[] | null {
  if (!before || !freight?.description) return null;
  const old = before.description?.trim() ?? "";
  const supplier = before.supplier?.trim() ?? "";
  let changed = false;
  const lines = selling.map((l) => {
    const text = l.description?.trim() ?? "";
    const copied = !!old && text === old;
    const named = !!supplier && text.endsWith(` (${supplier})`);
    // Its pair; a line from before pairs were kept is known by the same text alone (costPairs counterpartIndex).
    const sells = before.pairId ? l.pairId === before.pairId : !l.pairId && copied;
    if (!sells || text === freight.description || !(copied || named)) return l;
    changed = true;
    return { ...l, description: freight.description };
  });
  return changed ? lines : null;
}

/** An offer's all-in total in the quote's currency, as its buying lines add up to; null when a currency has no rate. */
export const oceanAllIn = (offer: Pick<OceanOffer, "lines" | "surcharges">, quoteCurrency: string, toQuoteCurrency: ToQuoteCurrency): number | null =>
  linesInQuoteCurrency(
    offer.lines,
    offer.surcharges.map((s) => ({ amount: s.total, currency: s.currency })),
    quoteCurrency,
    toQuoteCurrency,
  );

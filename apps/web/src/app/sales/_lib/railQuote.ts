import type { controllers, interfaces } from "@/lib/api/client";
import { containerType } from "@/lib/cargo";
import { formatPostcode } from "@/lib/postcode";
import { TARIFF_PORTS, portsText } from "@/app/tariffs/_lib/railTariffs";
import { ADDRESS_POSTCODE, containerFreightLines, hasTariffRef, isChargeLine, offerBoxes, pricedCargoLines, tariffRefVersionId, TRADE_DIRECTION_FIRST, tradeDirectionOf, withTariffLines, withTariffValidity, type OfferBoxes, type TariffPick } from "./tariffQuote";
import type { CostLine, SalesQuoteData } from "./types";

// Pure helpers of rail tariffs on a quote (Pricing → "Tariffs available" on an inland container
// haulage line): the route the tariffs are asked for, as the quote gives it and the user corrects
// it, and the buying lines an offer the user picked becomes.

export type RailOffer = interfaces.RailOffer;

/** The charge a line has to be for the tariffs to be offered on it. */
const INLAND_HAULAGE = "inland_haulage";

/** The prefix of the tariffRef of every line priced from a rail tariff: "rail:<versionId>:<rateId>". */
const RAIL_REF_PREFIX = "rail:";

export const isRailLine = (line: Pick<CostLine, "tariffRef">) => hasTariffRef(line, RAIL_REF_PREFIX);

/** Whether a line is an inland container haulage, which the rail tariffs can price. */
export const isInlandHaulageLine = (line: Pick<CostLine, "chargeCode" | "type">) => isChargeLine(line, INLAND_HAULAGE);

/** The tariff version a rail line was priced from, or null for any other line. */
export const railVersionId = (line: Pick<CostLine, "tariffRef">) => tariffRefVersionId(line, RAIL_REF_PREFIX);

/** What the rail tariffs are asked for: the port, direction, inland place, day and containers. */
export interface RailRoute {
  port: interfaces.TariffPortCode | null;
  direction: interfaces.RailDirection;
  /** A postcode ("602 00") or a town */
  place: string;
  /** ISO 3166-1 alpha-2 of the inland place */
  country: string;
  /** YYYY-MM-DD */
  date: string;
  containers: interfaces.RailOfferContainer[];
  /** The places in Cargo details of those container lines (tariffQuote pricedCargoLines): the lines a pick is charged for. */
  cargoLines?: number[];
  /** False while the quote has no Trade Direction: `direction` is then only a guess, and no tariff is asked. */
  directionChosen?: boolean;
}

const LOCODE = /\(([A-Z]{2})([A-Z0-9]{3})\)\s*$/;
// The code a place of Origin / Destination is written with (lib/places.ts): a UN/LOCODE, an ocean
// terminal's (its port's UN/LOCODE and the SMDG code) or an inland terminal's ("DE-IT116"), all
// starting with the country.
const PLACE_CODE = /\s*\(([A-Z]{2})(?:[A-Z0-9]{3}(?:[A-Z0-9]{2,6})?|-(?:DP|IT|RR)[0-9]{1,4})\)\s*$/;

// "Hamburg (DEHAM)" → "DEHAM", if it is one of the ports tariffs are for.
function tariffPortOf(value: string | undefined): interfaces.TariffPortCode | null {
  const match = LOCODE.exec(value ?? "");
  const code = match ? `${match[1]}${match[2]}` : "";
  return TARIFF_PORTS.find((p) => p.code === code)?.code ?? null;
}

/**
 * The route as the quote gives it. An import runs from the port of discharge to the delivery
 * address, an export from the pickup address to the port of loading. The inland place is the
 * postcode in that address, else the town of Destination (import) or Origin (export); the
 * country is that town's. The day the prices are valid on is today (another can be picked in the
 * drawer). The containers are those
 * of Cargo details, with their cargo weight per box.
 */
export function railRouteOf(data: SalesQuoteData, today: string): RailRoute {
  const direction: interfaces.RailDirection = data.direction === "Export" ? "export" : "import";
  const address = (direction === "import" ? data.delivery : data.pickup) ?? "";
  const town = (direction === "import" ? data.destination : data.origin) ?? "";
  const postcode = ADDRESS_POSTCODE.exec(address);
  const country = PLACE_CODE.exec(town)?.[1] ?? "CZ";
  return {
    port: tariffPortOf(direction === "import" ? data.pod : data.pol),
    direction,
    directionChosen: tradeDirectionOf(data) !== null,
    place: postcode ? formatPostcode(`${postcode[1]}${postcode[2]}`, country) : town.replace(PLACE_CODE, "").trim(),
    country,
    date: today,
    containers: railContainersOf(data),
    cargoLines: pricedCargoLines(data),
  };
}

/** The quote's container lines as the tariffs are asked for them: those with a type and a number. */
export function railContainersOf(data: SalesQuoteData): interfaces.RailOfferContainer[] {
  return pricedCargoLines(data)
    .map((i) => data.containers![i]!)
    .map((c) => ({ type: containerType(c.type), qty: Math.floor(Number(c.qty)), cargoKg: Number(c.weight) > 0 ? Number(c.weight) : null }));
}

/** The route's port by its name for the direction (railRouteOf): an import runs from the Port of Discharge, an export to the Port of Loading. */
export const railPortLabel = (direction: interfaces.RailDirection): string => (direction === "import" ? "Port of Discharge" : "Port of Loading");

/** What keeps the route from being asked for, in words; null when it can be. */
export function railRouteProblem(route: RailRoute): string | null {
  if (route.directionChosen === false) return TRADE_DIRECTION_FIRST;
  if (!route.containers.length) return "Add the containers in Cargo details first";
  if (!route.port) return `Choose the ${railPortLabel(route.direction)} (tariffs are for ${portsText(TARIFF_PORTS.map((p) => p.code))})`;
  if (!route.place.trim()) return "Type the inland place or its postcode";
  return null;
}

/** The route as the API takes it; null while it cannot be asked for. */
export function railOffersRequest(route: RailRoute): controllers.RailOffersRequest | null {
  if (railRouteProblem(route) || !route.port) return null;
  return { port: route.port, direction: route.direction, place: route.place.trim(), country: route.country, date: route.date, containers: route.containers };
}

const portName = (code: string) => TARIFF_PORTS.find((p) => p.code === code)?.name ?? code;

/** "Rail Hamburg → Brno via Cetr" on an import, "Rail Brno → Hamburg via Cetr" on an export. */
export function railDescription(offer: Pick<RailOffer, "place" | "via">, port: string, direction: interfaces.RailDirection): string {
  const [from, to] = direction === "import" ? [portName(port), offer.place] : [offer.place, portName(port)];
  return `Rail ${from} → ${to}${offer.via ? ` via ${offer.via}` : ""}`;
}

/**
 * The buying lines a picked offer makes of the line it was picked on: the operator becomes the
 * supplier, the offer's currency the line's, and every line is tagged with the tariff row and keeps
 * its last valid day (tariffRecheck tariffValidityWarning). One line per container or one per
 * container type (containerFreightLines).
 */
function railOfferLines(line: CostLine, offer: RailOffer, port: string, direction: interfaces.RailDirection, quote: SalesQuoteData, { boxes }: OfferBoxes): CostLine[] {
  const base: CostLine = withTariffValidity(
    {
      ...line,
      supplier: offer.supplierName,
      supplierCustomerId: offer.supplierCustomerId,
      currency: offer.currency,
      tariffRef: `${RAIL_REF_PREFIX}${offer.versionId}:${offer.rateId}`,
    },
    offer.validTo,
  );
  return containerFreightLines(base, railDescription(offer, port, direction), boxes, quote);
}

/**
 * The buying lines with an offer put on line `index`: its lines take that line's place, and lines
 * the earlier pick on it made (tariffQuote pickLinesOf) go, so picking again replaces them and no line
 * another pick priced from the same tariff row. `whole`: the offer is for all of the quote's containers
 * (an approved new rate), so every line of the old tariff row goes. `cargoLines`: the places of the
 * container lines the offer was asked for (RailRoute), all of them when absent.
 */
export function withRailOffer(lines: CostLine[], index: number, offer: RailOffer, port: string, direction: interfaces.RailDirection, quote: SalesQuoteData, options: { whole?: boolean; cargoLines?: number[] } = {}): TariffPick {
  const priced = offerBoxes(quote, offer.lines, options.cargoLines ?? pricedCargoLines(quote));
  const pick = withTariffLines(lines, index, RAIL_REF_PREFIX, (picked) => railOfferLines(picked, offer, port, direction, quote, priced), { whole: options.whole });
  return priced.containers ? { ...pick, containers: priced.containers } : pick;
}

// What a quote asks the suppliers' tariffs (ocean, rail, collections): the route, the containers and
// the cargo, as the web's drawers ask them (sales/_lib oceanQuote, railQuote, collectionQuote). The
// overnight check asks today's offers by it (lib/tariffOvernight), and the rule for sending compares it
// with what a line was priced for (utils/tariffDirection tariffRecheckGateMessage). Pure.

import { cargoWeight } from "../utils/staleCargo.utils";
import { addressCountry, addressPostcodeDigits, placeCountry, placeTown } from "./tariffAddress";

type Doc = Record<string, unknown>;
export type Line = Doc & { tariffRef?: unknown };
export type TariffKind = "ocean" | "rail" | "collection";
type Leg = "collection" | "delivery";

/**
 * What a tariff was asked for when a line was priced from it (the web's CostLine.pricedInputs), by name:
 * rail - port, place, country, boxes; ocean - pol, pod, dangerous, boxes; collections - postcode,
 * country, weight, cbm, longest, mode.
 */
export type PricedInputs = Record<string, string>;

const isObject = (v: unknown): v is Doc => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => Number(v) || 0;
const objects = (v: unknown): Doc[] => (Array.isArray(v) ? v.filter(isObject) : []);

/** The quote's lines of one side. */
export const linesOf = (data: Doc, key: "buyingLines" | "sellingLines"): Line[] => objects(data[key]);

export const containerType = (type: unknown) => text(type).replace(/^(\d\d')\s*GP$/i, "$1 DC");

export function tariffKindOf(ref: string): TariffKind | null {
  const kind = ref.split(":")[0];
  return kind === "ocean" || kind === "rail" || kind === "collection" ? kind : null;
}

/** What a line's tariff was asked for when it was priced; null for a line from before it was kept. */
export const pricedInputsOf = (line: Line): PricedInputs | null => (isObject(line.pricedInputs) ? (line.pricedInputs as PricedInputs) : null);

const directionOf = (data: Doc): "import" | "export" | null => (data.direction === "Import" ? "import" : data.direction === "Export" ? "export" : null);

/** The leg a collections line is: as its description says ("Delivery Dobrovíz → Brno"), a quote may have both; else the quote's. */
export function legOf(line: Line | undefined, data: Doc): Leg {
  const description = text(line?.description);
  if (description.startsWith("Delivery ")) return "delivery";
  if (description.startsWith("Collection ")) return "collection";
  return data.direction === "Export" ? "collection" : "delivery";
}

// ─── The containers ───

const chargeOf = (line: Line) => text(line.chargeCode) || text(line.type);
const charges = (line: Line, box: Doc) =>
  Array.isArray(line.containerLines) ? !!text(box.id) && line.containerLines.includes(box.id) : !text(line.containerType) || containerType(line.containerType) === containerType(box.type);

/**
 * The container lines (their places among the quote's) the lines of a pick are priced for; null for all of
 * them. Those its freight names, when some of it names its own (the web's CostLine.containerLines);
 * else all but those only another line of the same charge prices. Twin of the web's sales/_lib/tariffRecheck.
 */
export function cargoLinesOf(data: Doc, pick: readonly Line[]): number[] | null {
  const freight = pick.filter((l) => l.basis === "container");
  if (!freight.length) return null;
  const boxes = objects(data.containers);
  const own = (box: Doc) => freight.some((l) => charges(l, box));
  const at = (kept: (box: Doc) => boolean) => boxes.flatMap((box, i) => (kept(box) ? [i] : []));
  if (freight.some((l) => Array.isArray(l.containerLines))) return at(own);
  const others = linesOf(data, "buyingLines").filter((l) => !pick.includes(l) && l.basis === "container" && freight.some((f) => chargeOf(f) === chargeOf(l)));
  const kept = at((box) => own(box) || !others.some((l) => charges(l, box)));
  return kept.length === boxes.length ? null : kept;
}

function boxesOf(data: Doc, only: readonly number[] | null | undefined): { type: string; qty: number; weight: number }[] {
  if (data.serviceType !== "Sea FCL") return [];
  return objects(data.containers)
    .filter((_, at) => !only || only.includes(at))
    .map((c) => ({ type: containerType(c.type), qty: Math.floor(num(c.qty)), weight: num(c.weight) }))
    .filter((c) => c.type && c.qty > 0);
}

// ─── The route: twins of the web's oceanRouteOf, railRouteOf, collectionRouteOf ───

const LOCODE = /\(([A-Z]{2}[A-Z0-9]{3})\)\s*$/;
const codeOf = (place: unknown) => LOCODE.exec(text(place))?.[1] ?? "";

function railRoute(data: Doc) {
  const inland = data.direction === "Export" ? { address: text(data.pickup), town: text(data.origin) } : { address: text(data.delivery), town: text(data.destination) };
  const postcode = addressPostcodeDigits(inland.address);
  return {
    port: codeOf(data.direction === "Export" ? data.pol : data.pod),
    place: postcode ?? placeTown(inland.town),
    // Slovak postcodes start with 0, 8 or 9, Czech ones never do.
    country: addressCountry(inland.address) ?? placeCountry(inland.town) ?? (/^[089]/.test(postcode ?? "") ? "SK" : "CZ"),
  };
}

function collectionRoute(data: Doc, leg: Leg) {
  const address = text(leg === "collection" ? data.pickup : data.delivery);
  const packages = objects(data.packages);
  const linesCcm = packages.reduce((sum, p) => sum + num(p.qty) * num(p.length) * num(p.width) * num(p.height), 0);
  return {
    mode: data.serviceType === "Sea LCL" ? "sea_lcl" : data.serviceType === "Air" ? "air" : "",
    postcode: addressPostcodeDigits(address) ?? "",
    country: addressCountry(address) ?? placeCountry(text(leg === "collection" ? data.origin : data.destination)) ?? "",
    weight: cargoWeight(data).grossWeight,
    cbm: Math.round((linesCcm > 0 ? linesCcm / 1_000_000 : num(data.cbm)) * 1000) / 1000,
    longest: Math.max(0, ...packages.flatMap((p) => [num(p.length), num(p.width), num(p.height)])),
  };
}

/** What narrows a question to one pick of a tariff: its container lines, its leg, and what it was priced for. */
export interface AskOptions {
  /** The container lines to ask for (cargoLinesOf); all of the quote's when null or absent */
  only?: readonly number[] | null;
  leg?: Leg;
  /** The place the pick was priced for (pricedInputs): asked instead of the quote's, as the place can be corrected as a tariff is picked */
  own?: PricedInputs | null;
}

/** What to ask the tariffs for this kind of line, on `date`; null when the quote can't be asked for it. */
export function offersRequestOf(kind: TariffKind, data: Doc, date: string, { only, leg = legOf(undefined, data), own }: AskOptions = {}): Doc | null {
  const direction = directionOf(data);
  if (kind === "ocean") {
    const polCode = text(own?.pol) || codeOf(data.pol);
    const podCode = text(own?.pod) || codeOf(data.pod);
    const containers = boxesOf(data, only).map(({ type, qty }) => ({ type, qty }));
    if (!direction || !polCode || !podCode || !containers.length) return null;
    return { ocean: { direction, polCode, podCode, comparePols: false, date, containers, dangerous: !!data.dangerous } };
  }
  if (kind === "rail") {
    const route = railRoute(data);
    const port = text(own?.port) || route.port;
    // A place and its country go together.
    const { place, country } = text(own?.place) ? { place: text(own?.place), country: text(own?.country) || route.country } : route;
    const containers = boxesOf(data, only).map((c) => ({ type: c.type, qty: c.qty, cargoKg: c.weight > 0 ? c.weight : null }));
    if (!direction || !port || !place || !containers.length) return null;
    return { rail: { port, direction, place: country === "CZ" ? place.replace(/^(\d{3})(\d{2})$/, "$1 $2") : place, country, date, containers } };
  }
  const route = collectionRoute(data, leg);
  const { postcode, country } = text(own?.postcode) ? { postcode: text(own?.postcode), country: text(own?.country) } : route;
  if (!route.mode || !postcode || !(route.weight > 0 || route.cbm > 0)) return null;
  return {
    collection: {
      freightMode: route.mode,
      leg,
      customerPostcode: postcode,
      ...(country ? { customerCountry: country } : {}),
      date,
      weightKg: route.weight > 0 ? route.weight : null,
      cbm: route.cbm > 0 ? route.cbm : null,
      longestCm: route.longest > 0 ? route.longest : null,
    },
  };
}

// ─── What a line was priced for, against what the quote asks now ───

// The ports rail tariffs are for (the tariffs service's TARIFF_PORT_CODES): the web asks for no other.
const RAIL_PORTS = ["BEANR", "NLRTM", "DEHAM", "DEBRV", "DEWVN", "SIKOP"];
const inputNumber = (n: number) => (n > 0 ? String(Math.round(n * 1000) / 1000) : "");

/** What the quote asks the tariff of a line for now, written as the web's inputsOf…Route write what it was priced for. */
export function inputsNow(kind: TariffKind, data: Doc, { only, leg = legOf(undefined, data) }: Omit<AskOptions, "own"> = {}): PricedInputs {
  if (kind === "collection") {
    const { mode, postcode, country, weight, cbm, longest } = collectionRoute(data, leg);
    return { postcode, country, weight: inputNumber(weight), cbm: inputNumber(cbm), longest: inputNumber(longest), mode };
  }
  const boxes = boxesOf(data, only).map((c) => `${c.qty}x${c.type}${kind === "rail" ? `@${inputNumber(c.weight) || "0"}` : ""}`).sort().join(", ");
  if (kind === "ocean") return { pol: codeOf(data.pol), pod: codeOf(data.pod), dangerous: String(!!data.dangerous), boxes };
  const { port, place, country } = railRoute(data);
  return { port: RAIL_PORTS.includes(port) ? port : "", place, country, boxes };
}

/** The inputs as one text to compare and to keep (the web's CostLine.pricedHeld): the keys sorted, as JSON. */
export const inputsKey = (inputs: PricedInputs): string => JSON.stringify(Object.fromEntries(Object.entries(inputs).sort(([a], [b]) => (a < b ? -1 : 1))));

/**
 * The buying lines priced from a tariff for other details than the quote has now (port, place, cargo,
 * dangerous goods, containers), which nobody said still hold (pricedHeld). A line from before its details
 * were kept is not known. Twin of the web's sales/_lib/tariffRecheck.
 */
export function linesPricedForOther(data: Doc): Line[] {
  const buying = linesOf(data, "buyingLines");
  return buying.filter((line) => {
    const priced = pricedInputsOf(line);
    const kind = tariffKindOf(text(line.tariffRef));
    if (!priced || !kind) return false;
    const pick = buying.filter((l) => text(l.tariffRef) === text(line.tariffRef) && text(l.pickId) === text(line.pickId));
    const now = inputsKey(inputsNow(kind, data, { only: kind === "collection" ? null : cargoLinesOf(data, pick), leg: legOf(line, data) }));
    return now !== inputsKey(priced) && now !== line.pricedHeld;
  });
}

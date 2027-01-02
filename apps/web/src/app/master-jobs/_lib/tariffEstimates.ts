import type { controllers, interfaces } from "@/lib/api/client";
import { containerType } from "@/lib/cargo";
import { normalizeContainerNumber } from "@/lib/container";
import { roundCents } from "@/lib/money";
import { TARIFF_PORTS } from "@/lib/tariffPorts";
import { uuid } from "@/lib/uuid";
import { bookedTypes } from "./containerPlan";

// The estimated costs of a master job from the tariffs (Council Outlay 17, M4): what the tariffs are asked for, and the
// cost lines an offer becomes. Pure.

type MasterJob = interfaces.MasterJobItem;

/** Containers of one type to price; `cargoKg` is typed for the inland haulage only. */
export interface PricedBoxes {
  type: string;
  qty: number;
  cargoKg: number | null;
}

type Listed = Pick<interfaces.MasterJobContainerLine, "type" | "containerNumber">;
type InPlan = Pick<interfaces.PlannedContainer, "type" | "containerNumber">;

/** The containers of the master job and the planned ones not among them: without a number yet, or taken off Containers again. */
const toShip = (containers: readonly Listed[], planned: readonly InPlan[]) => {
  const numbers = new Set(containers.map((c) => normalizeContainerNumber(c.containerNumber)));
  return [...containers, ...planned.filter((p) => !p.containerNumber || !numbers.has(normalizeContainerNumber(p.containerNumber)))];
};

/** The containers to price (toShip), else the ones its Equipment names. One entry per type. */
export function boxesToPrice(containers: readonly Listed[], planned: readonly InPlan[], equipment: string): PricedBoxes[] {
  const known = toShip(containers, planned).map((c) => containerType(c.type));
  const count = new Map<string, number>();
  for (const type of known.length > 0 ? known : bookedTypes(equipment)) if (type) count.set(type, (count.get(type) ?? 0) + 1);
  return [...count].map(([type, qty]) => ({ type, qty, cargoKg: null }));
}

/** Containers whose type is not known: no tariff can price them. */
export const withoutType = (containers: readonly Listed[], planned: readonly InPlan[]): number =>
  toShip(containers, planned).filter((c) => !c.type.trim()).length;

const LOCODE = /\s*\(([A-Z]{2})([A-Z0-9]{3})\)\s*$/;
/** "Hamburg (DEHAM)" → "DEHAM"; "" when the place carries no code. */
export const placeCode = (place: string): string => LOCODE.exec(place)?.slice(1).join("") ?? "";
const placeName = (place: string): string => place.replace(LOCODE, "").trim();

export const directionOf = ({ tradeDirection }: Pick<MasterJob, "tradeDirection">): interfaces.RailDirection | null =>
  /^import/i.test(tradeDirection.trim()) ? "import" : /^export/i.test(tradeDirection.trim()) ? "export" : null;

export interface OceanAsk {
  /** As places are stored, "Hamburg (DEHAM)". */
  pol: string;
  pod: string;
  dangerous: boolean;
}

export interface InlandAsk {
  port: interfaces.TariffPortCode | null;
  /** A town or a postcode. */
  place: string;
  country: string;
}

/** The port and the inland place as the master job has them: an import runs from its POD, an export to its POL. */
export function inlandAskOf(mj: Pick<MasterJob, "tradeDirection" | "pol" | "pod" | "hub" | "destination">): InlandAsk {
  const isImport = directionOf(mj) === "import";
  const code = placeCode(isImport ? mj.pod : mj.pol);
  const inland = (isImport ? mj.destination.trim() || mj.hub : mj.hub).trim();
  return { port: TARIFF_PORTS.find((p) => p.code === code)?.code ?? null, place: placeName(inland), country: placeCode(inland).slice(0, 2) || "CZ" };
}

const asked = (boxes: readonly PricedBoxes[]) => boxes.filter((b) => b.qty > 0);
const NO_DIRECTION = "Fill in the Trade Direction in MBL Details first";
const NO_BOXES = "No container to price: add the containers, or their plan, in Container Details";

/** What the ocean tariffs are asked for, or in words what is missing. */
export function oceanRequest(ask: OceanAsk, direction: interfaces.RailDirection | null, date: string, boxes: readonly PricedBoxes[]): controllers.OceanOffersRequest | string {
  if (!direction) return NO_DIRECTION;
  if (asked(boxes).length === 0) return NO_BOXES;
  const [polCode, podCode] = [placeCode(ask.pol), placeCode(ask.pod)];
  if (!polCode) return "Choose the Port of Loading";
  if (!podCode) return "Choose the Port of Discharge";
  return { direction, polCode, podCode, comparePols: false, date, containers: asked(boxes).map(({ type, qty }) => ({ type, qty })), dangerous: ask.dangerous };
}

export function inlandRequest(ask: InlandAsk, direction: interfaces.RailDirection | null, date: string, boxes: readonly PricedBoxes[]): controllers.RailOffersRequest | string {
  if (!direction) return NO_DIRECTION;
  if (asked(boxes).length === 0) return NO_BOXES;
  if (!ask.port) return `Choose the port (tariffs are for ${TARIFF_PORTS.map((p) => p.name).join(", ")})`;
  if (!ask.place.trim()) return "Type the inland place or its postcode";
  if (!/^[A-Z]{2}$/.test(ask.country)) return "Type the country as its 2-letter code, e.g. CZ";
  return { port: ask.port, direction, place: ask.place.trim(), country: ask.country, date, containers: asked(boxes).map(({ type, qty, cargoKg }) => ({ type, qty, cargoKg })) };
}

type Estimate = interfaces.MasterJobEstimate;

/** A line of `qty` at `price`; of 1 at the total where a price in fractions of a cent would not come to it. */
function amounts(qty: number, price: number, total: number): Pick<Estimate, "estQty" | "estAmount"> {
  const exact = roundCents(price) === price && roundCents(qty) === qty && roundCents(price * qty) === roundCents(total);
  return exact ? { estQty: String(qty), estAmount: String(price) } : { estQty: "1", estAmount: String(roundCents(total)) };
}

const lineOf = (offer: Pick<interfaces.OceanOffer, "supplierName" | "supplierCustomerId">, line: Pick<Estimate, "category" | "description" | "estCurrency" | "estQty" | "estAmount">): Estimate => ({
  lineId: uuid(),
  vendor: offer.supplierName,
  supplierCustomerId: offer.supplierCustomerId,
  splitMethod: "wm",
  ...line,
});

const OWN_CHARGE = new Set<string>(["fcl_baf", "ams_ens", "fcl_documentation"]);

/** The cost lines of a shipping line's offer: the freight, one per container type, and one per surcharge. */
export function oceanLines(offer: interfaces.OceanOffer, ask: OceanAsk): Estimate[] {
  const route = `${placeName(ask.pol)} → ${placeName(ask.pod)}${offer.via ? ` via ${offer.via}` : ""}`;
  return [
    ...offer.lines.map((l) => lineOf(offer, { category: "ocean_freight", description: `${route}, ${l.type}`, estCurrency: l.currency, ...amounts(l.qty, l.price, l.amount) })),
    ...offer.surcharges.map((s) => lineOf(offer, { category: OWN_CHARGE.has(s.charge) ? s.charge : "other", description: `${s.code} – ${s.name}`, estCurrency: s.currency, ...amounts(s.units, s.rate, s.total) })),
  ];
}

/** The cost lines of a rail operator's offer: the haulage, one per container type and weight band. */
export function inlandLines(offer: interfaces.RailOffer, port: string, direction: interfaces.RailDirection): Estimate[] {
  const sea = TARIFF_PORTS.find((p) => p.code === port)?.name ?? port;
  const [from, to] = direction === "import" ? [sea, offer.place] : [offer.place, sea];
  const route = `Rail ${from} → ${to}${offer.via ? ` via ${offer.via}` : ""}`;
  return offer.lines.map((l) => lineOf(offer, { category: "inland_haulage", description: `${route}, ${l.type}`, estCurrency: offer.currency, ...amounts(l.qty, l.price, l.amount) }));
}

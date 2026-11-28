import type { PriceSnapshot } from "../interfaces/interfaces";
import { chargeCodeOf, customerLines } from "../../../lib/roadLines";
import { CHARGE_LABEL, chargedPrice, type TripCharges, type TripExtra } from "./tripCharges";

// What Trucking owes the other services, as outbox payloads: the dates and plate written to the
// job (ShipmentUpdate fields), and the lines it keeps in the job's Costs Breakdown. Pure.

/** The sourceRef of a consignment's selling lines / a trip's buying lines in Costs Breakdown. */
export const consignmentSourceRef = (consignmentId: string) => `trucking:consignment:${consignmentId}`;
export const tripSourceRef = (tripId: string) => `trucking:trip:${tripId}`;

/** A cost line as invoicing takes it (_internalInvoicingTruckingLines). */
export interface CostLinePush {
  chargeCode: string;
  description: string;
  qty: number;
  unit: string;
  unitPrice: number;
  amount: number;
  currency: string;
  vendor: string;
  haulierId: string | null;
  /** Buying lines known for real at once (the internal line): the real amount per unit and the document number */
  realAmount?: number;
  invoiceNumber?: string;
}

/** The payload of a "costs" outbox row: the whole set of one sourceRef (empty lists remove it). */
export interface CostsPayload {
  sourceRef: string;
  buying: CostLinePush[];
  selling: CostLinePush[];
  /** The text of the line Invoicing adds when the selling set is on an issued invoice: only the difference is billed (decision 9) */
  differenceLabel?: string;
}

/** The text of a consignment's "Price change after invoice" line. */
export const differenceLabel = (consignmentRef: string) => `${consignmentRef} · Price change after invoice`;

const cents = (n: number) => Math.round(n * 100);
/** Whether n has at most 2 decimals (allowing for binary float noise). */
const twoDecimals = (n: number) => Math.abs(n * 100 - cents(n)) < 1e-6;

/**
 * How a price line is stored in Costs, where quantity and unit price keep 2 decimals: as it is
 * when qty × unit price gives its amount exactly, else as 1 × the amount (a percentage surcharge
 * like 12.5 % of 20 800 would otherwise become 0.13 × 20 800 = 2 704 instead of 2 600).
 */
export function storableLine(l: { qty: number; unit: string; unitPrice: number; amount: number }): { qty: number; unit: string; unitPrice: number } {
  const exact = twoDecimals(l.unitPrice) && twoDecimals(l.qty) && cents(l.qty * l.unitPrice) === cents(l.amount);
  return exact ? { qty: l.qty, unit: l.unit, unitPrice: l.unitPrice } : { qty: 1, unit: "", unitPrice: l.amount };
}

/** The description of a price line's row in Costs ("LCZ… · Fuel surcharge 12 %"); a real cost finds its row by it. */
export const priceLineDescription = (ref: string, label: string) => `${ref} · ${label}`;
/** What a partner delivery's rows are named after: "TCZ… partner delivery". */
export const partnerLegRef = (consignmentRef: string) => `${consignmentRef} partner delivery`;

// The charge codes of the lines (Owl Council 3, F8), shared with Sales (lib/roadLines).
export { LINE_CHARGE_CODE, chargeCodeOf } from "../../../lib/roadLines";

const lines = (ref: string, price: PriceSnapshot, vendor: { name: string; id: string } | null): CostLinePush[] =>
  price.lines.map((l) => ({
    chargeCode: chargeCodeOf(l.code),
    description: priceLineDescription(ref, l.label),
    ...storableLine(l),
    amount: l.amount,
    currency: price.currency,
    vendor: vendor?.name ?? "",
    haulierId: vendor?.id ?? null,
  }));

/** What the customer pays for a consignment (selling side); none when it has no price. */
export function sellCosts(consignment: { id: string; ref: string; sell: PriceSnapshot | null; pickup?: { country: string } | null; delivery?: { country: string } | null }): CostsPayload {
  // A domestic lane's lines read in Czech and English (Test Council S12-Q4): a tariff price always is one (the
  // tariffs price CZ postcodes only); an agreed price is one when both its stops are in CZ.
  const domestic = consignment.sell?.source === "TARIFF" || (consignment.pickup?.country === "CZ" && consignment.delivery?.country === "CZ");
  return {
    sourceRef: consignmentSourceRef(consignment.id),
    buying: [],
    // What the customer's invoice prints: the lines in the customer's words, an uplift folded into the freight (S3).
    selling: consignment.sell ? lines(consignment.ref, { ...consignment.sell, lines: customerLines(consignment.sell.lines, consignment.sell.serviceLevel, domestic) }, null) : [],
    differenceLabel: differenceLabel(consignment.ref),
  };
}

/**
 * What the haulier is paid for a trip (buying side, estimate); none when it has no price. A cancelled
 * trip's cancellation charge and a return's extra line count (Owl Council 3, R7 · H6).
 */
export function buyCosts(trip: {
  id: string;
  ref: string;
  buy: PriceSnapshot | null;
  haulierCustomerId: string;
  haulierName: string;
  cancelledAt?: Date | null;
  charges?: TripCharges | null;
  extras?: TripExtra[] | null;
}): CostsPayload {
  const vendor = { name: trip.haulierName, id: trip.haulierCustomerId };
  const price = chargedPrice({ buy: trip.buy, cancelledAt: trip.cancelledAt ?? null, charges: trip.charges ?? null, extras: trip.extras ?? null });
  return { sourceRef: tripSourceRef(trip.id), buying: price ? lines(trip.ref, price, vendor) : [], selling: [] };
}

/** Removes a consignment's / a trip's lines (a selling set already invoiced gets a negative difference line, named by `label`). */
export const noCosts = (sourceRef: string, label?: string): CostsPayload => ({ sourceRef, buying: [], selling: [], ...(label ? { differenceLabel: label } : {}) });

/** A trip planned: the job's pick-up date, planned delivery date and plate (each only when known). */
export function plannedUpdate(p: { pickupDate: string; promisedDate: string | null; tractorPlate: string }): Record<string, string> {
  const out: Record<string, string> = { pickupDate: p.pickupDate };
  if (p.promisedDate) out.plannedDeliveryDate = p.promisedDate;
  if (p.tractorPlate) out.plateNumber = p.tractorPlate;
  return out;
}

// ---- Phase 5: LTL trips and partner deliveries -------------------------------------------------

/** The buying lines of one job's share of an LTL trip / of a partner's delivery leg. */
export const tripJobSourceRef = (tripId: string, shipmentId: string) => `trucking:trip:${tripId}:job:${shipmentId}`;
export const legSourceRef = (legId: string) => `trucking:leg:${legId}`;

const RUN_TEXT: Record<"PICKUP_RUN" | "LINEHAUL" | "DELIVERY_RUN", string> = {
  PICKUP_RUN: "pick-up run",
  LINEHAUL: "line haul",
  DELIVERY_RUN: "delivery run",
};

/**
 * One job's share of an LTL trip: one buying line in CZK, "LCZ2026000007 pick-up run share (3 of
 * 18 consignments)"; none when the trip has no price.
 */
export function tripJobCosts(
  trip: { id: string; ref: string; kind: "PICKUP_RUN" | "LINEHAUL" | "DELIVERY_RUN"; haulierCustomerId: string; haulierName: string; priced: boolean },
  job: { shipmentId: string; consignments: number; shareCzk: number },
  tripConsignments: number,
): CostsPayload {
  const sourceRef = tripJobSourceRef(trip.id, job.shipmentId);
  if (!trip.priced) return noCosts(sourceRef);
  const line: CostLinePush = {
    chargeCode: "road_freight",
    description: `${trip.ref} ${RUN_TEXT[trip.kind]} share (${job.consignments} of ${tripConsignments} consignment${tripConsignments === 1 ? "" : "s"})`,
    qty: 1,
    unit: "trip",
    unitPrice: job.shareCzk,
    amount: job.shareCzk,
    // The share is split from the trip's CZK total, so the estimate is in CZK whatever the haulier
    // bills in; the real side (haulierInvoiceReal) comes in the invoice's currency and the row keeps
    // it apart as realCurrency, so each side is converted on its own.
    currency: "CZK",
    vendor: trip.haulierName,
    haulierId: trip.haulierCustomerId,
  };
  return { sourceRef, buying: [line], selling: [] };
}

/** A partner's delivery of a consignment (buying side); none when it has no price. */
export function partnerLegCosts(leg: { id: string; buy: PriceSnapshot | null }, consignmentRef: string, partner: { id: string; name: string }): CostsPayload {
  return { sourceRef: legSourceRef(leg.id), buying: leg.buy ? lines(partnerLegRef(consignmentRef), leg.buy, partner) : [], selling: [] };
}

// ---- Phase 6: internal billing and delivery exceptions -------------------------------------------

/** The one internal buying line of a consignment billed to another department / a charged exception's selling line. */
export const internalSourceRef = (consignmentId: string) => `trucking:internal:${consignmentId}`;
export const exceptionSourceRef = (exceptionId: string) => `trucking:exception:${exceptionId}`;

/** The vendor of the internal line in the job's Costs. */
export const INTERNAL_VENDOR = "Trucking (internal)";

/**
 * What the job pays Trucking for an internal consignment: one buying line in CZK, the estimate and
 * the real cost both the charge (Trucking prices it itself), with the internal statement number(s)
 * once the month is closed; none when nothing is charged (no rows yet).
 */
export function internalCosts(c: { id: string; ref: string }, charged: { amount: number; statementNumbers: string[] } | null): CostsPayload {
  const sourceRef = internalSourceRef(c.id);
  if (!charged) return noCosts(sourceRef);
  const line: CostLinePush = {
    chargeCode: "road_freight",
    description: `${c.ref} · Internal road freight (Trucking)`,
    qty: 1,
    unit: "consignment",
    unitPrice: charged.amount,
    amount: charged.amount,
    currency: "CZK",
    vendor: INTERNAL_VENDOR,
    haulierId: null,
    realAmount: charged.amount,
    invoiceNumber: charged.statementNumbers.join(", "),
  };
  return { sourceRef, buying: [line], selling: [] };
}

/** A delivery exception charged to the customer: one selling line, "TCZ… · Waiting time 45 min". */
export function exceptionCosts(e: { id: string; kind?: string }, consignmentRef: string, text: string, amount: number, currency: "CZK" | "EUR"): CostsPayload {
  const line: CostLinePush = {
    // Waiting and a second delivery under their own codes (Owl Council 3, F8).
    chargeCode: e.kind === "WAITING_TIME" ? "waiting_time" : e.kind === "REDELIVERY" || e.kind === "FAILED_DELIVERY" ? "redelivery" : "road_freight",
    description: `${consignmentRef} · ${text}`,
    qty: 1,
    unit: "",
    unitPrice: amount,
    amount,
    currency,
    vendor: "",
    haulierId: null,
  };
  return { sourceRef: exceptionSourceRef(e.id), buying: [], selling: [line], differenceLabel: differenceLabel(`${consignmentRef} · ${text}`) };
}

/** The sourceRef of a trip's customer charge in the job's Costs Breakdown. */
export const tripChargesSourceRef = (tripId: string) => `trucking:trip-charges:${tripId}`;

/** The customer's charge as a selling line on the job ("TCZ… · Cancellation charge (LCZ…)"); empty lists remove it. */
export function customerChargeCosts(tripId: string, tripRef: string, charges: TripCharges | null): CostsPayload {
  const sourceRef = tripChargesSourceRef(tripId);
  if (!charges?.customer) return { sourceRef, buying: [], selling: [], differenceLabel: differenceLabel(`${charges?.consignmentRef ?? tripRef} · ${CHARGE_LABEL[charges?.kind ?? "CANCELLED"]}`) };
  const c = charges.customer;
  const line: CostLinePush = {
    chargeCode: "road_freight",
    description: `${priceLineDescription(charges.consignmentRef, CHARGE_LABEL[charges.kind])} (${tripRef})`,
    qty: 1,
    unit: "",
    unitPrice: c.amount,
    amount: c.amount,
    currency: c.currency,
    vendor: "",
    haulierId: null,
  };
  return { sourceRef, buying: [], selling: [line], differenceLabel: differenceLabel(`${charges.consignmentRef} · ${CHARGE_LABEL[charges.kind]}`) };
}

/** The sourceRef of a haulier invoice line's difference recharged to the customer (Owl Council 3, F8). */
export const rechargeSourceRef = (invoiceLineId: string) => `trucking:recharge:${invoiceLineId}`;

/** A difference recharged to the customer: one selling line, "TCZ… · Extra haulier charge (FV 123, LCZ…)". */
export function rechargeCosts(invoiceLineId: string, consignmentRef: string, tripRef: string, invoiceNumber: string, amount: number, currency: "CZK" | "EUR", chargeCode: string): CostsPayload {
  const description = `${consignmentRef} · Extra haulier charge (${invoiceNumber}, ${tripRef})`;
  const line: CostLinePush = { chargeCode, description, qty: 1, unit: "", unitPrice: amount, amount, currency, vendor: "", haulierId: null };
  return { sourceRef: rechargeSourceRef(invoiceLineId), buying: [], selling: [line], differenceLabel: differenceLabel(description) };
}

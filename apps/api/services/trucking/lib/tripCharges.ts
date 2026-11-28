import type { PriceLine, PriceSnapshot, Stop } from "../interfaces/interfaces";

// Money for a truck that did not run as booked (Owl Council 3, R7 · H6): a cancelled FTL trip the
// haulier still charges for (a wasted run, a late cancellation) and goods that go back to the sender
// after loading. A manager records what the haulier invoices - instead of the price when the trip was
// cancelled, on top of it for a return - and what the customer is charged, with a reason. The
// haulier's part is what its invoice is matched against and what the job's buying row says; the
// customer's part is a selling line on the job. Pure.

export type ChargeCurrency = "CZK" | "EUR";

export interface ChargeMoney {
  amount: number;
  currency: ChargeCurrency;
  /** In CZK at the ČNB rate of the day it was recorded (the amount itself when in CZK) */
  amountCzk: number;
}

/** Why the charges are there: the trip was cancelled, or the goods went back after loading. */
export type TripChargeKind = "CANCELLED" | "RETURNED";

export interface TripCharges {
  kind: TripChargeKind;
  /** What the haulier invoices: instead of the price (CANCELLED) or on top of it (RETURNED); null = nothing */
  haulier: ChargeMoney | null;
  /** What we charge the customer; null = nothing */
  customer: ChargeMoney | null;
  reason: string;
  by: string;
  /** ISO */
  at: string;
  /** The booking the trip carried (its job gets the lines) */
  consignmentId: string;
  consignmentRef: string;
}

/**
 * What we pay the haulier on top of its price for something that happened on the way - waiting over
 * the free time, a second delivery (Owl Council 3, R8): decided on the delivery exception by a
 * manager, in the trip's currency. It raises what the haulier's invoice is matched against.
 */
export interface TripExtra {
  exceptionId: string;
  /** The price line's code: WAITING_TIME, REDELIVERY or OTHER (its charge code follows) */
  code: "WAITING_TIME" | "REDELIVERY" | "OTHER";
  /** "Waiting time 95 min" */
  label: string;
  amount: number;
  currency: ChargeCurrency;
  by: string;
  /** ISO */
  at: string;
}

/** Goods sent back to the sender after loading: when, by whom, why, and where they were going. */
export interface ReturnRecord {
  /** ISO */
  at: string;
  by: string;
  reason: string;
  /** The delivery stop as it was before the return */
  delivery: Stop;
  /**
   * The trip's "order changed since it was sent" mark as it was before the return (Review 4, minor 9): an undo puts it
   * back. Null when the order was not sent; absent on a return recorded before this was kept.
   */
  orderBefore?: ReturnOrderMark | null;
}

export interface ReturnOrderMark {
  /** ISO; null = nothing was waiting to be sent again */
  changedAt: string | null;
  changes: string[];
}

export const CHARGE_LABEL: Record<TripChargeKind, string> = {
  CANCELLED: "Cancellation charge",
  RETURNED: "Return to sender",
};

const round2 = (n: number) => Math.round(n * 100) / 100;

const chargeLine = (kind: TripChargeKind, amount: number): PriceLine => ({ code: kind === "CANCELLED" ? "CANCEL" : "RETURN", label: CHARGE_LABEL[kind], qty: 1, unit: "", unitPrice: amount, amount });

/**
 * What the haulier is paid for a trip, the charges counted: a cancelled trip only its cancellation
 * charge (null when there is none); else its price with a return's line and the extras paid on top
 * (R8) added.
 */
export function chargedPrice(trip: { buy: PriceSnapshot | null; cancelledAt: Date | null; charges?: TripCharges | null; extras?: TripExtra[] | null }): PriceSnapshot | null {
  const ch = trip.charges ?? null;
  if (trip.cancelledAt) {
    if (!ch || ch.kind !== "CANCELLED" || !ch.haulier) return null;
    const h = ch.haulier;
    return {
      source: "MANUAL",
      tariffId: null,
      tariffVersionId: null,
      versionNo: null,
      tariffName: "",
      serviceLevel: trip.buy?.serviceLevel ?? null,
      currency: h.currency,
      total: h.amount,
      totalCzk: h.amountCzk,
      lines: [chargeLine("CANCELLED", h.amount)],
      ratedAt: ch.at,
      overrideReason: ch.reason,
    };
  }
  if (!trip.buy) return null;
  const added: PriceLine[] = [
    ...(ch && ch.kind === "RETURNED" && ch.haulier ? [chargeLine("RETURNED", ch.haulier.amount)] : []),
    ...(trip.extras ?? []).map((x): PriceLine => ({ code: x.code, label: x.label, qty: 1, unit: "", unitPrice: x.amount, amount: x.amount })),
  ];
  if (!added.length) return trip.buy;
  const sum = round2(added.reduce((n, l) => n + l.amount, 0));
  const czkPerUnit = trip.buy.total ? trip.buy.totalCzk / trip.buy.total : 1;
  return { ...trip.buy, total: round2(trip.buy.total + sum), totalCzk: round2(trip.buy.totalCzk + sum * czkPerUnit), lines: [...trip.buy.lines, ...added] };
}

/** Whether a haulier invoice can carry a cancelled trip: it has a cancellation charge. */
export const invoiceableCancelled = (trip: { cancelledAt: Date | null; kind?: string; charges?: TripCharges | null }) =>
  !!trip.cancelledAt && trip.kind === "FTL" && trip.charges?.kind === "CANCELLED" && !!trip.charges.haulier;

/** The charges in words ("Haulier 3,500 CZK, customer 4,000 CZK"). */
export function chargesText(ch: Pick<TripCharges, "haulier" | "customer">): string {
  const money = (m: ChargeMoney) => `${m.amount.toLocaleString("en-GB")} ${m.currency}`;
  const parts = [ch.haulier ? `haulier ${money(ch.haulier)}` : "", ch.customer ? `customer ${money(ch.customer)}` : ""].filter(Boolean);
  return parts.length ? parts.join(", ") : "no charges";
}

/** The stop the goods go back to: the pick-up place, as a delivery (no window, no delivery notice). */
export function returnStop(pickup: Stop, delivery: Stop): Stop {
  return {
    ...pickup,
    id: delivery.id,
    kind: "DELIVERY",
    windowFrom: null,
    windowTo: null,
    avizaceRequired: false,
    reference: pickup.reference,
    notes: `Return to sender${pickup.notes ? ` · ${pickup.notes}` : ""}`,
    actualArrival: null,
    actualDeparture: null,
  };
}

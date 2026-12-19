import type { HaulierStatus, ServiceLevelCode } from "./interfaces";

// Phase 7: the Reports tab of Trucking. KPIs worked out on the server from grouped queries, each
// with its stated start and stop points. A figure that cannot be measured is null with the reason
// in `notMeasured` — never invented. Money in CZK.

/** One extra figure of a KPI (per service level, per scope, per haulier, P90 …). */
export interface TruckingKpiPart {
  label: string;
  /** null = not measured (no data). */
  value: number | null;
  unit: string;
  /** How many records the figure is built from. */
  n: number;
}

export type TruckingKpiKey =
  | "onTime"
  | "firstAttempt"
  | "daysToPod"
  | "podMissing"
  | "lineHaulFill"
  | "costPerKg"
  | "costPerPallet"
  | "margin"
  | "exceptionRate"
  | "avizaceDone";

export interface TruckingKpi {
  key: TruckingKpiKey;
  label: string;
  /** null when it cannot be measured in this period (see `notMeasured`). */
  value: number | null;
  /** % · working days · consignments · CZK/kg · CZK/pallet place · per 100 consignments */
  unit: string;
  /** How many records the value is built from. */
  n: number;
  /** "How it is measured": start → stop, the population and the rule. */
  measured: string;
  /** Why the value is null (or what is left out); "" when nothing is missing. */
  notMeasured: string;
  breakdown: TruckingKpiPart[];
}

/** One line of a margin table (Road consignments delivered in the period; internal ones are left out). */
export interface MarginRow {
  /** customer id / lane key ("11000>60200") / service level code ("" = none) / haulier id */
  key: string;
  /** "TEST Odběratel Ostrava" / "110 00 → 602 00 (zones 1 → 4)" / "+1 day" / haulier name */
  label: string;
  consignments: number;
  sellCzk: number;
  buyCzk: number;
  marginCzk: number;
  /** null when the sell is 0 */
  marginPercent: number | null;
  /** How many consignments were below the floor */
  belowFloor: number;
}

export interface HaulierScore {
  haulierCustomerId: string;
  name: string;
  /** Trips that carried the period's delivered consignments */
  trips: number;
  /** Partner deliveries (legs without a trip) of the period's delivered consignments */
  partnerLegs: number;
  /** Delivered consignments the haulier carried (any leg) */
  consignments: number;
  /** Of the consignments the haulier delivered (the last leg), on its own leg against its own order (Owl Council 3, M4 · H10) */
  onTimePercent: number | null;
  /** Of the pick-ups it did in the period (an FTL trip, a pick-up run), by the day its order said */
  pickupOnTimePercent: number | null;
  /** Transport orders sent to it in the period (Test Council S9-Q2: shown as "answered x of y sent") */
  ordersSent: number;
  /** Of those, the orders it answered (confirmed or rejected) */
  ordersAnswered: number;
  /** Of those sent, never answered by the pick-up day: counted as a refusal */
  ordersNoAnswer: number;
  /** Confirmed, of its confirmations, rejections (also one before a re-send it then confirmed) and orders never answered */
  acceptedPercent: number | null;
  /** The usual (median) hours from the send to its confirmation */
  hoursToConfirm: number | null;
  /** Trucks that did not come in the period, while the cause stays the haulier's (one per truck) */
  noShows: number;
  firstAttemptPercent: number | null;
  /** Working days from delivered to POD received */
  avgDaysToPod: number | null;
  /** Claims (CLAIM_HAULIER exceptions) raised in the period */
  claims: number;
  claimedCzk: number;
  /** Trips cancelled or swapped in the period because the haulier let us down (cause HAULIER, Owl Council 3, M2 · R6); a trip counted in noShows is not counted here too */
  takenOff: number;
  /** The haulier's part of the period's delivered consignments (real when invoiced and approved, else estimate) */
  costCzk: number;
  costPerKg: number | null;
  /** Invoices blocked now */
  invoicesBlocked: number;
  /** Σ |difference| of invoices approved in the period */
  invoiceDifferenceCzk: number;
  /** Current profile status */
  status: HaulierStatus;
}

/** A lane asked for (rate calculator / quotes / consignments) that a tariff could not price. */
export interface CoverageGap {
  side: "SELL" | "BUY" | "INTERNAL";
  scope: "LTL" | "FTL" | "LINEHAUL";
  serviceLevel: ServiceLevelCode | null;
  /** CZ postcode, 5 digits */
  postcode: string;
  reason: string;
  /** How many times it was asked for (all time) */
  count: number;
  /** ISO, the last time */
  lastAt: string;
}

/** The Trucking department's result for the period (internal billing included). */
export interface DepartmentResult {
  /** Road consignments delivered in the period, and the cancellation charges of those cancelled in it (TRC-2923) */
  externalSellCzk: number;
  /** Delivery exceptions charged to Road customers (CZK; EUR at the delivery day's ČNB rate) */
  exceptionChargesCzk: number;
  internalChargesCzk: number;
  /** Of the consignments delivered in the period, and the cancellation charges of the Road ones cancelled in it */
  haulierCostCzk: number;
  /**
   * Claimed from hauliers (damage, delays) in the period, CZK: for information only. A claim counts once, in the
   * haulier cost - taken off the haulier's invoice, or given back on its credit note (Owl Council 3, D15) - never
   * again as income.
   */
  haulierClaimsCzk: number;
  /** EUR amounts with no ČNB rate for their day: left out of the figures above (never counted as 0) */
  unconvertedAmounts: number;
  /** externalSell + exceptionCharges + internalCharges − haulierCost */
  resultCzk: number;
  internalByDepartment: { department: string; amountCzk: number; consignments: number }[];
}

export interface TruckingReport {
  /** YYYY-MM-DD (Prague), both days included */
  from: string;
  to: string;
  kpis: TruckingKpi[];
  /** The margin tables and the department result are the managers' (Council Outlay 16, D20): null for anyone else, whose `kpis` have no "margin" either. */
  marginByCustomer: MarginRow[] | null;
  marginByLane: MarginRow[] | null;
  marginByServiceLevel: MarginRow[] | null;
  hauliers: HaulierScore[];
  coverageGaps: CoverageGap[];
  department: DepartmentResult | null;
}

/** Where the haulier invoice of a cost still to accrue stands (Test Council S11-03). */
export interface MonthEndInvoice {
  /** The haulier's invoice number */
  number: string;
  /** WAITING: entered, not approved yet; APPROVED: approved, not exported to Pohoda yet */
  state: "WAITING" | "APPROVED";
}

/** A haulier cost to accrue at month-end: done, and not in the books - no haulier invoice in, or one not approved or not exported to Pohoda yet (Owl Council 3, F1 · M6; Test Council S11-03). */
export interface MonthEndAccrual {
  kind: "TRIP" | "PARTNER_LEG";
  id: string;
  ref: string;
  haulierId: string | null;
  haulierName: string;
  /** Prague day delivered, or cancelled (an LTL pick-up run, line haul or delivery run: arrived) */
  doneOn: string;
  /** The booking's ref; an LTL run's: the bookings it carried, the first three and how many more */
  consignmentRef: string;
  /** Its job's number; an LTL run's: its jobs', as consignmentRef */
  jobNumber: string;
  /** "" for an LTL run of several jobs */
  shipmentId: string;
  /** Billed internally: the cost stays in Trucking's ledger (an LTL run: every booking on it) */
  internal: boolean;
  /** A cancelled trip with a cancellation charge */
  cancelled: boolean;
  amount: number;
  currency: "CZK" | "EUR";
  amountCzk: number;
  /** Its haulier invoice, entered but not in the books yet; null when none is in. `amount` is then the invoice's, without VAT */
  invoice: MonthEndInvoice | null;
  /** Of a closed month: where it stands today (SETTLED = in Pohoda, or no longer owed); absent while the month is open, and in what was stored */
  now?: "NONE" | "WAITING" | "APPROVED" | "SETTLED";
}

/** A consignment delivered and its POD not in, or in and not checked by our team yet: its job cannot be billed. */
export interface MonthEndPodOut {
  id: string;
  ref: string;
  jobNumber: string;
  customerName: string;
  deliveredOn: string;
  internal: boolean;
  /** The POD is in and waits for our team's check (Test Council S11-11); false = no POD yet */
  podIn: boolean;
}

/** One week of the trend (Monday, Prague). */
export interface TrendWeek {
  week: string;
  delivered: number;
  /** On time of those with a promised day (customer-caused failures left out); null when none */
  onTimePercent: number | null;
  sellCzk: number;
  costCzk: number;
  marginCzk: number;
  /** null when nothing had both a sell and a cost */
  marginPercent: number | null;
}

/** The accrual's CZK total of one state (Review 3 R3A-3): no haulier invoice in, one waiting for approval, one approved and not in Pohoda yet. */
export interface MonthEndStateTotal {
  state: "NONE" | "WAITING" | "APPROVED";
  rows: number;
  czk: number;
}

export interface MonthEndCurrencyTotal {
  currency: "CZK" | "EUR";
  amount: number;
}

export interface MonthEndTotals {
  byCurrency: MonthEndCurrencyTotal[];
  czk: number;
  /** Always the three states, in the order NONE, WAITING, APPROVED */
  byState: MonthEndStateTotal[];
}

/** A haulier cost done that nobody priced and no invoice names: said, as nothing can be accrued for it (Owl Council 4). */
export interface MonthEndUnpriced {
  kind: "TRIP" | "PARTNER_LEG";
  id: string;
  ref: string;
  haulierId: string | null;
  haulierName: string;
  doneOn: string;
  consignmentRef: string;
  jobNumber: string;
  shipmentId: string;
  internal: boolean;
}

/** Who closed the month's accrual, and when (Owl Council 4, F8). */
export interface MonthEndClosed {
  at: string;
  by: string;
  /** Nobody had by the 3rd working day of the next month */
  byApp: boolean;
}

/** The haulier accrual of a month: as it is now, or as it was closed. */
export interface MonthEndAccruals {
  accruals: MonthEndAccrual[];
  accrualTotals: MonthEndTotals;
  unpriced: MonthEndUnpriced[];
  closed: MonthEndClosed | null;
}

/** Trucking's month-end (Owl Council 3, F1 · M6). */
export interface TruckingMonthEnd extends MonthEndAccruals {
  month: string;
  /** The month's last day */
  monthEnd: string;
  /** It is over and not closed: a manager may close it */
  canClose: boolean;
  podsOut: MonthEndPodOut[];
  /** More consignments wait than `podsOut` lists (Test Council S11-11): the list is cut, and says so */
  podsOutCut: boolean;
  /** The last 13 weeks to today, oldest first */
  trend: TrendWeek[];
}

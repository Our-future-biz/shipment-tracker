// A shipment's money as a Co-Loading sailing's Earnings tab reads it (Council Outlay 13): its
// selling, and its buying lines sorted into baskets. The box - origin costs, ocean freight,
// destination costs - is priced on the sailing by a manager, so a shipment's own lines of those
// kinds are not counted there; they are added up apart, to be listed. Pure, so it is unit-tested.
//
// Line rules are Costs Breakdown's (lib/jobCostTotals): a row = quantity × unit price (blank
// quantity = 1); buying counts the real cost once its amount is filled in, even when it comes to 0,
// and the estimate only while the real amount is blank (countedCost); selling counts only rows ticked
// "Invoice". Unlike there, an amount in a currency with no rate is left out and its currency named
// (decision D11): the rest of the shipment, and of the sailing, is still shown. A 0 needs no rate.

import { chargeGroup } from "../../../lib/chargeCodes";
import { BOX_EXTRA_CODES, boxKindOf, codeOf, isBoxExtra, ROAD_CODES } from "../../../lib/coLoadingBoxKind";
import type { CoLoadingBoxLine, CoLoadingMoneyItem } from "../interfaces/interfaces";
import { qtyOrOne, toNumber } from "./invoiceCalc";
import { countedCost, countingRows, realCounts, type CzkRates } from "./jobCostTotals";

// The rule that sorts a charge into a box cost is shared with Shipments (lib/coLoadingBoxKind): the same names as before.
export { BOX_EXTRA_CODES, boxKindOf, codeOf, isBoxExtra };

/**
 * The charge codes that are inland delivery (decision D2): moving the cargo over land at
 * destination. LCL and air have one code for collection and delivery alike, so a pick-up at origin
 * typed under it counts too, until inland delivery has a code of its own. Road freight on a sea job
 * is the last mile, and every row Trucking writes is one, whatever its code.
 */
export const INLAND_DELIVERY_CODES: readonly string[] = [
  "inland_collection",
  "inland_haulage",
  "bb_on_carriage",
  "rail_on_carriage",
  "tail_lift",
  "timed_delivery",
  "redelivery",
  "remote_area",
  "delivery",
  "collection",
  "road_freight",
  "road_fuel",
  "road_toll",
];

/**
 * The charges a box itself pays for (Council Review 7, K2): the main carriage, its fuel, and the
 * handling of the box at a terminal or CFS. A shipment's own line under one of these is left out of
 * its costs - the box costs on the sailing cover it - and named. Everything else a shipment causes
 * by itself (heavy-piece handling, lashing, a delivery order, documents, AMS/ENS, VGM) is its own
 * cost, although the catalogue files it under freight or local charges too. "Freight" and "Locals"
 * are the older, unspecific keys: they are taken as the box's.
 */
export const BOX_COVERED_CODES: readonly string[] = [
  "ocean_freight",
  "fcl_baf",
  "lcl_fuel",
  "bb_bunker",
  "air_freight",
  "air_fuel",
  "air_security",
  "rail_freight",
  "rail_wagon",
  "freight",
  "fcl_thc_origin",
  "fcl_thc_destination",
  "cfs_origin",
  "cfs_destination",
  "lcl_terminal_handling",
  "bb_terminal_handling",
  "air_export_handling",
  "air_import_handling",
  "rail_thc_origin",
  "rail_thc_destination",
  "thc_origin",
  "thc_destination",
  "locals",
];

/** A buying line as a box's booking reads it: what it stands for, whether its supplier invoice is in, and what it counts at. */
interface BoxLineEntry {
  kind: CoLoadingBoxLine["kind"];
  booked: boolean;
  currency: string;
  amount: number;
}

/** Lines summed by kind, by whether they are booked, and by currency, to the cent; in that order. */
function sumBoxLines(entries: readonly BoxLineEntry[]): CoLoadingBoxLine[] {
  const out = new Map<string, CoLoadingBoxLine>();
  for (const e of entries) {
    const key = `${e.kind} ${e.booked} ${e.currency}`;
    const sum = out.get(key);
    if (sum) sum.amount += e.amount;
    else out.set(key, { ...e });
  }
  return [...out.values()]
    .map((l) => ({ ...l, amount: Math.round(l.amount * 100) / 100 }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || Number(b.booked) - Number(a.booked) || a.currency.localeCompare(b.currency));
}

/**
 * A buying line's place in a box's booking, or null when it says nothing: booked once its real cost
 * is filled in or it is on a supplier invoice (the supplier's invoice is in), at what it counts at
 * (countedCost); an estimate of 0, or none, is left out - an invoice of 0 is an invoice.
 */
function boxLineEntry(row: BoxLineRow, kind: CoLoadingBoxLine["kind"]): BoxLineEntry | null {
  const booked = realCounts(row) || !!row.supplierInvoiceId;
  const { amount, currency } = countedCost(row);
  if (!booked && !amount) return null;
  return { kind, booked, currency, amount };
}

/** A buying line as a box's booking reads it: a Master Job's cost line, or a shipment's own. */
export interface BoxLineRow {
  category: string;
  estQty: string | null;
  estAmount: string | null;
  estCurrency: string;
  realQty: string | null;
  realAmount: string | null;
  realCurrency: string;
  /** The supplier invoice it is billed on (Accounts Payable); null for an estimate. */
  supplierInvoiceId?: string | null;
}

/**
 * A Co-Loading sailing's Master Job's cost lines as its box's booking reads them (Test Council
 * S2-01): the Master Job's own lines - not the houses' shares, which follow them only when the split
 * is processed again, and never on a house already billed - by the box cost each stands for, whether
 * its supplier invoice is in, and currency. `direction` and `mode` are the sailing's service's.
 */
export function masterJobBoxLines(lines: readonly BoxLineRow[], direction: string, mode: string): CoLoadingBoxLine[] {
  return sumBoxLines(lines.flatMap((l) => boxLineEntry(l, boxKindOf(l.category, direction, mode)) ?? []));
}


/** Where a buying line goes: counted as inland delivery or as another cost, or left out because the box or a master job covers it. */
export type CostBasket = "inland" | "other" | "box" | "master_job";

export interface MoneyBuyRow {
  /** The row's id: a selling row copied from it names it (sourceBuyId). Left out where it is not known. */
  id?: string;
  category: string;
  description?: string;
  estQty: string | null;
  estAmount: string | null;
  estCurrency: string;
  realQty: string | null;
  realAmount: string | null;
  realCurrency: string;
  sourceTruckingRef: string | null;
  sourceMasterJobRef: string | null;
  /** The quote it was copied from; "" or left out for a line of its own */
  sourceQuoteNumber?: string;
  /** The supplier invoice it is billed on (Accounts Payable): its invoice is in. Left out where it is not known. */
  supplierInvoiceId?: string | null;
  /** The collectable it owes on to a handling agent: no cost of ours */
  collectedSellingId?: string | null;
  /** The handling agent's charge for this one shipment it was made from ("agent-charge:<id>") */
  sourceAgentRef?: string | null;
}

export interface MoneySellRow {
  id: string;
  qty: string | null;
  amount: string | null;
  currency: string;
  invoice: boolean;
  /** Money collected for a handling agent: billed, and no revenue of ours */
  collect?: boolean;
  /** The master job cost line it re-invoices: written with a share that is sold on at cost (demurrage). */
  sourceMasterJobRef?: string | null;
  /** The buying row it was copied from ("Copy from buying"). */
  sourceBuyId?: string | null;
}

/**
 * The basket of a buying line. A master job's share first: it is that box's cost, counted there.
 * Then inland delivery. Then what a box itself pays for (BOX_COVERED_CODES). The rest - customs,
 * insurance, storage, handling of a heavy piece, a delivery order, documents, a collection at
 * origin, text typed before the catalogue - is the shipment's own.
 */
export function basketOf(row: Pick<MoneyBuyRow, "category" | "sourceTruckingRef" | "sourceMasterJobRef" | "sourceAgentRef">): CostBasket {
  if (row.sourceMasterJobRef) return "master_job";
  const code = codeOf(row.category);
  if (row.sourceTruckingRef || INLAND_DELIVERY_CODES.includes(code)) return "inland";
  // What the agent charges for this one shipment is beside the box: its charges for the box are box costs.
  if (row.sourceAgentRef) return "other";
  return BOX_COVERED_CODES.includes(code) ? "box" : "other";
}

const round2 = (v: number) => Math.round(v * 100) / 100;

function rateOf(currency: string, rates: CzkRates): number | null {
  if (!currency || currency === "CZK") return 1;
  const r = rates[currency];
  return typeof r === "number" && Number.isFinite(r) && r > 0 ? r : null;
}

/**
 * One shipment's money for Earnings, in CZK at the rates given (its own, as Costs Breakdown shows
 * it). `invoicedSellIds` are its selling rows an open invoice was made from. `direction` is its trade
 * direction, which says at which end of the route a local line of the box is (boxKindOf). `creditedSellIds` are the
 * selling rows whose invoice was credited in full and not made again: no revenue.
 */
export function coLoadingMoney(
  buying: readonly MoneyBuyRow[],
  selling: readonly MoneySellRow[],
  rates: CzkRates,
  invoicedSellIds: ReadonlySet<string>,
  direction = "",
  creditedSellIds: ReadonlySet<string> = new Set(),
): Omit<CoLoadingMoneyItem, "shipmentId"> {
  const missing = new Set<string>();
  const czk = (value: number, currency: string): number | null => {
    const rate = rateOf(currency || "CZK", rates);
    if (rate === null) {
      if (value !== 0) missing.add(currency);
      return null;
    }
    return value * rate;
  };

  const baskets: Record<CostBasket, number> = { inland: 0, other: 0, box: 0, master_job: 0 };
  let unrecognisedLines = 0;
  let handRoadLines = 0;
  const ownBox: BoxLineEntry[] = [];
  // Not a quote's estimate the master job has brought at its real cost: nor is it on Accounts Payable's Expected list then.
  for (const r of countingRows(buying)) {
    const { amount, currency } = countedCost(r);
    const value = czk(amount, currency);
    const basket = basketOf(r);
    // A line with a value that the catalogue does not know is counted as the shipment's own, and said to be so. Its
    // value is the side that counts: a real cost of 0 filled in over an estimate is no value.
    if (basket === "other" && chargeGroup(codeOf(r.category)) === null && amount) unrecognisedLines++;
    if (!r.sourceTruckingRef && !r.sourceMasterJobRef && ROAD_CODES.includes(codeOf(r.category)) && amount) handRoadLines++;
    if (value !== null) baskets[basket] += value;
    // Its own lines of the box's kinds, by the box cost each stands for and whether its invoice is in (Test Council
    // S2-01): the sailing sets them beside its box costs, and an estimate among them is on Accounts Payable's Expected list.
    const entry = basket === "box" ? boxLineEntry(r, boxKindOf(r.category, direction)) : null;
    if (entry) ownBox.push(entry);
  }

  // Selling that passes a Master Job's extra on to the shipment (Owl Council 2, F2; Test Council S2-02):
  // what the box estimate never stands for - demurrage, detention, storage, waiting, an inspection,
  // customs (isBoxExtra). Such a row is the one written with a charged-on share of an extra (it names the
  // master job's line), or one copied from it. Its buying share is left out with every master
  // job share, so the row counts by what it earns over that share's cost: 800 EUR of demurrage passed on
  // at cost earns nothing, raised to 1,000 EUR it earns 200, approved down to 600 it loses 200. Every
  // other - ocean freight, THC, CFS, the delivery order, charged on or copied - is freight selling and
  // counts in full: the box estimate stands for its cost.
  const shareOf = (r: MoneySellRow): MoneyBuyRow | null => {
    if (r.sourceMasterJobRef) return buying.find((b) => b.sourceMasterJobRef === r.sourceMasterJobRef) ?? null;
    return r.sourceBuyId ? (buying.find((b) => b.id === r.sourceBuyId && !!b.sourceMasterJobRef) ?? null) : null;
  };
  const passedOn = (r: MoneySellRow): { share: MoneyBuyRow | null } | null => {
    const share = shareOf(r);
    return share ? (isBoxExtra(share.category) ? { share } : null) : r.sourceMasterJobRef ? { share } : null;
  };
  // A share's cost is taken off once: two rows passing one share on would take it off twice.
  const costTaken = new Set<MoneyBuyRow>();
  const costOf = (share: MoneyBuyRow | null): number | null => {
    if (!share || costTaken.has(share)) return 0;
    costTaken.add(share);
    const { amount, currency } = countedCost(share);
    return amount ? czk(amount, currency) : 0;
  };

  let sellingCzk = 0;
  let invoicedCzk = 0;
  let billableCzk = 0;
  let billedCzk = 0;
  let passedOnCzk = 0;
  let passedOnCostCzk = 0;
  let sellingLines = 0;
  let untickedLines = 0;
  let creditedLines = 0;
  for (const r of selling) {
    const amount = toNumber(r.amount) * qtyOrOne(r.qty);
    if (!amount || r.collect) continue;
    if (!r.invoice) {
      untickedLines++;
      continue;
    }
    // Credited in full and not invoiced again: what it earned was given back (owner's decision, 29 Dec 2026, as Job Profit counts it).
    if (creditedSellIds.has(r.id)) {
      sellingLines++;
      creditedLines++;
      continue;
    }
    const passed = passedOn(r);
    const value = czk(amount, r.currency || "CZK");
    billableCzk += value ?? 0;
    if (invoicedSellIds.has(r.id)) billedCzk += value ?? 0;
    if (passed) {
      const cost = costOf(passed.share);
      // A currency with no rate on either side: named, and the row left out.
      if (value === null || cost === null) continue;
      passedOnCzk += value;
      passedOnCostCzk += cost;
      sellingCzk += value - cost;
      if (invoicedSellIds.has(r.id)) invoicedCzk += value - cost;
      continue;
    }
    sellingLines++;
    if (value === null) continue;
    sellingCzk += value;
    if (invoicedSellIds.has(r.id)) invoicedCzk += value;
  }

  return {
    sellingCzk: round2(sellingCzk),
    invoicedCzk: round2(invoicedCzk),
    billableCzk: round2(billableCzk),
    billedCzk: round2(billedCzk),
    inlandCzk: round2(baskets.inland),
    otherCzk: round2(baskets.other),
    ownBoxCzk: round2(baskets.box),
    masterJobCzk: round2(baskets.master_job),
    passedOnCzk: round2(passedOnCzk),
    passedOnCostCzk: round2(passedOnCostCzk),
    ownBoxLines: sumBoxLines(ownBox),
    sellingLines,
    untickedLines,
    creditedLines,
    unrecognisedLines,
    handRoadLines,
    missingCurrencies: [...missing].sort(),
    eurRate: rateOf("EUR", rates),
  };
}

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

import { chargeGroup, toChargeCode } from "../../../lib/chargeCodes";
import type { CoLoadingMoneyItem } from "../interfaces/interfaces";
import { qtyOrOne, toNumber } from "./invoiceCalc";
import { countedCost, type CzkRates } from "./jobCostTotals";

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

/** Road freight typed on a shipment by hand: the trunk haul to the hub belongs to the box's Origin Costs (K5), so such a line is remarked on. */
const ROAD_CODES: readonly string[] = ["road_freight", "road_fuel", "road_toll"];

/**
 * The code of a category, in any letter case: "OCEAN_FREIGHT" and "Inland_Collection" are the codes
 * they spell (the catalogue's own reading matches a code in lower case only). Text that is no code
 * and no label stays as typed.
 */
export function codeOf(category: string): string {
  const code = toChargeCode(category);
  if (chargeGroup(code) !== null) return code;
  const lower = toChargeCode(category.trim().toLowerCase());
  return chargeGroup(lower) !== null ? lower : code;
}

/** Where a buying line goes: counted as inland delivery or as another cost, or left out because the box or a master job covers it. */
export type CostBasket = "inland" | "other" | "box" | "master_job";

export interface MoneyBuyRow {
  /** The row's id: a selling row copied from it names it (sourceBuyId). Left out where it is not known. */
  id?: string;
  category: string;
  estQty: string | null;
  estAmount: string | null;
  estCurrency: string;
  realQty: string | null;
  realAmount: string | null;
  realCurrency: string;
  sourceTruckingRef: string | null;
  sourceMasterJobRef: string | null;
}

export interface MoneySellRow {
  id: string;
  qty: string | null;
  amount: string | null;
  currency: string;
  invoice: boolean;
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
export function basketOf(row: Pick<MoneyBuyRow, "category" | "sourceTruckingRef" | "sourceMasterJobRef">): CostBasket {
  if (row.sourceMasterJobRef) return "master_job";
  const code = codeOf(row.category);
  if (row.sourceTruckingRef || INLAND_DELIVERY_CODES.includes(code)) return "inland";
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
 * it). `invoicedSellIds` are its selling rows an open invoice was made from.
 */
export function coLoadingMoney(buying: readonly MoneyBuyRow[], selling: readonly MoneySellRow[], rates: CzkRates, invoicedSellIds: ReadonlySet<string>): Omit<CoLoadingMoneyItem, "shipmentId"> {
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
  for (const r of buying) {
    const { amount, currency } = countedCost(r);
    const value = czk(amount, currency);
    const basket = basketOf(r);
    // A line with a value that the catalogue does not know is counted as the shipment's own, and said to be so. Its
    // value is the side that counts: a real cost of 0 filled in over an estimate is no value.
    if (basket === "other" && chargeGroup(codeOf(r.category)) === null && amount) unrecognisedLines++;
    if (!r.sourceTruckingRef && !r.sourceMasterJobRef && ROAD_CODES.includes(codeOf(r.category)) && amount) handRoadLines++;
    if (value !== null) baskets[basket] += value;
  }

  // A master job's cost sold on to the shipment (Owl Council 2, F2): its buying share is the box's cost,
  // counted there and left out here - so its selling is left out too. Counted alone, 800 EUR of
  // demurrage passed on at cost read as 800 EUR of profit. Such a selling row is the one written with
  // a sold-at-cost share (it names the master job's line), or one copied from a master job's share.
  const masterJobBuyIds = new Set(buying.filter((r) => r.sourceMasterJobRef && r.id).map((r) => r.id!));
  const passedOn = (r: MoneySellRow) => !!r.sourceMasterJobRef || (!!r.sourceBuyId && masterJobBuyIds.has(r.sourceBuyId));

  let sellingCzk = 0;
  let invoicedCzk = 0;
  let passedOnCzk = 0;
  let sellingLines = 0;
  let untickedLines = 0;
  for (const r of selling) {
    const amount = toNumber(r.amount) * qtyOrOne(r.qty);
    if (!amount) continue;
    if (!r.invoice) {
      untickedLines++;
      continue;
    }
    if (passedOn(r)) {
      passedOnCzk += czk(amount, r.currency || "CZK") ?? 0;
      continue;
    }
    sellingLines++;
    const value = czk(amount, r.currency || "CZK");
    if (value === null) continue;
    sellingCzk += value;
    if (invoicedSellIds.has(r.id)) invoicedCzk += value;
  }

  return {
    sellingCzk: round2(sellingCzk),
    invoicedCzk: round2(invoicedCzk),
    inlandCzk: round2(baskets.inland),
    otherCzk: round2(baskets.other),
    ownBoxCzk: round2(baskets.box),
    masterJobCzk: round2(baskets.master_job),
    passedOnCzk: round2(passedOnCzk),
    sellingLines,
    untickedLines,
    unrecognisedLines,
    handRoadLines,
    missingCurrencies: [...missing].sort(),
    eurRate: rateOf("EUR", rates),
  };
}

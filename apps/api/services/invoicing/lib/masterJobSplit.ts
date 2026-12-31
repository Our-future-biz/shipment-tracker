import { toChargeCode } from "../../../lib/chargeCodes";
import { splitCents } from "./costSplit";
import { round2 } from "./invoiceCalc";
import type { InvoiceCostRecord, NewInvoiceCostRecord } from "../schemas/invoiceCost.schema";
import type { MasterJobSplitMethod } from "../schemas/masterJobCost.schema";

// How a master job's buying lines are shared out over its shipments. Pure, so the split has its test.

/** A shipment's share of a line, as written into its Costs Breakdown. */
export type SplitRowValues = Pick<
  NewInvoiceCostRecord,
  "shipmentId" | "category" | "description" | "vendor" | "estAmount" | "estCurrency" | "realAmount" | "realCurrency" | "invoiceNumber" | "received" | "sourceMasterJobRef"
> & {
  lineSort: number;
  /** Its line is charged on to the customers: the share calls for a selling row (soldAtCostRows) */
  chargeOn: boolean;
};

// Split rows go after a shipment's own lines.
export const SPLIT_SORT_BASE = 100_000;

// The columns a split row takes from its line.
export const SPLIT_FIELDS = [
  "category", "description", "vendor", "estAmount", "estCurrency", "realAmount", "realCurrency", "invoiceNumber", "received", "sortOrder",
] as const;

/** The columns a share is written with: its line's, and its place after the shipment's own lines. */
export function splitRowColumns({ lineSort, chargeOn: _chargeOn, ...row }: SplitRowValues) {
  return { ...row, sortOrder: SPLIT_SORT_BASE + lineSort };
}

// What a share is judged on: its place among the lines, moved by a line copied above it, changes no cost (fault 49). A
// split processed all the same writes it.
const COST_FIELDS = SPLIT_FIELDS.filter((f) => f !== "sortOrder");

/** Whether a row in a shipment's Costs Breakdown already says what its share would write. */
export function splitRowUnchanged(written: Pick<InvoiceCostRecord, (typeof SPLIT_FIELDS)[number]>, row: SplitRowValues, fields: readonly (typeof SPLIT_FIELDS)[number][] = SPLIT_FIELDS): boolean {
  const values = splitRowColumns(row);
  return fields.every((f) => (written[f] ?? null) === (values[f] ?? null));
}

/** Whether the shipments carry exactly these shares: one row each, costing the same, and no others. */
export function splitRowsInSync(
  written: (Pick<InvoiceCostRecord, "shipmentId" | "sourceMasterJobRef" | (typeof SPLIT_FIELDS)[number]>)[],
  rows: SplitRowValues[],
): boolean {
  if (written.length !== rows.length) return false;
  const byKey = new Map(written.map((r) => [`${r.shipmentId} ${r.sourceMasterJobRef}`, r]));
  return rows.every((row) => {
    const current = byKey.get(`${row.shipmentId} ${row.sourceMasterJobRef}`);
    return !!current && splitRowUnchanged(current, row, COST_FIELDS);
  });
}

// The charges a master job's line charges on to the customers unless somebody unticks it (Council Outlay 17, D25).
const CHARGED_ON = new Set(["container_demurrage", "container_detention"]);

export const chargedOnByDefault = (category: string): boolean => CHARGED_ON.has(toChargeCode(category));

/** Whether a line whose charge changes is still charged on: as the new charge starts, unless somebody chose otherwise on it. */
export const chargeOnAfter = (line: { category: string; chargeOn: boolean }, category: string): boolean =>
  line.chargeOn === chargedOnByDefault(line.category) ? chargedOnByDefault(category) : line.chargeOn;

/** A selling row a share of a sold-at-cost line calls for. */
export interface SoldAtCostRow {
  shipmentId: string;
  category: string;
  description: string;
  amount: string;
  currency: string;
  sourceMasterJobRef: string;
}

/** A selling row the split keeps, as it is now. */
export type CurrentSoldAtCostRow = Omit<SoldAtCostRow, "amount" | "sourceMasterJobRef"> & {
  id: string;
  amount: string | null;
  sourceMasterJobRef: string | null;
  /** A number of its own: what the share cost when it was set. Absent or null = it follows the cost. */
  amountOverrideCost?: string | null;
};

/**
 * Whether a row keeps its own number at this cost. A number at or above the cost stays (a margin
 * someone set). One below it stays only at the very cost it was approved for: an approval for one
 * cost doesn't cover another, so the row goes back to the cost.
 */
export function keepsOwnAmount(row: CurrentSoldAtCostRow, wanted: SoldAtCostRow): boolean {
  if (row.amountOverrideCost == null || row.currency !== wanted.currency) return false;
  return row.amountOverrideCost === wanted.amount || Number(row.amount ?? 0) >= Number(wanted.amount);
}

const soldAtCostKey = (row: { shipmentId: string; sourceMasterJobRef: string | null }) => `${row.shipmentId} ${row.sourceMasterJobRef}`;

/** The selling rows these shares call for: the same amount as the share, its real cost or else its estimate. */
export function soldAtCostRows(rows: SplitRowValues[]): SoldAtCostRow[] {
  return rows.flatMap((row) => {
    if (!row.chargeOn || !row.sourceMasterJobRef) return [];
    const real = row.realAmount != null;
    const amount = real ? row.realAmount : row.estAmount;
    if (amount == null) return [];
    return [{
      shipmentId: row.shipmentId,
      category: row.category ?? "",
      description: row.description ?? "",
      amount,
      currency: (real ? row.realCurrency : row.estCurrency) ?? "CZK",
      sourceMasterJobRef: row.sourceMasterJobRef,
    }];
  });
}

export interface SoldAtCostPlan {
  add: SoldAtCostRow[];
  /** keepAmount: the row's own number stays, and only what else it takes from its line is written. */
  change: { id: string; row: SoldAtCostRow; keepAmount: boolean }[];
  remove: string[];
  /** Rows that differ from the split, or have left it, but stay: they are on an issued invoice. */
  onInvoices: number;
}

/**
 * What to write so the shipments sell on what the split says. A row on an issued invoice is part of
 * a tax document and stays as it is. A share of 0.00 gets no row, and one it had goes, unless it has a
 * number of its own. A share in `noRowFor` (by shipment and ref) gets no row: someone
 * already copied it with Copy from buying, so it would bill twice, or a manager approved taking it off.
 */
export function planSoldAtCost(current: CurrentSoldAtCostRow[], wanted: SoldAtCostRow[], invoiced: Set<string>, noRowFor: Set<string> = new Set()): SoldAtCostPlan {
  const plan: SoldAtCostPlan = { add: [], change: [], remove: [], onInvoices: 0 };
  const byKey = new Map(current.map((r) => [soldAtCostKey(r), r]));
  const wantedKeys = new Set(wanted.map(soldAtCostKey));
  for (const row of wanted) {
    const existing = byKey.get(soldAtCostKey(row));
    const nothing = Number(row.amount) === 0;
    if (nothing && existing && !keepsOwnAmount(existing, row)) {
      wantedKeys.delete(soldAtCostKey(row));
      continue;
    }
    if (!existing) {
      if (!nothing && !noRowFor.has(soldAtCostKey(row))) plan.add.push(row);
      continue;
    }
    const keepAmount = keepsOwnAmount(existing, row);
    const same = (keepAmount || existing.amount === row.amount) && existing.currency === row.currency && existing.category === row.category && existing.description === row.description;
    if (same) continue;
    if (invoiced.has(existing.id)) plan.onInvoices += 1;
    else plan.change.push({ id: existing.id, row, keepAmount });
  }
  const seen = new Set<string>();
  for (const row of current) {
    const key = soldAtCostKey(row);
    // A second row of one share (none should exist) goes the way of a row that left the split.
    if (wantedKeys.has(key) && !seen.has(key) && byKey.get(key)?.id === row.id) {
      seen.add(key);
      continue;
    }
    if (invoiced.has(row.id)) plan.onInvoices += 1;
    else plan.remove.push(row.id);
  }
  return plan;
}

/**
 * The shares a manager approved taking off the selling, by shipment and ref: only at the very cost
 * approved. An approval for one cost doesn't cover another, so at a new cost the row comes back.
 */
export function waivedShares(
  waived: { shipmentId: string; sourceMasterJobRef: string | null; currency: string; amountOverrideCost: string | null }[],
  wanted: SoldAtCostRow[],
): Set<string> {
  // approved at a cost: its amount and its currency (100 EUR is not 100 USD)
  const approvedAt = new Set(waived.map((w) => `${soldAtCostKey(w)} ${w.amountOverrideCost} ${w.currency}`));
  return new Set(wanted.filter((w) => approvedAt.has(`${soldAtCostKey(w)} ${w.amount} ${w.currency}`)).map(soldAtCostKey));
}

/** Whether the plan writes nothing. */
export const soldAtCostInSync = (plan: SoldAtCostPlan) => plan.add.length === 0 && plan.change.length === 0 && plan.remove.length === 0;

/**
 * What the split writes to: every shipment but the billed ones. A billed shipment (an issued invoice not
 * credited, lib/billedLock) keeps the shares it carries, buying and selling, as they are.
 */
export const notBilled = <T extends { shipmentId: string }>(list: readonly T[], billed: ReadonlySet<string>): T[] => list.filter((r) => !billed.has(r.shipmentId));

/**
 * The billed shipments whose rows differ from the split - a buying share, or a selling row it calls for -
 * and so stay as they are until the invoice is credited; sorted.
 */
export function billedOutOfSync(
  billed: ReadonlySet<string>,
  written: (Pick<InvoiceCostRecord, "shipmentId" | "sourceMasterJobRef" | (typeof SPLIT_FIELDS)[number]>)[],
  rows: SplitRowValues[],
  selling: { current: CurrentSoldAtCostRow[]; wanted: SoldAtCostRow[]; invoiced: Set<string>; noRowFor?: Set<string> },
): string[] {
  return [...billed].sort().filter((shipmentId) => {
    const of = <T extends { shipmentId: string }>(list: readonly T[]) => list.filter((r) => r.shipmentId === shipmentId);
    const plan = planSoldAtCost(of(selling.current), of(selling.wanted), selling.invoiced, selling.noRowFor);
    return !splitRowsInSync(of(written), of(rows)) || !soldAtCostInSync(plan) || plan.onInvoices > 0;
  });
}

/** What the shipments carry of a master job's split now, read from the database. */
export interface SplitFacts {
  /** The live share rows in the shipments' Costs Breakdowns */
  written: InvoiceCostRecord[];
  /** The selling rows the split keeps */
  current: CurrentSoldAtCostRow[];
  /** The billed shipments */
  billed: ReadonlySet<string>;
  /** The selling rows on an issued invoice, by id */
  invoiced: Set<string>;
  /** The shares someone copied with Copy from buying, by shipment and ref */
  copied: ReadonlySet<string>;
  /** The shares a manager approved taking off the selling */
  waived: Parameters<typeof waivedShares>[0];
}

/** Whether the shipments carry exactly these shares and the selling rows they call for (masterJobCostRepository splitState). */
export function splitStateOf({ written, current, billed, invoiced, copied, waived }: SplitFacts, rows: SplitRowValues[]) {
  const wanted = soldAtCostRows(rows);
  const noRowFor = new Set([...copied, ...waivedShares(waived, wanted)]);
  const plan = planSoldAtCost(notBilled(current, billed), notBilled(wanted, billed), invoiced, noRowFor);
  return {
    written: written.length,
    inSync: splitRowsInSync(notBilled(written, billed), notBilled(rows, billed)) && soldAtCostInSync(plan),
    sellingOnInvoices: plan.onInvoices,
    billedKept: billedOutOfSync(billed, written, rows, { current, wanted, invoiced, noRowFor }),
    carrying: [...new Set(notBilled(written, billed).map((r) => r.shipmentId))],
  };
}

/** Where a split stands in one word (interfaces MasterJobSplitStanding). */
export const splitStandingOf = ({ written, inSync }: { written: number; inSync: boolean }) =>
  inSync ? (written > 0 ? "processed" : "none") : written > 0 ? "out_of_date" : "not_processed";

/** A shipment of the master job and its freight tons (W/M: the greater of tons and cbm; on an air master job its chargeable weight, in tonnes). */
export interface SplitHouse {
  shipmentId: string;
  jobNumber: string;
  freightTon: number;
  /** Cancelled Shipment: shown, but it gets no part of a line. */
  cancelled?: boolean;
  /** Not in the box (Short-shipped): shown, but it gets no part of a line (owner's decision, 31 Dec 2026). */
  leftBehind?: boolean;
  /** Its containers, each with what of it weighs there. */
  containers?: { containerNumber: string; freightTon: number }[];
}

/** Whether a shipment of the master job may carry a part of its costs: only what sails in the box does. A billed one keeps what it carries all the same. */
export const mayCarry = (h: Pick<SplitHouse, "cancelled" | "leftBehind">): boolean => !h.cancelled && !h.leftBehind;

export interface SplitLineInput {
  splitMethod: MasterJobSplitMethod;
  estQty: string | null;
  estAmount: string | null;
  realQty: string | null;
  realAmount: string | null;
  /** False: the line is not shared out, so no shipment carries a part (none given counts as in). */
  inSplit?: boolean;
  /** The shipments taken out of this line's split. */
  excludedShipmentIds?: string[];
  /** The one container the cost is of; "" = the whole master job. */
  containerNumber?: string;
}

/**
 * What a billed shipment carries of a line, on the master job still or not: its share stays as it was billed, so it
 * comes off the line before the rest is shared out.
 */
export interface CarriedShare {
  lineId: string;
  shipmentId: string;
  est: string | null;
  estCurrency: string;
  real: string | null;
  realCurrency: string;
}

/** One shipment's part of a line: the estimated and the real total, or null where the line has none. */
export interface SplitShare {
  shipmentId: string;
  est: string | null;
  real: string | null;
}

/** The ref a shipment's row of a master job's line carries: "master:<masterJobId>:<lineId>". */
export const masterJobRef = (masterJobId: string, lineId: string) => `master:${masterJobId}:${lineId}`;
export const masterJobRefPrefix = (masterJobId: string) => `master:${masterJobId}:`;
/** The master job a row's ref names; "" for a row that is no share. */
export const masterJobIdOfRef = (ref: string | null): string => (ref?.startsWith("master:") ? (ref.split(":")[1] ?? "") : "");

/** The most a line may come to, in cents: a share is stored with 12 digits before the point, and one shipment may carry it all. */
export const MAX_LINE_CENTS = 99_999_999_999_999;

/** Whether a side of the line comes to more than can be shared out. */
export const lineTooHigh = (amount: string | null, qty: string | null): boolean => Math.abs(lineTotalCents(amount, qty) ?? 0) > MAX_LINE_CENTS;

/**
 * A line's total: its amount times its quantity (no quantity counts as 1), in cents, half a cent away from zero as the
 * screen rounds it (round2); null when it has no amount.
 */
export function lineTotalCents(amount: string | null, qty: string | null): number | null {
  if (amount == null || amount.trim() === "") return null;
  const a = Number(amount);
  if (!Number.isFinite(a)) return null;
  const q = qty == null || qty.trim() === "" ? 1 : Number(qty);
  return Math.round(round2(a * (Number.isFinite(q) ? q : 1)) * 100);
}

/** What a carried share counts as: its real cost, and its estimate while it has none (lib/jobCostTotals countedCost). */
export const carriedCost = (c: CarriedShare): { amount: string | null; currency: string } =>
  c.real != null ? { amount: c.real, currency: c.realCurrency } : { amount: c.est, currency: c.estCurrency };

type SplitTotals = Pick<SplitLineInput, "estQty" | "estAmount" | "realQty" | "realAmount"> & { estCurrency?: string; realCurrency?: string };

/** A total less what is carried of it already, never past zero (a credit, below zero, likewise). */
const lessCarried = (total: number, carried: number): number => (total < 0 ? Math.min(0, total - carried) : Math.max(0, total - carried));

/** A carried share's own estimate in cents, in the line's currency only. */
const estOf = (line: SplitTotals, c: CarriedShare): number => (c.estCurrency === line.estCurrency ? (lineTotalCents(c.est, null) ?? 0) : 0);

/**
 * What a carried share takes off the line's estimate, in cents: its own estimate. While the line has no real cost (one
 * taken off again with its supplier invoice), a share that carries one takes that off: it is what counts there.
 */
function carriedEst(line: SplitTotals, c: CarriedShare): number {
  const counted = carriedCost(c);
  if (lineTotalCents(line.realAmount, line.realQty) == null && counted.currency === line.estCurrency) return lineTotalCents(counted.amount, null) ?? 0;
  return estOf(line, c);
}

/**
 * What a carried share takes off the line's real cost, in cents. A share billed before the real cost came counts with
 * its estimate, as it does on that shipment. One in another currency than the real cost takes off the same part of it
 * as its estimate is of the line's (50 of 100 EUR: half of the 2,500 CZK).
 */
function carriedReal(line: SplitTotals, c: CarriedShare): number {
  const counted = carriedCost(c);
  if (counted.amount != null && counted.currency === line.realCurrency) return lineTotalCents(counted.amount, null) ?? 0;
  const real = lineTotalCents(line.realAmount, line.realQty);
  const est = lineTotalCents(line.estAmount, line.estQty);
  return real && est ? Math.round((real * estOf(line, c)) / est) : 0;
}

/** What a carried share takes off the line, in cents of the cost that counts. */
export const carriedOff = (line: SplitTotals, c: CarriedShare): number => (lineTotalCents(line.realAmount, line.realQty) != null ? carriedReal(line, c) : carriedEst(line, c));

/**
 * Whether a carried share takes nothing off the line though it costs something: it is in another currency than the line
 * now counts in, with no estimate to compare it by (one cleared since). The others get the whole line, so all of the
 * share is over it.
 */
export function carriedUncounted(line: SplitTotals, c: CarriedShare): boolean {
  if (!Number(carriedCost(c).amount ?? 0)) return false;
  return carriedOff(line, c) === 0;
}

/** What each shipment weighs in a line's split: its freight tons, or 1 each for "per shipment". */
export function splitWeights(method: MasterJobSplitMethod, houses: SplitHouse[]): number[] {
  return houses.map((h) => (method === "shipment" ? 1 : Math.max(0, Number.isFinite(h.freightTon) ? h.freightTon : 0)));
}

/** The shipments in a container, each weighing what of it is there; all of them, whole, without one. */
export function housesInContainer(containerNumber: string | undefined, houses: SplitHouse[]): SplitHouse[] {
  if (!containerNumber) return houses;
  return houses.flatMap((h) => {
    const part = h.containers?.find((c) => c.containerNumber === containerNumber);
    return part ? [{ ...h, freightTon: part.freightTon }] : [];
  });
}

/**
 * The shipments a line is shared out over: the master job's - of a cost of one container, those in it - without the
 * cancelled and Short-shipped ones and those taken out of its split.
 */
export function housesInSplit(line: Pick<SplitLineInput, "excludedShipmentIds" | "containerNumber">, houses: SplitHouse[]): SplitHouse[] {
  const out = new Set(line.excludedShipmentIds ?? []);
  return housesInContainer(line.containerNumber, houses).filter((h) => mayCarry(h) && !out.has(h.shipmentId));
}

/** What the shipments carry of a line, in cents: its real cost, and its estimate while it has none. Null without either. */
export const countedCents = (line: Pick<SplitLineInput, "estQty" | "estAmount" | "realQty" | "realAmount">): number | null =>
  lineTotalCents(line.realAmount, line.realQty) ?? lineTotalCents(line.estAmount, line.estQty);

/** The shipments with a weight in a line's split, whatever it costs: none while the line is out of it. */
export function weighingIn(line: Pick<SplitLineInput, "splitMethod" | "inSplit" | "excludedShipmentIds" | "containerNumber">, houses: SplitHouse[]): string[] {
  if (line.inSplit === false) return [];
  const inSplit = housesInSplit(line, houses);
  const weights = splitWeights(line.splitMethod, inSplit);
  return inSplit.filter((_, i) => weights[i]! > 0).map((h) => h.shipmentId);
}

/** The shipments that carry a part of a line: none while it costs nothing. */
export const carriersOf = (line: SplitLineInput, houses: SplitHouse[]): string[] => (countedCents(line) ? weighingIn(line, houses) : []);

/** How the billed shipments stand in the split. */
export interface SplitStanding {
  /** Every share a billed shipment carries, on the master job or not: it stays as it was billed */
  carried: readonly CarriedShare[];
  /** The billed shipments: none gets a part, whatever it carries */
  billed: ReadonlySet<string>;
  /**
   * A billed shipment that never carries its part of the line because its cost is on it already - the estimate from
   * its quote, or the haulier's cost Trucking keeps. That part is not the others' to carry: they get theirs as before.
   */
  covered?: (shipmentId: string) => { est: boolean; real: boolean };
  /** What the billed ones have of the line's real cost by the estimates of their quotes (lib/quoteStanding quotedShares) */
  quoted?: readonly CarriedShare[];
}

/** A line shared out: the parts of the shipments not billed, and what doesn't come out, in cents of the cost that counts. */
export interface LineSplit {
  shares: SplitShare[];
  /** Left on no shipment, as none is there to carry it */
  onNobody: number;
  /** Carried by the billed shipments above what the line now costs */
  over: number;
  /** The currency of the two: the real cost's, or the estimate's while there is none */
  currency: string;
}

const NONE_BILLED: SplitStanding = { carried: [], billed: new Set() };

/**
 * The one split of a line (the preview, processing it, and whether the shipments carry it all read this).
 *
 * A billed shipment keeps the part it carries, or has by its quote's estimate, so that comes off the line first and the
 * rest is shared out over the shipments not billed: all the parts add up to the line's total to the cent. A billed one
 * that has nothing of it (a line added after the billing) gets nothing, and the others carry it all. What nobody is left to carry, and what
 * the billed ones carry above the line's cost, is told (onNobody, over), not lost.
 *
 * A cancelled or Short-shipped shipment, one taken out of the line's split, or that weighs nothing (W/M 0 under a W/M split), gets no part; with
 * nothing to split by - a line not in the split, no shipments, or none with a W/M - nobody does.
 */
export function shareLine(line: SplitLineInput & { estCurrency?: string; realCurrency?: string }, houses: SplitHouse[], standing: SplitStanding = NONE_BILLED): LineSplit {
  const estTotal = lineTotalCents(line.estAmount, line.estQty);
  const realTotal = lineTotalCents(line.realAmount, line.realQty);
  const currency = (realTotal != null ? line.realCurrency : line.estCurrency) ?? "CZK";
  // A line saved before its total had a limit (MAX_LINE_CENTS) is not shared out: processing the split names it.
  const tooHigh = lineTooHigh(line.estAmount, line.estQty) || lineTooHigh(line.realAmount, line.realQty);
  if (line.inSplit === false || tooHigh) return { shares: [], onNobody: 0, over: 0, currency };
  const inSplit = housesInSplit(line, houses);
  const weights = splitWeights(line.splitMethod, inSplit);

  const side = (total: number | null, key: "est" | "real", carriers: readonly CarriedShare[], worth: (c: CarriedShare) => number) => {
    const sum = (list: readonly CarriedShare[]) => list.reduce((cents, c) => cents + worth(c), 0);
    const carried = sum(carriers);
    const over = total == null || total >= 0 ? Math.max(0, carried - (total ?? 0)) : Math.max(0, total - carried);
    if (total == null) return { parts: null, onNobody: 0, over };
    const takes = inSplit.map((h) => !standing.billed.has(h.shipmentId) || !!standing.covered?.(h.shipmentId)[key]);
    const open = weights.map((w, i) => (takes[i] ? w : 0));
    const left = lessCarried(total, carried);
    if (!open.some((w) => w > 0)) return { parts: null, onNobody: Math.abs(left), over };
    // While the billed ones carry just their part of it, the others' parts are the whole split's: billing one moves
    // no cent on another (the rest split by itself could round otherwise).
    const inIds = new Set(inSplit.map((h) => h.shipmentId));
    const whole = splitCents(lessCarried(total, sum(carriers.filter((c) => !inIds.has(c.shipmentId)))), weights);
    const asBilled = inSplit.every((h, i) => takes[i] || whole[i] === sum(carriers.filter((c) => c.shipmentId === h.shipmentId)));
    return { parts: asBilled ? whole : splitCents(left, open), onNobody: 0, over };
  };
  const est = side(estTotal, "est", standing.carried, (c) => carriedEst(line, c));
  const real = side(realTotal, "real", [...standing.carried, ...(standing.quoted ?? [])], (c) => carriedReal(line, c));
  const text = (parts: number[] | null, i: number) => (parts ? (parts[i]! / 100).toFixed(2) : null);
  const counted = realTotal != null ? real : est;
  return {
    shares: inSplit.flatMap((h, i) =>
      weights[i]! > 0 && !standing.billed.has(h.shipmentId) ? [{ shipmentId: h.shipmentId, est: text(est.parts, i), real: text(real.parts, i) }] : [],
    ),
    onNobody: counted.onNobody,
    over: counted.over,
    currency,
  };
}

/** Each shipment's part of a line (shareLine). */
export const splitLine = (line: Parameters<typeof shareLine>[0], houses: SplitHouse[], standing: SplitStanding = NONE_BILLED): SplitShare[] =>
  shareLine(line, houses, standing).shares;

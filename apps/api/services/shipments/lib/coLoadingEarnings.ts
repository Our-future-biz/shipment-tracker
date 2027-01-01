// A Co-Loading sailing's earnings (Council Outlay 13): what its shipments sell for and
// what they cost of their own, from each shipment's Costs Breakdown. Pure: the service reads the
// box's shipments (Shipments) and their money (Invoicing), this puts the two together.
//
// Every figure is a shipment's own, in CZK at its own ČNB rates, and in EUR at its own EUR rate, so
// a row agrees with the shipment's Costs Breakdown. A cancelled shipment is listed and not counted;
// its selling is shown apart - and so is a Short-shipped one's, which did not sail in this box (owner's
// decision, 31 Dec 2026). An amount with no rate is left out and named: a total with gaps says
// "incomplete". Money that could not be read is not known - never shown as 0.

import type { BoxBookingLine, BoxCostBooking, BoxUtilizationRow, EarningsAmount, EarningsRow, ProfitAtInvoiced, SailingBoxCosts, SailingEarnings, SailingProfit } from "../interfaces/interfaces";
import { boxCostsOf, shareCents } from "./coLoadingBoxCosts";
import { aboard } from "./coLoadingLoadState";

/** A shipment's money as Invoicing gives it (its `_internalCoLoadingMoney`). */
export interface ShipmentMoney {
  shipmentId: string;
  sellingCzk: number;
  invoicedCzk: number;
  inlandCzk: number;
  otherCzk: number;
  ownBoxCzk: number;
  masterJobCzk: number;
  /** What its customer is to be invoiced in all, and what of it is. Left out by an older answer. */
  billableCzk?: number;
  billedCzk?: number;
  /**
   * Selling that passes a Master Job's extra on, and what those extras cost: in `sellingCzk` only by what it
   * earns over that cost (Owl Council 2, F2; Test Council S2-02). Left out by an older answer.
   */
  passedOnCzk?: number;
  passedOnCostCzk?: number;
  /** Its own lines of the box's kinds, by kind, whether invoiced and currency (Test Council S2-01). Left out by an older answer. */
  ownBoxLines?: BoxBookingLine[];
  sellingLines: number;
  untickedLines: number;
  /** Selling lines whose invoice was credited in full. Left out by an older answer. */
  creditedLines?: number;
  unrecognisedLines: number;
  handRoadLines?: number;
  missingCurrencies: string[];
  eurRate: number | null;
}

/** A difference of a shipment's invoices from its revenue smaller than this, in CZK, is rounding. */
const ROUNDING_CZK = 1;

const round2 = (v: number) => Math.round(v * 100) / 100;

/** An amount in CZK and, at this rate, in EUR; no EUR figure without a rate. */
const amount = (czk: number, eurRate: number | null): EarningsAmount => ({ czk: round2(czk), eur: eurRate ? round2(czk / eurRate) : null });

/**
 * An amount as one figure: the one shown as the main one - EUR, or CZK where no EUR rate is known.
 * It decides profit or loss, the colour, the order of the rows (Council Review 7, K6): shipments are
 * valued at their own rates and the box at the departure day's, so EUR and CZK can disagree.
 */
export const lead = (a: EarningsAmount): number => a.eur ?? a.czk;

/** Two amounts in one currency to compare: both in EUR when both have one, else both in CZK. */
const inOne = (a: EarningsAmount, b: EarningsAmount): [number, number] => (a.eur !== null && b.eur !== null ? [a.eur, b.eur] : [a.czk, b.czk]);

/** Profit as a share of the revenue, in %, one decimal, in the figures shown; null without revenue. */
export function marginOf(profit: EarningsAmount, selling: EarningsAmount): number | null {
  const [p, s] = inOne(profit, selling);
  return s > 0 ? Math.round((p / s) * 1000) / 10 : null;
}

/** Amounts added up; the EUR total is not known as soon as one of them has no EUR figure. */
function total(amounts: readonly EarningsAmount[]): EarningsAmount {
  return {
    czk: round2(amounts.reduce((sum, a) => sum + a.czk, 0)),
    eur: amounts.some((a) => a.eur === null && a.czk !== 0) ? null : round2(amounts.reduce((sum, a) => sum + (a.eur ?? 0), 0)),
  };
}

/**
 * The earnings of a sailing. `shipments` are the box's rows (lib/boxUtilization), `money` each
 * shipment's money by id - null when Invoicing could not be read - and `inMasterJob` the shipments
 * a master job shares costs into. `box` are the costs of the sailing's boxes: once one is set, they
 * are shared over the shipments in the box by W/M, to the cent - they carry the whole box, a
 * Short-shipped one none of it - and each shipment's profit and the sailing's follow. A shipment with no W/M carries none.
 * The totals and remarks are those of the shipments in the box; what a Short-shipped one sells and costs is in `shortShipped`.
 * `fullPct` is how full the box is (its fuller meter, lib/boxUtilization): what is not sold of it
 * is the unsold space, and its share of the box costs is shown.
 */
export function sailingEarnings(
  shipments: readonly BoxUtilizationRow[],
  money: ReadonlyMap<string, ShipmentMoney> | null,
  inMasterJob: ReadonlySet<string>,
  box: SailingBoxCosts = boxCostsOf(1, [], null),
  fullPct: number | null = null,
): SailingEarnings {
  const rows: EarningsRow[] = shipments.map((s) => {
    const m = money?.get(s.shipmentId) ?? null;
    const of = (czk: number) => amount(czk, m?.eurRate ?? null);
    return {
      shipmentId: s.shipmentId,
      jobNumber: s.jobNumber,
      customer: s.customer,
      status: s.status,
      counted: s.counted,
      ...(s.counted && !aboard(s) ? { leftBehind: true } : {}),
      freightTons: s.freightTons,
      moneyKnown: m !== null,
      selling: of(m?.sellingCzk ?? 0),
      invoiced: of(m?.invoicedCzk ?? 0),
      inland: of(m?.inlandCzk ?? 0),
      other: of(m?.otherCzk ?? 0),
      beforeBox: of((m?.sellingCzk ?? 0) - (m?.inlandCzk ?? 0) - (m?.otherCzk ?? 0)),
      ownBox: of(m?.ownBoxCzk ?? 0),
      masterJob: of(m?.masterJobCzk ?? 0),
      passedOn: of(m?.passedOnCzk ?? 0),
      passedOnCost: of(m?.passedOnCostCzk ?? 0),
      boxShare: null,
      profit: null,
      noShare: box.set && aboard(s) && !(s.freightTons > 0),
      // One figure missing: the W/M comes from the other alone, and may be too low (K4).
      cargoGap: aboard(s) && s.weightMissing !== s.volumeMissing ? (s.weightMissing ? "weight" : "volume") : null,
      cargoImplausible: aboard(s) && s.implausible,
      odd: s.odd,
      handRoadLines: m?.handRoadLines ?? 0,
      noSelling: m !== null && m.sellingLines === 0,
      untickedLines: m?.untickedLines ?? 0,
      creditedLines: m?.creditedLines ?? 0,
      unrecognisedLines: m?.unrecognisedLines ?? 0,
      missingCurrencies: m?.missingCurrencies ?? [],
      inMasterJob: inMasterJob.has(s.shipmentId) || (m?.masterJobCzk ?? 0) !== 0,
    };
  });

  const inBox = rows.filter((r) => r.counted && !r.leftBehind);
  const behind = rows.filter((r) => r.leftBehind);
  const sum = (pick: (r: EarningsRow) => EarningsAmount) => total(inBox.map(pick));

  // The box costs, shared by W/M: the CZK to the haléř and the EUR to the cent, each adding up to its total.
  const weights = inBox.map((r) => r.freightTons);
  const czkParts = box.set ? shareCents(Math.round(box.total.czk * 100), weights) : null;
  const eurParts = box.set && box.total.eur !== null ? shareCents(Math.round(box.total.eur * 100), weights) : null;
  if (czkParts) {
    inBox.forEach((r, i) => {
      if (!(r.freightTons > 0)) return;
      r.boxShare = { czk: czkParts[i]! / 100, eur: eurParts ? eurParts[i]! / 100 : null };
      r.profit = {
        czk: round2(r.beforeBox.czk - r.boxShare.czk),
        eur: r.beforeBox.eur !== null && r.boxShare.eur !== null ? round2(r.beforeBox.eur - r.boxShare.eur) : null,
      };
    });
  }
  // The rows that earn least stand first: the ones to look at.
  const earns = (r: EarningsRow) => lead(r.profit ?? r.beforeBox);
  rows.sort((a, b) => Number(b.counted) - Number(a.counted) || Number(!!a.leftBehind) - Number(!!b.leftBehind) || earns(a) - earns(b) || a.jobNumber.localeCompare(b.jobNumber));
  const beforeBox = sum((r) => r.beforeBox);
  const selling = sum((r) => r.selling);
  const profit: EarningsAmount | null = box.set
    ? { czk: round2(beforeBox.czk - box.total.czk), eur: beforeBox.eur !== null && box.total.eur !== null ? round2(beforeBox.eur - box.total.eur) : null }
    : null;

  // The revenue still to invoice (Council Outlay 19, F3): shipment by shipment, so one owed a credit never hides another not invoiced.
  const billing = inBox.map((r) => {
    const m = money?.get(r.shipmentId);
    const [all, done] = [m?.billableCzk ?? m?.sellingCzk ?? 0, m?.billedCzk ?? m?.invoicedCzk ?? 0];
    const of = (czk: number) => amount(czk, m?.eurRate ?? null);
    return { total: of(all), invoiced: of(done), toInvoice: of(all - done) };
  });
  const revenue: SailingEarnings["revenue"] = {
    total: total(billing.map((b) => b.total)),
    invoiced: total(billing.map((b) => b.invoiced)),
    toInvoice: total(billing.map((b) => b.toInvoice)),
    openShipments: billing.filter((b) => Math.abs(b.toInvoice.czk) >= ROUNDING_CZK).length,
  };

  const missingCurrencies = [...new Set(inBox.flatMap((r) => r.missingCurrencies))].sort();
  const loadedWm = round2(inBox.reduce((t, r) => t + r.freightTons, 0) * 10) / 10;
  // Break-even: at what the loaded shipments earn per W/M before the box, the W/M that covers it.
  // In the figures shown as the main ones (EUR where both are known), so "reached" agrees with the profit's sign.
  const [earned, boxCost] = inOne(beforeBox, box.total);
  const covers = earned > 0 && loadedWm > 0;
  // Not while a loaded shipment is not priced (K11): its W/M would count with no earning, and the
  // break-even would read far too high until the last selling line is in. The same while an amount of it
  // has no exchange rate (CO31-2120): it is left out of what the shipment earns.
  const breakEvenWaitsFor = box.set ? inBox.filter((r) => r.noSelling || !r.moneyKnown || r.missingCurrencies.length > 0).length : 0;
  // Nor while a box cost could not be valued: it is left out of the total, and a break-even or an
  // unused space worked out from what is left would be too low - "reached at 0 W/M" when no rate was read.
  // The same while a box cost is not set (CO31-2130): the box is not paid for by the costs typed so far.
  const boxValued = box.missingCurrencies.length === 0 && box.notSet.length === 0;
  const ofLoaded = covers ? boxCost / earned : null;
  const breakEven: SailingEarnings["breakEven"] =
    box.set && boxValued && loadedWm > 0 && breakEvenWaitsFor === 0
      ? {
          wm: covers ? Math.round((boxCost / (earned / loadedWm)) * 10) / 10 : null,
          loadedWm,
          ofLoaded: ofLoaded === null ? null : Math.round(ofLoaded * 1000) / 1000,
          reached: earned >= boxCost,
          // With the same mix of cargo: today's fill, scaled to the break-even load.
          boxPct: ofLoaded === null || fullPct === null ? null : Math.round(ofLoaded * fullPct),
        }
      : null;
  const unsoldPct = fullPct === null ? null : Math.max(0, 100 - fullPct);
  const unsold: SailingEarnings["unsold"] =
    box.set && boxValued && unsoldPct !== null
      ? { pct: unsoldPct, cost: { czk: round2((box.total.czk * unsoldPct) / 100), eur: box.total.eur === null ? null : round2((box.total.eur * unsoldPct) / 100) } }
      : null;
  return {
    moneyKnown: money !== null,
    complete: money !== null && missingCurrencies.length === 0 && inBox.every((r) => r.moneyKnown) && box.missingCurrencies.length === 0,
    totals: {
      shipments: inBox.length,
      freightTons: loadedWm,
      selling,
      invoiced: sum((r) => r.invoiced),
      inland: sum((r) => r.inland),
      other: sum((r) => r.other),
      beforeBox,
      ownBox: sum((r) => r.ownBox),
      masterJob: sum((r) => r.masterJob),
      passedOn: sum((r) => r.passedOn ?? { czk: 0, eur: 0 }),
      passedOnCost: sum((r) => r.passedOnCost ?? { czk: 0, eur: 0 }),
      boxCosts: box.set ? box.total : null,
      profit,
      marginPct: profit ? marginOf(profit, selling) : null,
    },
    boxCosts: box,
    revenue,
    boxUnshared: box.set && czkParts === null,
    breakEven,
    breakEvenWaitsFor,
    unsold,
    notes: {
      noSelling: inBox.filter((r) => r.noSelling).length,
      unticked: inBox.filter((r) => r.untickedLines > 0).length,
      credited: inBox.filter((r) => (r.creditedLines ?? 0) > 0).length,
      ownBox: inBox.filter((r) => r.ownBox.czk !== 0).length,
      inMasterJob: inBox.filter((r) => r.inMasterJob).length,
      unrecognised: inBox.filter((r) => r.unrecognisedLines > 0).length,
      noShare: inBox.filter((r) => r.noShare).length,
      cargoGap: inBox.filter((r) => r.cargoGap !== null).length,
      cargoImplausible: inBox.filter((r) => r.cargoImplausible).length,
      odd: inBox.filter((r) => r.odd !== null).length,
      handRoad: inBox.filter((r) => r.handRoadLines > 0).length,
      missingCurrencies,
    },
    notCounted: rows.filter((r) => !r.counted).length,
    notCountedSelling: total(rows.filter((r) => !r.counted).map((r) => r.selling)),
    notCountedCosts: total(rows.filter((r) => !r.counted).flatMap((r) => [r.inland, r.other])),
    ...(behind.length > 0 ? { shortShipped: { shipments: behind.length, selling: total(behind.map((r) => r.selling)), costs: total(behind.flatMap((r) => [r.inland, r.other])) } } : {}),
    rows,
  };
}

/** The shipments on the sailing that are not cancelled, a Short-shipped one too: what says whether the box ever sailed (lib/coLoadingMonths boxNeverSailed). */
export const onSailing = (e: Pick<SailingEarnings, "totals" | "shortShipped">): number => e.totals.shipments + (e.shortShipped?.shipments ?? 0);

/**
 * The sailing's profit with its box costs at their invoices (Council Outlay 19, F4): a cost not invoiced yet, and what
 * is still to come of one partly invoiced, counts at its estimate. Undefined while no cost has an invoice, or where what is
 * invoiced, or the shipments' money, was not read. The rest - selling, inland, other costs - is as in the estimate's profit.
 */
export function profitAtInvoiced(e: Pick<SailingEarnings, "moneyKnown" | "totals" | "booked" | "boxCosts">): ProfitAtInvoiced | undefined {
  const costs = e.booked?.read ? e.booked.costs : [];
  if (!e.moneyKnown || !costs.some((c) => c.booked.length > 0)) return undefined;
  // Of several containers, one the cost is not set for: whether its invoice is among those in is not known, unless a manager
  // ticked "All invoices are in" (the month-end list keeps such a box as incomplete, lib/coLoadingAccruals).
  const containerOpen = (c: BoxCostBooking) => e.boxCosts.containers.length > 1 && c.notSet.length > 0 && !(c.invoicesIn && !c.invoicesIn.lapsed);
  // A cost nobody estimated and nothing came for is none of the box's.
  const counted = costs.filter((c) => c.booked.length > 0 || c.comesTo === null || c.comesTo.czk !== 0);
  const invoiced = counted.filter((c) => c.state === "invoiced" && !c.unvalued).length;
  const values = counted.flatMap((c) => c.comesTo ?? []);
  const cost = values.length === counted.length ? total(values) : null;
  const before = e.totals.beforeBox;
  const profit = cost && { czk: round2(before.czk - cost.czk), eur: before.eur !== null && cost.eur !== null ? round2(before.eur - cost.eur) : null };
  return { invoiced, costs: counted.length, allIn: invoiced === counted.length && costs.every((c) => c.state !== "not_set" && !containerOpen(c)), profit, marginPct: profit && marginOf(profit, e.totals.selling) };
}

/**
 * The profit the service's trend and months count, in EUR; null while it is not known (sailingProfit: a figure left out, a box cost
 * not set, a shipment not priced). At the invoices once all the box costs are invoiced, at the estimate until then (Council Outlay 19, F4).
 */
export function countedProfit(sailingId: string, e: SailingEarnings): { eur: number | null; marginPct: number | null; atInvoiced: boolean } | null {
  const shown = sailingProfit(sailingId, e);
  const at = e.atInvoiced?.allIn && e.atInvoiced.profit ? e.atInvoiced : null;
  if (!shown.moneyKnown || !shown.complete || !shown.revenueComplete || (!at && !shown.boxCostsComplete)) return null;
  const profit = at ? at.profit : shown.profit;
  return profit && { eur: profit.eur, marginPct: at ? at.marginPct : shown.marginPct, atInvoiced: !!at };
}

/** Whether the profit may still move: a box cost in another currency is valued at a rate not fixed yet. */
export const profitProvisional = (e: SailingEarnings): boolean =>
  e.boxCosts.set && e.boxCosts.rateProvisional && e.boxCosts.containers.some((c) => c.lines.some((l) => l.amount !== null && l.currency !== "CZK"));

/** A sailing's profit at a glance, for the list of sailings: the figure, and everything that makes it less than final. */
export const sailingProfit = (sailingId: string, e: SailingEarnings): SailingProfit => ({
  sailingId,
  moneyKnown: e.moneyKnown,
  boxCostsSet: e.boxCosts.set,
  profit: e.moneyKnown ? e.totals.profit : null,
  marginPct: e.moneyKnown ? e.totals.marginPct : null,
  complete: e.complete,
  boxCostsComplete: e.boxCosts.notSet.length === 0 && e.boxCosts.ignoredContainers.length === 0,
  revenueComplete: e.notes.noSelling === 0,
  provisional: profitProvisional(e),
  ...(e.totals.shipments === 0 ? { nothingLoaded: true } : {}),
  ...(e.belowFloor ? { belowFloor: e.belowFloor } : {}),
});

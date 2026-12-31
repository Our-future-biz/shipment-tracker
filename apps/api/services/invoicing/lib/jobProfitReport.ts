// Job profit for reports, in CZK at a FIXED rate per period (owner decision, 14 Oct 2026):
// each foreign-currency amount is converted at the ČNB average of the month the job falls in
// (mean of that month's fixing days, without the ROE %). A job falls in the month of its tax
// date — ATA for imports, ATD for exports — or, until that is known, of its ETA / ETD
// (provisional); a Domestic or Road Department job in the month of its delivery (planned until
// delivered). Line rules are those of Costs Breakdown: qty × amount (blank qty = 1);
// buying counts the real cost once its amount is filled in, even when it comes to 0, and the
// estimate only while the real amount is blank (lib/jobCostTotals countedCost); selling counts
// only rows ticked "invoice", and not one whose invoice was credited in full until it is invoiced
// again (mock test SA30-3931; a partial credit note already puts its amount below nothing on the job).
// A cancelled job counts only what is on an invoice now and its real costs, no estimate and no line
// never invoiced (SA30-3932). An amount whose currency has no average is left out and reported (a 0
// needs none).

import { isDeliveryDated, qtyOrOne } from "./invoiceCalc";
import { countedCost, countingRows, countsAsSale, realCounts } from "./jobCostTotals";
import { CANCELLED_STATUS } from "./supplierCosts";
import { compareJobNumbers } from "../../../lib/jobNumber";
import type { JobProfitMasterCost, JobProfitRow, MasterJobLeftOver } from "../interfaces/interfaces";

export type { JobProfitRow };

export interface ReportShipment {
  id: string;
  jobNumber: string;
  customer: string;
  freightMode: string;
  status: string;
  tradeDirection: string;
  estimatedArrival: string | null;
  estimatedDeparture: string | null;
  actualArrival: string | null;
  actualDeparture: string | null;
  department?: string | null;
  actualDeliveryDate?: string | null;
  plannedDeliveryDate?: string | null;
}

/** What chooses the month a job falls in. */
type PeriodDates = Pick<
  ReportShipment,
  "tradeDirection" | "estimatedArrival" | "estimatedDeparture" | "actualArrival" | "actualDeparture" | "department" | "actualDeliveryDate" | "plannedDeliveryDate"
>;

/** A master job with what no shipment carries of its costs. */
export interface ReportMasterJob extends Pick<PeriodDates, "tradeDirection" | "estimatedArrival" | "estimatedDeparture" | "actualArrival" | "actualDeparture"> {
  id: string;
  mczNumber: string;
  leftOver: readonly MasterJobLeftOver[];
}

export interface ReportBuyRow {
  shipmentId: string;
  estQty: string | null;
  estAmount: string | null;
  estCurrency: string;
  realQty: string | null;
  realAmount: string | null;
  realCurrency: string;
  category?: string;
  description?: string;
  sourceQuoteNumber?: string;
  sourceMasterJobRef?: string | null;
  collectedSellingId?: string | null;
}

export interface ReportSellRow {
  id: string;
  shipmentId: string;
  qty: string | null;
  amount: string | null;
  currency: string;
  invoice: boolean;
  collect?: boolean;
}

/** Selling rows by the documents they are on, by row id (invoiceRepository.documentedSellingRows). */
export interface DocumentedRows {
  /** On an issued, not credited invoice, or on a partial credit note of one: billed now. */
  billed: ReadonlySet<string>;
  /** On nothing billing now, but on an invoice credited in full, or on a credit note of one. */
  credited: ReadonlySet<string>;
}

// Month (YYYY-MM) → currency → CZK per 1 unit.
export type MonthAverages = Map<string, Record<string, number>>;


const n = (v: string | null | undefined) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

export function jobPeriod(s: PeriodDates): { basis: JobProfitRow["basis"]; date: string; provisional: boolean } | null {
  // Domestic and Road Department jobs fall in the month of their delivery (planned until delivered).
  if (isDeliveryDated(s)) {
    if (s.actualDeliveryDate) return { basis: "delivery", date: s.actualDeliveryDate.slice(0, 10), provisional: false };
    if (s.plannedDeliveryDate) return { basis: "planned delivery", date: s.plannedDeliveryDate.slice(0, 10), provisional: true };
    return null;
  }
  const exp = s.tradeDirection.trim().toLowerCase() === "export";
  const actual = exp ? s.actualDeparture : s.actualArrival;
  if (actual) return { basis: exp ? "atd" : "ata", date: actual.slice(0, 10), provisional: false };
  const est = exp ? s.estimatedDeparture : s.estimatedArrival;
  if (est) return { basis: exp ? "etd" : "eta", date: est.slice(0, 10), provisional: true };
  return null;
}

/** Amounts in CZK at a month's averages; a currency without one is left out and named in `unconverted`. */
function atAverages(rates: Record<string, number>) {
  const unconverted = new Set<string>();
  const toCzk = (amount: number, currency: string): number => {
    if (!amount) return 0;
    const cur = (currency || "CZK").toUpperCase();
    if (cur === "CZK") return amount;
    const r = rates[cur];
    if (!r) {
      unconverted.add(cur);
      return 0;
    }
    return amount * r;
  };
  return { toCzk, unconverted };
}

/** Whether a master job is in a month of the report, or in none for want of a date (it is counted then). */
export function inReport(m: Parameters<typeof jobPeriod>[0], fromMonth: string, toMonth: string): boolean {
  const month = jobPeriod(m)?.date.slice(0, 7);
  return !month || (month >= fromMonth && month <= toMonth);
}

/**
 * The master jobs' costs that no shipment carries, so that no job of the report has them (Council Outlay 17, M3): each in
 * the month of its master job, by the rule its shipments go by.
 */
export function buildMasterCosts(masterJobs: readonly ReportMasterJob[], averages: MonthAverages, fromMonth: string, toMonth: string): { rows: JobProfitMasterCost[]; undated: number } {
  const rows: JobProfitMasterCost[] = [];
  let undated = 0;
  for (const m of masterJobs) {
    if (!m.leftOver.length) continue;
    const period = jobPeriod(m);
    if (!period) {
      undated += 1;
      continue;
    }
    const month = period.date.slice(0, 7);
    if (month < fromMonth || month > toMonth) continue;
    const { toCzk, unconverted } = atAverages(averages.get(month) ?? {});
    const costCzk = Math.round(m.leftOver.reduce((sum, l) => sum + toCzk(n(l.amount), l.currency), 0) * 100) / 100;
    const basis = period.basis as JobProfitMasterCost["basis"];
    rows.push({ masterJobId: m.id, mczNumber: m.mczNumber, basis, date: period.date, month, provisional: period.provisional, costCzk, why: [...new Set(m.leftOver.map((l) => l.why))], unconverted: [...unconverted].sort() });
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || b.mczNumber.localeCompare(a.mczNumber));
  return { rows, undated };
}

export function buildJobProfit(
  shipments: ReportShipment[],
  buys: ReportBuyRow[],
  sells: ReportSellRow[],
  documented: DocumentedRows,
  averages: MonthAverages,
  fromMonth: string,
  toMonth: string,
): { rows: JobProfitRow[]; undated: number } {
  const buyBy = new Map<string, ReportBuyRow[]>();
  for (const b of buys) buyBy.set(b.shipmentId, [...(buyBy.get(b.shipmentId) ?? []), b]);
  const sellBy = new Map<string, ReportSellRow[]>();
  for (const s of sells) sellBy.set(s.shipmentId, [...(sellBy.get(s.shipmentId) ?? []), s]);

  const rows: JobProfitRow[] = [];
  let undated = 0;
  for (const s of shipments) {
    const period = jobPeriod(s);
    if (!period) {
      undated += 1;
      continue;
    }
    const month = period.date.slice(0, 7);
    if (month < fromMonth || month > toMonth) continue;

    const { toCzk, unconverted } = atAverages(averages.get(month) ?? {});

    const cancelled = s.status.trim() === CANCELLED_STATUS;
    let costCzk = 0;
    for (const b of countingRows(buyBy.get(s.id) ?? [])) {
      if (cancelled && !realCounts(b)) continue;
      const { amount, currency } = countedCost(b);
      costCzk += toCzk(amount, currency);
    }
    let revenueCzk = 0;
    for (const r of sellBy.get(s.id) ?? []) {
      if (!countsAsSale(r) || (cancelled ? !documented.billed.has(r.id) : documented.credited.has(r.id))) continue;
      revenueCzk += toCzk(n(r.amount) * qtyOrOne(r.qty), r.currency);
    }

    rows.push({
      shipmentId: s.id,
      jobNumber: s.jobNumber,
      customer: s.customer,
      freightMode: s.freightMode,
      status: s.status,
      direction: s.tradeDirection.trim().toLowerCase() === "export" ? "export" : "import",
      basis: period.basis,
      date: period.date,
      month,
      provisional: period.provisional,
      cancelled,
      revenueCzk: Math.round(revenueCzk * 100) / 100,
      costCzk: Math.round(costCzk * 100) / 100,
      profitCzk: Math.round((revenueCzk - costCzk) * 100) / 100,
      unconverted: [...unconverted].sort(),
    });
  }
  // The newest date first; on one day by reference number, whatever the letters (CZAIR… before CZ…).
  rows.sort((a, b) => (a.date === b.date ? compareJobNumbers(a.jobNumber, b.jobNumber) : b.date.localeCompare(a.date)));
  return { rows, undated };
}

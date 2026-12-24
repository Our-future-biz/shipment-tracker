// Which date a job's exchange rates follow, and whether they are locked (owner decision,
// 14 Oct 2026): imports by ATA, exports by ATD — the tax date. Before that date is known
// the job is valued provisionally by ETA / ETD. A blank trade direction counts as import,
// as Costs Breakdown always did. A Domestic or Road Department job is taxed by its delivery
// (lib/deliveryDated): it follows the delivery date, the planned one until then, as its invoice does.

import { isDeliveryDated } from "../../../lib/deliveryDated";
import type { JobRates, LockBasis } from "../interfaces/interfaces";

export interface JobDates {
  tradeDirection: string;
  estimatedArrival: string | null;
  estimatedDeparture: string | null;
  actualArrival: string | null;
  actualDeparture: string | null;
  department?: string | null;
  plannedDeliveryDate?: string | null;
  actualDeliveryDate?: string | null;
}

export interface ExistingLock {
  rateDate: string;
  /** What the rates were locked by; left out, what the job goes by now. */
  basis?: LockBasis;
}

export type JobRatePlan =
  | { action: "use_lock"; basis: LockBasis } // locked at the current tax date (or frozen by an invoice)
  | { action: "lock"; basis: LockBasis; date: string } // lock now (first time, or the tax date moved)
  | { action: "provisional"; basis: JobRates["basis"]; date: string };

/**
 * Which end of the voyage a job goes by. `assumed`: no trade direction is given and none is not enough -
 * a job dated by its delivery needs none.
 */
export function directionOf(tradeDirection: string, department?: string | null): { direction: "import" | "export"; assumed: boolean } {
  const d = tradeDirection.trim().toLowerCase();
  return { direction: d === "export" ? "export" : "import", assumed: d === "" && !isDeliveryDated({ tradeDirection, department }) };
}

interface TaxDates {
  actual: string | null;
  actualBasis: LockBasis;
  estimate: string | null;
  estimateBasis: JobRates["basis"];
}

/** The date the job's rates follow, and the estimate they follow until it is known. */
export function taxDatesOf(job: JobDates): TaxDates {
  if (isDeliveryDated(job)) {
    return { actual: job.actualDeliveryDate || null, actualBasis: "delivery", estimate: job.plannedDeliveryDate || null, estimateBasis: "plannedDelivery" };
  }
  if (directionOf(job.tradeDirection).direction === "export") {
    return { actual: job.actualDeparture || null, actualBasis: "atd", estimate: job.estimatedDeparture || null, estimateBasis: "etd" };
  }
  return { actual: job.actualArrival || null, actualBasis: "ata", estimate: job.estimatedArrival || null, estimateBasis: "eta" };
}

/**
 * `fixingFinal(date)` says whether ČNB's fixing for that date is published and final —
 * an ATA of today before the 15:00 pull is not, so the job stays provisional until it is.
 */
export function planJobRates(
  job: JobDates,
  today: string,
  lock: ExistingLock | null,
  invoiced: boolean,
  fixingFinal: (date: string) => boolean,
): JobRatePlan {
  const { actual, actualBasis, estimate, estimateBasis } = taxDatesOf(job);

  // Once invoiced, the tax date is final: the lock stands whatever the dates say now.
  if (lock && invoiced) return { action: "use_lock", basis: lock.basis ?? actualBasis };

  if (actual && actual <= today) {
    if (lock && lock.rateDate === actual) return { action: "use_lock", basis: actualBasis };
    if (fixingFinal(actual)) return { action: "lock", basis: actualBasis, date: actual };
    return { action: "provisional", basis: actualBasis, date: actual };
  }
  if (estimate) return { action: "provisional", basis: estimateBasis, date: estimate };
  return { action: "provisional", basis: "today", date: today };
}

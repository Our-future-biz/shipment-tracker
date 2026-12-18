import type { InternalCharge, InternalMonth } from "@/hooks/useTruckingMoney";
import type { ConsignmentDetail } from "@/hooks/useTruckingConsignments";
import { businessDayOf } from "@/lib/date";
import type { ActionState, StatusChip } from "./consignments";
import { TERMS } from "./glossary";
import { formatMoney } from "./tariffs";

// Internal billing: what Trucking charges the other departments for the consignments it carries
// for their jobs, month by month (the month of delivery, Prague). A manager closes a month into one
// statement per department; a closed month never changes. Tested in internalBilling.test.ts.

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "October 2026" for "2026-10"; the text as it is when it is not a month. */
export function monthLabel(month: string): string {
  const m = month.match(/^(\d{4})-(\d{2})$/);
  if (!m) return month;
  const name = MONTH_NAMES[Number(m[2]) - 1];
  return name ? `${name} ${m[1]}` : month;
}

/** The month ("2026-10") of a stored time on the company's calendar (Prague); "" for none. */
export const monthOf = (at: string | null | undefined) => businessDayOf(at).slice(0, 7);

export const MONTH_STATUS_CHIP: Record<InternalMonth["status"], StatusChip> = {
  OPEN: { label: "Open", tone: "b", hint: "Charges are still added as consignments are delivered" },
  CLOSED: { label: "Closed", tone: "g", hint: "Closed by a manager into statements; it never changes — corrections go into the next open month" },
};

export const CHARGE_KIND_LABELS: Record<InternalCharge["kind"], string> = { CHARGE: "Charge", EXCEPTION: "Exception", ADJUSTMENT: "Adjustment" };

/** The sum of a month's totals over its departments. */
export const monthTotal = (m: Pick<InternalMonth, "totals">) => m.totals.reduce((sum, t) => sum + t.amount, 0);
export const monthCount = (m: Pick<InternalMonth, "totals">) => m.totals.reduce((sum, t) => sum + t.count, 0);

/** Whether a month can be closed now, and why not. */
export function closeMonthState(month: Pick<InternalMonth, "status" | "month">, charges: readonly Pick<InternalCharge, "notPriced">[], manager: boolean, currentMonth: string): ActionState {
  if (!manager) return { allowed: false, reason: "Only a manager closes a month" };
  if (month.status === "CLOSED") return { allowed: false, reason: "Already closed" };
  if (month.month >= currentMonth) return { allowed: false, reason: "The month is not over yet" };
  const notPriced = charges.filter((c) => c.notPriced).length;
  if (notPriced) return { allowed: false, reason: `${notPriced} charge${notPriced === 1 ? " is" : "s are"} not priced — add an Internal tariff that covers them first` };
  return { allowed: true, reason: "" };
}

/** An internal consignment's price as its Money card shows it; `charged` = written in the internal ledger. */
export interface InternalPriceShown {
  amount: number;
  notPriced: boolean;
  charged: boolean;
  /** Of a price not charged yet: the delivery exceptions in it, which are charged already */
  exceptions?: number;
}

/**
 * What an internal consignment's Money card shows (Owl Council 3, D20): its charges in the internal ledger, every month
 * together (an exception charged in a later month counts too, as on the job's one internal line), once any is written;
 * before that its price from the Internal tariff at booking; null when it has neither.
 */
export function internalPriceShown(p: ConsignmentDetail["internalPrice"] | undefined): InternalPriceShown | null {
  if (!p) return null;
  if (p.charged) return { ...p.charged, charged: true };
  return p.bookedCzk === null ? null : { amount: p.bookedCzk, notPriced: false, charged: false, ...(p.exceptionsCzk ? { exceptions: p.exceptionsCzk } : {}) };
}

/**
 * The Money card's internal price line: the price shown (internalPriceShown), "Not priced" in red while the Internal
 * tariff gives no price for the booking (its INTERNAL_NOT_PRICED notice) and nothing is charged yet, else that it is
 * priced on delivery.
 */
export function internalPriceLine(shown: InternalPriceShown | null, notices: readonly Pick<ConsignmentDetail["notices"][number], "code">[]): { text: string; notPriced: boolean } {
  if (shown) {
    const how = shown.notPriced ? " · Not priced" : shown.charged ? " · charged" : ` · ${TERMS.internalTariff.toLowerCase()} at booking, charged at the POD check${shown.exceptions ? `; ${formatMoney(shown.exceptions, "CZK")} of it exceptions, charged already` : ""}`;
    return { text: `${formatMoney(shown.amount, "CZK")}${how}`, notPriced: shown.notPriced };
  }
  if (notices.some((n) => n.code === "INTERNAL_NOT_PRICED")) return { text: `Not priced — the ${TERMS.internalTariff} gives no price`, notPriced: true };
  return { text: `Priced from the ${TERMS.internalTariff.toLowerCase()} on delivery`, notPriced: false };
}

// The money of a row of the Customer Database list: Revenue, Profit and Margin as the company's own page works them
// out (useCustomerListMoney). What is not known is never a 0: it says why, sorts last and is written "not known".
import type { CustomerItem } from "@/hooks/useCustomers";
import type { CustomerListMoney } from "@/hooks/useCustomerShipmentFinancials";
import type { CsvMoney } from "@/lib/csv";
import { fmtMoney, marginPct } from "./customerMoney";

export type RowMoney =
  | { state: "loading" | "failed" }
  /** `why`: what the dash says on hover */
  | { state: "unknown"; why: string }
  /** the amounts with the currency they were worked out in */
  | { state: "known"; currency: string; revenue: number; profit: number };

/** A company of the list with its money; none yet = still on its way. */
export type CustomerListRow = CustomerItem & { money?: RowMoney };

/** The columns whose figures come with the money. */
export const MONEY_COLUMN_KEYS: readonly string[] = ["totalRevenue", "totalProfit", "margin"];

const LOADING: RowMoney = { state: "loading" };
const FAILED: RowMoney = { state: "failed" };
export const NOT_KNOWN = "not known";

export function rowMoney(item: CustomerListMoney | undefined, { isLoading, isError }: { isLoading: boolean; isError: boolean }): RowMoney {
  if (item) {
    if (item.revenue !== null && item.profit !== null) return { state: "known", currency: item.currency, revenue: item.revenue, profit: item.profit };
    const shipments = `${item.unvalued} ${item.unvalued === 1 ? "shipment" : "shipments"} could not be valued`;
    return { state: "unknown", why: item.missingCurrencies.length ? `${shipments}: no ČNB rate for ${item.missingCurrencies.join(", ")}` : `${shipments} at a ČNB rate` };
  }
  if (isLoading) return LOADING;
  if (isError) return FAILED;
  // Added since the figures were read.
  return { state: "unknown", why: "Not worked out yet: reload the page" };
}

/** The margin in percent; null when the money is not known, or without revenue: nothing to take a percentage of. */
export const rowMargin = (m: RowMoney | undefined): number | null => (m?.state === "known" && m.revenue ? marginPct(m.revenue, m.profit) : null);

/** The amount the CSV holds; null while it is not known. */
export const moneyAmount = (m: RowMoney | undefined, pick: "revenue" | "profit"): CsvMoney | null => (m?.state === "known" ? { amount: m[pick], currency: m.currency } : null);
/** The text the filters match, and the CSV holds for one not known. */
export const moneyText = (m: RowMoney | undefined, pick: "revenue" | "profit"): string => (m?.state === "known" ? fmtMoney(m[pick], m.currency) : NOT_KNOWN);
export const marginText = (m: RowMoney | undefined): string => (m?.state === "known" ? String(rowMargin(m) ?? "") : NOT_KNOWN);

/** Which of two rows comes last whichever way the list is sorted: one with no figure to sort by. 0 when both have one, or neither. */
export function missingLast(key: "revenue" | "margin", a: CustomerListRow, b: CustomerListRow): number {
  const missing = (r: CustomerListRow) => (key === "margin" ? rowMargin(r.money) === null : r.money?.state !== "known");
  return Number(missing(a)) - Number(missing(b));
}

/** By revenue, only within a currency: amounts in different ones are not compared, so the list is grouped by it first. */
export function compareRevenue(a: CustomerListRow, b: CustomerListRow): number {
  if (a.money?.state !== "known" || b.money?.state !== "known") return 0;
  return a.money.currency.localeCompare(b.money.currency) || a.money.revenue - b.money.revenue;
}

export const compareMargin = (a: CustomerListRow, b: CustomerListRow): number => (rowMargin(a.money) ?? 0) - (rowMargin(b.money) ?? 0);

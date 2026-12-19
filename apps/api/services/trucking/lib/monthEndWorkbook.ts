import ExcelJS from "exceljs";
import { businessDay, businessTime } from "../../../lib/businessDate";
import type { MonthEndAccrual, MonthEndAccruals } from "../interfaces/reports.interfaces";
import { formatDay } from "./format";
import { monthName } from "./managersMoney";
import { sheet } from "./reportWorkbook";

// The month's haulier accrual as an Excel workbook (Owl Council 4, F8): the rows, the sums with who closed it and when, and
// what was done without a price. A closed month gives the same file whenever it is asked for.

const when = (at: Date) => `${formatDay(businessDay(at))} ${businessTime(at)}`;
const STATE: Record<"NONE" | "WAITING" | "APPROVED", string> = { NONE: "No haulier invoice in", WAITING: "Invoice in, waits for approval", APPROVED: "Approved, not in Pohoda yet" };
const invoiceCells = (a: MonthEndAccrual) => [STATE[a.invoice?.state ?? "NONE"], a.invoice?.number ?? ""];

export async function buildMonthEndWorkbook(about: { month: string; to: string }, a: MonthEndAccruals, now: Date): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Shipment Tracker";
  const what = [
    { header: "Trip", width: 24 },
    { header: "Haulier", width: 36 },
    { header: "Done", width: 12 },
    { header: "Consignments", width: 26 },
    { header: "Jobs", width: 26 },
    { header: "Billed internally", width: 15 },
  ];
  const whatCells = (r: Omit<MonthEndAccrual, "amount" | "currency" | "amountCzk" | "invoice" | "cancelled">) => [r.ref, r.haulierName, r.doneOn, r.consignmentRef, r.jobNumber, r.internal ? "yes" : ""];
  sheet(
    wb,
    "To accrue",
    [
      ...what,
      { header: "Cancelled", width: 11 },
      { header: "Haulier invoice", width: 32 },
      { header: "Invoice number", width: 20 },
      { header: "Amount without VAT", width: 19, money: true },
      { header: "Currency", width: 10 },
      { header: "CZK", width: 16, money: true },
    ],
    a.accruals.map((r) => [...whatCells(r), r.cancelled ? "yes" : "", ...invoiceCells(r), r.amount, r.currency, r.amountCzk]),
  );
  sheet(
    wb,
    "Sums",
    [
      { header: `Haulier accrual, ${monthName(about.month)}`, width: 46 },
      { header: "Rows", width: 10 },
      { header: "Amount without VAT", width: 19, money: true },
      { header: "Currency", width: 10 },
    ],
    [
      ...a.accrualTotals.byCurrency.map((t) => ["In all", a.accruals.filter((r) => r.currency === t.currency).length, t.amount, t.currency]),
      ["In all, in CZK at the rates of pricing", a.accruals.length, a.accrualTotals.czk, "CZK"],
      ...a.accrualTotals.byState.map((s) => [STATE[s.state], s.rows, s.czk, "CZK"]),
      ["Done without a price: not accrued", a.unpriced.length, null, null],
      [],
      [a.closed ? `Closed ${when(new Date(a.closed.at))} (Prague) by ${a.closed.by}` : `Not closed: the list as it was ${when(now)} (Prague)`],
      [`Costs done by ${formatDay(about.to)}`],
    ],
  );
  sheet(wb, "Without a price", what, a.unpriced.map(whatCells));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

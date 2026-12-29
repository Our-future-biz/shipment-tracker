import type { ListMoney } from "@/hooks/useShipmentListMoney";
import { getFieldValue, type ShipmentItem } from "@/hooks/useShipments";
import { COLUMN_MAP, cellMatchesFilter, shownDate } from "@/lib/columnConfig";
import { csvNumber } from "@/lib/csv";
import { isReceivedTick, receivedValue } from "@/lib/customsReceived";
import { loadTypeLabel } from "@/lib/enums";
import { matchesMczSearch } from "@/lib/mcz";
import { personText, type PeopleNames } from "@/lib/personNames";
import { statusLabel } from "@/lib/shipmentStatus";
import { isMoneyColumn, moneyFigure, moneyText } from "./listMoney";

// The Shipments list's cells as text: what its column filters match and its CSV file holds.

// A date column: its cells show 22.12.2026, the stored date is 2026-12-22. Customs Deadline is kept as a text, a
// date and its time.
export const isDateColumn = (key: string): boolean => COLUMN_MAP.get(key)?.type === "date" || key === "customsDeadline";

// The columns that hold a figure: a CSV file has them with a decimal comma. An HS code or a reference stays the text it is.
const FIGURE_COLUMNS: ReadonlySet<string> = new Set(["totalWeightTons", "totalVolumeCbm", "freightTon", "surface"]);

/** A shipment's money, by its id (hooks/useShipmentListMoney). */
export type MoneyOf = (shipmentId: string) => ListMoney;

// A cell as text, for filtering and export: the Customs "received" ticks read Yes / No
// (what the tick shows), an air Full Load Single Shipment, Handled By and Holiday Cover the person's
// name with the e-mail kept in brackets, so a filter finds them by either (mock test S21-061), a date
// as its cell shows it, every other column its own value.
export function cellText(shipment: ShipmentItem, key: string, names: PeopleNames, moneyOf: MoneyOf): string {
  if (isMoneyColumn(key)) return moneyText(moneyOf(shipment.id), key);
  if (isReceivedTick(key)) return receivedValue(shipment, key) ? "Yes" : "No";
  if (key === "personInCharge" || key === "holidayCover") return personText(getFieldValue(shipment, key), names);
  if (key === "commercialInvoiceValue" && shipment.civByCurrency) return shipment.civByCurrency;
  if (key === "status") return statusLabel(shipment.status);
  if (key === "loadType") return loadTypeLabel(shipment.loadType, shipment.freightMode);
  if (isDateColumn(key)) return shownDate(getFieldValue(shipment, key));
  return getFieldValue(shipment, key);
}

// Whether a row passes a column filter: by what the cell shows, and by the stored value where that reads
// otherwise - a status with its direction, a date as 2026-12-22, an amount without its commas. A master job by its reference with other letters or
// none too, as the search finds it: MCZ00000007 is MCZFULL00000007 since it has a Load Type (MJ30-1499).
export function passesFilter(shipment: ShipmentItem, { key, value }: { key: string; value: string }, names: PeopleNames, moneyOf: MoneyOf): boolean {
  if (key === "masterJob" && matchesMczSearch(getFieldValue(shipment, key), value)) return true;
  const stored = key === "status" ? shipment.status : isDateColumn(key) ? getFieldValue(shipment, key) : isMoneyColumn(key) ? moneyFigure(moneyOf(shipment.id), key) : null;
  return cellMatchesFilter(cellText(shipment, key, names, moneyOf), stored, value);
}

/**
 * The rows as a CSV file's lines: the titles of the columns shown (respects the column view and order), then a line per
 * shipment. The money columns hold figures the spreadsheet can add up; the currency they are in, each shipment's own,
 * stands in a column after the last of them.
 */
export function csvRows(rows: ShipmentItem[], visibleKeys: string[], names: PeopleNames, moneyOf: MoneyOf): string[][] {
  const cols = visibleKeys
    .map((k) => COLUMN_MAP.get(k))
    .filter((c): c is NonNullable<typeof c> => !!c && c.type !== "popup");
  const lastMoney = cols.map((c) => isMoneyColumn(c.key)).lastIndexOf(true);
  const withCurrency = (cells: string[], currency: string) => (lastMoney < 0 ? cells : [...cells.slice(0, lastMoney + 1), currency, ...cells.slice(lastMoney + 1)]);
  const cell = (s: ShipmentItem, key: string) => {
    if (isMoneyColumn(key)) return csvNumber(moneyFigure(moneyOf(s.id), key));
    const text = cellText(s, key, names, moneyOf);
    return FIGURE_COLUMNS.has(key) ? csvNumber(text) : text;
  };
  const currencyOf = (s: ShipmentItem) => {
    const m = moneyOf(s.id);
    return m.state === "known" ? m.currency : "";
  };
  return [
    withCurrency(cols.map((c) => c.title), "Currency"),
    ...rows.map((s) => withCurrency(cols.map((c) => cell(s, c.key)), lastMoney < 0 ? "" : currencyOf(s))),
  ];
}

/** The file's name: the list it comes from (a view on another page by its own key: "customs") and the day. */
export const csvFileName = (viewKey: string | undefined, day: string): string => `${viewKey ?? "shipments"}-${day}.csv`;

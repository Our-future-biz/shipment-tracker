import type { ListMoney } from "@/hooks/useShipmentListMoney";
import { money } from "@/lib/money";

// The money columns of the Shipments list: Selling total, Total Buying Costs and Profit as the shipment's Quote card has
// them, from its Costs Breakdown (hooks/useShipmentListMoney). The shipment's own stored selling and buying are shown
// nowhere: they follow no cost line (fault 18).

export type MoneyColumn = "selling" | "buying" | "profit";
const MONEY_COLUMNS: ReadonlySet<string> = new Set<MoneyColumn>(["selling", "buying", "profit"]);
export const isMoneyColumn = (key: string): key is MoneyColumn => MONEY_COLUMNS.has(key);

/** What the Quote card, the list and the CSV say of a shipment with a cost line in a currency without a rate. */
export const noRateText = (currencies: readonly string[]): string => `No ČNB rate for ${currencies.join(", ")}`;

export const NOT_SHOWN = "not shown";
export const NOT_SHOWN_WHY = "The list shows the costs to managers, and to Sales on their own shipments. The shipment's Quote card has them.";

/** The cell's text, as the Quote card writes it ("1,250.00 CZK"); "" with no costs entered and while not known. */
export function moneyText(m: ListMoney, key: MoneyColumn): string {
  switch (m.state) {
    case "known":
      return `${money(m[key])} ${m.currency}`;
    case "no-rate":
      return noRateText(m.currencies);
    case "hidden":
      return NOT_SHOWN;
    default:
      return "";
  }
}

/** The figure alone, for a CSV file ("1250.00", the currency in a column of its own); else the text that says why there is none. */
export const moneyFigure = (m: ListMoney, key: MoneyColumn): string => (m.state === "known" ? m[key].toFixed(2) : moneyText(m, key));

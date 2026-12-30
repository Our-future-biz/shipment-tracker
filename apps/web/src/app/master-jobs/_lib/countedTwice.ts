import type { interfaces } from "@/lib/api/client";
import { money, num } from "@/lib/money";

type Item = Pick<interfaces.CountedTwiceItem, "shipmentId">;

/** The line above the list: how many shipments the list is about, a shipment with two such charges counted once. */
export function countedTwiceNotice(items: readonly Item[]): string {
  const n = new Set(items.map((i) => i.shipmentId)).size;
  return `${n} ${n === 1 ? "shipment" : "shipments"} may carry a master job's cost twice`;
}

/** One amount as the list shows it: "500.00 EUR", and under it what tells which cost it is. */
export function amountWords(a: interfaces.CountedTwiceAmount): { amount: string; note: string } {
  const invoice = a.invoiceNumber.trim();
  return {
    amount: `${money(num(a.amount))} ${a.currency}`,
    note: [a.estimate ? "estimate" : "", a.vendor.trim(), invoice && `invoice ${invoice}`].filter(Boolean).join(" · "),
  };
}

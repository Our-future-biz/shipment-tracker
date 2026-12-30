import { chargeLabel } from "../../../lib/chargeCodes";
import type { InvoiceCostRecord } from "../schemas/invoiceCost.schema";
import type { InvoiceSellingCostRecord } from "../schemas/invoiceSellingCost.schema";
import type { MasterJobCostRecord } from "../schemas/masterJobCost.schema";
import { qtyOrOne } from "./invoiceCalc";

// A cost line in words, as the shipment's History keeps it before and after a change (fault 25): what it is for, its
// money, and whom it is owed to or how it is billed. A change these words do not show (its place in the list) is none.

type BuyingLine = Pick<InvoiceCostRecord, "category"> &
  Partial<Pick<InvoiceCostRecord, "description" | "estQty" | "estAmount" | "estCurrency" | "realQty" | "realAmount" | "realCurrency" | "vendor" | "invoiceNumber">>;
type SellingLine = Pick<InvoiceSellingCostRecord, "category" | "description" | "customer" | "qty" | "amount" | "currency" | "invoice" | "vatCode">;

const join = (parts: readonly (string | false | undefined)[]): string => parts.filter(Boolean).join(" · ");

/** "Ocean Freight - port to port"; a line with neither is just a line. */
const nameOf = (category: string, description = ""): string => [chargeLabel(category).trim(), description.trim()].filter(Boolean).join(" - ") || "No category";

/** "2 × 475.00 EUR", the quantity left out when it is 1; "" for no amount. */
function moneyOf(qty: string | null | undefined, amount: string | null | undefined, currency = ""): string {
  if (amount === null || amount === undefined) return "";
  const pieces = qtyOrOne(qty);
  return `${pieces === 1 ? "" : `${pieces} × `}${Number(amount).toFixed(2)} ${currency}`.trim();
}

export function buyingLineText(line: BuyingLine): string {
  const est = moneyOf(line.estQty, line.estAmount, line.estCurrency);
  const real = moneyOf(line.realQty, line.realAmount, line.realCurrency);
  return join([nameOf(line.category, line.description), est && `estimate ${est}`, real && `real ${real}`, line.vendor?.trim(), !!line.invoiceNumber?.trim() && `invoice ${line.invoiceNumber.trim()}`]);
}

export function sellingLineText(line: SellingLine): string {
  return join([
    nameOf(line.category, line.description),
    moneyOf(line.qty, line.amount, line.currency),
    !!line.customer?.trim() && `invoice text "${line.customer.trim()}"`,
    !!line.vatCode && `VAT ${line.vatCode}`,
    !line.invoice && "not ticked for Invoice",
  ]);
}

type MasterJobLine = BuyingLine & Pick<MasterJobCostRecord, "splitMethod" | "inSplit" | "excludedShipmentIds" | "containerNumber" | "chargeOn">;

/** A master job's line as its history keeps it: a buying line, and how it is shared out. `jobNumbers`: its shipments' numbers by id. */
export function masterJobLineText(line: MasterJobLine, jobNumbers: ReadonlyMap<string, string> = new Map()): string {
  const without = line.excludedShipmentIds.map((id) => jobNumbers.get(id) ?? "a shipment").sort().join(", ");
  return join([
    buyingLineText(line),
    !!line.containerNumber && `container ${line.containerNumber}`,
    !line.inSplit ? "not in the split" : line.splitMethod === "shipment" ? "split equally" : "split by weight or volume",
    line.inSplit && !!without && `without ${without}`,
    line.chargeOn && "charged on to the customers",
  ]);
}

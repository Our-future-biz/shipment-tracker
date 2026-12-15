import { money } from "@/lib/money";
import { formatQty } from "@/lib/number";
import { isTruckingLine } from "./roadQuote";
import type { CostLine } from "./types";

/**
 * A trucking tariff's line as the tariff priced it, for the Quantity and Basis cells: "300 kg" and
 * "× 5.00". Such a line keeps the engine's qty, unit and unit price and has no basis of its own, so
 * the cells would read 1.00 / Lumpsum (TRC-1866). Null for any other line, and for one whose amount was
 * changed by hand since (no longer qty × unit price, lineOverridden): it is then a lump sum.
 */
export function truckingLineQty(line: Pick<CostLine, "tariffRef" | "basis" | "qty" | "unit" | "unitPrice" | "amount">): { quantity: string; rate: string } | null {
  if (!isTruckingLine(line) || line.basis || typeof line.qty !== "number" || !line.unit || typeof line.unitPrice !== "number") return null;
  if (Math.abs((Number(line.amount) || 0) - line.qty * line.unitPrice) > 1) return null;
  return { quantity: `${formatQty(line.qty)} ${line.unit}`, rate: `× ${money(line.unitPrice)}` };
}

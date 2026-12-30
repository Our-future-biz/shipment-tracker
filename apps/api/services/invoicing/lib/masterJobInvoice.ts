import { toChargeCode } from "../../../lib/chargeCodes";
import { invoiceNumberKey } from "./invoiceLines";

// A supplier's invoice read for a whole master job: which of the master job's own cost lines its real cost goes onto
// (Council Outlay 17, R1). Pure, so the choice has its test.

interface ChargeLine {
  id: string;
  category: string;
  realAmount: string | null;
  invoiceNumber: string;
}

/**
 * The master job's lines of the charge the invoice may go onto: those no invoice is on yet, and one with this very number
 * typed ahead of its amount.
 */
export const linesForInvoice = <T extends ChargeLine>(lines: readonly T[], category: string, invoiceNumber: string): T[] =>
  lines.filter((l) => {
    if (toChargeCode(l.category) !== category) return false;
    const held = invoiceNumberKey(l.invoiceNumber);
    return !held || (l.realAmount === null && held === invoiceNumberKey(invoiceNumber));
  });

export type InvoicePlace<T> =
  /** Onto this line, or a new one (null) */
  | { line: T | null }
  /** Someone typed a real cost without an invoice number: maybe this invoice's, so the person says which */
  | { ask: true }
  /** The line chosen is no longer one the invoice may go onto */
  | { gone: true };

/**
 * Where the real cost goes: the line a person chose ("" a new one); else the charge's line still waiting for its real
 * cost, one with this number first; else a new line - unless a real cost of the charge has no invoice number yet, which
 * may be this invoice's and would then count twice.
 */
export function placeForInvoice<T extends ChargeLine>(free: readonly T[], chosen: string | undefined): InvoicePlace<T> {
  if (chosen === "") return { line: null };
  if (chosen !== undefined) {
    const line = free.find((l) => l.id === chosen.toLowerCase());
    return line ? { line } : { gone: true };
  }
  const waiting = free.filter((l) => l.realAmount === null);
  const line = waiting.find((l) => l.invoiceNumber.trim() !== "") ?? waiting[0];
  if (line) return { line };
  return free.length > 0 ? { ask: true } : { line: null };
}

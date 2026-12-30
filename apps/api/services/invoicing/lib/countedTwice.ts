import { toChargeCode } from "../../../lib/chargeCodes";
import type { CountedTwiceItem } from "../interfaces/interfaces";
import { invoiceNumberKey } from "./invoiceLines";
import { lineTotalCents, masterJobIdOfRef } from "./masterJobSplit";

// Which shipments may carry one cost twice (Council Outlay 17, D5): the part of a master job's line, and beside it a
// real cost of their own for the same charge. An invoice read for a master job used to be split straight onto the
// shipments, beside their parts of its estimate (masterJobInvoiceService puts it onto the master job's line now), so past
// jobs still have both. The app corrects none of them: a cost of the shipment's own may be right, and a billed one is locked.

/** A live buying row, with what tells whether it is a cost counted twice. */
export interface CountedTwiceRow {
  id: string;
  shipmentId: string;
  category: string;
  vendor: string;
  invoiceNumber: string;
  estQty: string | null;
  estAmount: string | null;
  estCurrency: string;
  realQty: string | null;
  realAmount: string | null;
  realCurrency: string;
  sourceMasterJobRef: string | null;
}

const realCents = (r: CountedTwiceRow) => lineTotalCents(r.realAmount, r.realQty);

/**
 * Whether the shipment's own real cost may be the cost the master job's part stands for: the part is still an estimate,
 * or both name one invoice, or one names none and they come to the same. Two real costs of different invoices are two
 * costs. A credit (below 0) or 0 doubles nothing.
 */
export function sameCostTwice(share: CountedTwiceRow, own: CountedTwiceRow): boolean {
  if (toChargeCode(share.category) !== toChargeCode(own.category) || !toChargeCode(own.category)) return false;
  if ((realCents(own) ?? 0) <= 0) return false;
  const real = realCents(share);
  if (real === null) return (lineTotalCents(share.estAmount, share.estQty) ?? 0) > 0;
  if (real <= 0) return false;
  const [ownNumber, shareNumber] = [invoiceNumberKey(own.invoiceNumber), invoiceNumberKey(share.invoiceNumber)];
  return ownNumber && shareNumber ? ownNumber === shareNumber : real === realCents(own) && share.realCurrency === own.realCurrency;
}

const text = (cents: number | null) => ((cents ?? 0) / 100).toFixed(2);

/** The shipments and charges of these pairs, each once, with every row that is on either side; without their numbers. */
export function countedTwiceItems(pairs: readonly { share: CountedTwiceRow; own: CountedTwiceRow }[]): Omit<CountedTwiceItem, "mczNumber" | "jobNumber" | "billed">[] {
  const items = new Map<string, { item: Omit<CountedTwiceItem, "mczNumber" | "jobNumber" | "billed">; seen: Set<string> }>();
  for (const { share, own } of pairs) {
    const masterJobId = masterJobIdOfRef(share.sourceMasterJobRef);
    if (!masterJobId || !sameCostTwice(share, own)) continue;
    const category = toChargeCode(own.category);
    const key = `${masterJobId}:${own.shipmentId}:${category}`;
    const entry = items.get(key) ?? { item: { masterJobId, shipmentId: own.shipmentId, category, shares: [], own: [] }, seen: new Set<string>() };
    items.set(key, entry);
    if (!entry.seen.has(share.id)) {
      const real = realCents(share);
      entry.item.shares.push(
        real === null
          ? { amount: text(lineTotalCents(share.estAmount, share.estQty)), currency: share.estCurrency, estimate: true, vendor: share.vendor, invoiceNumber: share.invoiceNumber }
          : { amount: text(real), currency: share.realCurrency, estimate: false, vendor: share.vendor, invoiceNumber: share.invoiceNumber },
      );
    }
    if (!entry.seen.has(own.id)) entry.item.own.push({ amount: text(realCents(own)), currency: own.realCurrency, estimate: false, vendor: own.vendor, invoiceNumber: own.invoiceNumber });
    entry.seen.add(share.id).add(own.id);
  }
  return [...items.values()].map((e) => e.item);
}

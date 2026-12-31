import type { CollectedState } from "../interfaces/interfaces";
import { leftToPayOf } from "../lib/receivables";
import { agentLineRepository } from "../repositories/agentLine.repository";

// Whether the consignee has paid what we collect for a handling agent (Council Outlay 18, M1): read from the open invoice
// the collectable is billed on, never kept on the line that owes it on.

export const NOT_BILLED: CollectedState = { state: "not_billed", invoiceNumber: "" };

/** How far each of these collectables is; one on no open invoice is left out. */
export async function collectionOf(companyId: string, sellingIds: string[]): Promise<Map<string, CollectedState>> {
  const billed = await agentLineRepository.billedOn(companyId, sellingIds);
  return new Map(
    [...billed].map(([id, f]) => {
      const left = leftToPayOf({ invoiceStatus: f.invoice.status, gross: Number(f.invoice.gross), credited: f.credited, paid: f.paid, writtenOff: f.writtenOff, bankCharges: f.bankCharges });
      return [id, { state: left > 0 ? "open" : "paid", invoiceNumber: f.invoice.number }] as const;
    }),
  );
}

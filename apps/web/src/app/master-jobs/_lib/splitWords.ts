import type { interfaces } from "@/lib/api/client";
import { money } from "@/lib/money";

// How the split of a master job's costs is told: whether the shipments carry it, and what doesn't come out because
// shipments are billed. Pure, so the words have their test.

type Split = Pick<interfaces.MasterJobSplitState, "written" | "inSync"> & Partial<Pick<interfaces.MasterJobSplitState, "onNobody" | "over">>;

/** Where the shipments stand against the split: a pill, with the whole sentence as its tooltip. */
export function splitStatus(split: Split): { tone: "amber" | "green"; label: string; sentence: string } | null {
  if (!split.inSync) {
    return split.written > 0
      ? { tone: "amber", label: "Changed", sentence: "Changed since it was processed: the shipments still carry the earlier split." }
      : { tone: "amber", label: "Not processed", sentence: "Not processed yet: the shipments don't carry these costs." };
  }
  // Processing changes nothing more, but the shipments' parts don't come to the cost.
  if (split.onNobody?.length) return { tone: "amber", label: "Not all shared out", sentence: "A part of the costs is on no shipment: none is left that can take it." };
  if (split.over?.length) return { tone: "amber", label: "Over the cost", sentence: "The billed shipments carry more than the costs now come to." };
  return split.written > 0 ? { tone: "green", label: "Processed", sentence: "Processed: the shipments carry this split." } : null;
}

/**
 * What of the costs is on no shipment, or carried over them, line by line. `nameOf`: a line's charge, or that it is
 * deleted; `noneCanCarry`: whether every shipment here is out of the line's split (cancelled, unticked or without a
 * weight or volume), so that crediting an invoice puts nothing right; `noShipments`: none is linked at all.
 */
export function unevenSplit(
  split: Partial<Pick<Split, "onNobody" | "over">>,
  nameOf: (lineId: string) => string,
  noneCanCarry: (lineId: string) => boolean = () => false,
  noShipments = false,
): { key: string; what: string; why: string }[] {
  const amount = (a: interfaces.MasterJobLineAmount) => `${money(Number(a.amount))} ${a.currency}`;
  return [
    ...(split.onNobody ?? []).map((a) => ({
      key: `nobody:${a.lineId}`,
      what: `${nameOf(a.lineId)}: ${amount(a)} is on no shipment.`,
      why: noShipments
        ? "No shipment is linked. Link a shipment, and process the split again."
        : noneCanCarry(a.lineId)
        ? "No shipment here can take it: each is cancelled, Short-shipped, taken out of its split or without a weight or volume. Link or tick one that can, and process the split again."
        : "Every shipment that would carry it is billed and keeps the part it has. Link another shipment, or credit an invoice, and process the split again.",
    })),
    ...(split.over ?? []).map((a, i) => a.outOfSplit ? ({
      key: `over:${a.lineId}:${i}`,
      what: `${nameOf(a.lineId)}: taken out of the split, but the billed shipments still carry ${amount(a)} of it.`,
      why: "They keep the part they were billed with. Credit their invoices and process the split again to take it off them.",
    }) : ({
      key: `over:${a.lineId}:${i}`,
      what: `${nameOf(a.lineId)}: the billed shipments carry ${amount(a)} more than it now costs.`,
      why: "They keep the part they were billed with. Credit their invoices and process the split again to put it right.",
    })),
  ];
}

type House = { cancelled?: boolean; leftBehind?: boolean };

/** Whether a shipment may carry a part of the costs: only what sails in the box does (owner's decision, 31 Dec 2026). The server's rule (invoicing lib/masterJobSplit mayCarry). */
export const mayCarry = (h: House): boolean => !h.cancelled && !h.leftBehind;

/** Why none of these shipments carries a part: "cancelled", "Short-shipped", or "cancelled or Short-shipped" for some of each. */
export const outWords = (houses: readonly House[]): string => [houses.some((h) => h.cancelled) && "cancelled", houses.some((h) => h.leftBehind && !h.cancelled) && "Short-shipped"].filter(Boolean).join(" or ");

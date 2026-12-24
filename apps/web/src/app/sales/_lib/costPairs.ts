import { toChargeCode } from "@/lib/chargeCodes";
import { round2 } from "@/lib/money";
import { isTruckingLine } from "./roadQuote";
import type { ChargeBasis, CostLine } from "./types";

// A buying line and the selling line made from it (the markup question, "Copy buying → selling")
// share a pairId, so removing one can offer to remove the other.

/** A new id for a buying / selling pair. */
export function newPairId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `pair-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const itemOf = (line: CostLine) => line.chargeCode || toChargeCode(line.type);
const textOf = (line: CostLine) => (line.description ?? "").trim().toLowerCase();

// What a line priced from the trucking tariffs is for: the haulier's reads "Freight D1, zone 6", the
// customer's "Silniční doprava / Road transport", so their texts never match. Its charge, and of the
// charges booked as road freight only the freight itself. Null when that can't be told.
const roadChargeOf = (line: CostLine): string | null => {
  const item = itemOf(line);
  if (item !== "road_freight") return item || null;
  return /^freight\b|\broad transport\b/.test(textOf(line)) ? item : null;
};

/** The road line on the other side for the same charge, of lines priced before pricing paired them. */
function roadCounterpart(line: CostLine, others: readonly CostLine[]): number {
  const charge = isTruckingLine(line) ? roadChargeOf(line) : null;
  if (!charge) return -1;
  return others.findIndex((o) => isTruckingLine(o) && !(o.pairId && line.pairId) && roadChargeOf(o) === charge);
}

/**
 * The index of the line on the other side that goes with `line`: the one sharing its pairId (none
 * when that one was removed alone); for lines from before pairs, the first unpaired one with the
 * same item and description - the item alone is no match ("Other" least of all). -1 when there is none.
 */
export function counterpartIndex(line: CostLine, others: readonly CostLine[]): number {
  // A line paired with another one is not taken for a guess.
  const at = line.pairId ? others.findIndex((o) => o.pairId === line.pairId) : others.findIndex((o) => !o.pairId && itemOf(o) === itemOf(line) && textOf(o) === textOf(line));
  return at < 0 ? roadCounterpart(line, others) : at;
}

/** Whether a buying line that just got its amount is offered to selling: not when selling has it already, nor when the amount is nothing but a rounding (0.004 is 0.00, SA30-2176). */
export const offerToSelling = (line: CostLine, selling: readonly CostLine[]): boolean => round2(Math.abs(Number(line.amount) || 0)) > 0 && counterpartIndex(line, selling) < 0;

export type LineSide = "buying" | "selling";
export interface LineRemoval {
  side: LineSide;
  index: number;
}

/** The removal of the line at `index` on `side` - and of its counterpart at `other` on the other side, when `both`. */
export function lineRemovals(side: LineSide, index: number, other: number, both: boolean): LineRemoval[] {
  const removals: LineRemoval[] = [{ side, index }];
  if (both) removals.push({ side: side === "buying" ? "selling" : "buying", index: other });
  return removals;
}

/** What a buying line remembers of the tariff it was priced from is not its selling line's: taken off `copy`. */
export function withoutPricedNotes(copy: CostLine): CostLine {
  const next: CostLine = { ...copy };
  delete next.pricedInputs;
  delete next.pricedOn;
  delete next.pricedHeld;
  delete next.priceByHand;
  return next;
}

/** Copies of the buying lines for selling, each pair sharing an id (the buying lines get theirs). */
export function pairedCopies(buying: readonly CostLine[]): { buying: CostLine[]; selling: CostLine[] } {
  const withIds = buying.map((l) => (l.pairId ? l : { ...l, pairId: newPairId() }));
  return { buying: withIds, selling: withIds.map((l) => ({ ...withoutPricedNotes(l), supplier: undefined })) };
}

/**
 * The basis a selling line is charged by: its buying line's, when it has one (lumpsum when that has none).
 * Not a road line's: the trucking tariffs price what is bought and what is sold each in its own units.
 */
export function buyingBasis(line: CostLine, buying: readonly CostLine[]): ChargeBasis | undefined {
  if (isTruckingLine(line)) return undefined;
  const i = counterpartIndex(line, buying);
  return i < 0 ? undefined : (buying[i]!.basis ?? "lumpsum");
}

/**
 * The quantity a selling line charged as a lump sum shows: its buying line's, when it has one (which
 * may be none). Null when the line has no buying line, or is charged per unit: the cargo sets those.
 */
export function buyingQuantity(line: CostLine, buying: readonly CostLine[]): { value: number | undefined } | null {
  if (isTruckingLine(line)) return null;
  const i = counterpartIndex(line, buying);
  if (i < 0 || (buying[i]!.basis ?? "lumpsum") !== "lumpsum") return null;
  return { value: buying[i]!.value };
}

/** The selling lines with the basis and quantity of their buying lines; null when every one has them already. */
export function withBuyingTerms(buying: readonly CostLine[] | undefined, selling: readonly CostLine[] | undefined): CostLine[] | null {
  let changed = false;
  const lines = (selling ?? []).map((l) => {
    const basis = buyingBasis(l, buying ?? []);
    if (basis === undefined) return l;
    const quantity = buyingQuantity(l, buying ?? []);
    const sameBasis = basis === (l.basis ?? "lumpsum");
    const sameQuantity = !quantity || quantity.value === l.value;
    if (sameBasis && sameQuantity) return l;
    changed = true;
    return { ...l, ...(sameBasis ? {} : { basis }), ...(sameQuantity ? {} : { value: quantity!.value }) };
  });
  return changed ? lines : null;
}

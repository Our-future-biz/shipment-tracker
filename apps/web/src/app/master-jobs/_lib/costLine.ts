import { ErrCode, isAPIError } from "@/lib/api";
import type { interfaces } from "@/lib/api/client";
import { answerLost } from "@/lib/masterJobLink";
import { round2 } from "@/lib/money";

// A line of a master job's Buying costs: what it comes to, and what a save of it says the screen showed. Pure, so it
// has its test.

type Line = interfaces.MasterJobCostItem;
type Was = interfaces.MasterJobCostWas;

/** A line's total as the shipments are charged it: amount × quantity (none counts as 1), to the cent as the server rounds it. */
export function lineTotal(amount: string | null, qty: string | null): number | null {
  if (amount == null || amount === "") return null;
  const q = qty == null || qty === "" ? 1 : Number(qty);
  return round2(Number(amount) * (Number.isFinite(q) ? q : 1));
}

const REAL = ["realQty", "realAmount", "realCurrency"] as const;
const ESTIMATE = ["estQty", "estAmount", "estCurrency"] as const;
const OTHER = ["category", "description", "vendor", "supplierCustomerId", "invoiceNumber", "splitMethod", "inSplit", "containerNumber", "chargeOn", "excludedShipmentIds"] as const;
type Field = (typeof REAL)[number] | (typeof ESTIMATE)[number] | (typeof OTHER)[number];

/**
 * What the screen showed of the parts a save changes, for the server to refuse it when a colleague changed one since
 * (decision 1). A quantity, an amount and its currency are one cost: changing one names all three.
 */
export function wasOf(line: Line, patch: Partial<Record<Field, unknown>>): Was {
  const changed = (f: Field) => patch[f] !== undefined;
  const fields: Field[] = [...(REAL.some(changed) ? REAL : []), ...(ESTIMATE.some(changed) ? ESTIMATE : []), ...OTHER.filter(changed)];
  return Object.fromEntries(fields.map((f) => [f, line[f] ?? ""])) as Was;
}

const FIGURES: readonly string[] = ["estQty", "estAmount", "realQty", "realAmount"];

/** Whether the line has what a save wrote: asked when the save's answer was lost, before it is called failed. */
export function hasSaved(line: Line | undefined, patch: object): boolean {
  if (!line) return false;
  return Object.entries(patch).every(([field, saved]) => {
    if (saved === undefined) return true;
    const now = line[field as keyof Line] ?? "";
    if (Array.isArray(now) && Array.isArray(saved)) return now.length === saved.length && saved.every((id) => now.includes(id));
    if (FIGURES.includes(field) && now !== "" && saved !== "") return Number(now) === Number(saved);
    return now === saved;
  });
}

/** This screen's own saves of a line, field by field: the value saved and when it was answered. */
export type OwnSaves = Map<string, { value: unknown; at: number }>;

/** Notes a save as answered. */
export function noteOwnSave(own: OwnSaves, patch: object, at: number): void {
  for (const [field, value] of Object.entries(patch)) if (value !== undefined) own.set(field, { value, at });
}

/**
 * `was` with this screen's own saves on top: a field left and the next typed in before the first save's answer is on
 * screen is no change by a colleague. `shownAt`: when the values in `was` were loaded; a save older than that is in them.
 */
export function withOwnSaves(was: Was, own: OwnSaves | undefined, shownAt: number): Was {
  if (!own) return was;
  return Object.fromEntries(
    Object.entries(was).map(([field, value]) => {
      const saved = own.get(field);
      return [field, saved && saved.at >= shownAt ? saved.value : value];
    }),
  ) as Was;
}

/**
 * Sends a save held to `was`. One whose answer is lost is noted in `lost`, as the server may have it all the same: the
 * next one typed before the line was read again is refused then, and goes once more held to that. A colleague's change
 * differs from it too, and stays refused.
 */
export async function sendOverLost<T>(was: Was, patch: object, lost: OwnSaves, shownAt: number, send: (was: Was) => Promise<T>): Promise<T> {
  try {
    return await send(was).catch((err: unknown) => {
      const over = withOwnSaves(was, lost, shownAt);
      const other = Object.entries(over).some(([field, value]) => value !== was[field as keyof Was]);
      if (!other || !isAPIError(err) || err.code !== ErrCode.Aborted) throw err;
      return send(over);
    });
  } catch (err) {
    if (answerLost(err)) noteOwnSave(lost, patch, Date.now());
    throw err;
  }
}

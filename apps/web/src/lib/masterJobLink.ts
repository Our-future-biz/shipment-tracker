import { ErrCode, isAPIError } from "@/lib/api";
import { masterJobKindOf, masterJobModeKindOf, shipmentFits, shipmentModeFits } from "@/lib/masterJobKind";

// Linking shipments to a master job: one request for all of them, which links all or none.

/** Why nothing was linked, with the shipments it is about (none when they only don't fit each other). */
export interface NotLinked {
  reason: "deleted" | "moved" | "not_allowed" | "does_not_fit" | "cancelled" | "short_shipped" | "invoiced";
  shipments: { id: string; jobNumber: string }[];
}

/** What the server says about a refused link; null for any other failure. */
export function notLinked(err: unknown): NotLinked | null {
  if (!isAPIError(err)) return null;
  const refusal = (err.details as { notLinked?: NotLinked } | undefined)?.notLinked;
  return refusal && Array.isArray(refusal.shipments) ? refusal : null;
}

const FOR_GOOD: readonly NotLinked["reason"][] = ["deleted", "moved", "not_allowed"];

/**
 * The shipments a refusal takes out of the choice: deleted meanwhile, no longer the user's to link, or put on another
 * master job - that one is ticked again only by who sees where it is now.
 */
export function refusedForGood(err: unknown): string[] {
  const refusal = notLinked(err);
  return refusal && FOR_GOOD.includes(refusal.reason) ? refusal.shipments.map((s) => s.id) : [];
}

/** As refusedForGood, for a link to one certain master job: those that don't belong on it are out as well. */
export function refusedHere(err: unknown): string[] {
  const refusal = notLinked(err);
  return refusal?.reason === "does_not_fit" ? refusal.shipments.map((s) => s.id) : refusedForGood(err);
}

/** What a refusal adds to the server's sentence when it changed the choice. */
export const untickedNote = (count: number): string => (count === 0 ? "" : count === 1 ? ". It is no longer ticked." : ". They are no longer ticked.");

/** What is said instead of linking when a cancelled or Short-shipped shipment the user said yes to can't go any more: it is never left out unsaid. */
export function confirmedNotChosen(confirmed: NotLinked["shipments"], chosenIds: readonly string[]): string | null {
  const gone = confirmed.filter((c) => !chosenIds.includes(c.id));
  if (gone.length === 0) return null;
  return `Nothing was linked: ${gone.map((c) => c.jobNumber).join(", ")} can no longer be linked here. Check the ticked shipments and try again`;
}

/** Whether a write failed without the server refusing it: it may have been saved all the same. */
export const answerLost = (err: unknown): boolean =>
  !isAPIError(err) || [ErrCode.Unknown, ErrCode.Internal, ErrCode.DeadlineExceeded, ErrCode.Canceled].includes(err.code);

/** Writes; with the answer lost, reads what there is now and lets the write stand when `landed` finds it there. */
export async function writeOrLookAgain<T>(write: () => Promise<T>, read: () => Promise<T>, landed: (now: T) => boolean): Promise<T> {
  try {
    return await write();
  } catch (err) {
    if (!answerLost(err)) throw err;
    const now = await read().catch(() => null);
    if (now !== null && landed(now)) return now;
    throw err;
  }
}

type Pick = { id: string; loadType?: string | null; freightMode?: string | null };

/**
 * Which of the ticked shipments can go on the master job together, in the order they were ticked: a master
 * job with no Load Type or Freight Mode takes the first ticked one's. `kind` and `mode` are what it then takes.
 */
export function fittingPicks<T extends Pick>(
  masterJob: { loadType?: string | null; freightMode?: string | null },
  linked: { kind: readonly { loadType?: string | null }[]; mode: readonly { freightMode?: string | null }[] },
  picks: readonly T[],
): { kind: string | null; mode: string | null; chosen: T[] } {
  let kind = masterJobKindOf(masterJob.loadType, linked.kind);
  let mode = masterJobModeKindOf(masterJob.freightMode, linked.mode);
  const chosen: T[] = [];
  for (const pick of picks) {
    if (!shipmentFits(kind, pick) || !shipmentModeFits(mode, pick)) continue;
    chosen.push(pick);
    kind ??= pick.loadType?.trim() || null;
    mode ??= pick.freightMode?.trim() || null;
  }
  return { kind, mode, chosen };
}

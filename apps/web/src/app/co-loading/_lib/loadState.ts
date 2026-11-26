// Where each shipment stands in its sailing's box, marked by hand (Owl Council 2, L1), as the module
// shows it. Pure, so it is tested without React. The server holds the same rules (api
// lib/coLoadingLoadState) and judges them again under the sailing's lock.

import { SAILING_STAGE_LABEL, SAILING_STAGES, stageHasLeft, stageOf, type SailingStage } from "./sailings";

export const LOAD_STATES = ["booked", "in_hub", "loaded", "short_shipped"] as const;
export type LoadState = (typeof LOAD_STATES)[number];
export const LOAD_STATE_LABEL: Record<LoadState, string> = { booked: "Booked", in_hub: "In hub", loaded: "Loaded", short_shipped: "Short-shipped" };
/** What each mark says, for the menu that sets it. */
export const LOAD_STATE_HINT: Record<LoadState, string> = {
  booked: "It has a place in the box",
  in_hub: "Its cargo is where the box is packed",
  loaded: "It went into the box",
  short_shipped: "It was left behind",
};
export const LOAD_STATE_TONE: Record<LoadState, "slate" | "indigo" | "green" | "red"> = { booked: "slate", in_hub: "indigo", loaded: "green", short_shipped: "red" };
/** A mark as read: anything unknown is Booked, the mark a link starts with. */
export const loadStateOf = (row: { loadState?: string | null } | null | undefined): LoadState => ((LOAD_STATES as readonly string[]).includes(row?.loadState ?? "") ? (row!.loadState as LoadState) : "booked");

/** A box's row as the marks read it. */
export interface MarkedRow {
  counted: boolean;
  loadState?: string | null;
}

/** The counted shipments nobody has yet said sailed or stayed: Booked or In hub. A cancelled one is not counted. */
export const unmarkedCount = (rows: readonly MarkedRow[]): number => rows.filter((r) => r.counted && ["booked", "in_hub"].includes(loadStateOf(r))).length;

/** How many counted shipments carry each mark. */
export function markCounts(rows: readonly MarkedRow[]): Record<LoadState, number> {
  const out: Record<LoadState, number> = { booked: 0, in_hub: 0, loaded: 0, short_shipped: 0 };
  for (const r of rows) if (r.counted) out[loadStateOf(r)]++;
  return out;
}

/** The marks of a box in one line, the ones in use only: "9 loaded · 1 short-shipped · 2 booked"; "" for an empty box. */
export function marksLine(rows: readonly MarkedRow[]): string {
  const counts = markCounts(rows);
  return (["loaded", "short_shipped", "in_hub", "booked"] as const)
    .filter((s) => counts[s] > 0)
    .map((s) => `${counts[s]} ${LOAD_STATE_LABEL[s].toLowerCase()}`)
    .join(" · ");
}

/**
 * What picking a stage does, before the server is asked:
 * - "set": it is simply set.
 * - "confirm": the sailing leaves while `unmarked` counted shipments are neither Loaded nor
 *   Short-shipped - the one who sets the stage is asked to say that they were loaded.
 * - "denied": the sailing has left and the stage is an earlier one: managers and admins only.
 */
export type StagePick = { kind: "set" } | { kind: "confirm"; unmarked: number } | { kind: "denied"; why: string };

export function stagePick(sailing: { stage?: string | null }, next: SailingStage, context: { unmarked: number; isManager: boolean }): StagePick {
  const now = stageOf(sailing);
  const back = SAILING_STAGES.indexOf(next) < SAILING_STAGES.indexOf(now);
  if (stageHasLeft(sailing) && back && !context.isManager) return { kind: "denied", why: `This sailing is set to ${SAILING_STAGE_LABEL[now]}: only managers and admins set it back.` };
  if (stageHasLeft({ stage: next }) && !stageHasLeft(sailing) && context.unmarked > 0) return { kind: "confirm", unmarked: context.unmarked };
  return { kind: "set" };
}

/**
 * What a move to another sailing did, for the message after it (Owl Council 2, L4): how many moved
 * and where, what went with them, and - `notes` - what was not done, each a sentence.
 */
export function moveWords(result: { moved: number; copied: number; leftMasterJob: number; notes: readonly string[] }, toName: string): { done: string; notes: string[] } {
  const parts = [`${result.moved === 1 ? "1 shipment" : `${result.moved} shipments`} moved${toName ? ` to ${toName}` : ""}`];
  if (result.copied > 0) parts.push(`vessel and dates written to ${result.copied}`);
  if (result.leftMasterJob > 0) parts.push(`${result.leftMasterJob} taken off the old Master Job`);
  return { done: parts.join(" · "), notes: [...result.notes] };
}

/** Taking a shipment off this sailing asks for a reason: once it is closed for cargo, or has left. */
export const removalNeedsReason = (sailing: { stage?: string | null }): boolean => stageOf(sailing) !== "open";

/** The usual reasons a shipment leaves a closed box, to pick from; any other is typed. */
export const REMOVAL_REASONS = ["Shipper cancelled", "Cargo not ready", "Short-shipped", "Customs hold", "Dangerous goods refused"] as const;

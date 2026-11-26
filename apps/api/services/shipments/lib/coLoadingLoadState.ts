// Where each shipment stands in its Co-Loading box, marked by hand (Owl Council 2, L1), and the rules
// that hang on it: a sailing is set to Departed only once every counted shipment is said to be
// loaded or left behind, the "sailed" list is the loaded ones, a shipment leaves a sailing that is
// no longer Open only with a reason, and a sailing that has left is set back by a manager only
// (C11). Pure, so it is tested without the database.

import { isSailingStage, SAILING_STAGE_LABEL, SAILING_STAGES, stageHasLeft, type SailingChangeNote, type SailingStage } from "./coLoadingSailing";

/** Booked: it has a place in the box. In hub: its cargo is at the place the box is packed. Loaded: it went into the box. Short-shipped: it was left behind. */
export const LOAD_STATES = ["booked", "in_hub", "loaded", "short_shipped"] as const;
export type LoadState = (typeof LOAD_STATES)[number];
export const LOAD_STATE_LABEL: Record<LoadState, string> = { booked: "Booked", in_hub: "In hub", loaded: "Loaded", short_shipped: "Short-shipped" };
export const isLoadState = (state: unknown): state is LoadState => typeof state === "string" && (LOAD_STATES as readonly string[]).includes(state);
/** A stored mark as the rules read it: anything unknown is "booked", the mark a link starts with. */
export const loadStateOf = (state: unknown): LoadState => (isLoadState(state) ? state : "booked");

/** Nobody has said yet whether it went into the box. */
export const notMarked = (state: unknown): boolean => {
  const s = loadStateOf(state);
  return s === "booked" || s === "in_hub";
};

export const REMOVAL_REASON_MAX = 300;

const stageWords = (stage: string) => (isSailingStage(stage) ? SAILING_STAGE_LABEL[stage] : stage);
const shipments = (n: number) => (n === 1 ? "1 shipment is" : `${n} shipments are`);

/**
 * Why a sailing's stage cannot be set to `next` by this person now, or null when it can.
 * - Leaving (to Departed or a later stage, from Open or Closed for cargo): every counted shipment
 *   must be marked Loaded or Short-shipped first, or the caller says "mark the rest as loaded"
 *   (`markLoaded`) - so "sailed" is somebody's word about each one, never a guess about all.
 * - Back to an earlier stage once it has left: managers and admins only. What customers were told,
 *   and the sailing's Earnings, rest on it having left.
 * `unmarked`: its counted shipments still Booked or In hub.
 */
export function stageMoveRefusal(now: string, next: SailingStage, context: { unmarked: number; markLoaded: boolean; isManager: boolean }): { denied: string } | { refused: string } | null {
  if (next === now) return null;
  const back = isSailingStage(now) && SAILING_STAGES.indexOf(next) < SAILING_STAGES.indexOf(now);
  if (stageHasLeft(now) && back && !context.isManager) return { denied: `This sailing is set to ${stageWords(now)}: only managers and admins set it back.` };
  if (stageHasLeft(next) && !stageHasLeft(now) && context.unmarked > 0 && !context.markLoaded)
    return { refused: `${shipments(context.unmarked)} not marked Loaded or Short-shipped yet. Mark what was left behind as Short-shipped, then set the stage and confirm that the rest was loaded.` };
  return null;
}

/** Whether this change of stage also marks the unmarked shipments as loaded: only on leaving, and only when asked. */
export const marksLoadedOnLeaving = (now: string, next: SailingStage, markLoaded: boolean): boolean => markLoaded && stageHasLeft(next) && !stageHasLeft(now);

/**
 * Why a shipment cannot be taken off a sailing at this stage with this reason, or null: an Open
 * sailing lets it go without one; from Closed for cargo on, the reason is asked and kept.
 */
export function removalReasonRefusal(stage: string, reason: string | undefined): string | null {
  const text = (reason ?? "").trim();
  if (text.length > REMOVAL_REASON_MAX) return `Keep the reason to ${REMOVAL_REASON_MAX} characters.`;
  if (stage !== "open" && !text) return `This sailing is ${stageWords(stage).toLowerCase()}: say why the shipment is taken off it.`;
  return null;
}

/** The marking of several shipments as the sailing's record of changes keeps it: the mark in the note, how many in the amount. */
export const loadStateChange = (state: LoadState, count: number): SailingChangeNote => ({ kind: "load_state", oldAmount: null, newAmount: count, oldNote: "", newNote: state });

/** That change in words, for the sailing's history: "3 shipments marked Loaded". */
export const loadStateChangeWords = (state: string, count: number): string => `${count === 1 ? "1 shipment" : `${count} shipments`} marked ${LOAD_STATE_LABEL[loadStateOf(state)]}`;

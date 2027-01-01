// Where each shipment stands in its Co-Loading box, marked by hand (Owl Council 2, L1), and the rules
// that hang on it: a sailing is set to Departed only once every counted shipment is said to be
// loaded or left behind, the "sailed" list is the loaded ones, a shipment leaves a sailing that is
// no longer Open only with a reason, and a sailing that has left is set back by a manager only
// (C11). Pure, so it is tested without the database.

import { bookingsWaitRefusal, isSailingStage, SAILING_STAGE_LABEL, SAILING_STAGES, stageHasLeft, type SailingChangeNote, type SailingStage } from "./coLoadingSailing";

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

/** The sailing leaves with this change: from Open or Closed for cargo to Departed or a later stage. */
export const isLeaving = (now: string, next: string): boolean => stageHasLeft(next) && !stageHasLeft(now);

/** Whether a change of stage sends the box on - closed for cargo, or leaving: what a screening match aboard holds back. */
export const goesAhead = (now: string, next: string): boolean => isLeaving(now, next) || (now === "open" && next === "closed");

/** The most a manager's reason to go ahead with a screening match aboard may hold. */
export const SCREENING_REASON_MAX = 300;

/** What the sailing's record keeps of a manager's go-ahead with a screening match aboard (Test Council S2-Q2). */
export const screeningGoAheadNote = (reason: string): string => `screening match aboard, confirmed: ${reason.trim()}`;

/** What may hold a sailing back from going ahead, which only a manager passes, with a reason (Test Council S2-Q2; Council Outlay 19, C1 and C3). */
export interface GoAheadContext {
  /** Parties aboard whose screening found a match or a possible match. */
  screeningHits?: number;
  /** Parties aboard never screened, or whose screening has run out (Council Outlay 19, C1). */
  unscreened?: number;
  /** Shipments aboard that are dangerous goods with no UN number and class (Council Outlay 19, C4). */
  dangerousUnnamed?: number;
  /** What the box lacks to leave, in words: a container number, a seal, the VGM (Council Outlay 19, C3); "" for nothing. */
  boxLacking?: string;
}

/**
 * What holds this change of stage back, each with the words said of it and the words its record keeps; none when it
 * goes ahead freely. A match, parties nobody screened and dangerous goods nobody named hold closing for cargo and leaving;
 * what the box lacks holds leaving only.
 */
export function goAheadHolds(now: string, next: string, context: GoAheadContext): { said: string; kept: string }[] {
  if (!goesAhead(now, next)) return [];
  const holds: { said: string; kept: string }[] = [];
  const hits = context.screeningHits ?? 0;
  if (hits > 0) holds.push({ said: `${hits === 1 ? "A party on this sailing matched" : `${hits} parties on this sailing matched`} in sanctions screening`, kept: "screening match aboard" });
  const unscreened = context.unscreened ?? 0;
  if (unscreened > 0)
    holds.push({
      said: `${unscreened === 1 ? "A party on this sailing was" : `${unscreened} parties on this sailing were`} not screened, or ${unscreened === 1 ? "its" : "their"} screening has run out`,
      kept: `${unscreened === 1 ? "1 party" : `${unscreened} parties`} not screened`,
    });
  const unnamed = context.dangerousUnnamed ?? 0;
  if (unnamed > 0)
    holds.push({
      said: `${unnamed === 1 ? "A dangerous shipment has" : `${unnamed} dangerous shipments have`} no UN number and class`,
      kept: `${unnamed === 1 ? "1 dangerous shipment" : `${unnamed} dangerous shipments`} without UN number and class`,
    });
  const lacking = (context.boxLacking ?? "").trim();
  if (lacking && isLeaving(now, next)) holds.push({ said: `The box has no record of ${lacking}`, kept: `left without a record of ${lacking}` });
  return holds;
}

/** What the sailing's record keeps of a manager's go-ahead past these holds; "" for none. */
export const goAheadNote = (holds: readonly { kept: string }[], reason: string): string => (holds.length > 0 && reason.trim() ? `${holds.map((h) => h.kept).join(", ")}, confirmed: ${reason.trim()}` : "");

/** What the record keeps when a manager went ahead while the screening could not be read. */
export const SCREENING_UNREAD_NOTE = "the parties' sanctions screening could not be read";

/**
 * Why a sailing's stage cannot be set to `next` by this person now, or null when it can.
 * - Leaving (to Departed or a later stage, from Open or Closed for cargo): every counted shipment
 *   must be marked Loaded or Short-shipped first, or the caller says "mark the rest as loaded"
 *   (`markLoaded`) - so "sailed" is somebody's word about each one, never a guess about all. When
 *   the dialog says how many it confirmed (`unmarkedSeen`), only that many: a shipment a colleague
 *   linked or marked after it opened is not marked Loaded unseen (Test Council S1-12).
 * - Leaving while agents' bookings wait on it (`waitingBookings`): once it has left they can only be
 *   refused, so cargo that sailed would have no shipment and no charges.
 * - Back to an earlier stage once it has left: managers and admins only. What customers were told,
 *   and the sailing's Earnings, rest on it having left.
 * - Closed for cargo, or leaving, while a party aboard matched in sanctions screening
 *   (`screeningHits`, as the sailing's screening card counts them): a manager's step, with the
 *   reason (`screeningReason`) kept in the sailing's record (Test Council S2-Q2 (b)). So it is while a party
 *   aboard was never screened (`unscreened`), and - on leaving - while the box has no record of its container
 *   number, seal or VGM (`boxLacking`; Council Outlay 19, C1 and C3): goAheadHolds.
 *   While the screening could not be read (`screeningUnread`) a match may be aboard: a manager's step too.
 * `unmarked`: its counted shipments still Booked or In hub.
 */
export function stageMoveRefusal(
  now: string,
  next: SailingStage,
  context: { unmarked: number; markLoaded: boolean; isManager: boolean; unmarkedSeen?: number; screeningReason?: string; screeningUnread?: boolean; waitingBookings?: number } & GoAheadContext,
): { denied: string } | { refused: string } | null {
  if (next === now) return null;
  const back = isSailingStage(now) && SAILING_STAGES.indexOf(next) < SAILING_STAGES.indexOf(now);
  if (stageHasLeft(now) && back && !context.isManager) return { denied: `This sailing is set to ${stageWords(now)}: only managers and admins set it back.` };
  const leaving = isLeaving(now, next);
  const waits = leaving ? bookingsWaitRefusal("This sailing", context.waitingBookings ?? 0) : null;
  if (waits) return { refused: waits };
  if (leaving && context.unmarked > 0 && !context.markLoaded)
    return { refused: `${shipments(context.unmarked)} not marked Loaded or Short-shipped yet. Mark what was left behind as Short-shipped, then set the stage and confirm that the rest was loaded.` };
  if (leaving && context.markLoaded && context.unmarkedSeen !== undefined && context.unmarkedSeen !== context.unmarked)
    return { refused: `${shipments(context.unmarked)} not marked Loaded or Short-shipped now, not ${context.unmarkedSeen} as the dialog showed: a shipment was linked or marked meanwhile. Nothing was set: read the list again.` };
  const ahead = goesAhead(now, next);
  const holds = goAheadHolds(now, next, context);
  if (holds.length > 0) {
    const said = holds.map((h) => h.said).join("; ");
    if (!context.isManager) return { denied: `${said}: only a manager sets it to ${stageWords(next)}, with the reason.` };
    const reason = (context.screeningReason ?? "").trim();
    if (!reason) return { refused: `${said}: say why it goes ahead to ${stageWords(next)}.` };
    if (reason.length > SCREENING_REASON_MAX) return { refused: `Keep the reason to ${SCREENING_REASON_MAX} characters.` };
  } else if (ahead && context.screeningUnread && !context.isManager) {
    return { denied: `The parties' sanctions screening could not be read from the Customer Database: try again in a moment. Until then only a manager sets the sailing to ${stageWords(next)}.` };
  }
  return null;
}

/**
 * Why this person may not give shipments this mark now, or null when they may (Test Council S1-06).
 * Once the sailing has left, its marks are what customers were told on: anyone moves a shipment
 * between Loaded and Short-shipped, but only managers and admins set one back to Booked or In hub.
 */
export function loadMarkRefusal(stage: string, state: LoadState, isManager: boolean): string | null {
  if (!stageHasLeft(stage) || isManager || !notMarked(state)) return null;
  return `This sailing is set to ${stageWords(stage)}: a shipment on it was Loaded or Short-shipped. Only managers and admins set one back to ${LOAD_STATE_LABEL[state]}.`;
}

/**
 * Why this person may not mark these shipments Loaded, or null when they may. A Short-shipped shipment is out of the
 * box and so out of its sanctions screening (owner's decision, 29 Dec 2026): on a sailing that has left, marking it
 * Loaded puts its parties aboard after the stage was judged, so with one that matched - or while the screening could not
 * be read - it is a manager's word, as letting the box leave with a match is (Test Council S2-Q2). So is linking one
 * as Loaded to a sailing that has left (`doing` "link"): taken off and linked anew, it went round the mark. What else holds
 * the box from leaving - a party nobody screened, dangerous goods with no UN number and class (Council Outlay 19, C1, C4) -
 * is a manager's word here too.
 */
export function loadedWithMatchRefusal(stage: string, state: LoadState, isManager: boolean, screened: { hits: number; read: boolean; unscreened?: number; dangerousUnnamed?: number } | null, doing: "mark" | "link" = "mark"): string | null {
  if (state !== "loaded" || isManager || !stageHasLeft(stage) || !screened) return null;
  if (screened.hits > 0) return `A party on ${screened.hits === 1 ? "a shipment" : "shipments"} to ${doing} matched in sanctions screening: once the sailing is set to ${stageWords(stage)}, only managers and admins ${doing === "link" ? "link it as Loaded" : "mark it Loaded"}.`;
  const open = [
    (screened.unscreened ?? 0) > 0 && "a party on it was never screened",
    (screened.dangerousUnnamed ?? 0) > 0 && "its dangerous goods have no UN number and class",
  ].filter(Boolean);
  if (screened.read && open.length > 0) return `Of ${doing === "link" ? "what you link" : "what you mark"}, ${open.join(" and ")}: once the sailing is set to ${stageWords(stage)}, only managers and admins ${doing === "link" ? "link it as Loaded" : "mark it Loaded"}.`;
  return screened.read ? null : `The parties' sanctions screening could not be read from the Customer Database: try again in a moment. Until then only a manager ${doing === "link" ? "links a shipment as Loaded to" : "marks a shipment Loaded on"} a sailing set to ${stageWords(stage)}.`;
}

/**
 * Why this person may not put these shipments in a box that takes no more cargo, or null when they may (Council Outlay 19,
 * C8): whoever closed it went by the parties aboard then, so one that matched joins it only by a manager. `closed`: set to
 * Closed for cargo, or its cut-off has passed. Nothing on an open box: its closing asks.
 */
export function joinsClosedRefusal(closed: boolean, isManager: boolean, screened: { hits: number; read: boolean } | null): string | null {
  if (!closed || isManager || !screened) return null;
  if (screened.hits > 0) return `A party on ${screened.hits === 1 ? "a shipment" : "these shipments"} matched in sanctions screening: only managers and admins put ${screened.hits === 1 ? "it" : "them"} in a box that is closed for cargo.`;
  return screened.read ? null : "The parties' sanctions screening could not be read from the Customer Database: try again in a moment. Until then only a manager puts a shipment in a box that is closed for cargo.";
}

/**
 * Why shipments cannot be linked to a sailing at this stage without a mark, or null (Review R1-m5):
 * one that has left takes them only with the word whether they sailed on it - Loaded or
 * Short-shipped - or a shipment linked late would stay Booked for ever: off "Sailed", its customer
 * never told and its departure never written.
 */
export function linkMarkRefusal(stage: string, loadState: string | undefined): string | null {
  return stageHasLeft(stage) && !loadState ? "This sailing has left: say whether these shipments sailed on it." : null;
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
export const loadStateChangeWords = (state: string, count: number, said = ""): string => `${count === 1 ? "1 shipment" : `${count} shipments`} marked ${LOAD_STATE_LABEL[loadStateOf(state)]}${said ? `: ${said}` : ""}`;

/**
 * Whether a row is in the box or meant for it: counted, and not Short-shipped. Only these fill the box and share its costs
 * (owner's decision, 31 Dec 2026); a Short-shipped one stays counted among the sailing's shipments until it is moved or taken off.
 */
export const aboard = (r: { counted: boolean; loadState?: string }): boolean => r.counted && r.loadState !== "short_shipped";

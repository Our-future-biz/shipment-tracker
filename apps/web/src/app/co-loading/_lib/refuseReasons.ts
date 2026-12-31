// The usual reasons we refuse what a handling agent asks for (owner's answer, 31 Dec 2026): picked with a click, changed or
// replaced by any words. The agent reads them, so they are whole sentences. Pure.

const DETAILS = "Details are missing or wrong: please correct and send again.";
const LATE = "Too late for this sailing.";
const NO_ROOM = "No room in the box.";
const NOT_AGREED = "The amount was not agreed with us.";
const UNREADABLE = "The file cannot be read or is the wrong one.";

export type RefusedKind = "booking" | "box" | "change" | "charge" | "file";
export const REFUSE_REASONS: Record<RefusedKind, readonly string[]> = {
  booking: [DETAILS, LATE, NO_ROOM],
  box: [DETAILS, LATE],
  change: [DETAILS, LATE, NO_ROOM],
  charge: [NOT_AGREED, DETAILS],
  file: [UNREADABLE, DETAILS],
};
export const REFUSE_REASON_MAX = 300;
export const NO_REASON = "Say why it is refused: the agent sees it.";

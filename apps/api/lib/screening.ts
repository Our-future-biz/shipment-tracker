// Sanctions screening of a party (Owl Council 2, C9): who checked a company against the sanctions
// lists, when, against which lists and with what result. The app checks no list itself: it keeps the
// word of whoever checked. One listed party holds a whole shared box, so a Co-Loading sailing that
// carries a party not screened - or one that matched - is flagged. Pure, shared by the Customer
// Database (which keeps the screening) and Shipments (which flags the sailing).

export const SCREENING_RESULTS = ["clear", "possible_match", "match"] as const;
export type ScreeningResult = (typeof SCREENING_RESULTS)[number];
export const isScreeningResult = (value: unknown): value is ScreeningResult => typeof value === "string" && (SCREENING_RESULTS as readonly string[]).includes(value);

export const SCREENING_RESULT_LABEL: Record<ScreeningResult, string> = { clear: "Clear", possible_match: "Possible match", match: "Match" };

/** A screening counts for a year: after that the party is due to be screened again. */
export const SCREENING_VALID_DAYS = 365;
export const SCREENING_LISTS_MAX = 200;
export const SCREENING_NOTE_MAX = 500;
/** What the lists field starts with: the lists a Czech forwarder checks as a rule. */
export const SCREENING_LISTS_DEFAULT = "EU, UN, OFAC";

/**
 * Where a party stands: screened and clear within the year; clear but more than a year ago (due);
 * never screened (none); or its last screening found a possible match or a match.
 */
export type ScreeningState = "clear" | "due" | "none" | "possible_match" | "match";
export const SCREENING_STATE_LABEL: Record<ScreeningState, string> = {
  clear: "Screened, clear",
  due: "Screening due again",
  none: "Not screened",
  possible_match: "Possible match",
  match: "Match",
};

/** The order a list of parties is read in: the most pressing first. */
export const SCREENING_STATE_ORDER: readonly ScreeningState[] = ["match", "possible_match", "none", "due", "clear"];

const dayOf = (at: string | Date): string => (typeof at === "string" ? at : at.toISOString()).slice(0, 10);
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** The state of a party from its last screening (null for none); `today` is YYYY-MM-DD. A result the rules do not know reads as none. */
export function screeningState(last: { result: string; screenedAt: string | Date | null } | null | undefined, today: string): ScreeningState {
  if (!last || !last.screenedAt || !isScreeningResult(last.result)) return "none";
  if (last.result !== "clear") return last.result;
  return daysBetween(dayOf(last.screenedAt), today) > SCREENING_VALID_DAYS ? "due" : "clear";
}

/** A match or a possible match: somebody must look before the cargo goes. */
export const isScreeningHit = (state: ScreeningState): boolean => state === "match" || state === "possible_match";
/** Not screened, or not within the year. */
export const isUnscreened = (state: ScreeningState): boolean => state === "none" || state === "due";

export interface ScreeningInput {
  result: string;
  lists?: string;
  note?: string;
}

/**
 * Why this screening cannot be recorded by this person, or null. Everyone may record one - it is
 * evidence of a check somebody did - and must say which lists were checked; a possible match or a
 * match says who or what matched. Setting a party back to clear after a possible match or a match
 * is a manager's call, with the reason: a party that matched is not cleared by whoever runs into it.
 * `denied` is a matter of role, `refused` of the input.
 */
export function screeningRefusal(input: ScreeningInput, current: string, isManager: boolean): { denied: string } | { refused: string } | null {
  if (!isScreeningResult(input.result)) return { refused: "Say what the screening found: clear, a possible match or a match." };
  const lists = (input.lists ?? "").trim();
  const note = (input.note ?? "").trim();
  if (!lists) return { refused: "Say which lists were checked, e.g. EU, UN, OFAC." };
  if (lists.length > SCREENING_LISTS_MAX) return { refused: `Keep the lists to ${SCREENING_LISTS_MAX} characters.` };
  if (note.length > SCREENING_NOTE_MAX) return { refused: `Keep the note to ${SCREENING_NOTE_MAX} characters.` };
  if (input.result !== "clear" && !note) return { refused: "Say who or what matched, and on which list." };
  const wasHit = current === "match" || current === "possible_match";
  if (input.result === "clear" && wasHit) {
    if (!isManager) return { denied: `Its last screening found ${current === "match" ? "a match" : "a possible match"}: only a manager sets it back to clear.` };
    if (!note) return { refused: "Say why it is clear after all, e.g. a different company of the same name." };
  }
  return null;
}


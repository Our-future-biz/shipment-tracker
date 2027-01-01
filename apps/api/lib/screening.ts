// Sanctions screening of a party (Owl Council 2, C9): who checked a company against the sanctions
// lists, when, against which lists and with what result. The app checks no list itself: it keeps the
// word of whoever checked. One listed party holds a whole shared box, so a Co-Loading sailing that
// carries a party not screened - or one that matched - is flagged. Pure, shared by the Customer
// Database (which keeps the screening) and Shipments (which flags the sailing).

import { businessDay } from "./businessDate";

export const SCREENING_RESULTS = ["clear", "possible_match", "match"] as const;
export type ScreeningResult = (typeof SCREENING_RESULTS)[number];
export const isScreeningResult = (value: unknown): value is ScreeningResult => typeof value === "string" && (SCREENING_RESULTS as readonly string[]).includes(value);

export const SCREENING_RESULT_LABEL: Record<ScreeningResult, string> = { clear: "Clear", possible_match: "Possible match", match: "Match" };

/** A screening counts for a year: after that the party is due to be screened again. Co-Loading may set a shorter life (lib/coLoadingSettings). */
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

/** The Prague day a screening was made on: one made between midnight and 02:00 there is still the day before in UTC. */
const dayOf = (at: string | Date): string => {
  const when = typeof at === "string" ? new Date(at) : at;
  return Number.isNaN(when.getTime()) ? String(at).slice(0, 10) : businessDay(when);
};
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * The state of a party from its last screening (null for none); `today` is YYYY-MM-DD. A result the
 * rules do not know reads as none. A screening on record whose result was taken off ("") is due
 * again: the company was renamed, or given another VAT number or country, after a clear screening,
 * so the check on record was of the old details (Test Council S2-14, screeningLapses; the country:
 * Review money minor 11). `validDays`: how long a clear one counts, where it is not the year.
 */
export function screeningState(last: { result: string; screenedAt: string | Date | null } | null | undefined, today: string, validDays: number = SCREENING_VALID_DAYS): ScreeningState {
  if (!last || !last.screenedAt) return "none";
  if (last.result === "") return "due";
  if (!isScreeningResult(last.result)) return "none";
  if (last.result !== "clear") return last.result;
  return screeningAgeDays(last.screenedAt, today) > validDays ? "due" : "clear";
}

/** How many days ago a screening was made, by the Prague days. */
export const screeningAgeDays = (at: string | Date, today: string): number => daysBetween(dayOf(at), today);

/**
 * A screening on record whose result was taken off: due again because the company's name, VAT number
 * or country changed after it was clear (Test Council S2-14), not because it is over a year old - so
 * the reason given can say which (Review money minor 14).
 */
export const screeningChangedSince = (last: { result: string; screenedAt: string | Date | null } | null | undefined): boolean => !!last && !!last.screenedAt && last.result === "";

/**
 * How a party's name typed by hand is found again (Test Council S2-Q3): trimmed, spaces as one, lower
 * case. A screening of a name follows that name to every shipment that types it, and a company of the
 * Customer Database whose name reads the same is that name too (Review money M2). The key is stored
 * with each screening (co_loading_party_screening.name_key): never change how it is made.
 */
export const screeningNameKey = (name: string): string => name.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The names a company had before, after this change of its name: the one it leaves joins them, each once
 * (screeningNameKey). A screening that matched it is of those names too. Undefined when nothing is added.
 */
export function formerNamesAfter(former: readonly string[], from: string, to: string): string[] | undefined {
  const left = screeningNameKey(from);
  if (!left || left === screeningNameKey(to) || former.some((name) => screeningNameKey(name) === left)) return undefined;
  return [...former, from.trim()];
}

/**
 * A company's country as a screening reads it: the code, upper case; a blank one is CZ, as the
 * Customer Database reads it (customers lib/registerNumber registerCountry).
 */
export const screeningCountry = (country: string): string => country.trim().toUpperCase() || "CZ";

// A company's name as a screening reads it: case, accents, spaces and punctuation are not a new name.
const screenedName = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[\s.,;:'"()\-–—]+/g, "");
const screenedVat = (vat: string) => vat.replace(/[\s.\-]+/g, "").toUpperCase();

/**
 * Whether this change of a company makes its clear screening due again (Test Council S2-14): a
 * screening is of the company's name and VAT number as they were then, so a new name, or another VAT
 * number in place of the one it had, is a company nobody has screened. A VAT number added where there
 * was none is the same company - unless one was there before and was taken off after the screening
 * (`screenedDic`): the new one is then compared with that. A match or a possible match stays as it is: nobody has cleared it.
 * A new country comes with the Registered address, and is judged where that is written, by the same
 * rule (customers customerAddress.repository writeSeat, Review money minor 11). The IČO is never
 * changed once a company is in the Customer Database.
 */
export function screeningLapses(current: { screeningResult: string; companyName: string; dic: string; screenedDic?: string }, change: { companyName?: string; dic?: string }): boolean {
  if (current.screeningResult !== "clear") return false;
  const renamed = change.companyName !== undefined && screenedName(change.companyName) !== screenedName(current.companyName);
  const was = screenedVat(current.dic) || screenedVat(current.screenedDic ?? "");
  const vatChanged = change.dic !== undefined && was !== "" && screenedVat(change.dic) !== "" && screenedVat(change.dic) !== was;
  return renamed || vatChanged;
}

/**
 * A match or a possible match: somebody must look before the cargo goes. Any state a reader keeps of
 * its own may be asked (Trucking's "unread" or "changed"): only these two are a hit.
 */
export const isScreeningHit = (state: ScreeningState | (string & {})): boolean => state === "match" || state === "possible_match";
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


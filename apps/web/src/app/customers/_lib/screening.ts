// A company's sanctions screening on the web (Owl Council 2, C9): the twin of the server's rules
// (apps/api/lib/screening), for the words, the colours and a hint before anything is sent. The
// server judges; this only says it first. Pure.

import type { PillTone } from "@/components/Pill";
import { addDays, businessDayOf } from "@/lib/date";

export type ScreeningResult = "clear" | "possible_match" | "match";
export type ScreeningState = "clear" | "due" | "none" | "possible_match" | "match";

export const SCREENING_RESULTS: readonly ScreeningResult[] = ["clear", "possible_match", "match"];
export const SCREENING_RESULT_LABEL: Record<ScreeningResult, string> = { clear: "Clear", possible_match: "Possible match", match: "Match" };
export const SCREENING_STATE_LABEL: Record<ScreeningState, string> = {
  clear: "Screened, clear",
  due: "Screening due again",
  none: "Not screened",
  possible_match: "Possible match",
  match: "Match",
};
export const SCREENING_STATE_TONE: Record<ScreeningState, PillTone> = { clear: "green", due: "amber", none: "amber", possible_match: "red", match: "red" };

/** A clear screening counts for a year. */
export const SCREENING_VALID_DAYS = 365;
export const SCREENING_LISTS_MAX = 200;
export const SCREENING_NOTE_MAX = 500;
export const SCREENING_LISTS_DEFAULT = "EU, UN, OFAC";

const isResult = (value: unknown): value is ScreeningResult => typeof value === "string" && (SCREENING_RESULTS as readonly string[]).includes(value);
// The Prague day a screening was made on, as the server counts it: one made between midnight and
// 02:00 there is still the day before in UTC, which made the card a day early (CDB#12).
const dayOf = (at: string) => businessDayOf(at) || at.slice(0, 10);
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * Where a company stands from its last screening (null: never screened). `today` is YYYY-MM-DD. A
 * company renamed or given another VAT number after a clear screening is due again (Test Council
 * S2-14): the screening was of the old details.
 */
export function screeningState(last: { result: string; at: string; changedSince?: boolean } | null | undefined, today: string): ScreeningState {
  if (!last || !last.at || !isResult(last.result)) return "none";
  if (last.result !== "clear") return last.result;
  if (last.changedSince) return "due";
  return daysBetween(dayOf(last.at), today) > SCREENING_VALID_DAYS ? "due" : "clear";
}

/** The day a clear screening runs out (YYYY-MM-DD), for "valid until"; null for none, a hit, or one the company has changed since. */
export function screeningValidUntil(last: { result: string; at: string; changedSince?: boolean } | null | undefined): string | null {
  if (!last || last.result !== "clear" || !last.at || last.changedSince) return null;
  return addDays(dayOf(last.at), SCREENING_VALID_DAYS);
}

/** A screening on record that matched: setting it back to clear is a manager's. */
export const screeningWasHit = (current: string): boolean => current === "match" || current === "possible_match";

/**
 * What the screening dialog opens with (Test Council S2-16): "Clear" for a party with no match on
 * record; nothing after a match or a possible match, so nobody - a plain user above all, who may not
 * pick it - starts from "Clear" on a party that matched. The server refuses such a clear anyway.
 */
export const initialScreeningResult = (current: string): ScreeningResult | null => (screeningWasHit(current) ? null : "clear");

/** What is wrong with a screening before it is sent, in the server's words; null when it can go. `current` is the stored result ("" for none). */
export function screeningProblem(input: { result: string; lists: string; note: string }, current: string, isManager: boolean): string | null {
  if (!isResult(input.result)) return "Say what the screening found: clear, a possible match or a match.";
  const lists = input.lists.trim();
  const note = input.note.trim();
  if (!lists) return "Say which lists were checked, e.g. EU, UN, OFAC.";
  if (lists.length > SCREENING_LISTS_MAX) return `Keep the lists to ${SCREENING_LISTS_MAX} characters.`;
  if (note.length > SCREENING_NOTE_MAX) return `Keep the note to ${SCREENING_NOTE_MAX} characters.`;
  if (input.result !== "clear" && !note) return "Say who or what matched, and on which list.";
  const wasHit = current === "match" || current === "possible_match";
  if (input.result === "clear" && wasHit) {
    if (!isManager) return `Its last screening found ${current === "match" ? "a match" : "a possible match"}: only a manager sets it back to clear.`;
    if (!note) return "Say why it is clear after all, e.g. a different company of the same name.";
  }
  return null;
}

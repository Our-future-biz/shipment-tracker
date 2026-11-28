import { isScreeningHit, type ScreeningState } from "../../../lib/screening";
import type { HaulierIssue } from "../interfaces/interfaces";

// A haulier's sanctions screening (Owl Council 3, C7): the Customer Database keeps who checked the
// company against the sanctions lists, when and with what result (lib/screening). A match or a
// possible match keeps the haulier off trips, orders and invoice approval; not screened, screened
// over a year ago, or changed since its clear screening, warns. EU sanctions bar Russian and
// Belarusian road hauliers from carrying goods in the EU. Pure.

/**
 * Where the haulier stands, or "unread" when the Customer Database could not be asked. "changed": due
 * again, not for its age but because the company's name, VAT number or country changed after its
 * clear screening (Test Council S2-14) - said so, not "over a year old" (Review money minor 14).
 */
export type ScreeningRead = ScreeningState | "changed" | "unread";

export const SCREENING_UNREAD = "Its sanctions screening could not be read from the Customer Database: try again";

export function screeningIssues(state: ScreeningRead | undefined): HaulierIssue[] {
  switch (state) {
    case undefined:
    case "clear":
      return [];
    case "match":
      return [{ code: "screening_match", severity: "block", message: "Its sanctions screening found a match: not used until a manager clears it in the Customer Database" }];
    case "possible_match":
      return [{ code: "screening_possible_match", severity: "block", message: "Its sanctions screening found a possible match: a manager looks and clears it in the Customer Database" }];
    case "none":
      return [{ code: "not_screened", severity: "warn", message: "Not screened against the sanctions lists: record a screening in the Customer Database" }];
    case "due":
      return [{ code: "screening_due", severity: "warn", message: "Its sanctions screening is over a year old: screen it again in the Customer Database" }];
    case "changed":
      return [{ code: "screening_due", severity: "warn", message: "Its name, VAT number or country changed after its sanctions screening: screen it again in the Customer Database" }];
    case "unread":
      return [{ code: "screening_unread", severity: "warn", message: SCREENING_UNREAD }];
  }
}

/** Why money or goods may not go to this party now (a hit, or a screening that could not be read); null when they may. */
export function screeningStop(state: ScreeningRead | undefined, who: string): string | null {
  if (state === "unread") return `${who}: ${SCREENING_UNREAD}`;
  if (state && isScreeningHit(state)) return `${who}: its sanctions screening found ${state === "match" ? "a match" : "a possible match"} - a manager clears it in the Customer Database first`;
  return null;
}

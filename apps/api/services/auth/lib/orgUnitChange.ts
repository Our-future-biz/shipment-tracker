import { APIError } from "encore.dev/api";
import { assertMaxChars } from "../../../lib/textLength";

/** The longest name a department or a branch is given. One saved longer before the limit is kept as it is. */
export const ORG_UNIT_NAME_MAX = 100;

/** The name as it is stored: no spaces around it and one between its words, so two names that look the same are the same. */
const unitName = (text: string | undefined): string => (text ?? "").trim().replace(/\s+/g, " ");

/** The name of a new or renamed unit. */
export function requireUnitName(text: string | undefined): string {
  const name = unitName(text);
  if (!name) throw APIError.invalidArgument("name is required");
  assertMaxChars(name, ORG_UNIT_NAME_MAX, "name");
  return name;
}

/**
 * Whether a save writes a value: `shown` is what its dialog showed, `stored` what is there now. A value the user
 * left alone is not written, so what a colleague changed meanwhile stays; one both of them changed is refused.
 */
export function writesChange<T extends string | number | null>(next: T, shown: T, stored: T, what: string): boolean {
  if (next === shown) return false;
  if (stored !== shown && stored !== next) {
    throw APIError.aborted(`Someone else changed ${what} meanwhile: close this window, open it again and make your change`);
  }
  return true;
}

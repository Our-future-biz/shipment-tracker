import { APIError } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";

/** The id a form gives each send of it, so that a second one after a lost answer is told apart; null from a page that has none. */
export function requestIdOf(requestId: string | undefined): string | null {
  if (requestId === undefined) return null;
  if (!isUuid(requestId)) throw APIError.invalidArgument("Open the form again: its request could not be told apart.");
  return requestId.toLowerCase();
}

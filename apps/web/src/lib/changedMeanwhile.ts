import { ErrCode, apiErrorMessage, isAPIError } from "./api";
import { formatDate, formatDateTime } from "./date";

// A shipment save sent with the values the user saw (`expected`) is refused when somebody changed one of
// them since: code aborted, with the values as they are now in the answer's details.

/** A field somebody changed since the user saw it, with its value now ("" for an empty one). */
export interface ChangedValue {
  field: string;
  now: string;
  /** Of a link: the name of the company or contact it is now. */
  name?: string;
}

/** What was changed meanwhile, when that is why the save was refused; none for any other failure. */
export function changedMeanwhile(err: unknown): ChangedValue[] {
  if (!isAPIError(err) || err.code !== ErrCode.Aborted) return [];
  const changed = (err.details as { changed?: ChangedValue[] } | undefined)?.changed;
  return Array.isArray(changed) ? changed : [];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_AND_TIME = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

/** A value in such a message: in quotes, a day and a time as the screens show them, or "empty". */
export const shown = (value: string): string =>
  value ? `"${DAY_AND_TIME.test(value) ? formatDateTime(value) : DAY.test(value) ? formatDate(value) : value}"` : "empty";

/**
 * Why a field was not saved. Changed by someone else meanwhile: what it is now, and the value typed here,
 * which the refused save took off the screen (`typed`; "" for a field being emptied). Otherwise the
 * server's own sentence. `labels`: the names of other fields the save was held to. `words`: a value as the screen
 * shows it, where that is not as it is stored (a status without its direction).
 */
export function saveProblem(err: unknown, label: string, typed: string, labels: Record<string, string> = {}, words: (value: string) => string = (value) => value): string {
  const changed = changedMeanwhile(err);
  if (changed.length === 0) return `Could not save ${label}: ${apiErrorMessage(err)}`;
  // An id says nothing to a person: its name does, else the screen, which is read again.
  const nowOf = (c: ChangedValue) => (/Id$/.test(c.field) ? (c.name === undefined ? "another one" : shown(c.name)) : shown(words(c.now)));
  // A link and its name both changed are one change.
  const now = [...new Set(changed.map((c) => `${labels[c.field] ?? label} is now ${nowOf(c)}`))].join(", ");
  return `Someone else changed this shipment meanwhile: ${now}. Your ${label} (${shown(words(typed))}) was not saved. If it is still right, enter it again.`;
}

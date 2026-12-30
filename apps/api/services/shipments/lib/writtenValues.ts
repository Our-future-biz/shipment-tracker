import { cleanMrn, mrnFormatRefusal, validMrn } from "../../../lib/mrn";
import { NUMBER_FIELDS } from "./fieldDefaults";

// The text of a write to a shipment or a master job before it is judged: trimmed, and - when it was
// read off a document - never a blank over what is stored. Pure; the services ask it. (An MRN: one per
// shipment, in the form customs issues it, the Warehouse's rule in lib/mrn.)

/**
 * The write's text values without blanks around them; spaces alone are "" (the field cleared by hand).
 * A value sent back exactly as it is stored stays as it is: it is no change. `fromReading`: a blank one
 * is left out, so a document that does not show a field never clears it.
 */
export function tidyText<T extends object>(data: T, stored: Record<string, unknown> = {}, fromReading = false): T {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (typeof value !== "string") {
      out[key] = value;
      continue;
    }
    const text = value.trim();
    if (fromReading && !text) continue;
    out[key] = value === stored[key] ? value : text;
  }
  return out as T;
}

/**
 * The MRN as a shipment stores it (lib/mrn cleanMrn), or why it is not saved. One kept from before the
 * rule is saved again as it is. A shipment has one MRN: several are refused, for a person to choose.
 */
export function shipmentMrn(sent: string, stored = ""): { value: string } | { refusal: string } {
  if (sent.trim() === stored.trim()) return { value: stored };
  const several = [...new Set(sent.split(/[\s,;/]+/).map(cleanMrn).filter(validMrn))];
  if (several.length > 1) {
    return { refusal: `A shipment has one MRN and this names ${several.length} (${several.join(", ")}): keep the one its goods are released under` };
  }
  const refusal = mrnFormatRefusal("This is not an MRN", sent);
  return refusal ? { refusal } : { value: cleanMrn(sent) };
}

/** A field somebody changed since the user saw it, with its value now ("" for an empty one). */
export interface ChangedValue {
  field: string;
  now: string;
  /** Of a link (shipperId, customerPicContactId): the name it goes with now, as an id says nothing to a person. */
  name?: string;
}

const textOf = (value: unknown): string => (value == null ? "" : String(value).trim());

/** Two texts of a field that are one value: a figure (NUMBER_FIELDS) however it is written, "1.5" and "1.5000". */
const sameValue = (field: string, a: string, b: string): boolean => a === b || (field in NUMBER_FIELDS && !!a && !!b && Number(a) === Number(b));

/** The name kept beside a link: shipperId's shipper, customerPicContactId's customerPic; undefined for any other field. */
function nameBeside(field: string, stored: Record<string, unknown>): string | undefined {
  const names = [field.replace(/Id$/, ""), field.replace(/ContactId$/, "")];
  const name = names.find((n) => n !== field && n in stored);
  return name === undefined ? undefined : textOf(stored[name]);
}

/**
 * The fields of this write that hold another value than the user saw (`expected`: field to value, ""
 * for an empty one) - none when the write may go. A field the write does not send is not asked about,
 * nor one that holds the value being written already - of a link taken off on both sides, the text beside it says so
 * (MJ31-0907). `shownAs`: how the API shows a stored value where
 * that differs (an old carrier code's place text).
 */
export function changedSince(
  expected: Record<string, string>,
  written: Record<string, unknown>,
  stored: Record<string, unknown>,
  shownAs: (field: string, value: string) => string = (_field, value) => value,
): ChangedValue[] {
  return Object.entries(expected).flatMap(([field, saw]) => {
    if (!(field in written) || !(field in stored)) return [];
    const now = textOf(stored[field]);
    const shown = textOf(shownAs(field, now));
    const name = nameBeside(field, stored);
    const holdsIt = sameValue(field, now, textOf(written[field])) && (!!now || name === undefined || (nameBeside(field, written) ?? name) === name);
    if ([now, shown].some((v) => sameValue(field, v, textOf(saw))) || holdsIt) return [];
    return [{ field, now: shown, ...(name === undefined ? {} : { name }) }];
  });
}

/** A line of a shipment's history, as changedByOthers reads it. */
interface HistoryLine {
  field: string;
  userId: string | null;
  oldValue: string | null;
  newValue: string | null;
}

/**
 * Of the changed fields, those somebody else had a hand in. The user's own save often moves other fields along (a Trade
 * Direction the Status, a Sales Number the Sales Person), and their page may not show it yet: a field whose every change
 * since the value they saw is their own is nobody else's. `history`: the changes of these fields, the newest first; one
 * it does not explain counts as somebody else's.
 */
export function changedByOthers(
  changed: readonly ChangedValue[],
  expected: Record<string, string>,
  history: readonly HistoryLine[],
  userId: string,
  shownAs: (field: string, value: string) => string = (_field, value) => value,
): ChangedValue[] {
  const text = (field: string, value: string | null) => textOf(shownAs(field, textOf(value)));
  return changed.filter(({ field, now }) => {
    let value = now;
    for (const line of history) {
      if (line.field !== field) continue;
      if (line.userId !== userId || !sameValue(field, text(field, line.newValue), value)) return true;
      value = text(field, line.oldValue);
      if (sameValue(field, value, text(field, expected[field] ?? ""))) return false;
    }
    return true;
  });
}

/** Said with the changed fields in the answer's details ({ changed: ChangedValue[] }), code aborted. */
export const changedRefusal = (what: string): string => `${what} was changed meanwhile, so nothing was saved: check the values it has now and save again`;

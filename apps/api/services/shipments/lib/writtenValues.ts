import { cleanMrn, mrnFormatRefusal, validMrn } from "../../../lib/mrn";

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
}

const textOf = (value: unknown): string => (value == null ? "" : String(value).trim());

/**
 * The fields of this write that hold another value than the user saw (`expected`: field to value, ""
 * for an empty one) - none when the write may go. A field the write does not send is not asked about,
 * nor one that holds the value being written already. `shownAs`: how the API shows a stored value where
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
    if ([now, shown].includes(textOf(saw)) || now === textOf(written[field])) return [];
    return [{ field, now: shown }];
  });
}

/** Said with the changed fields in the answer's details ({ changed: ChangedValue[] }), code aborted. */
export const changedRefusal = (what: string): string => `${what} was changed meanwhile, so nothing was saved: check the values it has now and save again`;

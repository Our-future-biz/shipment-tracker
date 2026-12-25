import type { controllers, interfaces } from "@/lib/api/client";
import { isValidContainerNumber } from "@/lib/container";
import { cleanMrn, mrnProblem } from "@/lib/mrn";
import {
  ambiguousDay,
  closingHour,
  closingHourUnclear,
  conflictsWithFile,
  DATE_LABELS,
  fieldName,
  incompleteContainers,
  isClosing,
  parseContainerNumbers,
  plainFigure,
  sameAsOnFile,
  toIsoDate,
  type ExtractedField,
} from "./extraction";

// The approved values of a review, checked before anything is created or written: a value the record would
// refuse, or keep wrongly, is said on the review while it can still be corrected.

const FIGURE_LABELS = new Set(["Total Weight In Tons", "Total Volume In CBM"]);
/** From here a weight in tons is far more often kilograms typed as tons, so it is asked about. */
const TONS_TO_CONFIRM = 100;

export interface CheckedReview {
  /** The approved values by label, trimmed, dates as "YYYY-MM-DD" (a closing with its hour after it), figures as plain decimals; blank ones and problems left out. */
  values: Record<string, string>;
  /** What must be corrected or unticked first. */
  problems: string[];
  /** What is written only once the user says it is right. */
  toConfirm: string[];
}

/** Whether a field is written: ticked, and with a value (only spaces are none). */
export const isWritten = (f: Pick<ExtractedField, "approved" | "extractedValue">): boolean => f.approved && !!f.extractedValue.trim();

function containerProblem(value: string): string | null {
  // Every number has to be whole: one that is not would be left out without a word (parseContainerNumbers).
  const bad = incompleteContainers(value)[0] ?? parseContainerNumbers(value).find((n) => !isValidContainerNumber(n));
  return bad ? `Container Number "${bad}" must be 4 letters followed by 7 digits (e.g. MSKU1234565).` : null;
}

// One value as it is written, or why it can't be.
function checkedValue(label: string, value: string): { value: string } | { problem: string } {
  const name = fieldName(label);
  if (DATE_LABELS.has(label)) {
    if (ambiguousDay(value)) return { problem: `${name} "${value}" can be read two ways: write it as DD.MM.YYYY.` };
    const day = toIsoDate(value);
    if (!day) return { problem: `${name} "${value}" is not a full date: write it as DD.MM.YYYY.` };
    if (isClosing(label) && closingHourUnclear(value)) return { problem: `The hour in ${name} "${value}" is not clear: write it as DD.MM.YYYY HH:MM, e.g. 14:30.` };
    const hour = isClosing(label) ? closingHour(value) : "";
    return { value: hour ? `${day} ${hour}` : day };
  }
  if (FIGURE_LABELS.has(label)) {
    const figure = plainFigure(value);
    if (figure === null) return { problem: `${name} "${value}" is not a clear number: write it with a decimal point, e.g. 1.25 or 1250.` };
    return Number(figure) > 0 ? { value: figure } : { problem: `${name} must be more than 0.` };
  }
  if (label === "PCS" && value.startsWith("-")) return { problem: `${name} must be more than 0.` };
  if (label === "MRN Number") {
    const problem = mrnProblem(value);
    return problem ? { problem: `${name} "${value}": ${problem}.` } : { value: cleanMrn(value) };
  }
  const problem = label === "Container Number" ? containerProblem(value) : null;
  return problem ? { problem } : { value };
}

export function checkReview(fields: readonly Pick<ExtractedField, "column" | "extractedValue" | "approved">[]): CheckedReview {
  const out: CheckedReview = { values: {}, problems: [], toConfirm: [] };
  for (const f of fields) {
    if (!isWritten(f)) continue;
    const checked = checkedValue(f.column, f.extractedValue.trim());
    if ("problem" in checked) {
      out.problems.push(checked.problem);
      continue;
    }
    if (!checked.value) continue;
    out.values[f.column] = checked.value;
    if (f.column === "Total Weight In Tons" && Number(checked.value) >= TONS_TO_CONFIRM) {
      const tons = Number(checked.value);
      out.toConfirm.push(`${fieldName(f.column)} is ${checked.value} tons (${(tons * 1000).toLocaleString("en-US")} kg). If it is in kilograms, write ${tons / 1000}.`);
    }
  }
  return out;
}

/** What of a Master B/L's fileable details needs a person: one that can't be filed as read, or is asked about. By label. */
export function mblDoubts(info: Record<string, string>): Record<string, string> {
  const doubts: Record<string, string> = {};
  for (const [column, extractedValue] of Object.entries(info)) {
    const { problems, toConfirm } = checkReview([{ column, extractedValue, approved: true }]);
    const text = problems[0] ?? toConfirm[0];
    if (text) doubts[column] = text;
  }
  return doubts;
}

/**
 * The review set beside the record as it is now, when someone changed it since the review was shown: a ticked field
 * whose value on file is another than the one shown takes the new one and is unticked, to be looked at. Null when
 * nothing ticked changed, so the write goes on.
 */
export function changedSinceReview(
  fields: readonly ExtractedField[],
  existingNow: (label: string) => string,
): { fields: ExtractedField[]; changed: string[] } | null {
  const changed: string[] = [];
  const next = fields.map((f) => {
    if (!isWritten(f)) return f;
    const existingValue = existingNow(f.column);
    // The value read is there meanwhile (this person's own write, its answer lost): there is nothing to write over.
    if (existingValue === f.existingValue || sameAsOnFile(f.column, f.extractedValue, existingValue)) return f;
    changed.push(fieldName(f.column));
    const hasConflict = conflictsWithFile(f.column, f.extractedValue, existingValue);
    return { ...f, existingValue, hasConflict, approved: hasConflict ? false : f.approved };
  });
  return changed.length > 0 ? { fields: next, changed } : null;
}

/**
 * The values the record had when it was read for this write, of the fields the write sends: the server refuses the
 * write when one of them is another by then.
 */
export function valuesSeen(data: object, record: object): Record<string, string> {
  const stored = record as Record<string, unknown>;
  return Object.fromEntries(Object.keys(data).flatMap((key) => (typeof stored[key] === "string" ? [[key, stored[key]]] : stored[key] === null ? [[key, ""]] : [])));
}

/** The lists as they were when read for this write, of those it sends whole: the server refuses to drop a row added since. */
export function listsSeen(
  data: Pick<controllers.ShipmentUpdateRequest, "containers" | "cargoItems">,
  record: Pick<interfaces.ShipmentItem, "containers" | "cargoItems">,
): Pick<controllers.ShipmentUpdateRequest, "expectedContainers" | "expectedCargoItems"> {
  return {
    ...(data.containers ? { expectedContainers: record.containers ?? [] } : {}),
    ...(data.cargoItems ? { expectedCargoItems: record.cargoItems ?? [] } : {}),
  };
}

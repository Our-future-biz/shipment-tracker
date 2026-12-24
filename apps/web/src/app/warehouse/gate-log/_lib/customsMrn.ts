// The gate record's customs documents, as the server's rules read them (Owl Council 2, C1 / C3;
// api warehouse services/overrideCustoms.ts - the same rules, kept in step by the tests).
//   - An MRN has an MRN's format: 18 characters. Any text used to count as one.
//   - Outbound cargo has two: the MRN it arrived under, and the MRN of the document it leaves under
//     (the declaration that released it, or the onward T1). Only the second passes the Customs line.
//   - On a record linked to a shipment the customs procedure, and an MRN already recorded, are a
//     manager's to change, with a reason.

import { cleanMrn, MRN_FORMAT, MRN_HINT, MRN_PLACEHOLDER, mrnProblem, validMrn } from "@/lib/mrn";
import { CUSTOMS_CLEARED } from "./gate";

export { cleanMrn, MRN_FORMAT, MRN_HINT, MRN_PLACEHOLDER, mrnProblem, validMrn };

export const CUSTOMS_REASON_MIN = 5;

// The MRN's check character (Test Council S3-Q3; the server's mrnCheckCharOk, api warehouse
// services/overrideCustoms.ts): the last character is a check digit over the 17 before it (ISO 6346 - a digit
// counts as itself, a letter from A = 10 skipping every multiple of 11, each weighted by 2 to the power of its
// place; the sum modulo 11, 10 counts as 0). Shown as a hint only, never a refusal, until the customs desk
// confirms every issuing system computes it so.
const mrnCharValue = (ch: string): number => {
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48;
  let v = 10;
  for (let c = 65; c < code; c++) {
    v++;
    if (v % 11 === 0) v++;
  }
  return v;
};

/** A well-formed MRN whose last character is its check character; an empty or malformed one is not judged here (true). */
export const mrnCheckCharOk = (mrn: string | null | undefined): boolean => {
  const v = cleanMrn(mrn);
  if (!MRN_FORMAT.test(v)) return true;
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += mrnCharValue(v[i]!) * 2 ** i;
  return String((sum % 11) % 10) === v[17];
};

export const MRN_CHECK_CHAR_HINT = "The last character does not match this MRN's check character — check the number for a typo";

/**
 * A release / departure MRN copied from the shipment's clearance (Test Council S3-03; the server's
 * mrnCopiedFromShipment): signed "Shipments" or "<who cleared it> (Shipments)". It names cleared cargo's release,
 * but it is no onward transit document - it does not pass the Customs line of T1 cargo that is not cleared.
 */
export const mrnCopiedFromShipment = (by: string | null | undefined): boolean => {
  const v = (by ?? "").trim();
  return v === "Shipments" || v.endsWith(" (Shipments)");
};
export const COPIED_MRN_NO_TRANSIT = "Copied from the shipment's clearance: it is no onward transit document — for cargo leaving under a T1 a manager records that T1's MRN here";

/**
 * Transit goods (T1) whose release / departure MRN, typed at the gate, is the number they arrived under (the
 * server's arrivalMrnReused): the arriving T1 is no onward document, so it is not saved so and passes no Customs line.
 * Outbound cargo only: an export record's MRN is its export MRN, not a number it arrived under.
 */
export const arrivalMrnReused = (m: { visit?: string; customsMode?: string; mrn?: string | null; departureMrn?: string | null; departureMrnBy?: string | null }): boolean =>
  m.visit === "výdej" && m.customsMode === "T1" && validMrn(m.departureMrn) && cleanMrn(m.departureMrn) === cleanMrn(m.mrn) && !mrnCopiedFromShipment(m.departureMrnBy);
export const ARRIVAL_MRN_REUSED =
  "The release / departure MRN is the same number as the arrival MRN — the T1 the goods came under is no onward document; record the MRN of the document they leave under";

/** Why the number typed in one of the two MRN fields is not saved ("" when it is): its format, then the other field's number. */
export const mrnFieldProblem = (
  m: { visit: string; customsMode: string; mrn: string; departureMrn?: string; departureMrnBy?: string; handling?: string },
  field: "mrn" | "departureMrn",
  typed: string,
): string => {
  const problem = mrnProblem(typed);
  if (problem || m.handling === "Domestic" || cleanMrn(typed) === cleanMrn(m[field])) return problem;
  // A departure MRN typed here is the gate's own, whoever recorded the one before it.
  const after = field === "mrn" ? { ...m, mrn: typed } : { ...m, departureMrn: typed, departureMrnBy: "" };
  return arrivalMrnReused(after) ? ARRIVAL_MRN_REUSED : "";
};

export interface CustomsPatch {
  customsMode?: string;
  mrn?: string;
  departureMrn?: string;
}

/**
 * What of this change is a manager's call on the record (the server's customsChangeRefusal): on a
 * record linked to a shipment, a changed procedure and a changed or cleared MRN that was recorded.
 * Empty when anyone may save it - recording an MRN the first time is ordinary work.
 */
export function customsChangeNeedsManager(
  m: { shipmentId?: string | null; handling?: string; customsMode: string; mrn: string; departureMrn?: string },
  patch: CustomsPatch,
): string[] {
  if (!m.shipmentId || m.handling === "Domestic") return [];
  const changed: string[] = [];
  if (patch.customsMode !== undefined && patch.customsMode !== m.customsMode) changed.push("customs procedure");
  if (patch.mrn !== undefined && cleanMrn(m.mrn) && cleanMrn(patch.mrn) !== cleanMrn(m.mrn)) changed.push("MRN");
  if (patch.departureMrn !== undefined && cleanMrn(m.departureMrn) && cleanMrn(patch.departureMrn) !== cleanMrn(m.departureMrn)) changed.push("release / departure MRN");
  return changed;
}

export const CUSTOMS_MANAGER_ONLY = "This position is linked to a shipment — only a manager changes its customs procedure or a recorded MRN (with a reason)";

/** Outbound cargo has the two MRNs; other records keep their one. */
export const hasDepartureMrn = (m: { visit: string; handling?: string }) => m.visit === "výdej" && m.handling !== "Domestic";

/**
 * The record shows the release / departure MRN: outbound cargo, and an export position coming in, whose
 * declaration MRN is copied from the shipment into it (Owl Council 2, C5) - its Export MRN field stays empty.
 */
export const showsDepartureMrn = (m: { visit: string; handling?: string }) => hasDepartureMrn(m) || (m.visit === "příjem" && m.handling === "Export");
/** On an export position coming in, the MRN copied from the shipment is shown, not edited here. */
export const departureMrnReadOnly = (m: { visit: string; handling?: string; departureMrnBy?: string | null }) =>
  !hasDepartureMrn(m) && mrnCopiedFromShipment(m.departureMrnBy);

/**
 * The Gate Log's "MRN missing" (the server's needsAttention, api warehouse services/gateMovement.service.ts):
 * outgoing cargo not released or gone out, not cleared, with no MRN - unless it is T1 cargo leaving under a valid
 * departure MRN typed at the gate (a copy from the shipment is no transit document). Domestic cargo has no customs.
 */
interface GateMrnFields {
  visit: string;
  handling?: string;
  impRelease?: string | null;
  gateOut?: string | null;
  customsStatus: string;
  customsMode?: string;
  mrn: string;
  departureMrn?: string | null;
  departureMrnBy?: string | null;
}

export const mrnMissing = (r: GateMrnFields): boolean =>
  r.visit === "výdej" &&
  r.handling !== "Domestic" &&
  !r.impRelease &&
  !r.gateOut &&
  r.customsStatus !== CUSTOMS_CLEARED &&
  !cleanMrn(r.mrn) &&
  !(r.customsMode === "T1" && validMrn(r.departureMrn) && !mrnCopiedFromShipment(r.departureMrnBy));

export const MRN_MISSING = "missing";

/**
 * The Gate Log's MRN cell, shown and exported: "missing" first, so a departure MRN that does not count (copied
 * from the shipment, or no MRN) never hides it; else the record's MRN, else the release / departure MRN the cargo
 * leaves under (or the one copied into an export position coming in); "" when there is none.
 */
export const mrnCellText = (r: GateMrnFields): string => {
  if (mrnMissing(r)) return MRN_MISSING;
  if (cleanMrn(r.mrn)) return r.mrn.trim();
  return cleanMrn(r.departureMrn) ? (r.departureMrn ?? "").trim() : "";
};

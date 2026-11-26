// The gate record's customs documents, as the server's rules read them (Owl Council 2, C1 / C3;
// api warehouseConcept services/overrideCustoms.ts - the same rules, kept in step by the tests).
//   - An MRN has an MRN's format: 18 characters. Any text used to count as one.
//   - Outbound cargo has two: the MRN it arrived under, and the MRN of the document it leaves under
//     (the declaration that released it, or the onward T1). Only the second passes the Customs line.
//   - On a record linked to a shipment the customs procedure, and an MRN already recorded, are a
//     manager's to change, with a reason.

export const MRN_FORMAT = /^\d{2}[A-Z]{2}[A-Z0-9]{14}$/;
export const MRN_HINT = "An MRN has 18 characters: the year's two digits, the country's two letters, then 14 letters or digits";
export const MRN_PLACEHOLDER = "e.g. 26CZ51000012345678";
export const CUSTOMS_REASON_MIN = 5;

/** An MRN as it is stored: no blanks, capitals; "—" (the screens' empty value) is none. */
export const cleanMrn = (mrn: string | null | undefined): string => {
  const v = (mrn ?? "").replace(/\s+/g, "").replace(/﻿/g, "").toUpperCase();
  return v === "—" ? "" : v;
};

export const validMrn = (mrn: string | null | undefined): boolean => MRN_FORMAT.test(cleanMrn(mrn));

/** Why this text is not saved as an MRN ("" when it can be): empty clears the field. */
export const mrnProblem = (mrn: string): string => {
  const v = cleanMrn(mrn);
  return v === "" || MRN_FORMAT.test(v) ? "" : MRN_HINT;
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

// An MRN's form and how it is stored, as the server's rule reads it (apps/api/lib/mrn.ts): the gate record's and a shipment's.

export const MRN_FORMAT = /^\d{2}[A-Z]{2}[A-Z0-9]{14}$/;
export const MRN_HINT = "An MRN has 18 characters: the year's two digits, the country's two letters, then 14 letters or digits";
export const MRN_PLACEHOLDER = "e.g. 26CZ51000012345678";

/** An MRN as it is stored: no blanks, capitals; "—" (the screens' empty value) is none. */
export const cleanMrn = (mrn: string | null | undefined): string => {
  const v = (mrn ?? "").replace(/\s+/g, "").replace(/﻿/g, "").toUpperCase();
  return v === "—" ? "" : v;
};

export const validMrn = (mrn: string | null | undefined): boolean => MRN_FORMAT.test(cleanMrn(mrn));

/** Why this text is not saved as an MRN ("" when it can be): empty clears the field, and several are for a person to choose from. */
export const mrnProblem = (mrn: string): string => {
  const v = cleanMrn(mrn);
  const several = [...new Set(mrn.split(/[\s,;/]+/).map(cleanMrn).filter(validMrn))];
  if (several.length > 1) return `A shipment has one MRN and this names ${several.length} (${several.join(", ")}): keep the one its goods are released under`;
  return v === "" || MRN_FORMAT.test(v) ? "" : MRN_HINT;
};

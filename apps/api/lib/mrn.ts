// An MRN's form and how it is stored: one rule for every service (a shipment's MRN is held to it too).

/**
 * The blanks an MRN is trimmed of: every character JavaScript's trim() takes off (spaces, tabs, line
 * breaks, the no-break and other Unicode spaces, the BOM). The release's SQL twin (gateMovement
 * service, transitPassesSql) trims the stored MRN of exactly these, so the screens and the WH
 * release agree on whether an MRN is recorded (review of mock council C1).
 */
export const MRN_BLANKS = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

export const trimBlanks = (v: string): string => {
  let from = 0;
  let to = v.length;
  while (from < to && MRN_BLANKS.includes(v[from])) from++;
  while (to > from && MRN_BLANKS.includes(v[to - 1])) to--;
  return v.slice(from, to);
};

/**
 * An MRN as customs issues it: 18 characters - the year's two digits, the country's two letters,
 * then 14 letters or digits (Owl Council 2, C1: any text used to count as one).
 */
export const MRN_FORMAT = /^\d{2}[A-Z]{2}[A-Z0-9]{14}$/;
/** The SQL twin of MRN_FORMAT, for the release's own check of the stored value. */
export const MRN_FORMAT_SQL = "^[0-9]{2}[A-Z]{2}[A-Z0-9]{14}$";
export const MRN_FORMAT_HINT = "an MRN has 18 characters: the year's two digits, the country's two letters, then 14 letters or digits (for example 26CZ51000012345678)";

/** An MRN as it is stored: no blanks around or inside it, capitals; "—" (the screens' empty value) is none. */
export const cleanMrn = (mrn: string | null | undefined): string => {
  const v = trimBlanks(mrn ?? "").replace(/\s+/g, "").toUpperCase();
  return v === "—" ? "" : v;
};

/** A real MRN is recorded. */
export const validMrn = (mrn: string | null | undefined): boolean => MRN_FORMAT.test(cleanMrn(mrn));

/** Why this text is not saved as an MRN, or null: empty clears the field, anything else has the format. */
export const mrnFormatRefusal = (label: string, mrn: string | null | undefined): string | null => {
  const v = cleanMrn(mrn);
  return v === "" || MRN_FORMAT.test(v) ? null : `${label}: ${MRN_FORMAT_HINT}`;
};

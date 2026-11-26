import type { GateEvent } from "../schemas/gateMovement.schema";

// A supervisor override never clears Customs (owner's answer Q18 (b), user council 20 Nov 2026).
// It clears the other release lines as before - B/L, the pick-up PIN, an open exception, payment
// and the rest - but a position whose Customs line is not OK stays held until customs clears it.
// Pure (no database, no Encore runtime).

export const CUSTOMS_GATE = "Customs";

export const HELD_BY_CUSTOMS =
  "Held by Customs — a supervisor override never clears the Customs line; the cargo is released once customs clears it";

/** The Customs line is there and not OK. */
export const customsHolds = (gates: { g: string; s: string }[]): boolean => gates.some((x) => x.g === CUSTOMS_GATE && x.s !== "OK");

/**
 * Customs modes of goods that leave under a transit document. A T2L proves Union status; it is no
 * transit document, so it is out of the rule (Owl Council 2, C1).
 */
export const TRANSIT_MODES: readonly string[] = ["T1"];

/**
 * Procedures with no customs declaration to name when the goods are cleared: Union goods, a T2L
 * and an ATA carnet (its number is no MRN). Cleared, they pass the Customs line as they are.
 */
export const NO_MRN_MODES: readonly string[] = ["T2L", "ATA Carnet", "C-Goods"];

/**
 * The blanks an MRN is trimmed of: every character JavaScript's trim() takes off (spaces, tabs, line
 * breaks, the no-break and other Unicode spaces, the BOM). The release's SQL twin (gateMovement
 * service, transitPassesSql) trims the stored MRN of exactly these, so the screens and the WH
 * release agree on whether an MRN is recorded (review of mock council C1).
 */
export const MRN_BLANKS = "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff";

const trimBlanks = (v: string): string => {
  let from = 0;
  let to = v.length;
  while (from < to && MRN_BLANKS.includes(v[from])) from++;
  while (to > from && MRN_BLANKS.includes(v[to - 1])) to--;
  return v.slice(from, to);
};

/** An MRN is recorded on the position ("—" is the screens' empty value). */
export const mrnRecorded = (mrn: string | null | undefined): boolean => {
  const v = trimBlanks(mrn ?? "");
  return v !== "" && v !== "—";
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

/** What the release reads besides the gates to apply the customs rules. */
export interface TransitInputs {
  visit?: string | null;
  customsMode?: string | null;
  /** The document the goods arrived under (a T1 coming in), or an export record's one MRN. */
  mrn?: string | null;
  /** The document outbound goods leave under: the onward transit, or the declaration that released them. */
  departureMrn?: string | null;
  /** Who recorded it. */
  departureMrnBy?: string | null;
}

/**
 * Outbound cargo (výdej) under transit (T1) with its departure MRN recorded leaves under that
 * transit document: its Customs line passes the WH release though customs did not clear it here
 * (mock council C1, owner's answer R27, 20 Nov 2026). Since Owl Council 2 (C1) it is the MRN of the
 * document the goods LEAVE under - the arriving T1's number is the arrival MRN and passes nothing -
 * and it has an MRN's format. It is not an override: the override still never clears Customs
 * (Q18 (b)), and without the MRN the Customs line holds as before.
 */
export const transitPassesCustoms = (m: TransitInputs): boolean =>
  m.visit === "výdej" && TRANSIT_MODES.includes(m.customsMode ?? "") && validMrn(m.departureMrn);

/**
 * Outbound cargo whose customs status says cleared, with no MRN of the declaration that released
 * it (Owl Council 2, C3: "cleared" was a status set by hand, with no document behind it). Its
 * Customs line waits for that MRN. Union goods, a T2L and a carnet have none to name.
 */
export const clearedNeedsMrn = (m: TransitInputs): boolean =>
  m.visit === "výdej" && !NO_MRN_MODES.includes(m.customsMode ?? "") && !validMrn(m.departureMrn);

export const CLEARED_NEEDS_MRN = "Cleared, but no release MRN recorded — record the MRN of the declaration the goods were released under";

const recordedBy = (m: TransitInputs) => ((m.departureMrnBy ?? "").trim() ? ` · recorded by ${(m.departureMrnBy ?? "").trim()}` : "");

/** The Customs line's note while the transit rule passes it. */
export const transitCustomsNote = (m: TransitInputs) => `${m.customsMode || "T1"} transit — leaves under departure MRN ${cleanMrn(m.departureMrn)}${recordedBy(m)}`;

/** The Customs line's note of cleared cargo with its release MRN. */
export const clearedCustomsNote = (m: TransitInputs) => `released · MRN ${cleanMrn(m.departureMrn)}${recordedBy(m)}`;

/**
 * The release gates as the WH release reads them: the stored ones (the stored Customs line follows
 * the customs status), with the Customs line read by the two rules above - not OK shown OK while
 * transitPassesCustoms holds; OK shown Pending while clearedNeedsMrn holds, and with its MRN and who
 * recorded it otherwise. Every check of the release (isArmed, the WH release stamp, the screens and
 * the managers' cockpit) reads these, so one rule holds everywhere.
 */
export function releaseGatesFor<G extends { g: string; s: string; note?: string }>(m: TransitInputs, gates: G[]): G[] {
  if (m.visit !== "výdej" || !gates.some((x) => x.g === CUSTOMS_GATE)) return gates;
  return gates.map((x) => {
    if (x.g !== CUSTOMS_GATE) return x;
    if (x.s !== "OK") return transitPassesCustoms(m) ? ({ ...x, s: "OK", note: transitCustomsNote(m) } as G) : x;
    if (clearedNeedsMrn(m)) return { ...x, s: "Pending", note: CLEARED_NEEDS_MRN } as G;
    return validMrn(m.departureMrn) ? ({ ...x, note: clearedCustomsNote(m) } as G) : x;
  });
}

/** The least a reason for a manager's change is. */
export const CUSTOMS_REASON_MIN = 5;

/**
 * Why this person cannot change the customs procedure or an MRN already recorded on a record linked
 * to a shipment, or null (Owl Council 2, C1: any user could switch a job to T1 and type an MRN past
 * the Customs line). Recording an MRN the first time is ordinary work; changing the procedure, or
 * changing or clearing a recorded MRN, is a manager's call with a reason, logged.
 */
export function customsChangeRefusal(
  before: { customsMode: string; mrn: string; departureMrn: string },
  patch: { customsMode?: string; mrn?: string; departureMrn?: string },
  context: { linked: boolean; isManager: boolean; reason: string },
): { denied: string } | { refused: string } | null {
  if (!context.linked) return null;
  const changed: string[] = [];
  if (patch.customsMode !== undefined && patch.customsMode !== before.customsMode) changed.push("customs procedure");
  if (patch.mrn !== undefined && cleanMrn(before.mrn) && cleanMrn(patch.mrn) !== cleanMrn(before.mrn)) changed.push("MRN");
  if (patch.departureMrn !== undefined && cleanMrn(before.departureMrn) && cleanMrn(patch.departureMrn) !== cleanMrn(before.departureMrn)) changed.push("release / departure MRN");
  if (!changed.length) return null;
  const what = changed.join(" and ");
  if (!context.isManager) return { denied: `This position is linked to a shipment — only a manager changes its ${what} (with a reason)` };
  if (context.reason.trim().length < CUSTOMS_REASON_MIN) return { refused: `Give a reason for changing the ${what} of a position linked to a shipment` };
  return null;
}

/**
 * An override event made under this rule carries `customsKept: true`, so the managers' count of
 * "overrides past Customs" keeps the old ones (made when an override still passed Customs) and
 * never counts a new one.
 */
export type OverrideEvent = GateEvent & { customsKept?: boolean };

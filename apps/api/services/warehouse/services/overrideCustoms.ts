import { cleanMrn, MRN_BLANKS, MRN_FORMAT, MRN_FORMAT_HINT, MRN_FORMAT_SQL, mrnFormatRefusal, trimBlanks, validMrn } from "../../../lib/mrn";
import type { GateEvent } from "../schemas/gateMovement.schema";

export { cleanMrn, MRN_BLANKS, MRN_FORMAT, MRN_FORMAT_HINT, MRN_FORMAT_SQL, mrnFormatRefusal, validMrn };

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

/** An MRN is recorded on the position ("—" is the screens' empty value). */
export const mrnRecorded = (mrn: string | null | undefined): boolean => {
  const v = trimBlanks(mrn ?? "");
  return v !== "" && v !== "—";
};

// The MRN's check character (Test Council S3-Q3). The last character of an EU MRN is a check digit over the 17
// before it, by the rule of ISO 6346 (the container number's): a digit counts as itself, a letter from A = 10
// upwards skipping every multiple of 11, each weighted by 2 to the power of its place; the sum modulo 11, and
// 10 counts as 0. A one-character typo then shows. NOT yet a refusal: whether every issuing system computes
// it this way is the customs desk's to confirm (the council's own caveat), so a mismatch is only shown as a
// hint beside the field (web gate-log/_lib/customsMrn.ts, the same rule) and nothing is held for it.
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

/** The check character the first 17 characters of an MRN ask for. */
export const mrnCheckCharacter = (first17: string): string => {
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += mrnCharValue(first17[i] ?? "0") * 2 ** i;
  return String((sum % 11) % 10);
};

/** A well-formed MRN whose last character is its check character; an empty or malformed one is not judged here (true). */
export const mrnCheckCharOk = (mrn: string | null | undefined): boolean => {
  const v = cleanMrn(mrn);
  return !MRN_FORMAT.test(v) || mrnCheckCharacter(v.slice(0, 17)) === v[17];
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
  m.visit === "výdej" && TRANSIT_MODES.includes(m.customsMode ?? "") && validMrn(m.departureMrn) && !mrnCopiedFromShipment(m.departureMrnBy) && !arrivalMrnReused(m);

/**
 * Transit goods (T1) whose release / departure MRN, typed at the gate, is the very number they arrived under
 * (mock test CU30-2017 / 2174: it passed the Customs line though no onward transit was opened). The arriving
 * T1's number passes nothing, in whichever field it stands. Compared as stored clean (cleanMrn), so blanks and
 * small letters hide nothing. An MRN copied from the shipment is left out: nobody here typed it, and it passes
 * no T1 line anyway (mrnCopiedFromShipment). Outbound cargo only: an export record's `mrn` is its export MRN, not
 * a number it arrived under.
 */
export const arrivalMrnReused = (m: Pick<TransitInputs, "visit" | "customsMode" | "mrn" | "departureMrn" | "departureMrnBy">): boolean =>
  m.visit === "výdej" && TRANSIT_MODES.includes(m.customsMode ?? "") && validMrn(m.departureMrn) && cleanMrn(m.departureMrn) === cleanMrn(m.mrn) && !mrnCopiedFromShipment(m.departureMrnBy);

export const ARRIVAL_MRN_REUSED =
  "The release / departure MRN is the same number as the arrival MRN — the T1 the goods came under is no onward document; record the MRN of the document they leave under";

/**
 * Why a save that leaves the record so is refused, or null: whichever of the two MRNs, the procedure or the
 * direction it changes. A record stored so before the rule is still saved in its other fields (nothing of these changes) and
 * may be put right; its release is held (releaseGatesFor). `after`: the record as it will be stored.
 */
export function reusedMrnRefusal(before: Pick<TransitInputs, "visit" | "customsMode" | "mrn" | "departureMrn">, after: Pick<TransitInputs, "visit" | "customsMode" | "mrn" | "departureMrn" | "departureMrnBy">): string | null {
  const changed = before.visit !== after.visit || before.customsMode !== after.customsMode || cleanMrn(before.mrn) !== cleanMrn(after.mrn) || cleanMrn(before.departureMrn) !== cleanMrn(after.departureMrn);
  return changed && arrivalMrnReused(after) ? ARRIVAL_MRN_REUSED : null;
}

/**
 * Where a release / departure MRN came from, read from who recorded it (Test Council S3-03): the customs
 * follow and "Refresh from shipment" copy the declaration's MRN of a shipment that is cleared and sign it
 * "Shipments" or "<who cleared it> (Shipments)"; an MRN typed at the gate is signed with that person's name.
 * A copied MRN is the number of the declaration that released the goods - it names cleared cargo's release,
 * but it is no onward transit document: when the shipment falls back from cleared (a clearance entered on
 * the wrong job, a declaration cancelled) it stayed on the record and passed the Customs line of T1 cargo
 * as "T1 transit". Only an MRN recorded at the gate passes a Customs line that is not OK.
 */
export const MRN_FROM_SHIPMENT = "Shipments";
export const mrnCopiedFromShipment = (by: string | null | undefined): boolean => {
  const v = (by ?? "").trim();
  return v === MRN_FROM_SHIPMENT || v.endsWith(` (${MRN_FROM_SHIPMENT})`);
};
/**
 * The record takes the shipment's MRN as its release / departure MRN: none is recorded here yet, or the one
 * here is an earlier copy and the shipment now holds another (a declaration made again). An MRN recorded at
 * the gate is kept. Asked only while the shipment is cleared.
 */
export const copiedMrnFollows = (m: { departureMrn?: string | null; departureMrnBy?: string | null }, shipmentMrn: string | null | undefined): boolean => {
  if (!validMrn(shipmentMrn)) return false;
  const here = cleanMrn(m.departureMrn);
  return !here || (mrnCopiedFromShipment(m.departureMrnBy) && here !== cleanMrn(shipmentMrn));
};
/** The SQL twin's pattern of a copy signed with a name: "<name> (Shipments)". */
export const MRN_FROM_SHIPMENT_LIKE = `% (${MRN_FROM_SHIPMENT})`;

/**
 * Outbound cargo whose customs status says cleared, with no MRN of the declaration that released
 * it (Owl Council 2, C3: "cleared" was a status set by hand, with no document behind it). Its
 * Customs line waits for that MRN. Union goods, a T2L and a carnet have none to name. T1 goods whose
 * release MRN is the number they arrived under have none either (arrivalMrnReused).
 */
export const clearedNeedsMrn = (m: TransitInputs): boolean =>
  m.visit === "výdej" && !NO_MRN_MODES.includes(m.customsMode ?? "") && (!validMrn(m.departureMrn) || arrivalMrnReused(m));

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
    const reused = arrivalMrnReused(m);
    if (x.s !== "OK") return transitPassesCustoms(m) ? ({ ...x, s: "OK", note: transitCustomsNote(m) } as G) : reused ? ({ ...x, note: ARRIVAL_MRN_REUSED } as G) : x;
    if (clearedNeedsMrn(m)) return { ...x, s: "Pending", note: reused ? ARRIVAL_MRN_REUSED : CLEARED_NEEDS_MRN } as G;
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
 * Why a new record linked to a shipment is not made with typed customs data, or null (Test Council S3-08): the
 * rules above are asked when a record is saved, and a record created with a typed "cleared", T1 and a departure
 * MRN was born with its Customs line passed. A linked record takes its status from the shipment (the follow)
 * and starts on the default procedure; a manager changes the procedure, and the MRNs are recorded on the record.
 */
export function linkedCreateCustomsRefusal(input: { customsStatus?: string; customsMode?: string; mrn?: string; departureMrn?: string }, defaults: { customsStatus: string; customsMode: string }): string | null {
  const typed: string[] = [];
  if (input.customsStatus !== undefined && input.customsStatus !== defaults.customsStatus) typed.push("customs status");
  if (input.customsMode !== undefined && input.customsMode !== defaults.customsMode) typed.push("customs procedure");
  if (cleanMrn(input.mrn)) typed.push("MRN");
  if (cleanMrn(input.departureMrn)) typed.push("release / departure MRN");
  if (!typed.length) return null;
  return `A record linked to a shipment is not created with a typed ${typed.join(", ")} — its customs status follows the shipment, and the procedure and MRNs are recorded on the record once it exists`;
}

/**
 * Why a plain user does not link this record of its own to a shipment, or null (review of Test Council system-26).
 * The rules above judged a save by the record as it was: a T1 procedure (with a departure MRN it passes the
 * Customs line), a "cleared" status or a Shipment Owner of the clerk's own choosing (the owner resolves the holds)
 * typed while the record had no shipment, then linked, made a linked record carry what only a manager sets on one.
 * Judged on the record as it will be after the save, such a link is a manager's. The MRNs are not asked: a plain
 * user records them on a linked record too. `record`: the record's customs data after the save; `ownerPicked`:
 * it names a Shipment Owner.
 */
export function linkCarriesTypedRefusal(record: { customsStatus: string; customsMode: string }, ownerPicked: boolean, defaults: { customsStatus: string; customsMode: string }): string | null {
  const typed = [
    ...(record.customsStatus !== defaults.customsStatus ? ["customs status"] : []),
    ...(record.customsMode !== defaults.customsMode ? ["customs procedure"] : []),
    ...(ownerPicked ? ["Shipment Owner"] : []),
  ];
  if (!typed.length) return null;
  return `This record carries a typed ${typed.join(" and ")} — only a manager links it to a shipment (or set ${typed.length === 1 ? "it" : "them"} back first): on a linked record the customs status follows the shipment, and the procedure and the owner are a manager's to change`;
}

/**
 * An override event made under this rule carries `customsKept: true`, so the managers' count of
 * "overrides past Customs" keeps the old ones (made when an override still passed Customs) and
 * never counts a new one.
 */
export type OverrideEvent = GateEvent & { customsKept?: boolean };

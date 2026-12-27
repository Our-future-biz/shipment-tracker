import type { GateEvent } from "../schemas/gateMovement.schema";

// The dangerous-goods mark of a gate record as people change it (Test Council S5-04). Dangerous goods
// declared after the import did not reach the warehouse, the warehouse's own finding (labels on
// undeclared cargo) did not reach the job, and anyone could switch the mark off with no trace. Now:
//   - a mark set at the gate is logged and, on a record linked to a shipment, told to the shipment's
//     people in its chat (the gate's outbox, as a damage / short / over exception is);
//   - on a record linked to a shipment, taking the mark off is a manager's change, with a reason;
//   - the customs follow turns the mark on when the shipment says so (shipmentFollow).
// Pure.

export const DG_OFF_REASON_MIN = 5;
/** The type of the notice to the shipment's chat (Shipments' warehouse-exception notice knows it). */
export const DG_NOTICE_TYPE = "Dangerous goods";
export const DG_EVENT = "dangerousGoods";
/** The outbox stamp of that notice's row (no gate stamp owes it, so no void cancels it). */
export const DG_NOTICE_STAMP = "dangerousGoods";

export interface DangerousNow {
  dangerousGoods: boolean | null;
  unNumber: string;
}

export interface DangerousChange {
  /** Why the change is not taken: `denied` for a person who may not make it, `refused` for a missing reason. */
  refusal: { denied: string } | { refused: string } | null;
  /** The History lines of the change; [] when nothing of it changes. */
  events: GateEvent[];
  /** The mark was set at the gate on cargo not marked before: the shipment's people are told. */
  tell: boolean;
}

const shown = (un: string) => (un.trim() ? un.trim() : "no UN number");

/**
 * What a save does to the dangerous-goods mark. `before` is the record as stored; `patch` what the
 * save sends (fields left out stay); `linked`: the record belongs to a shipment.
 */
export function dangerousChange(
  before: DangerousNow,
  patch: { dangerousGoods?: boolean | null; unNumber?: string },
  ctx: { linked: boolean; isManager: boolean; reason: string; at: string; by: string },
): DangerousChange {
  const wasOn = before.dangerousGoods === true;
  const isOn = patch.dangerousGoods === undefined ? wasOn : patch.dangerousGoods === true;
  const unAfter = isOn ? (patch.unNumber ?? before.unNumber) : "";
  const reason = ctx.reason.trim();
  if (wasOn && !isOn) {
    if (ctx.linked && !ctx.isManager) return { refusal: { denied: "This cargo is marked dangerous goods — only a manager can take the mark off (with a reason)" }, events: [], tell: false };
    if (ctx.linked && reason.length < DG_OFF_REASON_MIN) return { refusal: { refused: `Say why the dangerous-goods mark is taken off (at least ${DG_OFF_REASON_MIN} characters)` }, events: [], tell: false };
    return {
      refusal: null,
      events: [{ kind: DG_EVENT, label: "Dangerous goods mark taken off", at: ctx.at, by: ctx.by, detail: [`was ${shown(before.unNumber)}`, reason ? `reason: ${reason}` : ""].filter(Boolean).join(" · ") }],
      tell: false,
    };
  }
  if (!wasOn && isOn) {
    return { refusal: null, events: [{ kind: DG_EVENT, label: `Dangerous goods marked at the gate: ${shown(unAfter)}`, at: ctx.at, by: ctx.by }], tell: ctx.linked };
  }
  if (wasOn && isOn && unAfter.trim() !== before.unNumber.trim()) {
    return { refusal: null, events: [{ kind: DG_EVENT, label: `Dangerous goods: ${shown(unAfter)}`, at: ctx.at, by: ctx.by, detail: `was ${shown(before.unNumber)}` }], tell: false };
  }
  return { refusal: null, events: [], tell: false };
}

/**
 * The shipment whose people a save owes the word that the warehouse holds this cargo as dangerous
 * goods, or null (Review 5, M5). The word goes with the mark being set on a linked record - and
 * also when a record already marked gets its shipment link (a walk-in marked DG and linked to its
 * job the next day), and when a record is made linked and marked (`before` is then nothing). Told
 * once, but for its UN number: the gate can type that only after the mark is set (and told), so a number
 * filled in or corrected later is told as well (SHP-2575). Any other later save of a record that stays
 * marked and linked owes nothing.
 */
export function dangerousToTell(before: DangerousTold | null, after: DangerousTold): string | null {
  if (after.dangerousGoods !== true || !after.shipmentId) return null;
  const turnedOn = before?.dangerousGoods !== true;
  const newlyLinked = (before?.shipmentId ?? null) !== after.shipmentId;
  return turnedOn || newlyLinked || newUnNumber(before?.unNumber, after.unNumber) ? after.shipmentId : null;
}

interface DangerousTold {
  dangerousGoods: boolean | null;
  shipmentId: string | null;
  unNumber?: string;
}

const unKey = (un: string | undefined) => (un ?? "").replace(/\s+/g, "").toUpperCase();
/** A UN number is there now that was not, or not this one (spaces and small letters are no other number). */
const newUnNumber = (before: string | undefined, after: string | undefined) => unKey(after) !== "" && unKey(after) !== unKey(before);

/** The UN number as the notice says it: a corrected one names the one told before it. */
export const unNumberTold = (before: DangerousTold | null, after: DangerousTold): string => {
  const [was, now] = [(before?.unNumber ?? "").trim(), (after.unNumber ?? "").trim()];
  const corrected = before?.dangerousGoods === true && before.shipmentId === after.shipmentId && was !== "" && newUnNumber(was, now);
  return corrected ? `${now} (corrected, was ${was})` : now;
};

/** The outbox payload that tells the shipment's people of dangerous goods found at the gate. */
export const dangerousNoticePayload = (ref: string, unNumber: string): Record<string, string> => ({
  type: DG_NOTICE_TYPE,
  pieces: "0",
  note: unNumber.trim().slice(0, 1000),
  container: "",
  ref,
  held: "false",
});

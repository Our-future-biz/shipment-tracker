import { sql } from "drizzle-orm";
import { gateMovementTable, type GateReleaseLine } from "../schemas/gateMovement.schema";

// Who clears a release line (Owl Council 2, W4): the gate could clear its own B/L line and its own
// holds - any user ticked "B/L / release order" and resolved a damage hold with a note.
//   - The B/L line of an import record linked to a shipment follows the shipment, as Customs does:
//     Shipments already holds the day the originals came, the telex release came and the delivery
//     order was issued. Any of the three passes the line; none holds it. It is not ticked here.
//     They are the shipment's own release. The carrier's release of the Master B/L is kept on its Master Job and
//     passes the line of a "Direct MBL" shipment only (owner's decision, 2 Jan 2027): it has no house B/L, while one
//     not surrendered would otherwise leave with the carrier's release (Council Outlay 17, D6).
//   - An exception hold is resolved by the record's Shipment Owner (the job's operations person)
//     or a manager, not by whoever stands at the gate.
// Pure but for the SQL fragment.

export const BL_GATE = "B/L / release order";

/** Why the B/L line of a linked import record is not ticked by hand. Must match BL_FROM_SHIPMENT on the web (gate-log/_lib/steps.ts). */
export const BL_FROM_SHIPMENT =
  "The B/L line of a record linked to a shipment follows the shipment — record the originals, the telex release or the delivery order in Shipments, or for a Direct MBL on its Master Job (Refresh from shipment reads it now)";

/** The record's B/L line follows its shipment: an import record linked to one. */
export const blFollowsShipment = (m: { shipmentId?: string | null; handling?: string | null }): boolean => !!m.shipmentId && m.handling === "Import";

interface ReleaseDays {
  originalsReceivedDate?: string | null;
  telexReleaseReceivedDate?: string | null;
  deliveryOrderDate?: string | null;
}

export interface BlFacts extends ReleaseDays {
  /** The carrier's release, kept on the shipment's Master Job; null on none. */
  masterJobRelease?: ReleaseDays | null;
  /** The shipment's Freight Mode, House BoL Type and Master BoL Type: what there is to wait for (blNotAwaited). */
  freightMode?: string | null;
  houseBolType?: string | null;
  masterBolType?: string | null;
}

/**
 * Cargo with no original B/L or telex release to wait for, in words - or null (Test Council S3-Q5, answers (b)
 * and (c)): an air import has an air waybill, and a job on a sea waybill has no originals and no telex, so
 * unless the desk recorded a "Delivery Order" day every such release needed a manager's override.
 *   - Air freight: no B/L line to hold it.
 *   - House BoL Type "SWB" (sea waybill): passes.
 *   - "Direct MBL" (no house bill) on a master that is a sea waybill: passes.
 * A house bill of its own (OBL, Telex, not said) on a waybill master still waits - that is the usual LCL
 * consolidation, where the house bill is what releases the cargo.
 */
export function blNotAwaited(f: BlFacts): string | null {
  if (/\bair\b/i.test(f.freightMode ?? "")) return "air freight — no B/L to wait for";
  const house = (f.houseBolType ?? "").trim().toUpperCase();
  const master = (f.masterBolType ?? "").trim().toUpperCase();
  if (house === "SWB") return "sea waybill — no original or telex release to wait for";
  if (house === "DIRECT MBL" && master === "SWB") return "direct master sea waybill — no original or telex release to wait for";
  return null;
}

const dmy = (day: string) => (/^\d{4}-\d{2}-\d{2}/.test(day) ? `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}` : day);
const isDirect = (f: BlFacts): boolean => (f.houseBolType ?? "").trim().toUpperCase() === "DIRECT MBL";

const releaseWords = (f: ReleaseDays): string[] =>
  [
    f.deliveryOrderDate ? `delivery order ${dmy(f.deliveryOrderDate)}` : "",
    f.telexReleaseReceivedDate ? `telex release ${dmy(f.telexReleaseReceivedDate)}` : "",
    f.originalsReceivedDate ? `originals received ${dmy(f.originalsReceivedDate)}` : "",
  ].filter(Boolean);

const BL_AWAITED = "the shipment's own original, telex release or delivery order awaited — recorded in Shipments";

/**
 * The note of a new import record's waiting B/L line. One linked to a shipment follows it, so it is born with
 * the note the shipment's facts give a waiting line (WHC-1259: it said "original or telex awaited", and a
 * refresh leaves a waiting line as it is, so the full note never came).
 */
export const blPendingNote = (linked: boolean): string => (linked ? BL_AWAITED : "original or telex awaited");

/** The B/L line as the shipment's facts make it. */
export function blLineFromShipment(f: BlFacts): GateReleaseLine {
  const own = releaseWords(f);
  if (own.length) return { g: BL_GATE, s: "OK", note: `${own.join(" · ")} (Shipments)` };
  const carriers = isDirect(f) ? releaseWords(f.masterJobRelease ?? {}) : [];
  if (carriers.length) return { g: BL_GATE, s: "OK", note: `carrier's ${carriers.join(" · ")} (Master Job)` };
  const none = blNotAwaited(f);
  return none ? { g: BL_GATE, s: "OK", note: `${none} (Shipments)` } : { g: BL_GATE, s: "Pending", note: BL_AWAITED };
}

/**
 * The stored line is to be written from the shipment: its state differs, or it is OK on other facts
 * than the shipment now gives. A line already waiting is left as it is (no History line for nothing).
 */
export const blLineDiffers = (stored: { s: string; note?: string } | undefined, line: GateReleaseLine): boolean =>
  !!stored && (stored.s !== line.s || (line.s === "OK" && (stored.note ?? "") !== line.note));

const t = gateMovementTable;

/** Release gates with the B/L line set to `line` (order kept); gates without one stay as they are. */
export const setBlLineSql = (line: GateReleaseLine) => {
  const lineJson = sql`${JSON.stringify(line)}::jsonb`;
  return sql`CASE WHEN ${t.releaseGates} @> ${JSON.stringify([{ g: BL_GATE }])}::jsonb
    THEN (SELECT jsonb_agg(CASE WHEN e.x->>'g' = ${BL_GATE} THEN ${lineJson} ELSE e.x END ORDER BY e.ord)
          FROM jsonb_array_elements(${t.releaseGates}) WITH ORDINALITY AS e(x, ord))
    ELSE ${t.releaseGates} END`;
};

/**
 * Why this person cannot resolve an exception hold of the record, or null: a manager can, and the
 * record's Shipment Owner (stored by e-mail).
 */
export function holdResolveRefusal(c: { isManager: boolean; userEmail: string; shipmentOwner: string | null | undefined }): string | null {
  if (c.isManager) return null;
  const owner = (c.shipmentOwner ?? "").trim();
  if (owner && owner.toLowerCase() === c.userEmail.trim().toLowerCase()) return null;
  return owner
    ? `An exception hold is resolved by the record's Shipment Owner (${owner}) or a manager`
    : "An exception hold is resolved by the record's Shipment Owner or a manager — this record has no Shipment Owner yet";
}

// Who may change the Shipment Owner (Test Council S3-02). The Shipment Owner decides who resolves an exception hold
// (holdResolveRefusal above), yet it was a field anybody at the gate could set, with no History
// line: a clerk picked himself and lifted the hold. So:
//   - on a record linked to a shipment the owner is the job's operations person (copied from the
//     shipment's Person in Charge): a manager's to change;
//   - while the record has an open exception hold, a manager's to change on any record (walk-ins too);
//   - every change is logged, from whom to whom and by whom.

/** Why this person cannot change the record's Shipment Owner, or null. Must match ownerChangeNeedsManager on the web (gate-log/_lib/owner.ts). */
export function ownerChangeRefusal(c: { isManager: boolean; linked: boolean; openHold: boolean }): string | null {
  if (c.isManager) return null;
  if (c.openHold) return "The Shipment Owner of a record with an open exception hold is changed by a manager";
  if (c.linked) return "The Shipment Owner of a record linked to a shipment is changed by a manager — it follows the shipment's Person in Charge (Refresh from shipment reads it now)";
  return null;
}

/** The History line of a changed Shipment Owner. */
export function ownerChangeEvent(from: string | null | undefined, to: string | null | undefined, at: string, by: string) {
  return { kind: "shipmentOwnerChanged", label: `Shipment Owner: ${(to ?? "").trim() || "nobody"}`, at, by, detail: `was ${(from ?? "").trim() || "nobody"}` };
}

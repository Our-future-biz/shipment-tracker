import type { GateEvent } from "../schemas/gateMovement.schema";
import type { NewShipmentOutboxRecord, ShipmentOutboxRecord } from "../schemas/shipmentOutbox.schema";
import { CONTAINER_GATE_OUT_STAMP, lastReceiptEvent, RECEIPT_STAMP, TALLY_STAMP, TYPED_DAY_STAMP } from "./positionReceipt";

// A voided stamp takes back the day it wrote to the shipment (Test Council S3-04). A void used to leave the
// day there and say "correct it in Shipments" - but Shipments refuses every person's change of Warehouse
// Received / Released, so the shipment showed cargo received or released that was not, for good when the
// stamp was on the wrong job. Now the void queues the correction itself, through the gate's shipment
// outbox like the day was sent:
//   - only a day this stamp's own update wrote (a row sent, or tried and then cancelled or failed -
//     it may have written; not one whose day Shipments kept);
//   - sent as the manager who voided, to Shipments' own endpoint for it, which empties the day only
//     while the shipment still holds exactly that day AND its history shows the gate's delivery wrote
//     it since the stamp (`since`) - a day another stamp set meanwhile, or one a person typed, stays;
//   - while a record of the shipment stands received / released again (stamped anew, or another
//     position of the same shipment) nothing is left empty: a day that is still the voided one is
//     set to the standing record's own (its release, its receipt, tally, inbound gate-in or typed
//     day); a day the shipment holds otherwise stays.
// The row reuses the kinds "received" / "released" (no new kind, no migration) and is told apart by its
// payload (`takeBack`: the day) and its stamp ("void", which no later void cancels). Pure.

export type TakeBackKind = "received" | "released";

/** The stamp of a take-back row: none of the gate's stamps, so a later void never cancels it. */
export const TAKE_BACK_STAMP = "void";

const DAY_KEY = { received: "warehouseReceivedDate", released: "warehouseReleasedDate" } as const;
const WHAT = { received: "warehouse received date", released: "warehouse released date" } as const;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

type Row = Pick<ShipmentOutboxRecord, "kind" | "payload">;

/** A row that takes a day back, not one that sets it. */
export const isTakeBackRow = (row: Row): boolean => (row.kind === "received" || row.kind === "released") && DAY.test(row.payload.takeBack ?? "");

/** The day a take-back row takes back, and which. */
export const takeBackOf = (row: Row): { which: TakeBackKind; day: string } => ({ which: row.kind as TakeBackKind, day: row.payload.takeBack ?? "" });

/** What a take-back row sends, in words (the record's "Shipment updated: …" / "Shipment not updated: …" lines). */
export const takeBackWhat = (row: Row): string => `${WHAT[row.kind as TakeBackKind]} taken back`;

/**
 * The day a row set on the shipment when it was sent; null for a row that set none (a plate alone, a day
 * Shipments kept, a take-back) and for one an earlier void already took back (`takenBack`).
 */
export function dayWritten(row: Row): { which: TakeBackKind; day: string } | null {
  if (row.kind !== "received" && row.kind !== "released") return null;
  if (isTakeBackRow(row) || row.payload.dayKept === "true" || row.payload.takenBack === "true") return null;
  const day = (row.payload[DAY_KEY[row.kind]] ?? "").trim().slice(0, 10);
  return DAY.test(day) ? { which: row.kind, day } : null;
}

/**
 * The day a voided stamp's rows left on the shipment: the latest of its rows that were sent and set a day. Null
 * when none did (nothing reached the shipment, or only a plate).
 */
export function dayToTakeBack(
  owed: (Row & Pick<ShipmentOutboxRecord, "id" | "status" | "createdAt"> & Partial<Pick<ShipmentOutboxRecord, "attempts" | "lockedUntil" | "stamp">>)[],
  now = new Date(),
): TakeBack | null {
  // Being sent at this very moment: taken back when it lands (shipmentOutbox.service), not here.
  const inFlight = (r: (typeof owed)[number]) => r.status === "pending" && !!r.lockedUntil && r.lockedUntil.getTime() > now.getTime();
  // Sent - or tried and not settled as sent (waiting for another try, failed, cancelled by an earlier void): Shipments
  // may have written the day while its answer was lost, as sentReleasedDays counts it (review, Minor 3). Shipments
  // then decides: it empties only a day its history shows the gate wrote.
  const wrote = owed
    .filter((r) => dayWritten(r) && !inFlight(r) && (r.status === "sent" || (r.attempts ?? 0) > 0))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const sent = wrote.filter((r) => r.status === "sent");
  const last = sent.at(-1) ?? wrote.at(-1);
  const written = last ? dayWritten(last) : null;
  if (!written) return null;
  return { ...written, ...(last!.stamp ? { stamp: last!.stamp } : {}), rowIds: wrote.map((r) => r.id), since: wrote[0]!.createdAt.toISOString(), ...(sent.length ? {} : { maybe: true }) };
}

/** What a void takes back: the day, the rows that wrote it, since when, and whether it is only maybe on the shipment. */
export interface TakeBack {
  which: TakeBackKind;
  day: string;
  /** The stamp of the row that wrote the day */
  stamp?: string;
  rowIds: string[];
  /** When the first of those rows was queued: Shipments empties only a day written since then. */
  since: string;
  /** No row was settled as sent: the day may never have reached the shipment, so finding none is not worth a line. */
  maybe?: boolean;
}

/** The outbox row that takes the day back, sent as the one who voided. */
export function takeBackRow(
  m: { companyId: string; id: string; shipmentId: string },
  take: { which: TakeBackKind; day: string; since?: string; maybe?: boolean },
  actor: { userId: string; role: string },
): NewShipmentOutboxRecord {
  const payload = { takeBack: take.day, ...(take.since ? { since: take.since } : {}), ...(take.maybe ? { maybe: "true" } : {}) };
  return { companyId: m.companyId, movementId: m.id, shipmentId: m.shipmentId, kind: take.which, stamp: TAKE_BACK_STAMP, payload, actingUserId: actor.userId, actingRole: actor.role };
}

/** The day a standing record's own stamp gave the shipment's Warehouse Released: the day (Prague) of its WH release, or of the container it left in. */
export function standingReleasedDay(m: { impRelease?: Date | null; leftAt?: Date | null }, dayOf: (d: Date) => string): string {
  const at = m.impRelease ?? m.leftAt ?? null;
  return at ? dayOf(at) : "";
}

/**
 * The typed "Received in warehouse" day of linked import cargo, which went to the shipment as its Warehouse
 * Received as a receipt's day does (gateMovement.service, typedDayToShipment); "" when there is none.
 */
export function typedReceivedDay(m: { visit?: string | null; loadInDate?: string | null }): string {
  const day = (m.loadInDate ?? "").trim();
  return m.visit === "výdej" && DAY.test(day) ? day : "";
}

/** The outbox row that gives a shipment a record's typed received day (and the position's reference), sent as `userId`. */
export function typedDayRow(m: { companyId: string; id: string; positionRef?: string | null }, shipmentId: string, day: string, userId: string, role: string): NewShipmentOutboxRecord {
  const payload = { warehouseReceivedDate: day, ...(m.positionRef ? { warehouseReference: m.positionRef } : {}) };
  return { companyId: m.companyId, movementId: m.id, shipmentId, kind: "received", stamp: TYPED_DAY_STAMP, payload, actingUserId: userId, actingRole: role };
}

/**
 * What a save of a gate record does about its typed "Received in warehouse" day on the shipment (owner's decision, run 5;
 * under D6 only the warehouse writes the shipment's Warehouse Received). `sendTo`: the shipment the record is linked to
 * after the save gets the day - one typed or changed, or one the record carries into a link made or moved in this save
 * (created already linked, a record of its own linked later). `takeBackFrom`: the shipment it was linked to before loses
 * the day it got - cleared, or the link moved. `cancel`: what the old day still owed that shipment is cancelled. Only
 * for import cargo (výdej) no receipt or tally received: theirs is the receipt's or the tally's day, which moves with
 * the link by stampDaysOnRelink.
 */
export function typedDayOnSave(
  before: { shipmentId: string | null; visit: string | null; loadInDate: string | null; receivedAt: Date | null },
  after: { shipmentId: string | null; loadInDate: string | null },
  dayChanged: boolean,
): { day: string; sendTo: string | null; takeBackFrom: string | null; cancel: boolean } {
  const none = { day: "", sendTo: null, takeBackFrom: null, cancel: false };
  if (before.receivedAt) return none;
  const was = typedReceivedDay(before);
  const day = typedReceivedDay({ visit: before.visit, loadInDate: after.loadInDate });
  const moved = (before.shipmentId ?? null) !== (after.shipmentId ?? null);
  if ((!moved && !dayChanged) || (!was && !day)) return none;
  return {
    day,
    sendTo: after.shipmentId && day ? after.shipmentId : null,
    takeBackFrom: before.shipmentId && was && (moved || !day) ? before.shipmentId : null,
    cancel: !!before.shipmentId,
  };
}

/** Where a day a record's own stamp gave its shipment came from, and the outbox stamp its row carries. */
export type StampDaySource = "receipt" | "tally" | "gateIn" | "impRelease" | "containerGateOut";
const STAMP_OF: Record<StampDaySource, string> = { receipt: RECEIPT_STAMP, tally: TALLY_STAMP, gateIn: "gateIn", impRelease: "impRelease", containerGateOut: CONTAINER_GATE_OUT_STAMP };
const SOURCE_TEXT: Record<StampDaySource, string> = {
  receipt: "the position's receipt",
  tally: "the position's tally",
  gateIn: "the position's gate-in",
  impRelease: "the position's WH release",
  containerGateOut: "the container's gate-out",
};

/**
 * The outbox stamps whose rows gave a shipment a record's day: the received day by a receipt, a tally, an inbound
 * gate-in - or the typed day such a stamp replaced - and the released day by the WH release, a gate-out or the
 * container's gate-out.
 */
export const DAY_STAMPS: Record<TakeBackKind, readonly string[]> = {
  received: [RECEIPT_STAMP, TALLY_STAMP, "gateIn", TYPED_DAY_STAMP],
  released: ["impRelease", "gateOut", CONTAINER_GATE_OUT_STAMP],
};

/** A day a record's own stamp gave its shipment, and what gave it. */
export interface StampDay {
  day: string;
  source: StampDaySource;
}

/**
 * What a save that moves a gate record's link does about the days its own stamps gave the shipment (review of
 * system-29; under D6 only the warehouse writes the shipment's Warehouse Received and Released, so nobody can put them
 * right in Shipments): the shipment it leaves has them taken back (`takeBackFrom`), the one it joins gets them
 * (`sendTo`) - as typedDayOnSave does with a typed day. Received: the day of its receipt or tally (receivedAt, a day a
 * manager moved too), else of its inbound gate-in; a record received only by its typed day is typedDayOnSave's.
 * Released: the day of its WH release, else of the container it left in. Null when the link did not move, or the
 * record's stamps gave no day.
 */
export function stampDaysOnRelink(
  before: { shipmentId: string | null; visit?: string | null; gateIn?: Date | null; receivedAt?: Date | null; impRelease?: Date | null; leftAt?: Date | null; events?: readonly GateEvent[] },
  afterShipmentId: string | null,
  dayOf: (d: Date) => string,
): { takeBackFrom: string | null; sendTo: string | null; received: StampDay | null; released: StampDay | null } | null {
  if ((before.shipmentId ?? null) === (afterShipmentId ?? null)) return null;
  const received: StampDay | null = before.receivedAt
    ? { day: dayOf(before.receivedAt), source: lastReceiptEvent(before.events ?? []) ? "receipt" : "tally" }
    : before.visit !== "výdej" && before.gateIn
      ? { day: dayOf(before.gateIn), source: "gateIn" }
      : null;
  const released: StampDay | null = before.impRelease
    ? { day: dayOf(before.impRelease), source: "impRelease" }
    : before.leftAt
      ? { day: dayOf(before.leftAt), source: "containerGateOut" }
      : null;
  if (!received && !released) return null;
  return { takeBackFrom: before.shipmentId ?? null, sendTo: afterShipmentId ?? null, received, released };
}

/** The outbox stamp a day of this source goes under. */
export const stampOf = (d: StampDay): string => STAMP_OF[d.source];

/** What a take-back of a re-linked record's day says it was set from ("the position's receipt, sent to the job …"). */
export const relinkedFrom = (d: StampDay): string => `${SOURCE_TEXT[d.source]}, sent to the job the position was linked to before`;

/** What a take-back says a day caught on its way by a re-link was set from (shipmentOutbox.service, once it lands). */
export const RELINKED_IN_FLIGHT = "an update on its way when the position was linked to another job";

type OwedRow = Row & Pick<ShipmentOutboxRecord, "status" | "createdAt"> & Partial<Pick<ShipmentOutboxRecord, "stamp">>;

/** The newest of these rows that is still the record's to send (not one a void or a re-link cancelled). */
const newestLive = <R extends OwedRow>(rows: readonly R[], keep: (r: R) => boolean): R | undefined =>
  rows.filter((r) => r.status !== "cancelled" && keep(r)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime()).at(-1);

/**
 * The day the job a record joins gets of a kind, and under which stamp: the record's current day - that of its newest
 * day row to the job it leaves (`owed`), sent or still being sent, under that row's stamp - else its own standing day
 * (`standing`). Not the day last sent: a receipt still retried is newer than the typed day sent before it, and a
 * gate-out stamped again newer than the WH release (re-review 2 of system-29). Nobody puts the new job right later (D6).
 */
export function relinkedDay(owed: readonly OwedRow[], standing: StampDay): { day: string; stamp: string } {
  const newest = newestLive(owed, (r) => !!dayWritten(r));
  return newest ? { day: dayWritten(newest)!.day, stamp: newest.stamp || STAMP_OF[standing.source] } : { day: standing.day, stamp: STAMP_OF[standing.source] };
}

/**
 * The plate the job a record joins gets with its released day: the newest the job it leaves was sent or is being sent -
 * a plate corrected after the release is the newer row - else the record's own (`own`).
 */
export function relinkedPlate(rows: readonly OwedRow[], own: string): string {
  return (newestLive(rows, (r) => !!(r.payload.plateNumber ?? "").trim())?.payload.plateNumber ?? own).trim();
}

/**
 * The outbox row that gives the shipment a record joins a day its own stamp gave the one it left, under that stamp
 * (a later void of the stamp then takes it back there): the received day with the position's reference, the released
 * day with the plate the shipment was sent.
 */
export function stampDayRow(
  m: { companyId: string; id: string; positionRef?: string | null },
  shipmentId: string,
  which: TakeBackKind,
  d: { day: string; stamp: string },
  plate: string,
  actor: { userId: string; role: string },
): NewShipmentOutboxRecord {
  const payload = which === "received" ? { warehouseReceivedDate: d.day, ...(m.positionRef ? { warehouseReference: m.positionRef } : {}) } : { warehouseReleasedDate: d.day, ...(plate ? { plateNumber: plate } : {}) };
  return { companyId: m.companyId, movementId: m.id, shipmentId, kind: which, stamp: d.stamp, payload, actingUserId: actor.userId, actingRole: actor.role };
}

/**
 * What a record's stamps say now: its cargo stands received (a receipt, a tally, an inbound gate-in, or the typed
 * received day of import cargo - a voided receipt or tally gives it back, WHC-2477) / released (the WH release, gone
 * in a container).
 */
export function stampStands(
  which: TakeBackKind,
  m: { visit?: string | null; gateIn?: Date | null; receivedAt?: Date | null; impRelease?: Date | null; leftAt?: Date | null; loadInDate?: string | null },
): boolean {
  return which === "released" ? !!(m.impRelease || m.leftAt) : !!(m.receivedAt || (m.visit !== "výdej" && m.gateIn) || typedReceivedDay(m));
}

/**
 * The day a standing record's own stamp gave the shipment's Warehouse Received: the day (Prague) of its receipt or tally
 * tick (a day a manager moved earlier is its receivedAt too), of its inbound gate-in, or its typed received day; "" when
 * it stands received on none.
 */
export function standingReceivedDay(m: Parameters<typeof stampStands>[1], dayOf: (d: Date) => string): string {
  if (m.receivedAt) return dayOf(m.receivedAt);
  if (m.visit !== "výdej" && m.gateIn) return dayOf(m.gateIn);
  return typedReceivedDay(m);
}

/**
 * How a take-back of a received day ends while a record of the shipment (stamped again, or another one) stands
 * received on its own day `own`, not the voided one, once Shipments was asked to empty the voided day (`answer`).
 * Emptied - or found empty, by a try before this one that got no further - the shipment is given `own` (`setTo`).
 * Else the day the shipment holds stays and the line says which: the standing record's own, another day, or the
 * voided day a person typed in Shipments.
 */
export function standingTakeBackResult(stands: string, own: string, answer: { takenBack: boolean; holds: string; typed?: boolean }): TakeBackResult {
  if (answer.takenBack || !answer.holds) return { takenBack: false, stands, setTo: own };
  if (answer.holds === own) return { takenBack: false, stands };
  return { takenBack: false, holds: answer.holds, ...(answer.typed ? { typed: true } : {}) };
}

/** Whether a voided stamp wrote - or, tried with its answer lost, may have written - a day other than `day`. */
export const mayHoldOtherDay = (owed: (Row & Pick<ShipmentOutboxRecord, "status"> & Partial<Pick<ShipmentOutboxRecord, "attempts">>)[], day: string): boolean =>
  owed.some((r) => (r.status === "sent" || (r.attempts ?? 0) > 0) && (dayWritten(r)?.day ?? day) !== day);

const dmy = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;

/** The record's History line of a void that queues the take-back, and what the manager is told. */
export function takeBackQueued(take: { which: TakeBackKind; day: string }, from: string, at: string, by: string): { event: GateEvent; notice: string } {
  const what = WHAT[take.which];
  return {
    event: {
      kind: "shipmentDayTakeBack",
      label: `Shipment's ${what} is taken back`,
      at,
      by,
      detail: `${dmy(take.day)} was set from ${from} — the gate empties it on the shipment, unless the shipment holds another day by now`,
    },
    notice: `The shipment's ${what} (${dmy(take.day)}) was set from ${from}: the gate takes it back on the shipment — nothing to correct in Shipments.`,
  };
}

/** How a take-back ended, for the record's History. */
export type TakeBackResult =
  | { takenBack: true }
  | { takenBack: false; holds: string; typed?: boolean }
  /** `setTo`: the shipment still held the voided day, and now holds the standing record's own. */
  | { takenBack: false; stands: string; setTo?: string };

export function takeBackSettledEvent(take: { which: TakeBackKind; day: string }, result: TakeBackResult, at: string): GateEvent {
  const what = WHAT[take.which];
  if (result.takenBack) return { kind: "shipmentUpdated", label: `Shipment updated: ${what} taken back`, at, by: "Shipments", detail: `was ${dmy(take.day)} · emptied` };
  const why =
    "stands" in result
      ? result.setTo
        ? `${result.stands} — the shipment now holds its day, ${dmy(result.setTo)}, not the voided stamp's ${dmy(take.day)}`
        : `${result.stands} — its day stays on the shipment`
      : result.typed
        ? `the shipment's ${dmy(result.holds)} was set in Shipments, not by this stamp — a void leaves it`
        : result.holds
          ? `the shipment holds ${dmy(result.holds)} now, not the voided stamp's ${dmy(take.day)}`
          : `the shipment's ${what} is empty already`;
  return { kind: "shipmentDayKept", label: `Shipment's ${what} not taken back`, at, by: "Shipments", detail: why };
}

/**
 * A take-back that emptied nothing and is not worth a History line (review, Minors 3 and 6): the day was only maybe
 * on the shipment (its row was never settled as sent) and the shipment does not hold it.
 */
export const quietTakeBack = (row: Row, result: TakeBackResult): boolean => row.payload.maybe === "true" && !result.takenBack && "holds" in result && !result.typed;

/**
 * The void of a receipt or a tally gave the position back its typed "Received in warehouse" day (WHC-2477): that
 * day went to the shipment before the stamp, and it stays there - nothing is taken back. `resent`: the stamp wrote,
 * or may have written, another day (a manager moved it earlier), so the typed day is sent again.
 */
export function typedDayStays(day: string, from: string, at: string, by: string, resent: boolean): { event: GateEvent; notice: string } {
  const what = WHAT.received;
  return {
    event: {
      kind: "shipmentDayKept",
      label: `Shipment's ${what} stays`,
      at,
      by,
      detail: `${dmy(day)} is the typed Received in warehouse date, which the position has again — not taken back with ${from}${resent ? "; sent to the shipment again" : ""}`,
    },
    notice: `The shipment keeps its ${what} ${dmy(day)}: it is the typed Received in warehouse date, which the position has again.`,
  };
}

/** What caught a day on its way to a shipment: a void, or a change of the record that takes the day back as a void does. */
export const CAUGHT_BY = {
  void: "at the moment of the void",
  relink: "when the position's link was changed",
  cleared: "when that date was cleared",
  deleted: "when the record was deleted",
  removed: "when the position was removed",
} as const;
export type CaughtBy = keyof typeof CAUGHT_BY;

/** A day on its way at the moment of a void (or of another change that takes it back): taken back when it lands. */
export function takenBackWhenItLands(which: TakeBackKind, from: string, at: string, by: string, caughtBy: CaughtBy = "void"): { event: GateEvent; notice: string } {
  const what = WHAT[which];
  return {
    event: { kind: "shipmentDayTakeBack", label: `Shipment's ${what} is taken back`, at, by, detail: `it was being sent from ${from} ${CAUGHT_BY[caughtBy]} — if it reaches the shipment, the gate takes it back` },
    notice: `The shipment's ${what} was being sent from ${from} ${CAUGHT_BY[caughtBy]} — if it reaches the shipment, the gate takes it back.`,
  };
}

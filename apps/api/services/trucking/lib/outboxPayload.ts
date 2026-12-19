import type { TruckingOutboxKind } from "../schemas/truckingOutbox.schema";
import type { CostsPayload } from "./truckingLinks";
import type { RealCostsPayload } from "./haulierInvoiceReal";
import type { CancelExpectedInput, ExpectArrivalInput, ExpectDepartureInput } from "./warehouseLink";

// What a trucking_outbox row carries, by its kind. Rows are written through `owed` (typed by the
// kind) and read back through parseOutboxRow, which checks the stored JSON still has the shape its
// kind needs before it is sent anywhere.

/**
 * A pending update to the job older than this many minutes is reported as a warning and as needing attention
 * (the worklist's "in work" read counts it too, Test Council S9-05).
 */
export const STALE_PENDING_MINUTES = 10;

/** Exactly the ShipmentUpdate fields to send (planned / plate / delivered). */
export type ShipmentFields = Record<string, string>;

/** The POD on file when the job's POD was stamped; the bytes are read from the bucket when sent. */
export interface PodPayload {
  fileName: string;
  contentType: string;
  sha256: string;
  storageKey: string;
  stampedAt: string;
  /**
   * A manager replaced the POD after it went to the job (Owl Council 3, T5): the new file goes to the
   * job's Documents and the one with this fingerprint there is marked replaced; the fact stays.
   */
  replacesSha256?: string;
}

/** The POD stamp of `stampedAt` was voided: its fact leaves the job's timeline (the file stays in its Documents). */
export interface PodVoidPayload {
  stampedAt: string;
  voided: true;
}

/** A delivery advice given, in words for the job's timeline. */
export interface DeliveryAdvicePayload {
  at: string;
  text: string;
}

/** A stamp of a road job's timeline. */
export interface StampPayload {
  stamp: "confirmed" | "pickedUp";
  at: string;
  /** The stamp was voided: its fact leaves the job's timeline. */
  voided?: boolean;
}

/** A claim against a haulier decided on a delivery exception, filed in the job's claims file (Owl Council 3, D15). */
export interface ClaimFilePayload {
  truckingExceptionId: string;
  haulierCustomerId: string;
  /** The haulier's name */
  supplier: string;
  reason: string;
  amount: number;
  currency: string;
}

/** An exception recorded on a consignment, for its job's chat and (a damage or shortage) its claims file (Owl Council 3, S5). */
export interface ExceptionNoticePayload {
  exceptionId: string;
  kind: string;
  /** A failed delivery's reason (REFUSED_DAMAGED: the goods were refused as damaged); null otherwise */
  failedReason: string | null;
  /** What it is in words ("Damage", "Waiting time 45 min") */
  label: string;
  consignmentRef: string;
  pieces: number | null;
  note: string;
}

export interface TruckingOutboxPayloads {
  planned: ShipmentFields;
  plate: ShipmentFields;
  delivered: ShipmentFields;
  billing: Record<string, never>;
  costs: CostsPayload;
  expect_arrival: ExpectArrivalInput;
  expect_departure: ExpectDepartureInput;
  cancel_expected: CancelExpectedInput;
  real_costs: RealCostsPayload;
  pod: PodPayload | PodVoidPayload;
  delivery_advice: DeliveryAdvicePayload;
  stamp: StampPayload;
  claim: ClaimFilePayload;
  exception_notice: ExceptionNoticePayload;
  /** Nothing: the job is the row's, the booker its acting user. */
  handled_by: Record<string, never>;
}

export type TruckingOutboxPayload = TruckingOutboxPayloads[TruckingOutboxKind];

/** A row's kind with the payload that kind carries. */
export type TruckingOutboxMessage = { [K in TruckingOutboxKind]: { kind: K; payload: TruckingOutboxPayloads[K] } }[TruckingOutboxKind];

const isString = (v: unknown): v is string => typeof v === "string";

const isShipmentFields = (p: TruckingOutboxPayload): p is ShipmentFields => Object.values(p).every(isString);
const isCosts = (p: TruckingOutboxPayload): p is CostsPayload =>
  "sourceRef" in p && isString(p.sourceRef) && "buying" in p && Array.isArray(p.buying) && "selling" in p && Array.isArray(p.selling);
const isPod = (p: TruckingOutboxPayload): p is PodPayload =>
  "storageKey" in p && isString(p.storageKey) && "sha256" in p && isString(p.sha256) && "fileName" in p && isString(p.fileName) && "stampedAt" in p && isString(p.stampedAt);
const isPodVoid = (p: TruckingOutboxPayload): p is PodVoidPayload => "voided" in p && p.voided === true && "stampedAt" in p && isString(p.stampedAt);
const isDeliveryAdvice = (p: TruckingOutboxPayload): p is DeliveryAdvicePayload => "at" in p && isString(p.at) && "text" in p && isString(p.text);
const isStamp = (p: TruckingOutboxPayload): p is StampPayload => "stamp" in p && (p.stamp === "confirmed" || p.stamp === "pickedUp") && "at" in p && isString(p.at);
const isRealCosts = (p: TruckingOutboxPayload): p is RealCostsPayload => "sourceRef" in p && isString(p.sourceRef) && "realLines" in p && Array.isArray(p.realLines);
const isClaimFile = (p: TruckingOutboxPayload): p is ClaimFilePayload =>
  "truckingExceptionId" in p && isString(p.truckingExceptionId) && "haulierCustomerId" in p && isString(p.haulierCustomerId) && "amount" in p && typeof p.amount === "number" && "currency" in p && isString(p.currency);
const isExceptionNotice = (p: TruckingOutboxPayload): p is ExceptionNoticePayload =>
  "exceptionId" in p && isString(p.exceptionId) && "kind" in p && isString(p.kind) && "label" in p && isString(p.label) && "consignmentRef" in p && isString(p.consignmentRef);
const isCancelExpected = (p: TruckingOutboxPayload): p is CancelExpectedInput => "shipmentId" in p && isString(p.shipmentId) && "tripRef" in p && isString(p.tripRef);
const isExpectDeparture = (p: TruckingOutboxPayload): p is ExpectDepartureInput => isCancelExpected(p) && "expectedAt" in p && isString(p.expectedAt);
const isExpectArrival = (p: TruckingOutboxPayload): p is ExpectArrivalInput => isExpectDeparture(p) && "pieces" in p && typeof p.pieces === "number";

// The external id of a stamp's fact on the job's timeline: the stamp and its void carry the same
// one, so a void takes back exactly the fact its stamp added. It holds the stamp's instant, so a
// stamp set again after a void is a fact of its own - even while that void has failed and waits for
// a manager to send it again, which then takes back only the old one.

/** The fact of a confirmed / picked-up stamp. */
export const stampFactId = (consignmentId: string, p: Pick<StampPayload, "stamp" | "at">): string => `stamp:${consignmentId}:${p.stamp}:${p.at}`;

/**
 * The fact of a POD stamp. By the stamp's instant, not the file: a manager may replace the POD file
 * while the stamp stays, and the void must still find the fact (the file has its own source ref).
 */
export const podFactId = (consignmentId: string, stampedAt: string): string => `pod:${consignmentId}:${stampedAt}`;

/** The row's payload as its kind's type; throws when the stored JSON does not fit the kind. */
export function parseOutboxRow(row: { id: string; kind: TruckingOutboxKind; payload: TruckingOutboxPayload }): TruckingOutboxMessage {
  const p = row.payload;
  const fits = (() => {
    if (typeof p !== "object" || p === null) return null;
    switch (row.kind) {
      case "planned":
      case "plate":
      case "delivered":
        return isShipmentFields(p) ? { kind: row.kind, payload: p } : null;
      case "billing":
      case "handled_by":
        return { kind: row.kind, payload: {} };
      case "costs":
        return isCosts(p) ? { kind: row.kind, payload: p } : null;
      case "real_costs":
        return isRealCosts(p) ? { kind: row.kind, payload: p } : null;
      case "pod":
        return isPodVoid(p) || isPod(p) ? { kind: row.kind, payload: p } : null;
      case "delivery_advice":
        return isDeliveryAdvice(p) ? { kind: row.kind, payload: p } : null;
      case "stamp":
        return isStamp(p) ? { kind: row.kind, payload: p } : null;
      case "expect_arrival":
        return isExpectArrival(p) ? { kind: row.kind, payload: p } : null;
      case "expect_departure":
        return isExpectDeparture(p) ? { kind: row.kind, payload: p } : null;
      case "cancel_expected":
        return isCancelExpected(p) ? { kind: row.kind, payload: p } : null;
      case "claim":
        return isClaimFile(p) ? { kind: row.kind, payload: p } : null;
      case "exception_notice":
        return isExceptionNotice(p) ? { kind: row.kind, payload: p } : null;
    }
  })();
  if (!fits) throw new Error(`trucking outbox row ${row.id}: the payload does not fit kind ${row.kind}`);
  return fits;
}

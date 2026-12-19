// Phase 6 part A: avizace (delivery pre-advice), delivery exceptions and the Warehouse OSD
// exceptions shown with a consignment. Plain interfaces for controllers and the web client.

export type AvizaceChannel = "PHONE" | "EMAIL" | "SMS" | "OTHER";

/** How the consignee was told of the delivery (recorded by staff; e-mail sending is off). */
export interface AvizaceRecord {
  /** ISO, when it was recorded */
  at: string;
  /** Display name of who recorded it */
  by: string;
  channel: AvizaceChannel;
  /** Who was told (name, phone or e-mail) */
  contact: string;
  /** The delivery window agreed with the consignee (ISO), when one was agreed */
  agreedFrom: string | null;
  agreedTo: string | null;
  note: string;
}

/** The avizace text prepared to copy (Czech and English); never the Pick-up PIN. */
export interface AvizaceTemplate {
  cs: string;
  en: string;
  subject: string;
  /** The delivery stop's contact phone as stored ("" when none) */
  to: string;
}

/** NO_SHOW: the haulier did not come for the pick-up (Owl Council 3, M4 · H10) - its cause the haulier, counted on its scorecard */
export type ExceptionKind = "FAILED_DELIVERY" | "DAMAGE" | "SHORTAGE" | "OVERAGE" | "WAITING_TIME" | "REDELIVERY" | "NO_SHOW" | "OTHER";
export type FailedReason = "CLOSED" | "ABSENT" | "REFUSED" | "WRONG_ADDRESS" | "REFUSED_DAMAGED" | "NO_AVIZACE" | "OTHER";
export type ExceptionCause = "CUSTOMER" | "HAULIER" | "US" | "UNKNOWN";
export type ExceptionDecision = "CHARGE_CUSTOMER" | "CLAIM_HAULIER" | "ABSORB" | "PENDING";

export interface DeliveryException {
  id: string;
  consignmentId: string;
  legId: string | null;
  kind: ExceptionKind;
  failedReason: FailedReason | null;
  cause: ExceptionCause;
  decision: ExceptionDecision;
  amount: number | null;
  currency: "CZK" | "EUR";
  description: string;
  pieces: number | null;
  waitingMinutes: number | null;
  /** When raised from / linked to a Warehouse OSD exception */
  warehouseExceptionId: string | null;
  /** A no-show: the trip and the haulier that did not come (kept when the haulier is swapped) */
  tripId: string | null;
  haulierCustomerId: string | null;
  createdAt: string;
  /** Display name */
  createdBy: string;
  decidedAt: string | null;
  /** Display name */
  decidedBy: string | null;
  closedAt: string | null;
  photos: { id: string; fileName: string }[];
  /** What we pay the haulier on top of its price for it (Owl Council 3, R8); null = nothing */
  haulierExtra: { amount: number; currency: "CZK" | "EUR" } | null;
  /**
   * A damage or shortage on the job's claims file (Owl Council 3, S5): the cargo claim it opened there, or the
   * job's open one it was added to (opened false); null until the job has answered, and for other exceptions.
   */
  jobClaim: { id: string; opened: boolean } | null;
  /** Decided by one manager, above the limit a second one confirms (Owl Council 4, K21): nothing is booked until then; null = nothing waits */
  proposal: ExceptionProposalItem | null;
  /** A failed delivery: what happens to the goods next (Owl Council 4, step 8); null = nobody said yet, and for other exceptions */
  nextStep: FailedNextStep | null;
}

/** After a failed delivery: redeliver on a day, take the goods back to the sender, or store them at our warehouse. */
export type FailedNextStepKind = "REDELIVER" | "RETURN" | "STORE";

export interface FailedNextStep {
  step: FailedNextStepKind;
  /** YYYY-MM-DD, the day of the redelivery; null for the others */
  day: string | null;
  note: string;
  /** ISO */
  at: string;
  /** Display name */
  by: string;
}

export interface ExceptionProposalItem {
  /** ISO: sent back with the confirmation, so what is confirmed is what was read */
  at: string;
  by: string;
  byUserId: string;
  /** What was decided: "absorbed 5000 CZK" */
  text: string;
  reason: string;
}

/** The haulier a "claim from the haulier" on an exception would go against (Test Council S9-01). */
export interface ExceptionClaimTarget {
  haulierName: string;
  /** "Trip LCZ2026000001" or "The partner delivery of TCZ…" */
  ref: string;
  /** The currency of its price, which the claim must be in; null when it has no price */
  currency: "CZK" | "EUR" | null;
}

/** Whom a claim on the exception would be against, or why none can be raised in Trucking. */
export interface ExceptionClaimAgainst {
  target: ExceptionClaimTarget | null;
  /** Why "claim from the haulier" is refused for it; null when it is not */
  refusal: string | null;
}

/** A haulier that was ordered to come for a consignment: whom "Haulier did not come" can name (Test Council S9-04). */
export interface NoShowTrip {
  tripId: string;
  /** "LCZ2026000001" */
  ref: string;
  haulierName: string;
  /** The pick-up day its order said */
  day: string;
  /** True: the trip the consignment is on now. False: a haulier taken off before (swapped or cancelled) */
  live: boolean;
  /** When it was taken off; null for the live one */
  cancelledAt: string | null;
}

/** Whom a no-show on the consignment can name, or why none can be recorded. */
export interface NoShowChoice {
  trips: NoShowTrip[];
  /** Why none can be recorded; null when there is one to name */
  refusal: string | null;
}

/**
 * An exception as the consignment's page shows it, with whom "claim from the haulier" on it would be against - by
 * the rule its decision files the claim by (Test Council S9-01) - so the Decide dialog asks nothing more.
 */
export interface ConsignmentException extends DeliveryException {
  /** While it waits for its decision; null once decided */
  claimAgainst: ExceptionClaimAgainst | null;
}

/** An exception in the cross-consignment list. */
export interface DeliveryExceptionListItem extends DeliveryException {
  consignmentRef: string;
  customerName: string;
  jobNumber: string;
}

/** A Warehouse OSD exception (Damaged / Short / Over) of the consignment's job, read-only. */
export interface WarehouseExceptionItem {
  id: string;
  shipmentId: string;
  /** "Damaged" | "Short" | "Over" */
  kind: string;
  pieces: number;
  note: string;
  /** "open" | "resolved" */
  status: string;
  createdAt: string;
}

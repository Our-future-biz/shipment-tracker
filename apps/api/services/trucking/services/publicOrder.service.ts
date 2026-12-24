import log from "encore.dev/log";
import { APIError } from "encore.dev/api";
import { contactsShown, withoutContact } from "../lib/retention";
import { inTx, type Tx } from "../db/db";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { truckingDocumentRepository } from "../repositories/truckingDocument.repository";
import { appendEvent } from "../repositories/event.repository";
import type { TruckingConsignmentRecord, TruckingHaulierLinkRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { FileDownload, PublicTransportOrder, Stop } from "../interfaces/interfaces";
import {
  cleanConfirmDetails,
  cleanHaulierPodWord,
  consignmentStatus,
  earliestDelivery,
  haulierDeliveryTime,
  ORDER_CHANGED_HAULIER,
  ORDER_ON_HOLD_HAULIER,
  ORDER_SENT_AGAIN,
  POD_DELIVERED_AT_NEEDED,
  tripStatus,
  type ConfirmDetails,
} from "../lib/consignmentRules";
import { confirmStopsOf } from "./haulier.service";
import { settingsService } from "./settings.service";
import { ltlTripStatus } from "../lib/ltlRules";
import { factsOf } from "../lib/consignmentView";
import { hashToken, looksLikeToken, tokenMatches } from "../lib/haulierToken";
import { checkUpload } from "../lib/truckingFiles";
import { deliveryStopOf, loadingText, stopWindowText, unloadByText } from "../lib/truckingDocs";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { truckingOutboxRepository } from "../repositories/truckingOutbox.repository";
import { consignmentService, owed } from "./consignment.service";
import { lockJob } from "./lockOrder";
import { assertNoPod, insertDocument, POD_ON_FILE_HAULIER, withStoredFile } from "./truckingDocument.service";
import { deliverDue } from "./truckingOutbox.service";
import { transportOrderService } from "./transportOrder.service";
import { ourNameFor } from "./ourName";
import { haulierHit } from "./screeningRead";
import { orderRunning } from "../lib/haulierOpenWork";
import { confirmationKept } from "../lib/orderCopies";

// The haulier's page (no login): the transport order without the customer's prices, Confirm /
// Reject once, and the POD upload. The link's token is 32 random bytes; only its SHA-256 is
// stored. Unknown, revoked and expired links - and a cancelled trip - all get the same 404, so
// nothing can be learnt by trying tokens.

export const LINK_INVALID = "This link is no longer valid";
/** A POD before the order is confirmed (link and portal, owner decision 13). */
export const CONFIRM_BEFORE_POD = "Confirm the transport order first: the POD can be uploaded once the order is confirmed.";
const MAX_NAME = 100;
const MAX_REASON = 500;

interface Opened {
  link: TruckingHaulierLinkRecord;
  trip: TruckingTripRecord;
  c: TruckingConsignmentRecord;
}

const publicStop = ({ id: _id, siteId: _siteId, ...s }: Stop): PublicTransportOrder["pickup"] => s;

/** `conditions`: our carrier conditions to accept at Confirm (D27), null while none are set. */
export function publicOrder(o: Opened, podUploaded: boolean, conditions: { version: number; text: string } | null = null, now: Date = new Date()): PublicTransportOrder {
  const { trip, c, link } = o;
  // The stop contacts only until 14 days after the delivery (Owl Council 3, C9).
  const shown = contactsShown(c, now);
  const status: PublicTransportOrder["status"] = c.deliveredAt ? "DELIVERED" : trip.confirmedAt ? "CONFIRMED" : trip.rejectedAt ? "REJECTED" : "AWAITING_CONFIRMATION";
  return {
    orderNumber: trip.ref,
    haulierName: trip.haulierName,
    ourCompany: trip.ourCompanyName,
    plannedPickupDate: trip.plannedPickupDate,
    pickup: publicStop(shown ? c.pickup : withoutContact(c.pickup)),
    delivery: publicStop(shown ? c.delivery : withoutContact(c.delivery)),
    contactsHidden: !shown,
    // Worded here, in Prague time: a haulier's phone may be set to another time zone. When to load
    // and unload by, as the transport order prints it (Owl Council 3, R5 · S2).
    windowText: {
      pickup: stopWindowText(c.pickup, loadingText(trip.plannedPickupDate, c.pickupTime, "both"), "both"),
      delivery: stopWindowText(deliveryStopOf(c.delivery, c), unloadByText(c, "both"), "both"),
    },
    // Without what the goods are worth: the link is often passed on to the driver by SMS, and the
    // page never showed it, but the browser received it (Test Council S10-07). The portal sends none either.
    load: { ...c.load, goodsValue: null, goodsValueCurrency: "CZK", goodsValueNotGiven: undefined },
    agreedPrice: trip.buy ? { total: trip.buy.total, currency: trip.buy.currency } : null,
    status,
    podUploaded,
    linkExpiresAt: link.expiresAt.toISOString(),
    orderChanged: !!trip.orderChangedAt && !trip.confirmedAt,
    sentAt: trip.orderSentAt ? trip.orderSentAt.toISOString() : null,
    conditions,
    vehicle: { tractorPlate: trip.tractorPlate, trailerPlate: trip.trailerPlate, driverName: trip.driverName, driverPhone: trip.driverPhone },
  };
}

/**
 * The haulier's answer to a transport order, once (a second answer is refused): the trip
 * confirmed (with an FTL trip's consignment) or rejected with the reason, and the event. `via`
 * says where it came from: the order's link or the haulier portal (both stored as LINK).
 */
export async function recordAnswer(
  tx: Tx,
  trip: TruckingTripRecord,
  early: TruckingConsignmentRecord | null,
  action: "CONFIRM" | "REJECT",
  who: string,
  reason: string,
  via: "LINK" | "PORTAL",
  details: ConfirmDetails | null = null,
): Promise<void> {
  const companyId = trip.companyId;
  // Read before any lock: the service identity may ask the auth service (no call to another service under a lock).
  const service = action === "CONFIRM" && trip.kind === "FTL" && early ? await serviceActor(companyId) : null;
  // The job's consignments before the trip - the one lock order of Trucking (services/lockOrder.ts; Test Council
  // S13-01, S8-13), as every stamp, "Record confirmation…" and Cancel / Swap haulier take them: the haulier's
  // answer and one of those at the same moment take turns, and the second is refused plainly ("already answered",
  // "already confirmed", "changed by someone else") instead of a database deadlock. The consignment is then read as
  // the lock left it, so a pick-up stamped a moment before is not written over as Confirmed.
  const held = early ? await lockJob(tx, companyId, early.shipmentId) : [];
  const c = early ? (held.find((x) => x.id === early.id) ?? early) : null;
  // The trip as its lock returns it too: an LTL run (answered in the portal) has no consignment to lock first, and one
  // that left while this waited is IN_TRANSIT - worked out from the copy read before, it went back to CONFIRMED and took legs again.
  const locked = (await tripRepository.lock(tx, companyId, trip.id)) ?? trip;
  const now = new Date();
  const confirmedStatus = locked.kind === "FTL" ? tripStatus({ ...locked, confirmedAt: now }, c) : ltlTripStatus({ ...locked, confirmedAt: now });
  // The truck and driver the haulier gives, and its acceptance of our conditions (Owl Council 3, D27).
  // With "not known yet" only what it did give is written: what we have already is not blanked (S10-Q3).
  const kept = <T extends Record<string, string>>(v: T): Partial<T> => (details?.vehicleLater ? (Object.fromEntries(Object.entries(v).filter(([, x]) => x)) as Partial<T>) : v);
  const given = details
    ? {
        ...kept({ tractorPlate: details.tractorPlate, trailerPlate: details.trailerPlate, driverName: details.driverName, driverPhone: details.driverPhone }),
        conditionsAccepted: details.conditionsVersion > 0 ? { version: details.conditionsVersion, at: now.toISOString(), by: who } : null,
      }
    : {};
  const values =
    action === "CONFIRM"
      ? { confirmedAt: now, confirmedVia: "LINK" as const, confirmedBy: who, status: confirmedStatus, ...given }
      : { rejectedAt: now, rejectReason: reason };
  // A Confirm only of the order as it was last sent (Test Council S10-01); a rejection is taken either way.
  const row = await tripRepository.update(tx, companyId, trip.id, values, { live: true, sent: true, unanswered: true, orderUnchanged: action === "CONFIRM" });
  if (!row) {
    if (action === "CONFIRM" && (await tripRepository.find(companyId, trip.id, tx))?.orderChangedAt) throw APIError.failedPrecondition(ORDER_CHANGED_HAULIER);
    throw APIError.failedPrecondition("This transport order was already answered");
  }
  if (action === "CONFIRM" && trip.kind === "FTL" && c && service && !c.confirmedAt) {
    await consignmentRepository.update(
      tx,
      companyId,
      c.id,
      { confirmedAt: now, confirmedBy: who, status: consignmentStatus({ ...factsOf(c, row), confirmedAt: now }) },
      { stampEmpty: "confirmed", tripId: trip.id },
    );
    // The haulier's answer reaches the job as the service identity, like the POD does; with the truck's plate it gave.
    await truckingOutboxRepository.enqueue(tx, companyId, [
      owed(service, c, "stamp", { stamp: "confirmed", at: now.toISOString() }),
      ...(details?.tractorPlate ? [owed(service, c, "plate", { plateNumber: details.tractorPlate })] : []),
    ]);
  }
  await appendEvent(tx, companyId, {
    kind: action === "CONFIRM" ? "transport_order_confirmed" : "transport_order_rejected",
    tripId: trip.id,
    consignmentId: c?.id ?? null,
    customerId: trip.haulierCustomerId,
    byUserId: null,
    byName: who,
    payload: {
      changes: {},
      ...(reason ? { reason } : {}),
      // The plate is the truck's; the driver's name and phone are not written into the history (C9).
      summary:
        action === "CONFIRM"
          ? `Transport order ${trip.ref} confirmed by the haulier${
              details?.vehicleLater ? ", truck or driver not known yet" : details ? `, truck ${details.tractorPlate}${details.trailerPlate ? ` / ${details.trailerPlate}` : ""}, driver given` : ""
            }${
              details && details.conditionsVersion > 0 ? `; our carrier conditions v${details.conditionsVersion} accepted` : ""
            }`
          : `Transport order ${trip.ref} rejected by the haulier: ${reason}`,
      facts: { via, ...(details && details.conditionsVersion > 0 ? { conditionsVersion: details.conditionsVersion } : {}) },
    },
  });
}

/** What a Confirm sends besides the answer (D27). */
export interface ConfirmInput {
  tractorPlate?: unknown;
  trailerPlate?: unknown;
  driverName?: unknown;
  driverPhone?: unknown;
  acceptConditions?: unknown;
  conditionsVersion?: unknown;
  orderSentAt?: unknown;
  vehicleLater?: unknown;
}

/**
 * Why the haulier's Confirm is not taken now, before anything is written (link and portal alike):
 * the order changed and is not sent again yet (Test Council S10-01); the page it comes from was
 * opened before the order was sent again (S8-11); the haulier has a sanctions hit (S10-Q1) or a manager blocked it:
 * an order not confirmed yet is new work (Council Outlay 16, D25 (c)); its insurance or licence ended since the send, or it
 * became an unreliable VAT payer (Owl Council 4, F5): a manager may then record the confirmation, with the reason.
 * A changed order the haulier had confirmed (the confirmation kept on its copy: lib/orderCopies confirmationKept) is work
 * it accepted: its Confirm of the change is taken whatever the block or the papers - only a sanctions hit refuses it.
 */
export async function assertConfirmable(trip: TruckingTripRecord, input: ConfirmInput, as: { userID: string; companyID: string; role: string }): Promise<void> {
  if (trip.orderChangedAt) throw APIError.failedPrecondition(ORDER_CHANGED_HAULIER);
  if (typeof input.orderSentAt === "string" && trip.orderSentAt && Date.parse(input.orderSentAt) !== trip.orderSentAt.getTime()) throw APIError.failedPrecondition(ORDER_SENT_AGAIN);
  const { blocked, papers } = await confirmStopsOf(trip.companyId, trip.haulierCustomerId);
  if (((blocked || papers.length) && !confirmationKept(trip)) || (await haulierHit(trip.haulierCustomerId, as))) throw APIError.failedPrecondition(ORDER_ON_HOLD_HAULIER);
}

/** Our carrier conditions to accept at Confirm (D27); null while none are set. */
export async function conditionsOf(companyId: string): Promise<{ version: number; text: string } | null> {
  const { carrierConditions } = await settingsService.get(companyId);
  return carrierConditions.version > 0 && carrierConditions.text ? { version: carrierConditions.version, text: carrierConditions.text } : null;
}

const name = (v: unknown, what: string, min: number, max: number): string => {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length < min || s.length > max) throw APIError.invalidArgument(`${what} (${min} to ${max} characters)`);
  return s;
};

class PublicOrderService {
  /** The live link of a token, its trip and consignment; the same 404 for anything else. */
  async open(token: string): Promise<Opened> {
    const invalid = () => APIError.notFound(LINK_INVALID);
    if (!looksLikeToken(token)) throw invalid();
    const link = await tripRepository.linkByHash(hashToken(token));
    if (!link || !tokenMatches(link.tokenHash, token) || link.revokedAt || link.expiresAt.getTime() < Date.now()) throw invalid();
    const trip = await tripRepository.find(link.companyId, link.tripId);
    if (!trip || trip.cancelledAt) throw invalid();
    // The link is closed as for anyone: revoked, expired, or the trip or consignment cancelled.
    const c = await consignmentRepository.findByTrip(link.companyId, trip.id);
    if (!c || c.cancelledAt) throw invalid();
    // PUBLIC SURFACE (non-negotiable 4): a block stops new work only (Council Outlay 16, D25 (c)). With a live token a
    // blocked haulier still opens an order that runs - one it confirmed (also before our own change of it), or whose
    // goods it took all the same - and its PDF, confirms a change of one it had confirmed, and uploads its POD; any other
    // Confirm stays refused (assertConfirmable answers "on hold"). An order it never confirmed
    // is new work: the link answers the same 404 for it, so its places, contacts and times are not shown, and it
    // opens again once the block is lifted. No new order or link goes out to a blocked haulier either.
    if (!orderRunning(trip, !!c.pickedUpAt) && (await confirmStopsOf(trip.companyId, trip.haulierCustomerId)).blocked) throw invalid();
    return { link, trip, c };
  }

  async get(token: string): Promise<PublicTransportOrder> {
    return this.shown(await this.open(token));
  }

  private async shown(o: Opened): Promise<PublicTransportOrder> {
    const [pod, conditions] = await Promise.all([truckingDocumentRepository.hasPod(o.c.companyId, o.c.id), conditionsOf(o.trip.companyId)]);
    return publicOrder(o.trip.ourCompanyName ? o : { ...o, trip: { ...o.trip, ourCompanyName: await this.namedNow(o.trip.companyId) } }, pod, conditions);
  }

  /** Our name for an order sent without one (no company details at the send, or not read then), as the portal shows it (OR30-1207); "" rather than no page. */
  private async namedNow(companyId: string): Promise<string> {
    return serviceActor(companyId)
      .then(ourNameFor)
      .catch((err: unknown) => {
        log.warn(err, "trucking: company name not read for a haulier's link");
        return "";
      });
  }

  /**
   * Confirm or reject, once: a second answer is refused. A rejection needs the reason; a Confirm
   * the truck's plate, the driver's name and phone and - once we have our own conditions - their
   * acceptance (Owl Council 3, C5 · H8, D27).
   */
  async respond(token: string, input: ConfirmInput & { action: unknown; name: unknown; reason: unknown }): Promise<PublicTransportOrder> {
    const o = await this.open(token);
    const { trip, c } = o;
    const action = input.action;
    if (action !== "CONFIRM" && action !== "REJECT") throw APIError.invalidArgument("The answer must be CONFIRM or REJECT");
    const who = `${name(input.name, "Give your name", 2, MAX_NAME)} (haulier)`;
    const reason = action === "REJECT" ? name(input.reason, "Give the reason for rejecting", 3, MAX_REASON) : "";
    if (trip.confirmedAt || trip.rejectedAt) throw APIError.failedPrecondition("This transport order was already answered");
    if (action === "CONFIRM") await assertConfirmable(trip, input, await serviceActor(trip.companyId));
    const details = action === "CONFIRM" ? cleanConfirmDetails(input, (await conditionsOf(trip.companyId))?.version ?? 0) : null;
    await inTx((tx) => recordAnswer(tx, trip, c, action, who, reason, "LINK", details));
    // A Confirm owes the job its "Haulier confirmed" and the truck's plate: sent now, as a stamp in the app is.
    await deliverDue(c.id);
    // The answer just given is shown as stored, not opened again: a blocked haulier's Reject of an order it had confirmed
    // makes the order one that no longer runs, so the link closes with it - it read "no longer valid" for a Reject that was kept.
    const [answered, stored] = await Promise.all([tripRepository.find(trip.companyId, trip.id), consignmentRepository.find(c.companyId, c.id)]);
    // Only the block is not asked again: a trip or consignment cancelled meanwhile closes the link as ever.
    if (!answered || answered.cancelledAt || !stored || stored.cancelledAt) throw APIError.notFound(LINK_INVALID);
    return this.shown({ link: o.link, trip: answered, c: stored });
  }

  /** The order's PDF as the haulier may keep it: without the pick-up PIN and the link (Owl Council 3, D27). */
  async pdf(token: string): Promise<FileDownload> {
    const o = await this.open(token);
    return transportOrderService.haulierCopy(o.trip, await serviceActor(o.trip.companyId), "the haulier (link)", "LINK");
  }

  /**
   * The POD through the link: a photo or a PDF of at most 10 MB, once the order is confirmed and
   * only one (a manager replaces it in the app). Runs the stamp rules the portal runs before
   * anything is stored; then stamps the pick-up and the delivery when they are missing (at
   * deliveredAt, default now) and POD received (source HAULIER). The file is removed again when
   * the transaction fails.
   */
  async pod(
    token: string,
    input: { fileName: unknown; fileBase64: unknown; deliveredAt: string | null; receiverName: unknown; condition?: unknown; remarks?: unknown },
  ): Promise<PublicTransportOrder> {
    const o = await this.open(token);
    const { trip } = o;
    if (trip.rejectedAt && !trip.confirmedAt) throw APIError.failedPrecondition("This transport order was rejected");
    if (!trip.confirmedAt) throw APIError.failedPrecondition(CONFIRM_BEFORE_POD);
    // Its word on the POD and, for a delivery not stamped yet, when it was delivered (Owl Council 3, R9 · C2).
    const word = cleanHaulierPodWord(input.condition, input.remarks);
    if (!o.c.deliveredAt && !input.deliveredAt) throw APIError.invalidArgument(POD_DELIVERED_AT_NEEDED);
    const companyId = trip.companyId;
    // A haulier with a sanctions hit hands its POD to the desk; a manager puts it in (Test Council S10-Q1).
    if (await haulierHit(trip.haulierCustomerId, await serviceActor(companyId))) throw APIError.failedPrecondition(ORDER_ON_HOLD_HAULIER);
    if (await truckingDocumentRepository.hasPod(companyId, o.c.id)) throw APIError.failedPrecondition(POD_ON_FILE_HAULIER);
    if (!o.c.deliveredAt) {
      const refusal = await consignmentService.stampRefusalOf(o.c, trip, o.c.pickedUpAt ? "delivered" : "pickedUp", false);
      if (refusal) throw APIError.failedPrecondition(refusal);
    }
    const file = checkUpload(input.fileName, input.fileBase64, true);
    const receiver = typeof input.receiverName === "string" ? input.receiverName.trim().slice(0, MAX_NAME) : "";
    const now = new Date();
    // Only a delivery not stamped yet takes the haulier's time; one our dispatcher stamped keeps its stamp, and the time
    // is not even read (Test Council S6-03: a POD sent more than 7 days after the delivery was refused for it).
    const deliveredAt = o.c.deliveredAt ? now : haulierDeliveryTime(input.deliveredAt, now, earliestDelivery(o.c.pickedUpAt, trip.plannedPickupDate, trip.orderSentAt, o.c.createdAt));
    const by = `${trip.haulierName} (haulier)`;
    // What the haulier causes is sent to the job as the service identity ("Trucking (system)");
    // the haulier is named in the events.
    const actor = await serviceActor(companyId);
    // The POD freezes the consignment's department: take the job's as it is now first (C7), as a
    // POD stamped in the app does.
    if (!o.c.podReceivedAt) await consignmentService.refreshDepartments(actor, [o.c], { warn: false });
    await withStoredFile(companyId, o.c.id, file, (key) =>
      inTx(async (tx) => {
        await assertNoPod(tx, companyId, o.c.id, POD_ON_FILE_HAULIER);
        // The job before the first write: the document's row locks the consignment, and the POD
        // then settles the job's Billing over all its consignments (consignmentService.lockJob).
        // After the POD's own lock, which an upload takes before its document too.
        await consignmentService.lockJob(tx, companyId, o.c.shipmentId);
        await insertDocument(tx, companyId, o.c.id, file, key, { kind: "POD", source: "HAULIER", userId: null, name: receiver ? `${by}, received by ${receiver}` : by }, word);
        // The stamps the POD proves, in order; each one guarded, each on the row the previous one left.
        let c = (await consignmentRepository.find(companyId, o.c.id, tx))!;
        // The POD was stamped by a manager without a file, and the haulier's file comes now: the check made without it is
        // taken back - our team looks at the file, and at the haulier's word on it (Review 4, M1).
        if (c.podReceivedAt) await consignmentService.podFileArrived(tx, actor, c.id, by, { fileName: file.fileName, contentType: file.contentType, sha256: file.sha256, storageKey: key });
        // Nobody stamped the pick-up: the POD proves it, at the delivery's time - marked so, and left out of "Picked up on time" (Test Council S9-03).
        if (!c.pickedUpAt) c = await consignmentService.stampInTx(tx, actor, c, trip, "pickedUp", deliveredAt, by, "HAULIER", undefined, "POD");
        // A pick-up stamped by someone else in this very moment: the delivery is never before it.
        if (!c.deliveredAt) c = await consignmentService.stampInTx(tx, actor, c, trip, "delivered", deliveredAt < c.pickedUpAt! ? c.pickedUpAt! : deliveredAt, by, "HAULIER");
        if (!c.podReceivedAt) await consignmentService.stampInTx(tx, actor, c, trip, "podReceived", now, by, "HAULIER");
      }),
    );
    await deliverDue(o.c.id);
    return this.get(token);
  }
}

export const publicOrderService = new PublicOrderService();

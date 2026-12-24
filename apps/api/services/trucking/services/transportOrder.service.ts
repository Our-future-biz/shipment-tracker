import log from "encore.dev/log";
import { consignmentWithoutContacts, contactsShown } from "../lib/retention";
import { createHash, randomUUID } from "node:crypto";
import { APIError, ErrCode } from "encore.dev/api";
import { customers, invoicing, sales } from "~encore/clients";
import { inTx } from "../db/db";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { legRepository } from "../repositories/leg.repository";
import { appendEvent, listEvents } from "../repositories/event.repository";
import { truckingOutboxRepository } from "../repositories/truckingOutbox.repository";
import type { StoredOrderCopy, TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { DocLanguageCode, FileDownload, HaulierIssue, LegKind, TripDetail, TruckingSettings } from "../interfaces/interfaces";
import type { DocParty } from "../lib/documentTypes";
import type { Actor } from "../../../lib/rbac";
import { emailConfigured, sendMail, type MailResult } from "../../../lib/email";
import { appUrl } from "../../../lib/appUrl";
import {
  cleanPin,
  cleanReason,
  cleanRecipients,
  consignmentStatus,
  fillOrderText,
  ORDER_CHANGED_SEND_FIRST,
  measuredLoadDay,
  resendRefusal,
  goodsValueMissing,
  NO_GOODS_VALUE,
  transportOrderRefusal,
  tripStatus,
} from "../lib/consignmentRules";
import { factsOf, moneyOf } from "../lib/consignmentView";
import { cmrDoc, EMPTY_PARTY, platesText, printedUnloadBy, transportOrderDoc, type OrderTerms } from "../lib/truckingDocs";
import { asQuoteCompanyDetails, haulierParty, ourCompanyParty, type IssuerProfile, type QuoteCompanyDetails } from "../lib/truckingParties";
import { haulierLinkUrl, linkExpiry, newToken } from "../lib/haulierToken";
import { orderRunning } from "../lib/haulierOpenWork";
import { conditionsNow, confirmationKept, copyStillHolds, heldConditions, orderSays, type HeldConditions, type OrderCargo, type OrderSays } from "../lib/orderCopies";
import { formatDay } from "../lib/format";
import { buildTransportOrderPdf } from "../lib/transportOrderPdf";
import { buildCmrPdf } from "../lib/cmrPdf";
import { buildLtlTransportOrderPdf } from "../lib/ltlTransportOrderPdf";
import { ltlTransportOrderDoc, type DocLeg } from "../lib/ltlDocs";
import { ltlTripStatus } from "../lib/ltlRules";
import { inStopOrder } from "../lib/ltlView";
import { userName } from "../lib/users";
import { userRefs } from "../../../lib/userNames";
import { truckingBellRepository } from "../repositories/truckingBell.repository";
import { truckingDocumentRepository } from "../repositories/truckingDocument.repository";
import { vettedProfile } from "../lib/haulierRules";
import { safetyAdviserNamed } from "../lib/settingsRules";
import { coverRefusal } from "../lib/cover";
import { SCREENING_UNREAD, screeningStop } from "../lib/haulierScreening";
import { haulierHit, hitWords, screeningsOf } from "./screeningRead";
import { tripCoverOf } from "./cover.service";
import { hasPortalUsers } from "./portalUsers";
import { isManager } from "../lib/roles";
import { confirmStopsOf, haulierService } from "./haulier.service";
import { CONSIGNMENT_CONFLICT, consignmentService, owed } from "./consignment.service";
import { changedSinceRead, lockJob, lockTripCargo } from "./lockOrder";
import { tripService } from "./trip.service";
import { deliverDue } from "./truckingOutbox.service";
import { settingsService } from "./settings.service";
import { ltlTrips } from "./ltlTrips";
import { depotSitesOf } from "./depotSites";

// The transport order (print, send - recorded only while e-mail is off - and a confirmation the
// user records) and the CMR. The Pick-up PIN is typed by the user for each print or send: it goes
// into the PDF and nowhere else - no column, no event, no log; the event says only whether one
// was printed.

const LANGUAGES: readonly DocLanguageCode[] = ["cs", "en", "both"];
const TRIP_CARGO_CHANGED = "A consignment on the trip was changed by someone else. Reload and try again.";

export interface TransportOrderPrintInput {
  pickupPin: string | null;
  language: DocLanguageCode;
}

export interface TransportOrderSendInput extends TransportOrderPrintInput {
  to: string[];
  note: string;
  /**
   * The link sent before went to the wrong person: stop every earlier link of the trip, so only the new one
   * works (Test Council S9-Q4). Off by default - the driver usually holds the earlier link and keeps it (T9).
   */
  stopEarlierLinks?: boolean;
}

/** What Record as sent answers; haulierLink: the new link, given this once (null: an LTL trip has none). */
export interface TransportOrderSent {
  trip: TripDetail;
  recordedOnly: boolean;
  file: FileDownload;
  haulierLink: string | null;
}

const pdfFile = (fileName: string, bytes: Uint8Array): FileDownload => ({
  fileName,
  fileBase64: Buffer.from(bytes).toString("base64"),
  contentType: "application/pdf",
});

const language = (v: unknown): DocLanguageCode => {
  if (!LANGUAGES.includes(v as DocLanguageCode)) throw APIError.invalidArgument("The language must be cs, en or both");
  return v as DocLanguageCode;
};

/** Who an internal call is made as when the request has no app user (the haulier portal). */
export type CallAs = Pick<Actor, "userID" | "companyID" | "role">;

const callOpts = (as?: CallAs) => (as ? { authData: as } : undefined);

/** Our company as printed (issuer details, the quotation details filling gaps); empty when neither can be read. */
export async function ourCompany(as?: CallAs): Promise<DocParty> {
  const [profile, quote] = await Promise.all([
    invoicing
      .invoiceProfileGet(callOpts(as))
      .then((r): IssuerProfile => r.profile)
      .catch((err: unknown) => {
        log.warn(err, "trucking: invoicing company details not read");
        return null;
      }),
    sales
      .prefGet({ prefKey: "company_details" }, callOpts(as))
      .then((r): QuoteCompanyDetails => asQuoteCompanyDetails(r.value))
      .catch((err: unknown) => {
        log.warn(err, "trucking: quotation company details not read");
        return null;
      }),
  ]);
  return profile || quote ? ourCompanyParty(profile, quote) : EMPTY_PARTY;
}

/**
 * What the order's terms say: our conditions' version once set, and the portal for a haulier that works there (D27).
 * `held`: the conditions an order made again for its haulier carries; left out, today's.
 */
async function orderTermsOf(trip: Pick<TruckingTripRecord, "companyId" | "haulierCustomerId">, { carrierConditions: ours }: TruckingSettings, held?: HeldConditions): Promise<OrderTerms> {
  const portal = await hasPortalUsers(trip.companyId, trip.haulierCustomerId);
  const now = conditionsNow(ours);
  if (held?.version === 0) return { portal };
  if (held && held.version !== now) return { earlierConditions: held, portal };
  // The version and its text from one read, so the pages printed are the version the first term names (Test Council S10-03).
  return { conditionsVersion: now, conditionsText: ours.text ?? "", portal };
}

/**
 * Keeps a copy of a transport order as sent (Owl Council 3, T8): the PDF without the pick-up PIN
 * and the haulier's link, in the trucking-documents bucket, with its SHA-256 fingerprint.
 */
/**
 * `said`: what this order tells the haulier - load on, unload by - and the bytes it was sent as. They are kept
 * with the copy: the haulier's scorecard measures it by what its own order said (Test Council S9-02), and the
 * fingerprint of the PDF it received is the one that can be compared with the file it holds (S9-12).
 * While the documents store is down the order still goes out: the copy is marked "not kept" (S9-13) - a truck
 * not ordered costs more than a copy not filed.
 */
async function storeOrderCopy(
  trip: Pick<TruckingTripRecord, "id" | "ref" | "orderCopies">,
  bytes: Uint8Array,
  by: string,
  at: Date,
  said: { sentBytes: Uint8Array; ourCompany: DocParty; says: OrderSays; paymentDays: number; pinNoted: boolean; loadOn: string; measuredLoadOn: string; unloadBy?: string | null; unloadByTime?: string | null },
): Promise<StoredOrderCopy> {
  const { truckingDocumentBucket } = await import("../storage/documentBucket");
  const id = randomUUID();
  const body = Buffer.from(bytes);
  const storageKey = `transport-orders/${trip.id}/${id}.pdf`;
  let kept = true;
  try {
    await truckingDocumentBucket.upload(storageKey, body, { contentType: "application/pdf" });
  } catch (err) {
    kept = false;
    log.warn(err, "trucking: the copy of a transport order could not be kept (the order is sent without it)", { tripId: trip.id });
  }
  const n = (trip.orderCopies ?? []).length + 1;
  const sha = (b: Uint8Array) => createHash("sha256").update(Buffer.from(b)).digest("hex");
  return {
    id,
    at: at.toISOString(),
    by,
    fileName: `${trip.ref}-sent-${n}.pdf`,
    storageKey,
    sha256: sha(body),
    sizeBytes: body.length,
    sentSha256: sha(said.sentBytes),
    ...(kept ? {} : { kept: false }),
    ourCompany: said.ourCompany,
    ...said.says,
    paymentDays: said.paymentDays,
    pinNoted: said.pinNoted,
    loadOn: said.loadOn,
    measuredLoadOn: said.measuredLoadOn,
    ...(said.unloadBy !== undefined ? { unloadBy: said.unloadBy, unloadByTime: said.unloadByTime ?? null } : {}),
  };
}

/** The PDF of the last order sent, as it was filed; null when that order has none (sent before the copies, or not kept) or the documents store does not answer (logged). */
async function lastOrderSent(trip: Pick<TruckingTripRecord, "id" | "orderCopies">): Promise<Uint8Array | null> {
  const copy = (trip.orderCopies ?? []).at(-1);
  if (!copy || copy.kept === false) return null;
  const { truckingDocumentBucket } = await import("../storage/documentBucket");
  try {
    return await truckingDocumentBucket.download(copy.storageKey);
  } catch (err) {
    log.warn(err, "trucking: the stored copy of a transport order could not be read (the haulier's copy is made again)", { tripId: trip.id });
    return null;
  }
}

/** The copies kept so far, the last one marked with the haulier's rejection when it rejected that order (Test Council S9-09: a re-send must not wipe it from the scorecard). */
function copiesWithAnswer(trip: Pick<TruckingTripRecord, "orderCopies" | "rejectedAt" | "rejectReason" | "confirmedAt">): StoredOrderCopy[] {
  const copies = [...(trip.orderCopies ?? [])];
  const last = copies.at(-1);
  if (last && trip.rejectedAt && !trip.confirmedAt && !last.rejectedAt) copies[copies.length - 1] = { ...last, rejectedAt: trip.rejectedAt.toISOString(), rejectReason: trip.rejectReason ?? "" };
  return copies;
}

/** Runs the send; a send that does not go through takes its stored copy back. */
async function withCopy<T>(copy: StoredOrderCopy, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (copy.kept === false) throw err;
    const { truckingDocumentBucket } = await import("../storage/documentBucket");
    await truckingDocumentBucket.remove(copy.storageKey).catch((e: unknown) => log.warn(e, "trucking: an order copy of a send that failed was not removed", { storageKey: copy.storageKey }));
    throw err;
  }
}

/**
 * Our company as the order prints it, with whoever sends it as its contact - name, mobile and
 * e-mail (Owl Council 3, M7: the order named no dispatcher). Our company's own contact stays when
 * the user cannot be read.
 */
export async function withDispatcher(our: DocParty, companyId: string, userId: string | null | undefined, as?: CallAs): Promise<DocParty> {
  if (!userId) return our;
  const [refs, mobiles] = await Promise.all([
    userRefs([userId], as),
    truckingBellRepository.mobiles(companyId, [userId]).catch((err: unknown) => {
      log.warn(err, "trucking: dispatcher mobile not read");
      return new Map<string, string>();
    }),
  ]);
  const ref = refs.get(userId);
  if (!ref) return our;
  return { ...our, contact: [ref.name, mobiles.get(userId) ?? "", ref.email].filter(Boolean).join(" · ") };
}

const HAULIER_UNREAD = "The haulier's address or contact could not be read from the Customer Database - try again in a moment";

/**
 * The haulier as printed, with its payment days; the address and contact from the Customer
 * Database. `strict` (an order about to go out): a Customer Database that can't be read stops the
 * send (unavailable) instead of sending an order with a blank address and no e-mail; otherwise
 * the failure is logged and the document prints what is known.
 */
export async function haulierOf(companyId: string, haulierId: string, as?: CallAs, opts: { strict?: boolean } = {}) {
  // A haulier that is not there keeps its own message; a Customer Database that does not answer says so when strict.
  const detail = await haulierService.get(companyId, haulierId, as).catch((err: unknown) => {
    if (!opts.strict || (err instanceof APIError && err.code === ErrCode.NotFound)) throw err;
    log.warn(err, "trucking: haulier not read", { haulierId });
    throw APIError.unavailable(HAULIER_UNREAD);
  });
  // What the Customer Database answers; null when it can't be read (logged), or unavailable when strict.
  const read = async <T>(what: string, load: () => Promise<T>): Promise<T | null> => {
    try {
      return await load();
    } catch (err) {
      log.warn(err, `trucking: haulier ${what} not read`, { haulierId });
      if (opts.strict) throw APIError.unavailable(HAULIER_UNREAD);
      return null;
    }
  };
  const [customer, contactList] = await Promise.all([
    read("address", async () => (await customers.customerGet({ id: haulierId }, callOpts(as))).customer),
    read("contacts", async () => (await customers.contactList({ customerId: haulierId }, callOpts(as))).data),
  ]);
  const contacts = contactList ?? [];
  const contact = contacts.find((x) => x.isMain) ?? contacts[0] ?? null;
  return {
    detail,
    party: haulierParty(detail, customer, contact),
    paymentDays: detail.profile.paymentDays,
    email: contact?.email ?? "",
  };
}

/**
 * What stops the haulier's transport order from going out or being printed: every block issue, but a manager's block
 * not on an order that runs (confirmed, or goods taken all the same; lib/haulierOpenWork orderRunning). A block stops
 * new work only (Council Outlay 16, D25 (c)): an order changed after the pick-up (a return to the sender) still reaches
 * the truck that holds the goods. A first send, or one never confirmed, is refused for it.
 */
const blockIssuesFor = (issues: readonly HaulierIssue[], running: boolean): string[] =>
  issues.filter((i) => i.severity === "block" && !(running && i.code === "blocked")).map((i) => i.message);

/** How often a haulier's download of the same order on the same place is written to the history. */
const DOWNLOAD_LOGGED_EVERY_MS = 60 * 60_000;

class TransportOrderService {
  // The trip, its consignment and whether a transport order may go out now (else failed_precondition).
  private async ready(actor: Actor, tripId: string) {
    const companyId = actor.companyID;
    const trip = await tripService.load(companyId, tripId);
    const c = await consignmentRepository.findByTrip(companyId, trip.id);
    if (!c) throw APIError.failedPrecondition("The trip has no consignment");
    const [settings, haulier, real, more] = await Promise.all([
      settingsService.get(companyId),
      haulierOf(companyId, trip.haulierCustomerId, undefined, { strict: true }),
      consignmentRepository.legRealCosts(companyId, [c.id]),
      consignmentService.bookingMoney(companyId, [c], [], new Map()),
    ]);
    // The margin as the booking's page shows it: a cancelled truck's charge and the claims accepted counted.
    const money = moneyOf(c, trip, settings.marginFloor, [], real, more);
    // Dangerous goods: a hard block at send, with the ADR document and a named safety adviser (Owl Council 3, C3, D28).
    const adr = c.load.adr
      ? {
          ltl: false,
          haulierAdrCapable: vettedProfile(haulier.detail.profile).adrCapable,
          documentOnFile: (await truckingDocumentRepository.withAdrDocument(companyId, [c.id])).has(c.id),
          safetyAdviserNamed: safetyAdviserNamed(settings.adrSafetyAdviser),
        }
      : null;
    const refusal = transportOrderRefusal({
      consignmentCancelled: !!c.cancelledAt,
      tripCancelled: !!trip.cancelledAt,
      belowFloor: money.belowFloor,
      marginApproved: money.marginApproved,
      marginRefusal: money.marginRefused ? c.marginRefusal : null,
      haulierName: trip.haulierName,
      haulierBlockIssues: blockIssuesFor(haulier.detail.issues, orderRunning(trip, !!c.pickedUpAt)),
      adr,
    });
    if (refusal) throw APIError.failedPrecondition(refusal);
    // Without the goods value, or the tick that the customer gave none, the cover is not checked: no order (Owl Council 4, K1).
    if (goodsValueMissing(c.load)) throw APIError.failedPrecondition(NO_GOODS_VALUE);
    // Goods worth more than the haulier's approved cargo cover are held until a manager releases them (D25).
    const cover = coverRefusal(await tripCoverOf(companyId, trip, [c]), trip.haulierName);
    if (cover) throw APIError.failedPrecondition(cover);
    // No order goes to a haulier whose sanctions screening cannot be read now (a match blocks it above) (C7).
    if (haulier.detail.issues.some((i) => i.code === "screening_unread")) throw APIError.failedPrecondition(`${trip.haulierName}: ${SCREENING_UNREAD}`);
    // Nor for a customer its screening found since the booking: carrying for a sanctioned party is the
    // breach itself, not only billing it (Test Council S10-Q1; the booking refuses one found before).
    const customer = screeningStop((await screeningsOf([c.customerId])).get(c.customerId), c.customerName || "The customer");
    if (customer) throw APIError.failedPrecondition(customer);
    return { trip, c, settings, haulier };
  }

  private async build(
    trip: TruckingTripRecord,
    c: TruckingConsignmentRecord,
    lang: DocLanguageCode,
    pin: string | null,
    podLink: string | null,
    haulier: { party: DocParty; paymentDays: number },
    settings: TruckingSettings,
    our: DocParty,
    pinAsGiven = false,
    held?: HeldConditions,
  ): Promise<Uint8Array> {
    const vehicle = settings.vehicleTypes.find((v) => v.code === trip.vehicleTypeCode) ?? null;
    const doc = transportOrderDoc({
      language: lang,
      issuedAt: new Date(),
      ourCompany: our,
      haulier: haulier.party,
      paymentDays: haulier.paymentDays,
      trip,
      vehicle: vehicle ? { label: vehicle.label, tailLift: vehicle.tailLift } : null,
      consignment: c,
      pickupPin: pin,
      pinAsGiven,
      podLink,
      terms: await orderTermsOf(trip, settings, held),
    });
    return buildTransportOrderPdf(doc);
  }

  /** Any user. The transport order as a PDF, the PIN printed when typed; the print is logged (PIN printed yes / no). */
  async pdf(actor: Actor, tripId: string, input: TransportOrderPrintInput): Promise<FileDownload> {
    const lang = language(input.language);
    const pin = cleanPin(input.pickupPin);
    if ((await tripService.load(actor.companyID, tripId)).kind !== "FTL") return this.pdfLtl(actor, tripId, lang, pin);
    const { trip, c, settings, haulier } = await this.ready(actor, tripId);
    const bytes = await this.build(trip, c, lang, pin, null, haulier, settings, await withDispatcher(await ourCompany(), actor.companyID, actor.userID));
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      if (pin) await tripRepository.update(tx, actor.companyID, trip.id, { pinPrinted: true }, { live: true });
      await appendEvent(tx, actor.companyID, {
        kind: "transport_order_printed",
        tripId: trip.id,
        consignmentId: c.id,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, summary: `Transport order ${trip.ref} printed${pin ? " (PIN printed)" : ""}`, facts: { pinPrinted: !!pin, language: lang } },
      });
    });
    return pdfFile(`${trip.ref}.pdf`, bytes);
  }

  /**
   * Any user. Sends the transport order - while e-mail is off it is recorded as sent ("recorded
   * only") and the PDF comes back for the user to send. A new haulier link (valid 30 days after the
   * planned pick-up) is printed on the order; the links sent before stay live, so the driver's keeps working (Owl Council 3, T9). Trip and consignment become
   * ORDERED. The link's hash is stored in the trip's locked, version-checked transaction BEFORE the
   * order is mailed or returned: a send that loses a race (or any conflict) mails and returns
   * nothing, so the haulier never holds a link that was not stored. The link also comes back once
   * in the answer (T8/E1, owner's answer Q25), to copy into an SMS or a mail without opening the
   * PDF; it is never logged, and as only its hash is kept it cannot be shown again.
   */
  async send(actor: Actor, tripId: string, input: TransportOrderSendInput): Promise<TransportOrderSent> {
    const lang = language(input.language);
    const pin = cleanPin(input.pickupPin);
    const to = cleanRecipients(input.to);
    const note = typeof input.note === "string" ? input.note.trim().slice(0, 2000) : "";
    const companyId = actor.companyID;
    if ((await tripService.load(companyId, tripId)).kind !== "FTL") return this.sendLtl(actor, tripId, lang, pin, to, note);
    const { trip, c, settings, haulier } = await this.ready(actor, tripId);
    const late = resendRefusal(trip, c);
    if (late) throw APIError.failedPrecondition(late);
    const our = await withDispatcher(await ourCompany(), companyId, actor.userID);
    // A haulier with portal users answers there: its order carries no link (Owl Council 3, D27).
    const portal = await hasPortalUsers(companyId, trip.haulierCustomerId);
    const { token, hash } = newToken();
    const expiresAt = linkExpiry(trip.plannedPickupDate);
    const link = portal ? null : haulierLinkUrl(appUrl(), token);
    const bytes = await this.build(trip, c, lang, pin, link, haulier, settings, our);
    const file = pdfFile(`${trip.ref}.pdf`, bytes);
    // While e-mail is off every send is "recorded only"; a mail that fails later is recorded then.
    const mailing = emailConfigured() && to.length > 0;
    const by = await userName(actor.userID);
    const now = new Date();
    // A copy of the order as sent, without the PIN (it says the dispatcher gives it) and the link, kept with its fingerprint (T8).
    const copy = await storeOrderCopy(trip, await this.build(trip, c, lang, null, null, haulier, settings, our, !!pin), by, now, {
      sentBytes: bytes,
      ourCompany: our,
      says: orderSays(trip, [{ consignment: c }], conditionsNow(settings.carrierConditions)),
      paymentDays: haulier.paymentDays,
      pinNoted: !!pin,
      loadOn: trip.plannedPickupDate,
      measuredLoadOn: measuredLoadDay((trip.orderCopies ?? []).at(-1), trip.plannedPickupDate, c.promiseChanges),
      // What the order printed at the delivery stop: its window's end when it prints one, else the promise (Review 4, B-1).
      ...printedUnloadBy(c.delivery, c),
    });
    const stopEarlier = input.stopEarlierLinks === true;
    const sentRow = await withCopy(copy, () => inTx(async (tx) => {
      // The job's consignments before the trip (the one lock order, services/lockOrder.ts): the first send moves the consignment to Ordered.
      // The order went through its checks and was printed from the consignment as read before this lock: one changed
      // since (its load, a place, the goods value - an edit writes the consignment, not the trip) would go out as it
      // read before, its ADR, cover and screening checks run on the old one. Turned back to reload instead.
      const held = (await lockJob(tx, companyId, c.shipmentId)).find((x) => x.id === c.id);
      if (!held || changedSinceRead([c], [held])) throw APIError.aborted(CONSIGNMENT_CONFLICT);
      const locked = await tripRepository.lock(tx, companyId, trip.id);
      if (!locked || locked.cancelledAt || locked.version !== trip.version) throw APIError.aborted("The trip was changed by someone else. Reload and try again.");
      // The earlier link went to the wrong person: it stops here, before the new one is made (Test Council S9-Q4).
      if (stopEarlier) await tripRepository.revokeLinks(tx, companyId, trip.id);
      if (link) await tripRepository.renewLink(tx, companyId, trip.id, hash, expiresAt);
      const sent = { ...locked, orderSentAt: now, rejectedAt: null };
      const row = await tripRepository.update(
        tx,
        companyId,
        trip.id,
        {
          orderSentAt: now,
          orderSentBy: by,
          orderSentByUserId: actor.userID || null,
          orderSentByRole: actor.role,
          orderRecordedOnly: !mailing,
          orderTo: to,
          ...(pin ? { pinPrinted: true } : {}),
          ourCompanyName: our.name,
          rejectedAt: null,
          rejectReason: null,
          // Sent again after a change: the haulier confirms the order as it now reads (R5 · S2).
          orderChangedAt: null,
          orderChanges: [],
          orderCopies: [...copiesWithAnswer(locked), copy],
          status: tripStatus(sent, held),
        },
        { live: true, version: trip.version },
      );
      if (!row) throw APIError.aborted("The trip was changed by someone else. Reload and try again.");
      const status = consignmentStatus({ ...factsOf(held, row) });
      if (status !== held.status) await consignmentRepository.update(tx, companyId, c.id, { status }, { tripId: trip.id, live: true });
      await appendEvent(tx, companyId, {
        kind: "transport_order_sent",
        tripId: trip.id,
        consignmentId: c.id,
        customerId: trip.haulierCustomerId,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: {},
          summary: `Transport order ${trip.ref} ${mailing ? "sent" : "marked as sent (recorded only)"}${to.length ? ` to ${to.join(", ")}` : ""}${pin ? " (PIN printed)" : ""}${
            stopEarlier ? "; the links sent before were stopped" : ""
          }${copy.kept === false ? "; its copy could not be kept (the documents store did not answer)" : ""}`,
          facts: { recordedOnly: !mailing, to, pinPrinted: !!pin, language: lang, note, ...(link ? { linkExpiresAt: expiresAt.toISOString() } : { portal: true }), ...(stopEarlier ? { earlierLinksStopped: true } : {}) },
        },
      });
      return row;
    }));

    const texts = { orderRef: trip.ref, haulier: trip.haulierName, date: formatDay(trip.plannedPickupDate) };
    const mail = mailing
      ? await sendMail({
          to,
          cc: [],
          subject: fillOrderText(settings.transportOrder.emailSubject, texts),
          text: [
            fillOrderText(settings.transportOrder.emailBody, texts),
            note,
            link ? `Confirm the order and upload the POD: ${link}` : `Confirm the order and upload the POD in the haulier portal: ${appUrl()}/haulier/portal`,
          ]
            .filter(Boolean)
            .join("\n\n"),
          attachments: [{ filename: file.fileName, content: file.fileBase64 }],
          idempotencyKey: `${trip.id}:${sentRow.version}`,
        })
      : null;
    if (mail && !mail.sent) await this.mailFailed(actor, sentRow, c.id, by, mail);
    return { trip: await tripService.get(actor, trip.id), recordedOnly: !mail?.sent, file, haulierLink: link };
  }

  // A transport order recorded as sent whose e-mail then failed: recorded only after all (the user
  // sends the PDF that came back), with the reason in the history. The stored link stays valid.
  private async mailFailed(actor: Actor, trip: TruckingTripRecord, consignmentId: string | null, by: string, mail: MailResult): Promise<void> {
    await inTx(async (tx) => {
      await tripRepository.update(tx, actor.companyID, trip.id, { orderRecordedOnly: true }, { live: true });
      await appendEvent(tx, actor.companyID, {
        kind: "transport_order_sent",
        tripId: trip.id,
        consignmentId,
        customerId: trip.haulierCustomerId,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: {},
          summary: `Transport order ${trip.ref}: the e-mail was not sent (${mail.timedOut ? "no answer from the provider in time" : mail.error}); send the PDF yourself`,
          facts: { recordedOnly: true, mailError: mail.error, timedOut: !!mail.timedOut },
        },
      });
    });
  }

  /** Any user: a copy of an order as it was sent (T8), without the PIN and the link. */
  async orderCopy(actor: Actor, tripId: string, copyId: string): Promise<FileDownload> {
    const trip = await tripService.load(actor.companyID, tripId);
    const copy = (trip.orderCopies ?? []).find((x) => x.id === copyId);
    if (!copy) throw APIError.notFound("No such copy of the order");
    if (copy.kept === false) throw APIError.notFound("This order's copy could not be kept: the documents store did not answer when it was sent");
    const { truckingDocumentBucket } = await import("../storage/documentBucket");
    const bytes = await truckingDocumentBucket.download(copy.storageKey);
    return pdfFile(copy.fileName, bytes);
  }

  /**
   * Any user: records the haulier's confirmation given by phone or e-mail (confirmedVia USER). One whose insurance or
   * licence ended since the send, or that became an unreliable VAT payer, is a manager's to record, with the reason
   * (`overrideReason`; Owl Council 4, F5, K2).
   */
  async confirm(actor: Actor, tripId: string, note: unknown, overrideReason?: unknown): Promise<TripDetail> {
    const companyId = actor.companyID;
    const trip = await tripService.load(companyId, tripId);
    if (trip.cancelledAt) throw APIError.failedPrecondition("The trip is cancelled");
    if (!trip.orderSentAt) throw APIError.failedPrecondition("Send the transport order first");
    if (trip.confirmedAt) throw APIError.alreadyExists("The transport order is already confirmed");
    // A changed order is confirmed only once it went out again: that send runs the ADR, cover and
    // screening checks on the order as it now reads (Test Council S10-01).
    if (trip.orderChangedAt) throw APIError.failedPrecondition(ORDER_CHANGED_SEND_FIRST);
    // A sanctions hit found since the send (S10-Q1): no confirmation is recorded; the goods are loaded
    // only on a manager's Picked up stamp, with the reason.
    const hit = await haulierHit(trip.haulierCustomerId);
    if (hit) {
      throw APIError.failedPrecondition(
        `${trip.haulierName}: its sanctions screening found ${hitWords(hit)} — no confirmation is recorded until a manager clears it in the Customer Database`,
      );
    }
    // An order not confirmed yet is new work, and a blocked haulier takes none (Council Outlay 16, D25 (c)): as its own Confirm.
    // A changed order it had confirmed (kept on its copy, lib/orderCopies) is work it accepted: its confirmation of the
    // change is recorded whatever the block or the papers, as its own Confirm is (assertConfirmable).
    const kept = confirmationKept(trip);
    const stops = await confirmStopsOf(companyId, trip.haulierCustomerId);
    if (stops.blocked && !kept) {
      throw APIError.failedPrecondition(`${trip.haulierName} is blocked: no confirmation is recorded until a manager unblocks it, or give the trip to another haulier`);
    }
    const papers = kept ? "" : stops.papers.map((i) => i.message).join("; ");
    if (papers && !isManager(actor.role)) {
      throw APIError.failedPrecondition(`${trip.haulierName}: ${papers} — only a manager can record its confirmation, with the reason, or give the trip to another haulier`);
    }
    const although = papers ? cleanReason(overrideReason, `why ${trip.haulierName} may drive although: ${papers}`) : "";
    const onTrip = await consignmentRepository.findByTrip(companyId, trip.id);
    // Who confirmed and how, as the dialog asks for it (3 to 500 characters).
    const text = cleanReason(note, "who confirmed, and how");
    const by = await userName(actor.userID);
    const now = new Date();
    await inTx(async (tx) => {
      // The job's consignments before the trip, as the haulier's Confirm on its link takes them (the one lock
      // order, services/lockOrder.ts; Test Council S13-01): the two at the same moment take turns and the second
      // is told "already confirmed". The statuses are worked out from the consignment as the lock left it, so a
      // pick-up stamped a moment before is not written over as Confirmed.
      const held = onTrip ? await lockJob(tx, companyId, onTrip.shipmentId) : [];
      const c = onTrip ? (held.find((x) => x.id === onTrip.id) ?? onTrip) : null;
      // The trip as its lock returns it too: an LTL run has no consignment to lock first, and one that left while this
      // waited is IN_TRANSIT - worked out from the copy read before, it went back to CONFIRMED and took legs again.
      const locked = (await tripRepository.lock(tx, companyId, trip.id)) ?? trip;
      const row = await tripRepository.update(
        tx,
        companyId,
        trip.id,
        {
          confirmedAt: now,
          confirmedVia: "USER",
          confirmedBy: by,
          status: locked.kind === "FTL" ? tripStatus({ ...locked, confirmedAt: now }, c) : ltlTripStatus({ ...locked, confirmedAt: now }),
        },
        { live: true, sent: true, unconfirmed: true, orderUnchanged: true },
      );
      if (!row) {
        if ((await tripRepository.find(companyId, trip.id, tx))?.orderChangedAt) throw APIError.failedPrecondition(ORDER_CHANGED_SEND_FIRST);
        throw APIError.alreadyExists("The transport order is already confirmed");
      }
      if (c && !c.confirmedAt && !c.cancelledAt) {
        await consignmentRepository.update(
          tx,
          companyId,
          c.id,
          { confirmedAt: now, confirmedBy: by, status: consignmentStatus({ ...factsOf(c, row), confirmedAt: now }) },
          { stampEmpty: "confirmed", tripId: trip.id },
        );
        // The confirmation reaches the job's timeline, as a stamp or the haulier's own answer does.
        await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "stamp", { stamp: "confirmed", at: now.toISOString() })]);
      }
      await appendEvent(tx, companyId, {
        kind: "transport_order_confirmed",
        tripId: trip.id,
        consignmentId: c?.id ?? null,
        customerId: trip.haulierCustomerId,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, ...(although ? { reason: although } : {}), summary: `Haulier's confirmation recorded${text ? `: ${text}` : ""}${although ? `; a manager let it drive although: ${papers} (${although})` : ""}`, facts: { via: "USER", note: text, ...(although ? { papersOverride: stops.papers.map((i) => i.code) } : {}) } },
      });
    });
    return tripService.get(actor, trip.id);
  }

  // ---- LTL trips: one transport order with every stop ---------------------------------------------

  // An LTL trip, its legs in stop order with their consignments, and whether its transport order
  // may go out: not cancelled, with legs, no consignment below the floor without approval, the
  // haulier not blocked (a run it confirmed or that left goes on: blockIssuesFor).
  private async readyLtl(actor: Actor, tripId: string) {
    const companyId = actor.companyID;
    const trip = await tripService.load(companyId, tripId);
    const [settings, haulier] = await Promise.all([settingsService.get(companyId), haulierOf(companyId, trip.haulierCustomerId, undefined, { strict: true })]);
    const { docLegs, consignments, cargo } = await this.docLegsOf(trip);
    const { legs: allLegs, tripOf } = await consignmentService.ltlContext(companyId, consignments.map((c) => c.id));
    // Each booking's margin as its page shows it: the claims accepted against its legs counted.
    const [real, more] = await Promise.all([
      consignmentRepository.legRealCosts(companyId, consignments.map((c) => c.id)),
      consignmentService.bookingMoney(companyId, consignments, allLegs, tripOf),
    ]);
    const moneyFor = (c: TruckingConsignmentRecord) => moneyOf(c, null, settings.marginFloor, allLegs, real, more);
    const low = consignments.find((c) => {
      const m = moneyFor(c);
      return m.belowFloor && !m.marginApproved;
    });
    // Dangerous goods go FTL only (D28): a run carrying any is refused.
    const dangerous = consignments.find((c) => c.load.adr && !c.cancelledAt);
    const refusal = transportOrderRefusal({
      consignmentCancelled: false,
      tripCancelled: !!trip.cancelledAt,
      belowFloor: !!low,
      marginApproved: false,
      marginRefusal: low && moneyFor(low).marginRefused ? low.marginRefusal : null,
      haulierName: trip.haulierName,
      // A run's goods count as taken once it left (haulierOpenWork.repository hasRunningOrder).
      haulierBlockIssues: blockIssuesFor(haulier.detail.issues, orderRunning(trip, false)),
      adr: dangerous ? { ltl: true, haulierAdrCapable: false, documentOnFile: false, safetyAdviserNamed: false } : null,
    });
    const named = trip.cancelledAt ? null : (low ?? (dangerous && refusal?.startsWith("Dangerous goods") ? dangerous : null));
    if (refusal) throw APIError.failedPrecondition(named ? `${named.ref}: ${refusal}` : refusal);
    if (!docLegs.length) throw APIError.failedPrecondition("The trip has no legs yet");
    // Each load's goods value, or the tick that the customer gave none (Owl Council 4, K1).
    const unvalued = consignments.filter((c) => !c.cancelledAt && goodsValueMissing(c.load)).map((c) => c.ref);
    if (unvalued.length) throw APIError.failedPrecondition(`${unvalued.join(", ")}: ${NO_GOODS_VALUE}`);
    // The truck's goods against the haulier's approved cargo cover (D25).
    const cover = coverRefusal(await tripCoverOf(companyId, trip, consignments), trip.haulierName);
    if (cover) throw APIError.failedPrecondition(cover);
    if (haulier.detail.issues.some((i) => i.code === "screening_unread")) throw APIError.failedPrecondition(`${trip.haulierName}: ${SCREENING_UNREAD}`);
    // Nor for a customer its screening found since the booking, as on an FTL order (mock-test run system-28).
    const live = consignments.filter((c) => !c.cancelledAt);
    const screened = await screeningsOf(live.map((c) => c.customerId));
    for (const c of live) {
      const stop = screeningStop(screened.get(c.customerId), c.customerName || "The customer");
      if (stop) throw APIError.failedPrecondition(`${c.ref}: ${stop}`);
    }
    return { trip, settings, haulier, docLegs, consignments, says: orderSays(trip, cargo, conditionsNow(settings.carrierConditions)) };
  }

  /** An LTL trip's legs in stop order with their consignments, as the transport order prints them, and the same as its fingerprint reads them. */
  private async docLegsOf(trip: TruckingTripRecord, as?: CallAs): Promise<{ docLegs: DocLeg[]; consignments: TruckingConsignmentRecord[]; cargo: OrderCargo[] }> {
    const legs = inStopOrder(await legRepository.forTrips(trip.companyId, [trip.id]), trip.stopOrder);
    const consignments = await consignmentRepository.findMany(trip.companyId, [...new Set(legs.map((l) => l.consignmentId))]);
    const byId = new Map(consignments.map((c) => [c.id, c]));
    // A line haul's depot stop prints with its street, from the partner's site (mock-test run system-28).
    const depots = await depotSitesOf(
      legs.filter((l) => l.kind === "LINEHAUL").map((l) => ({ depotSiteId: l.depotSiteId, haulierCustomerId: byId.get(l.consignmentId)?.partnerHaulierCustomerId ?? null })),
      as,
    );
    const docLegs = legs.map((l): DocLeg => ({ kind: l.kind as LegKind, toText: l.toText, toPostcode: l.toPostcode, depot: l.depotSiteId ? depots.get(l.depotSiteId) : null, consignment: byId.get(l.consignmentId)! }));
    return { docLegs, consignments, cargo: legs.map((l, n) => ({ leg: l, depot: docLegs[n]!.depot, consignment: byId.get(l.consignmentId)! })) };
  }

  /**
   * The haulier's copy of a sent transport order (its link or the haulier portal): the copy filed when it was
   * sent, so it holds the document it confirmed - our company's details as they were too (OR30-1210).
   * Made again, in Czech and English, for an order without that copy, once the order no longer says what the
   * haulier's page says (copyStillHolds), and once the stop contacts are no longer shown (C9): without a PIN - it
   * says the PIN is given by the dispatcher - and without the order link, with our company and the days of payment as
   * the order printed them, where they were kept, and the conditions the haulier's order carries (heldConditions).
   * Internal calls are made `as` the given app identity. The download is logged with where it was taken (`via`).
   */
  async haulierCopy(trip: TruckingTripRecord, as: CallAs, who: string, via: "LINK" | "PORTAL"): Promise<FileDownload> {
    const companyId = trip.companyId;
    const lang: DocLanguageCode = "both";
    const settings = await settingsService.get(companyId);
    const held = heldConditions(trip, settings.carrierConditions);
    const copy = (trip.orderCopies ?? []).at(-1);
    // What an order made again is printed from: our company and the days of payment as the order printed them, or as they are now when it kept none.
    const parts = () =>
      Promise.all([
        haulierOf(companyId, trip.haulierCustomerId, as).then((h) => ({ ...h, paymentDays: copy?.paymentDays ?? h.paymentDays })),
        copy?.ourCompany?.name ? copy.ourCompany : ourCompany(as).then((x) => withDispatcher(x, companyId, trip.orderSentByUserId, as)),
      ]);
    let bytes: Uint8Array | null;
    // The language of an order made again; the filed one is in the language it was sent in.
    let madeIn: DocLanguageCode | null = null;
    let consignmentId: string | null = null;
    if (trip.kind === "FTL") {
      const found = await consignmentRepository.findByTrip(companyId, trip.id);
      if (!found) throw APIError.failedPrecondition("The trip has no consignment");
      consignmentId = found.id;
      // The stop contacts only until 14 days after the delivery (Owl Council 3, C9).
      const shown = contactsShown(found);
      bytes = shown && copyStillHolds(trip, orderSays(trip, [{ consignment: found }], held.version), !!found.deliveredAt) ? await lastOrderSent(trip) : null;
      if (!bytes) {
        madeIn = lang;
        const [haulier, our] = await parts();
        bytes = await this.build(trip, shown ? found : consignmentWithoutContacts(found), lang, null, null, haulier, settings, our, true, held);
      }
    } else {
      const { docLegs: legs, consignments, cargo } = await this.docLegsOf(trip, as);
      if (!legs.length) throw APIError.failedPrecondition("The trip has no legs yet");
      const hidden = new Set(consignments.filter((x) => !contactsShown(x)).map((x) => x.ref));
      bytes = !hidden.size && copyStillHolds(trip, orderSays(trip, cargo, held.version)) ? await lastOrderSent(trip) : null;
      if (!bytes) {
        madeIn = lang;
        const [haulier, our] = await parts();
        const docLegs = legs.map((l) => (hidden.has(l.consignment.ref) ? { ...l, consignment: consignmentWithoutContacts(l.consignment) } : l));
        bytes = await this.buildLtl(trip, docLegs, lang, null, haulier, settings, our, true, held);
      }
    }
    // One history line an hour per place it is taken from: a haulier downloading again and again does not flood the trip's history (TRC-1012).
    const loggedLately = (await listEvents(companyId, { tripId: trip.id })).some(
      (e) => e.kind === "transport_order_printed" && (e.payload as { facts?: { via?: string } } | null)?.facts?.via === via && Date.now() - e.at.getTime() < DOWNLOAD_LOGGED_EVERY_MS,
    );
    if (loggedLately) return pdfFile(`${trip.ref}.pdf`, bytes);
    await inTx((tx) =>
      appendEvent(tx, companyId, {
        kind: "transport_order_printed",
        tripId: trip.id,
        consignmentId,
        customerId: trip.haulierCustomerId,
        byUserId: null,
        byName: who,
        payload: {
          changes: {},
          summary: `Transport order ${trip.ref} downloaded ${via === "LINK" ? "on the haulier's link" : "in the haulier portal"}`,
          facts: { pinPrinted: false, ...(madeIn ? { language: madeIn } : { asSent: true }), via },
        },
      }),
    );
    return pdfFile(`${trip.ref}.pdf`, bytes);
  }

  private async buildLtl(
    trip: TruckingTripRecord,
    docLegs: DocLeg[],
    lang: DocLanguageCode,
    pin: string | null,
    haulier: { party: DocParty; paymentDays: number },
    settings: TruckingSettings,
    our: DocParty,
    pinAsGiven = false,
    held?: HeldConditions,
  ): Promise<Uint8Array> {
    if (trip.kind === "FTL") throw new Error("not an LTL trip");
    const vehicle = settings.vehicleTypes.find((v) => v.code === trip.vehicleTypeCode) ?? null;
    const doc = ltlTransportOrderDoc({
      language: lang,
      issuedAt: new Date(),
      ourCompany: our,
      haulier: haulier.party,
      paymentDays: haulier.paymentDays,
      trip: { ...trip, kind: trip.kind },
      vehicle: vehicle ? { label: vehicle.label, tailLift: vehicle.tailLift } : null,
      hub: settings.hub,
      legs: docLegs,
      pickupPin: pin,
      pinAsGiven,
      podLink: null,
      terms: await orderTermsOf(trip, settings, held),
    });
    return buildLtlTransportOrderPdf(doc);
  }

  private async pdfLtl(actor: Actor, tripId: string, lang: DocLanguageCode, pin: string | null): Promise<FileDownload> {
    const { trip, settings, haulier, docLegs } = await this.readyLtl(actor, tripId);
    const bytes = await this.buildLtl(trip, docLegs, lang, pin, haulier, settings, await withDispatcher(await ourCompany(), actor.companyID, actor.userID));
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      if (pin) await tripRepository.update(tx, actor.companyID, trip.id, { pinPrinted: true }, { live: true });
      await appendEvent(tx, actor.companyID, {
        kind: "transport_order_printed",
        tripId: trip.id,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, summary: `Transport order ${trip.ref} printed${pin ? " (PIN printed)" : ""}`, facts: { pinPrinted: !!pin, language: lang } },
      });
    });
    return pdfFile(`${trip.ref}.pdf`, bytes);
  }

  /**
   * An LTL trip's transport order sent (recorded only while e-mail is off). No haulier link: the
   * haulier's page shows one consignment, so for groupage the confirmation is recorded by the
   * user and the PODs are uploaded per consignment. The trip is announced to our warehouse.
   */
  private async sendLtl(
    actor: Actor,
    tripId: string,
    lang: DocLanguageCode,
    pin: string | null,
    to: string[],
    note: string,
  ): Promise<TransportOrderSent> {
    const companyId = actor.companyID;
    const { trip, settings, haulier, docLegs, consignments, says } = await this.readyLtl(actor, tripId);
    if (trip.arrivedAt) throw APIError.failedPrecondition("The trip is closed");
    if (trip.departedAt) throw APIError.failedPrecondition("The trip is already on its way");
    const our = await withDispatcher(await ourCompany(), companyId, actor.userID);
    const file = pdfFile(`${trip.ref}.pdf`, await this.buildLtl(trip, docLegs, lang, pin, haulier, settings, our));
    // Recorded first (trip locked, version checked), mailed after: a send that loses a race mails nothing.
    const mailing = emailConfigured() && to.length > 0;
    const recordedOnly = !mailing;
    const by = await userName(actor.userID);
    const now = new Date();
    // A copy of the order as sent, without the PIN, kept with its fingerprint (T8).
    const sentBytes = Buffer.from(file.fileBase64, "base64");
    const copy = await storeOrderCopy(trip, pin ? await this.buildLtl(trip, docLegs, lang, null, haulier, settings, our, true) : sentBytes, by, now, {
      sentBytes,
      ourCompany: our,
      says,
      paymentDays: haulier.paymentDays,
      pinNoted: !!pin,
      loadOn: trip.plannedPickupDate,
      measuredLoadOn: measuredLoadDay((trip.orderCopies ?? []).at(-1), trip.plannedPickupDate, []),
    });
    const sentRow = await withCopy(copy, () => inTx(async (tx) => {
      // The run's consignments, then the trip (the one lock order, services/lockOrder.ts).
      const cargo = await lockTripCargo(tx, companyId, [trip.id]);
      const locked = cargo.trips[0];
      if (!locked || locked.cancelledAt || locked.version !== trip.version) throw APIError.aborted("The trip was changed by someone else. Reload and try again.");
      // Every stop was checked and printed from its consignment as read before this lock; a consignment changed
      // since, or one more or less on the run, is not sent as it read before (as for a full truck above).
      if (cargo.consignments.length !== consignments.length || changedSinceRead(consignments, cargo.consignments)) throw APIError.aborted(TRIP_CARGO_CHANGED);
      const values = {
        orderSentAt: now,
        orderSentBy: by,
        orderSentByUserId: actor.userID || null,
        orderSentByRole: actor.role,
        orderRecordedOnly: recordedOnly,
        orderTo: to,
        ...(pin ? { pinPrinted: true } : {}),
        ourCompanyName: our.name,
        orderChangedAt: null,
        orderChanges: [],
        orderCopies: [...copiesWithAnswer(locked), copy],
        rejectedAt: null,
        rejectReason: null,
      };
      const row = await tripRepository.update(tx, companyId, trip.id, { ...values, status: ltlTripStatus({ ...locked, ...values }) }, { live: true });
      if (!row) throw APIError.aborted("The trip was changed by someone else. Reload and try again.");
      await appendEvent(tx, companyId, {
        kind: "transport_order_sent",
        tripId: trip.id,
        customerId: trip.haulierCustomerId,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: {},
          summary: `Transport order ${trip.ref} ${recordedOnly ? "marked as sent (recorded only)" : "sent"}${to.length ? ` to ${to.join(", ")}` : ""}${pin ? " (PIN printed)" : ""}`,
          facts: { recordedOnly, to, pinPrinted: !!pin, language: lang, note },
        },
      });
      await ltlTrips.settle(tx, actor, row);
      return row;
    }));
    await deliverDue();
    const texts = { orderRef: trip.ref, haulier: trip.haulierName, date: formatDay(trip.plannedPickupDate) };
    const mail = mailing
      ? await sendMail({
          to,
          cc: [],
          subject: fillOrderText(settings.transportOrder.emailSubject, texts),
          text: [fillOrderText(settings.transportOrder.emailBody, texts), note].filter(Boolean).join("\n\n"),
          attachments: [{ filename: file.fileName, content: file.fileBase64 }],
          idempotencyKey: `${trip.id}:${sentRow.version}`,
        })
      : null;
    if (mail && !mail.sent) await this.mailFailed(actor, sentRow, null, by, mail);
    return { trip: await tripService.get(actor, trip.id), recordedOnly: !mail?.sent, file, haulierLink: null };
  }

  /** Any user: the CMR (consignment note) of a consignment; the carrier is its trip's haulier when planned. */
  async cmr(actor: Actor, consignmentId: string): Promise<FileDownload> {
    const { c, trip } = await consignmentService.load(actor.companyID, consignmentId);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    const liveTrip = trip && !trip.cancelledAt ? trip : null;
    const carrier = liveTrip ? (await haulierOf(actor.companyID, liveTrip.haulierCustomerId)).party : null;
    const bytes = await buildCmrPdf(
      cmrDoc({ issuedAt: new Date(), carrier, plates: liveTrip ? platesText(liveTrip.tractorPlate, liveTrip.trailerPlate) : "", plannedPickupDate: liveTrip?.plannedPickupDate ?? null, consignment: c }),
    );
    const by = await userName(actor.userID);
    await inTx((tx) =>
      appendEvent(tx, actor.companyID, {
        kind: "cmr_printed",
        consignmentId: c.id,
        tripId: liveTrip?.id ?? null,
        byUserId: actor.userID || null,
        byName: by,
        payload: { changes: {}, summary: `CMR of ${c.ref} printed` },
      }),
    );
    return pdfFile(`CMR-${c.ref}.pdf`, bytes);
  }
}

export const transportOrderService = new TransportOrderService();

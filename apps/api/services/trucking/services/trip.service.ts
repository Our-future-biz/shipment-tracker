import log from "encore.dev/log";
import { CHARGE_LABEL, chargesText, type ChargeMoney, type TripChargeKind, type TripCharges } from "../lib/tripCharges";
import { cleanCharges, type ChargeInput } from "../lib/tripChargeRules";
import { changedFieldsText, driverValuesNotKept } from "../lib/retention";
import { APIError } from "encore.dev/api";
import { inTx, type Tx } from "../db/db";
import { consignmentRepository } from "../repositories/consignment.repository";
import { tripRepository } from "../repositories/trip.repository";
import { legRepository } from "../repositories/leg.repository";
import { requireManager } from "../lib/roles";
import { ownCoverRefusal } from "../lib/cover";
import { coverSources, tripCoverOf } from "./cover.service";
import { answerOf, noteAuthorOf } from "../lib/managersApprovals";
import { handlersOfJobs } from "./jobHandler";
import { approvalNoteRepository } from "../repositories/approvalNote.repository";
import { screeningsOf } from "./screeningRead";
import { hasPortalUsers } from "./portalUsers";
import { haulierRepository } from "../repositories/haulier.repository";
import { truckingOutboxRepository, type TruckingOutboxInput } from "../repositories/truckingOutbox.repository";
import { haulierInvoiceRepository } from "../repositories/haulierInvoice.repository";
import { appendEvent, listEvents } from "../repositories/event.repository";
import type { TruckingConsignmentRecord, TruckingTripRecord } from "../schemas/truckingConsignment.schema";
import type { TripCover, ConsignmentDetail, PricedSide, PriceSnapshot, TripDetail, TripListItem, TripPriceInput, TripCancelCause, TripQueueCounts, TripStatus } from "../interfaces/interfaces";
import type { Actor } from "../../../lib/rbac";
import { businessDay } from "../../../lib/businessDate";
import { isUuid } from "../../../lib/uuid";
import {
  cancelChargesNotice,
  cancelChargesNoticeKey,
  cleanCancelCause,
  cleanPrice,
  cleanReason,
  consignmentStatus,
  marginOf,
  normalisePlate,
  orderChangesOf,
  promiseMove,
  promiseStateOf,
  suggestedCandidate,
  takenOffHauliers,
  TRIP_CANCEL_CAUSE_LABEL,
  tripStatus,
  truckingRefYear,
} from "../lib/consignmentRules";
import { eventItem, factsOf, tripDetail, tripListItem, type HaulierAssessment, type TripLoadView } from "../lib/consignmentView";
import { capacityOf, cleanWarehouseTime, tripFill } from "../lib/ltlRules";
import { avizaceWarnings } from "../lib/avizaceRules";
import { tripQueues } from "../lib/tripQueues";
import { buyCosts, customerChargeCosts, noCosts, plannedUpdate, tripSourceRef } from "../lib/truckingLinks";
import { userName } from "../lib/users";
import { assess, haulierService, toProfile } from "./haulier.service";
import { consignmentService, manualSnapshot, owed, rateRequestOf, snapshotOf } from "./consignment.service";
import { rateService } from "./rate.service";
import { settingsService } from "./settings.service";
import { assertVehicleInUse } from "../lib/settingsRules";
import { deliverDue } from "./truckingOutbox.service";
import { legEvent } from "../lib/legEvent";
import { ltlTrips } from "./ltlTrips";
import { lockJob, lockTripCargo } from "./lockOrder";
import { keepingConfirmation } from "../lib/orderCopies";
import { assertCzechPhone } from "../../../lib/phone";
import { vettedProfile } from "../lib/haulierRules";

// FTL trips: one consignment on one truck of a subcontracted haulier. The haulier is the
// engine's first candidate (preferred lane, then cheapest) unless the user picks another - which
// is logged; a blocked haulier is refused with its issues. The buy price is the haulier's tariff
// price or an agreed price with the reason.

export const TRIP_CONFLICT = "The trip was changed by someone else. Reload and try again.";
const bad = (message: string) => APIError.invalidArgument(message);
const MAX_TEXT = 100;

export interface TripCreateInput {
  consignmentId: string;
  /** null = the engine's first candidate */
  haulierCustomerId: string | null;
  vehicleTypeCode: string | null;
  price: TripPriceInput;
}

export interface TripUpdateInput {
  vehicleTypeCode: string | null;
  tractorPlate: string;
  trailerPlate: string;
  driverName: string;
  driverPhone: string;
  /** LTL: the hour our warehouse expects the trip at, "HH:MM"; null or "" = the usual one; left out = kept */
  warehouseTime?: string | null;
  version: number;
}

const text = (v: unknown, what: string): string => {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length > MAX_TEXT) throw bad(`${what} can be at most ${MAX_TEXT} characters long`);
  return s;
};

class TripService {
  // ---- reading -----------------------------------------------------------------------------------

  async load(companyId: string, id: string): Promise<TruckingTripRecord> {
    const trip = isUuid(id) ? await tripRepository.find(companyId, id) : null;
    if (!trip) throw APIError.notFound("Trip not found");
    return trip;
  }

  /** Status and issues of the trips' hauliers today. */
  async haulierAssessments(companyId: string, ids: string[]): Promise<Map<string, HaulierAssessment>> {
    const [stored, screenings] = await Promise.all([haulierRepository.findMany(companyId, [...new Set(ids)]), screeningsOf(ids)]);
    const byId = new Map(stored.map((s) => [s.profile.customerId, toProfile(s)]));
    const day = businessDay(new Date());
    return new Map(ids.map((id) => [id, assess(byId.get(id) ?? null, day, screenings.get(id))]));
  }

  async get(actor: Actor, id: string): Promise<TripDetail> {
    const companyId = actor.companyID;
    const trip = await this.load(companyId, id);
    const [assessments, link, events, settings] = await Promise.all([
      this.haulierAssessments(companyId, [trip.haulierCustomerId]),
      tripRepository.liveLink(companyId, trip.id),
      listEvents(companyId, { tripId: trip.id }),
      settingsService.get(companyId),
    ]);
    let consignments: { id: string; ref: string }[];
    let load: TripLoadView;
    let carried: TruckingConsignmentRecord[] = [];
    if (trip.kind === "FTL") {
      const c = await consignmentRepository.findByTrip(companyId, trip.id);
      carried = c ? [c] : [];
      const capacity = capacityOf(settings.vehicleTypes.find((v) => v.code === trip.vehicleTypeCode) ?? null);
      consignments = c ? [c] : [];
      load = { legs: [], capacity, fill: tripFill(c ? [c.load] : [], capacity), warnings: c && !trip.cancelledAt ? avizaceWarnings([c]) : [] };
    } else {
      const view = (await ltlTrips.loads(companyId, [trip], settings)).get(trip.id)!;
      consignments = view.consignments;
      load = view;
      carried = await consignmentRepository.findMany(companyId, view.consignments.map((c) => c.id));
    }
    // Its goods against the haulier's cargo cover (D25); a trip still shows when it cannot be read.
    const cover = trip.cancelledAt ? null : await tripCoverOf(companyId, trip, carried).catch((err: unknown) => {
      log.warn(err, "trucking: the cargo cover was not worked out", { tripId: trip.id });
      return null;
    });
    // Whether its orders go without the link, the haulier answering in its portal (D27); said on Record as sent.
    const usesPortal = await hasPortalUsers(companyId, trip.haulierCustomerId).catch((err: unknown) => {
      log.warn(err, "trucking: the haulier's portal users were not read", { tripId: trip.id });
      // Not known: the Send dialog claims neither a link nor the portal (as the cover says "could not be read").
      return null;
    });
    return tripDetail(trip, consignments, assessments.get(trip.haulierCustomerId)!, link, events.map(eventItem), load, cover, usesPortal);
  }

  /**
   * The newest trips (at most 1000) of the status, searched; with how many there are in all and
   * the work queues counted over every trip, so a cut list is said and never counted from.
   */
  async list(
    actor: Actor,
    q: { status?: TripStatus; search?: string; haulier?: string },
  ): Promise<{ trips: TripListItem[]; listed: number; total: number; truncated: boolean; counts: TripQueueCounts }> {
    // One haulier's trips (?haulier=) are narrowed by the query, before the newest 1000 are cut: its older trips are listed.
    const haulierCustomerId = q.haulier || undefined;
    if (haulierCustomerId && !isUuid(haulierCustomerId)) throw APIError.invalidArgument("Unknown haulier");
    const filter = { status: q.status, haulierCustomerId };
    const [trips, statusCounts, ofHaulier] = await Promise.all([
      tripRepository.list(actor.companyID, filter),
      tripRepository.statusCounts(actor.companyID, businessDay(new Date())),
      haulierCustomerId ? tripRepository.count(actor.companyID, filter) : null,
    ]);
    // The work queues stay the company's; how many match is the haulier's own when narrowed to one.
    const queues = tripQueues(statusCounts, q.status);
    const { counts } = queues;
    const total = ofHaulier ?? queues.total;
    const settings = await settingsService.get(actor.companyID);
    const [consignments, assessments, loads] = await Promise.all([
      consignmentRepository.findByTrips(actor.companyID, trips.filter((t) => t.kind === "FTL").map((t) => t.id)),
      this.haulierAssessments(actor.companyID, trips.map((t) => t.haulierCustomerId)),
      ltlTrips.loads(actor.companyID, trips.filter((t) => t.kind !== "FTL"), settings),
    ]);
    const ofTrip = new Map<string, { id: string; ref: string }[]>();
    const loadOf = new Map<string, Pick<TripLoadView, "fill" | "warnings">>();
    for (const c of consignments) ofTrip.set(c.tripId!, [...(ofTrip.get(c.tripId!) ?? []), { id: c.id, ref: c.ref }]);
    for (const [tripId, view] of loads) {
      ofTrip.set(tripId, view.consignments);
      loadOf.set(tripId, view);
    }
    // An FTL trip's fill is its consignment's load against the vehicle type, as on the trip page;
    // it warns while its delivery needs an avizace not recorded.
    const ftlLoad = (t: TruckingTripRecord): Pick<TripLoadView, "fill" | "warnings"> => {
      const capacity = capacityOf(settings.vehicleTypes.find((v) => v.code === t.vehicleTypeCode) ?? null);
      const mine = consignments.filter((c) => c.tripId === t.id);
      return { fill: tripFill(mine.map((c) => c.load), capacity), warnings: t.cancelledAt ? [] : avizaceWarnings(mine) };
    };
    const search = (q.search ?? "").trim().toLowerCase();
    const items = trips
      .map((t) => tripListItem(t, ofTrip.get(t.id) ?? [], assessments.get(t.haulierCustomerId)!, null, loadOf.get(t.id) ?? ftlLoad(t)))
      .filter((t) => !search || [t.ref, t.haulierName, t.tractorPlate, t.trailerPlate, t.driverName, ...t.consignmentRefs].some((v) => v.toLowerCase().includes(search)));
    return { trips: items, listed: trips.length, total, truncated: total > trips.length, counts };
  }

  // ---- create ------------------------------------------------------------------------------------

  /**
   * Any user. Puts a booked consignment on a new FTL trip. The haulier must be usable today (no
   * block issue) and ADR-capable for ADR goods; its buy price is its tariff price (TARIFF) or the
   * agreed price (MANUAL, with the reason). The engine's candidates are kept for the audit.
   */
  async createFtl(actor: Actor, input: TripCreateInput): Promise<{ trip: TripDetail; consignment: ConsignmentDetail }> {
    const companyId = actor.companyID;
    const { c } = await consignmentService.load(companyId, input.consignmentId);
    if (c.cancelledAt) throw APIError.failedPrecondition("The consignment is cancelled");
    if (c.scope === "LTL") throw APIError.failedPrecondition("A groupage (LTL) consignment is planned leg by leg on the planning board");
    if (c.tripId) throw APIError.failedPrecondition("The consignment is already on a trip");
    const price = cleanPrice(input.price, false) as TripPriceInput;
    const settings = await settingsService.get(companyId);
    const vehicleTypeCode = input.vehicleTypeCode ? String(input.vehicleTypeCode) : null;
    if (vehicleTypeCode) assertVehicleInUse(settings.vehicleTypes, vehicleTypeCode);

    const candidates = await this.candidates(companyId, c);
    // Suggested as the dialog suggests it: the engine's first haulier never taken off this booking.
    const takenOff = candidates.length ? takenOffHauliers(await listEvents(companyId, { consignmentId: c.id })) : new Set<string>();
    const suggestion = suggestedCandidate(candidates, takenOff);
    const suggested = suggestion?.ownerCustomerId ?? null;
    const haulierId = input.haulierCustomerId ?? suggested;
    if (!haulierId) {
      throw APIError.failedPrecondition(
        candidates.length
          ? "Every haulier with a tariff price for this consignment was taken off it: choose a haulier"
          : "No haulier has a tariff price for this consignment: choose a haulier and give the agreed price",
      );
    }
    const haulier = await haulierService.get(companyId, haulierId);
    if (haulier.status === "blocked") {
      const why = haulier.issues.filter((i) => i.severity === "block").map((i) => i.message);
      throw APIError.failedPrecondition(`${haulier.companyName} cannot be put on a trip: ${why.join("; ")}`).withDetails({ issues: haulier.issues });
    }
    // ADR counts as a manager approved it, with its certificate (Owl Council 3, D17, H5).
    if (c.load.adr && !vettedProfile(haulier.profile).adrCapable) throw APIError.failedPrecondition(`${haulier.companyName} is not approved as ADR-capable`);

    let buy: PriceSnapshot;
    if (price.source === "TARIFF") {
      const side = candidates.find((x) => x.ownerCustomerId === haulierId);
      if (!side) throw APIError.failedPrecondition(`${haulier.companyName} has no tariff price for this consignment: give the agreed price`);
      buy = snapshotOf(side, c.serviceLevel, new Date().toISOString());
    } else {
      buy = await manualSnapshot(price.total, price.currency, price.reason, c.serviceLevel, c.pickupDate);
    }
    // D+N of an FTL counts from the planned pick-up date; Express fixed date keeps the day agreed at booking (Q13).
    const promisedDate = await consignmentService.promiseFor(companyId, c, c.serviceLevel, c.pickupDate, c.pickupTime, c.promisedDate);
    const belowFloor = marginOf(c.sellCzk, buy.totalCzk, settings.marginFloor).belowFloor;
    const by = await userName(actor.userID);
    // Counted again from the planned pick-up: a different day is a move of the first promise (D11).
    const promise = promiseMove(promiseStateOf(c), { date: promisedDate, time: c.promisedTime ?? null, final: true }, "Counted again from the planned pick-up when the trip was planned", by, new Date());
    const changed = suggested !== null && haulierId !== suggested;
    const suggestedName = changed ? (suggestion?.ownerName ?? "") : "";

    const trip = await inTx(async (tx) => {
      // The job's consignments before the trip and its number (the one lock order, services/lockOrder.ts).
      await lockJob(tx, companyId, c.shipmentId);
      const ref = await consignmentRepository.allocateRef(tx, companyId, "LCZ", truckingRefYear(new Date()));
      const row = await tripRepository.insert(tx, {
        companyId,
        ref,
        kind: "FTL",
        status: "DRAFT",
        haulierCustomerId: haulierId,
        haulierName: haulier.companyName,
        suggestedHaulierId: suggested,
        vehicleTypeCode,
        plannedPickupDate: c.pickupDate,
        buy,
        buyCzk: buy.totalCzk,
        buyCandidates: candidates,
        createdByUserId: actor.userID || null,
      });
      const planned = await consignmentRepository.update(
        tx,
        companyId,
        c.id,
        { tripId: row.id, status: consignmentStatus({ ...factsOf(c, null), tripId: row.id }), promisedDate, belowFloor, ...promise },
        { withoutTrip: true, version: c.version },
      );
      if (!planned) throw APIError.aborted("The consignment was planned or changed by someone else. Reload and try again.");
      await consignmentRepository.insertLeg(tx, companyId, c.id, row.id);
      await appendEvent(tx, companyId, {
        kind: "trip_created",
        consignmentId: c.id,
        tripId: row.id,
        customerId: haulierId,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: {},
          summary:
            `Planned on ${ref} with ${haulier.companyName}, ${buy.total} ${buy.currency} (${buy.source === "MANUAL" ? "agreed price" : "tariff"})` +
            (changed ? `; suggested haulier was ${suggestedName || "another one"}` : ""),
          facts: { suggestedHaulierId: suggested, haulierCustomerId: haulierId, changedFromSuggestion: changed, candidates: candidates.length },
        },
      });
      const owes: TruckingOutboxInput[] = [owed(actor, c, "planned", plannedUpdate({ pickupDate: c.pickupDate, promisedDate, tractorPlate: "" }))];
      // A job of another department is billed internally: the haulier's cost stays in Trucking's ledger.
      if (!c.internal) owes.push(owed(actor, c, "costs", buyCosts(row)));
      await truckingOutboxRepository.enqueue(tx, companyId, owes);
      return row;
    });
    await deliverDue(c.id);
    return { trip: await this.get(actor, trip.id), consignment: await consignmentService.get(actor, c.id) };
  }

  // The usable hauliers with a tariff price for the consignment (preferred first, then cheapest);
  // none when it cannot be rated (foreign postcodes, no tariffs).
  private async candidates(companyId: string, c: TruckingConsignmentRecord): Promise<PricedSide[]> {
    if (c.pickup.country !== "CZ" || c.delivery.country !== "CZ") return [];
    try {
      const settings = await settingsService.get(companyId);
      const level = c.serviceLevel ?? settings.serviceLevels.find((l) => l.active)?.code ?? null;
      const rated = await rateService.rate(companyId, rateRequestOf(c, c.customerId, level), ["BUY"]);
      return rated.results[0]?.buy ?? [];
    } catch {
      return [];
    }
  }

  // ---- update / cancel ---------------------------------------------------------------------------

  /** The job's plate changed in Shipments (lib/shipmentPush): the trip takes it as an edit of its tractor plate would, the rest kept. */
  async followJobPlate(actor: Actor, trip: TruckingTripRecord, tractorPlate: string): Promise<void> {
    await this.update(actor, trip.id, {
      version: trip.version,
      vehicleTypeCode: trip.vehicleTypeCode,
      tractorPlate,
      trailerPlate: trip.trailerPlate ?? "",
      driverName: trip.driverName ?? "",
      driverPhone: trip.driverPhone ?? "",
    });
  }

  /** Any user, with the version read: vehicle, plates (upper case, no spaces) and driver. A new tractor plate goes to the job. */
  async update(actor: Actor, id: string, input: TripUpdateInput): Promise<TripDetail> {
    const companyId = actor.companyID;
    const trip = await this.load(companyId, id);
    if (trip.cancelledAt) throw APIError.failedPrecondition("The trip is cancelled");
    if (!Number.isInteger(input.version) || input.version !== trip.version) throw APIError.aborted(TRIP_CONFLICT);
    const vehicleTypeCode = input.vehicleTypeCode ? String(input.vehicleTypeCode) : null;
    // A trip keeps a vehicle type switched off after it was chosen; a new choice must be in use.
    if (vehicleTypeCode && vehicleTypeCode !== trip.vehicleTypeCode) assertVehicleInUse((await settingsService.get(companyId)).vehicleTypes, vehicleTypeCode);
    const values = {
      vehicleTypeCode,
      tractorPlate: normalisePlate(input.tractorPlate),
      trailerPlate: normalisePlate(input.trailerPlate),
      driverName: text(input.driverName, "The driver's name"),
      driverPhone: text(input.driverPhone, "The driver's phone"),
      ...(trip.kind === "FTL" || input.warehouseTime === undefined ? {} : { warehouseTime: cleanWarehouseTime(trip.kind, input.warehouseTime) }),
    };
    assertCzechPhone(values.driverPhone, "Driver phone");
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    for (const [k, v] of Object.entries(values)) {
      const before = (trip as Record<string, unknown>)[k] ?? null;
      if (before !== v) changes[k] = { before, after: v };
    }
    if (!Object.keys(changes).length) return this.get(actor, id);
    const onTrip = await consignmentRepository.findByTrip(companyId, id);
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      // The consignments before the trip (the one lock order, services/lockOrder.ts; Test Council S13-01): the
      // full truck's job, an LTL run's cargo. The consignment is then read as the lock left it - a pick-up
      // stamped a moment ago no longer has its confirmation cleared.
      const held = trip.kind === "FTL" ? (onTrip ? await lockJob(tx, companyId, onTrip.shipmentId) : []) : (await lockTripCargo(tx, companyId, [id])).consignments;
      const consignment = onTrip ? (held.find((x) => x.id === onTrip.id) ?? onTrip) : null;
      // An FTL order already sent asks for another vehicle: the haulier's confirmation no longer
      // holds - it is cleared and the order is to be sent again (Owl Council 3, R5 · S2).
      const resend =
        trip.kind === "FTL" && trip.orderSentAt && consignment && !consignment.pickedUpAt ? orderChangesOf(Object.keys(changes), trip.orderChangedAt ? trip.orderChanges : []) : [];
      // The confirmation it gave stays on the order it confirmed (lib/orderCopies; Review 4, B minor 4).
      const cleared = resend.length ? ({ confirmedAt: null, confirmedVia: null, confirmedBy: null, orderChangedAt: new Date(), orderChanges: resend, ...keepingConfirmation(trip) } as const) : {};
      const row = await tripRepository.update(
        tx,
        companyId,
        id,
        { ...values, ...cleared, ...(resend.length ? { status: tripStatus({ ...trip, confirmedAt: null }, consignment) } : {}) },
        { version: trip.version, live: true },
      );
      if (!row) throw APIError.aborted(TRIP_CONFLICT);
      if (resend.length && consignment?.confirmedAt) {
        const status = consignmentStatus({ ...factsOf(consignment, row), confirmedAt: null });
        await consignmentRepository.update(tx, companyId, consignment.id, { confirmedAt: null, confirmedBy: null, status }, { tripId: id, live: true });
        await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, consignment, "stamp", { stamp: "confirmed", at: consignment.confirmedAt.toISOString(), voided: true })]);
      }
      // An LTL trip already announced to our warehouse is announced again with the new vehicle and driver.
      if (row.kind !== "FTL" && row.orderSentAt) await ltlTrips.settle(tx, actor, (await tripRepository.lock(tx, companyId, id)) ?? row);
      await appendEvent(tx, companyId, {
        kind: "trip_updated",
        tripId: id,
        consignmentId: consignment?.id ?? null,
        byUserId: actor.userID || null,
        byName: by,
        // A driver's name or phone changed is logged, not the values (Owl Council 3, C9).
        payload: {
          changes: driverValuesNotKept(changes),
          summary: `Trip ${trip.ref}: changed ${changedFieldsText(Object.keys(changes))}${resend.length ? "; the transport order is to be sent again" : ""}`,
        },
      });
      if (consignment && changes.tractorPlate && values.tractorPlate) {
        await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, consignment, "plate", { plateNumber: values.tractorPlate })]);
      }
    });
    if (onTrip) await deliverDue(onTrip.id);
    else if (trip.kind !== "FTL") await deliverDue();
    return this.get(actor, id);
  }

  /** The consignments on a trip: an FTL trip's one, or those of an LTL trip's legs. */
  async carriedBy(companyId: string, trip: TruckingTripRecord): Promise<TruckingConsignmentRecord[]> {
    if (trip.kind === "FTL") return [await consignmentRepository.findByTrip(companyId, trip.id)].filter((x): x is TruckingConsignmentRecord => !!x);
    return consignmentRepository.findMany(companyId, [...new Set((await legRepository.forTrips(companyId, [trip.id])).map((l) => l.consignmentId))]);
  }

  /**
   * The trips among `tripIds` whose order is still to go and is held because the goods are worth more than the haulier's
   * cover (Council Outlay 16, step 4): releaseCover's own judgement. One with no ČNB rate to compare by is not among
   * them: no manager can release it either.
   */
  async coverWaiting(companyId: string, tripIds: string[]): Promise<{ trip: TruckingTripRecord; carried: TruckingConsignmentRecord[]; cover: TripCover }[]> {
    const toSend = (await tripRepository.findMany(companyId, [...new Set(tripIds)])).filter((t) => !t.cancelledAt && (!t.orderSentAt || t.orderChangedAt));
    // What they carry is read for all of them at once (carriedBy, one trip at a time): the bell asks this too.
    const legs = await legRepository.forTrips(companyId, toSend.filter((t) => t.kind !== "FTL").map((t) => t.id));
    const [ftl, ltl] = await Promise.all([
      consignmentRepository.findByTrips(companyId, toSend.filter((t) => t.kind === "FTL").map((t) => t.id)),
      consignmentRepository.findMany(companyId, [...new Set(legs.map((l) => l.consignmentId))]),
    ]);
    const valued = toSend
      .map((trip) => ({ trip, carried: trip.kind === "FTL" ? ftl.filter((c) => c.tripId === trip.id) : ltl.filter((c) => legs.some((l) => l.tripId === trip.id && l.consignmentId === c.id)) }))
      .filter((x) => x.carried.some((c) => c.load.goodsValue));
    if (!valued.length) return [];
    // The hauliers and today's rate are read once for all of them too, not once a trip.
    const sources = await coverSources(companyId, valued.map((x) => x.trip.haulierCustomerId));
    const out: { trip: TruckingTripRecord; carried: TruckingConsignmentRecord[]; cover: TripCover }[] = [];
    for (const { trip, carried } of valued) {
      const cover = await tripCoverOf(companyId, trip, carried, sources);
      if (cover.over && !cover.released) out.push({ trip, carried, cover });
    }
    return out;
  }

  /**
   * Manager, with the reason: releases a truck whose goods are worth more than its haulier's
   * approved cargo cover (Owl Council 3, D25) - the haulier bought extra cover for it, say. The
   * release covers these goods or less; more goods later need a new one. Another manager than who booked the goods or
   * planned the truck (Owl Council 4, K19).
   */
  async releaseCover(actor: Actor, id: string, reason: unknown): Promise<TripDetail> {
    requireManager(actor.role, "release goods above the haulier's cover");
    const why = cleanReason(reason, "a reason for the release");
    const companyId = actor.companyID;
    const trip = await this.load(companyId, id);
    if (trip.cancelledAt) throw APIError.failedPrecondition("The trip is cancelled");
    const carried = await this.carriedBy(companyId, trip);
    const own = ownCoverRefusal(actor.role, actor.userID, trip, carried);
    if (own) throw APIError.permissionDenied(own);
    const cover = await tripCoverOf(companyId, trip, carried);
    if (!cover.over && !cover.unknown) throw APIError.failedPrecondition("The goods are within the haulier's cover: nothing to release");
    if (cover.goodsCzk === null || cover.limitCzk === null) throw APIError.failedPrecondition("The goods value cannot be compared yet (no ČNB rate): try again later");
    const by = await userName(actor.userID);
    const release = { at: new Date().toISOString(), by, byUserId: actor.userID || null, reason: why, goodsCzk: cover.goodsCzk, limitCzk: cover.limitCzk };
    const note = await approvalNoteRepository.find(companyId, "cover", id);
    const told = [trip.createdByUserId, noteAuthorOf(note, trip.coverRelease?.at)];
    const handlers = await handlersOfJobs(carried.map((x) => x.shipmentId));
    await inTx(async (tx) => {
      const row = await tripRepository.update(tx, companyId, id, { coverRelease: release }, { live: true, version: trip.version });
      if (!row) throw APIError.aborted(TRIP_CONFLICT);
      await appendEvent(tx, companyId, {
        kind: "trip_updated",
        tripId: id,
        consignmentId: carried.length === 1 ? carried[0]!.id : null,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: {},
          reason: why,
          summary: `Goods of ${Math.round(release.goodsCzk).toLocaleString("en-GB")} CZK released above ${trip.haulierName}'s cover of ${Math.round(release.limitCzk).toLocaleString("en-GB")} CZK: ${why}`,
          answer: answerOf(`Released above cover · ${trip.ref}`, `/trucking/trips/${id}`, told, actor.userID, handlers),
        },
      });
    });
    return this.get(actor, id);
  }

  /**
   * Any user - a dispatcher cancels or swaps the haulier (Owl Council 3, M2 · R6, D7) - with the
   * reason and its cause; HAULIER counts on the haulier's scorecard. Refused after the pick-up. The
   * consignment goes back to BOOKED (a swap then plans it with the next haulier); the haulier's link
   * is revoked and the buy lines removed.
   */
  /**
   * A manager records what a full-truck trip that did not run as booked costs (Owl Council 3, R7 · H6):
   * a cancelled trip - what the haulier invoices instead of its price - or goods returned after
   * loading - what it invoices on top. Either way what the customer is charged, and a reason. The
   * job's buying row and a selling line follow; the haulier's part is what its invoice is matched
   * against, and is fixed once the trip is on a haulier invoice.
   */
  async setCharges(actor: Actor, id: string, input: { haulier?: ChargeInput | null; customer?: ChargeInput | null; reason?: unknown; version?: unknown }): Promise<TripDetail> {
    requireManager(actor.role, "record charges for a cancelled trip or a return");
    const companyId = actor.companyID;
    const trip = await this.load(companyId, id);
    if (!Number.isInteger(input.version) || input.version !== trip.version) throw APIError.aborted(TRIP_CONFLICT);
    if (trip.kind !== "FTL") throw APIError.failedPrecondition("Charges are recorded on a full-truck trip");
    const onTrip = await consignmentRepository.findByTrip(companyId, id);
    const kind: TripChargeKind | null = trip.cancelledAt ? "CANCELLED" : onTrip?.returned ? "RETURNED" : null;
    if (!kind) throw APIError.failedPrecondition("Charges are for a cancelled trip or goods returned after loading");
    const bookingId = kind === "CANCELLED" ? (trip.cancelledConsignmentId ?? onTrip?.id ?? null) : onTrip!.id;
    const c = bookingId ? (onTrip?.id === bookingId ? onTrip : await consignmentRepository.find(companyId, bookingId)) : null;
    if (!c) throw APIError.failedPrecondition("The booking this trip carried is not known: charges cannot be recorded");
    const clean = cleanCharges(input, { kind, buyCurrency: trip.buy?.currency ?? null, internal: c.internal });
    const before = trip.charges ?? null;
    const sameHaulier = JSON.stringify(before?.haulier ? { a: before.haulier.amount, c: before.haulier.currency } : null) === JSON.stringify(clean.haulier ? { a: clean.haulier.amount, c: clean.haulier.currency } : null);
    // The haulier's part is what its invoice is matched against: fixed once the trip is on one that is not rejected.
    const assertNotInvoiced = async (reader?: Tx) => {
      const used = (await haulierInvoiceRepository.targetUses(companyId, [{ kind: "TRIP", id }], undefined, reader)).find((u) => u.status !== "REJECTED");
      if (used) throw APIError.failedPrecondition(`The trip is on haulier invoice ${used.invoiceNumber}: the haulier's charge can no longer change`);
    };
    if (!sameHaulier) await assertNotInvoiced();
    const today = businessDay(new Date());
    const money = async (m: { amount: number; currency: "CZK" | "EUR" } | null): Promise<ChargeMoney | null> =>
      m ? { ...m, amountCzk: m.currency === "CZK" ? m.amount : (await manualSnapshot(m.amount, m.currency, clean.reason, null, today)).totalCzk } : null;
    const by = await userName(actor.userID);
    const charges: TripCharges = {
      kind,
      haulier: sameHaulier && before ? before.haulier : await money(clean.haulier),
      customer: await money(clean.customer),
      reason: clean.reason,
      by,
      at: new Date().toISOString(),
      consignmentId: c.id,
      consignmentRef: c.ref,
    };
    await inTx(async (tx) => {
      // The haulier's invoice lock first (step 0 of the one lock order, services/lockOrder.ts), as an invoice save takes
      // it before it writes its lines: an invoice entered after the check above holds the trip by now, and is seen here.
      if (!sameHaulier) {
        await haulierInvoiceRepository.lockHaulier(tx, companyId, trip.haulierCustomerId);
        await assertNotInvoiced(tx);
      }
      // The job's consignments before the trip (the one lock order, services/lockOrder.ts): a return's notice is taken off below.
      await lockJob(tx, companyId, c.shipmentId);
      const row = await tripRepository.update(tx, companyId, id, { charges }, { version: trip.version });
      if (!row) throw APIError.aborted(TRIP_CONFLICT);
      // The job's buying row follows the haulier's part (a job billed internally keeps it in Trucking's ledger).
      const owes = [owed(actor, c, "costs", customerChargeCosts(id, trip.ref, charges))];
      if (!c.internal) owes.unshift(owed(actor, c, "costs", buyCosts(row)));
      await truckingOutboxRepository.enqueue(tx, companyId, owes);
      if (kind === "RETURNED") await consignmentRepository.removeNotices(tx, companyId, c.id, [`returned:${c.id}`]);
      // The charges of a trip cancelled after the haulier confirmed are recorded: the notice has its answer (Test Council S8-Q3).
      else await consignmentRepository.removeNotices(tx, companyId, c.id, [cancelChargesNoticeKey(id)]);
      await appendEvent(tx, companyId, {
        kind: "trip_charges_set",
        tripId: id,
        consignmentId: c.id,
        customerId: trip.haulierCustomerId,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: { charges: { before, after: charges } },
          reason: clean.reason,
          summary: `${CHARGE_LABEL[kind]} on trip ${trip.ref}: ${chargesText(charges)} — ${clean.reason}`,
        },
      });
    });
    await deliverDue(c.id);
    return this.get(actor, id);
  }

  /**
   * `noShow`: the haulier did not come (Test Council S9-04) - recorded with this cancel or swap, on this trip, so
   * the no-show stays with the haulier taken off and can never land on the one that replaces it.
   */
  async cancel(actor: Actor, id: string, reason: unknown, cause: unknown, swap = false, noShow = false): Promise<TripDetail> {
    const why = cleanReason(reason, swap ? "a reason for the swap" : "a reason for the cancellation");
    const because = cleanCancelCause(cause);
    const companyId = actor.companyID;
    const trip = await this.load(companyId, id);
    if (trip.cancelledAt) throw APIError.failedPrecondition("The trip is already cancelled");
    if (swap && trip.kind !== "FTL") throw APIError.failedPrecondition("An LTL trip's haulier is changed by cancelling the trip: its legs go back to the planning board");
    if (noShow && trip.kind !== "FTL") throw APIError.failedPrecondition("Record a pick-up run that did not come on its consignments (New exception: Haulier did not come)");
    if (trip.kind !== "FTL") return this.cancelLtl(actor, trip, why, because);
    const c = await consignmentRepository.findByTrip(companyId, id);
    if (c?.pickedUpAt) throw APIError.failedPrecondition("The goods are picked up: the trip can no longer be cancelled");
    // Loaded only when a no-show is recorded: the exceptions bring the documents store with them.
    const exceptions = noShow ? (await import("./exception.service")).exceptionService : null;
    if (exceptions) {
      if (because !== "HAULIER") throw APIError.invalidArgument("A haulier that did not come let us down: choose that as the cause");
      if (!c || !trip.orderSentAt) throw APIError.failedPrecondition(`${trip.haulierName} was not ordered to come: its transport order was never sent`);
      if (await exceptions.hasNoShow(companyId, c.id, id)) throw APIError.failedPrecondition(`${trip.haulierName} is already recorded as not having come for ${c.ref}`);
    }
    const by = await userName(actor.userID);
    const { marginFloor } = await settingsService.get(companyId);
    // Back to Booked, its buy estimate is the next haulier's, not the one taken off (rated before the locks).
    const estBuyCzk = c && !c.cancelledAt ? await consignmentService.estimateWithout(companyId, c, trip.haulierCustomerId) : null;
    await inTx(async (tx) => {
      const now = new Date();
      // The job's consignments before the trip, as the haulier's Confirm on its link and every stamp take them
      // (the one lock order, services/lockOrder.ts; Test Council S13-01, S8-13): a swap at the moment the haulier
      // confirms now waits its turn and is refused plainly, instead of a database deadlock.
      if (c) await lockJob(tx, companyId, c.shipmentId);
      const row = await tripRepository.update(
        tx,
        companyId,
        id,
        { cancelledAt: now, cancelledBy: by, cancelReason: why, cancelCause: because, status: "CANCELLED", cancelledConsignmentId: c?.id ?? null },
        { live: true, version: trip.version },
      );
      if (!row) throw APIError.aborted(TRIP_CONFLICT);
      await tripRepository.revokeLinks(tx, companyId, id);
      await consignmentRepository.retireLegs(tx, companyId, id);
      if (c && !c.cancelledAt) {
        const back = await consignmentRepository.update(
          tx,
          companyId,
          c.id,
          { tripId: null, confirmedAt: null, confirmedBy: null, status: "BOOKED", estBuyCzk, belowFloor: marginOf(c.sellCzk, estBuyCzk, marginFloor).belowFloor },
          { tripId: id, beforePickup: true },
        );
        if (!back) throw APIError.aborted("The consignment was picked up or changed meanwhile. Reload and try again.");
      }
      await appendEvent(tx, companyId, {
        kind: "trip_cancelled",
        tripId: id,
        consignmentId: c?.id ?? null,
        customerId: trip.haulierCustomerId,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: { status: { before: trip.status, after: "CANCELLED" } },
          reason: why,
          summary: swap
            ? `${trip.haulierName} taken off trip ${trip.ref} to swap the haulier (${TRIP_CANCEL_CAUSE_LABEL[because]}): ${why}`
            : `Trip ${trip.ref} with ${trip.haulierName} cancelled (${TRIP_CANCEL_CAUSE_LABEL[because]}): ${why}`,
          facts: { cause: because, swap },
        },
      });
      if (c) await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "costs", noCosts(tripSourceRef(id)))]);
      // The haulier taken off had confirmed: its "Haulier confirmed" leaves the job's timeline, as a
      // voided confirmation does (Test Council S8-09: it stayed until the next haulier confirmed).
      if (c?.confirmedAt) await truckingOutboxRepository.enqueue(tx, companyId, [owed(actor, c, "stamp", { stamp: "confirmed", at: c.confirmedAt.toISOString(), voided: true })]);
      // And somebody is asked for the cancellation charges (S8-Q3).
      if (c && !c.cancelledAt && trip.confirmedAt && because !== "HAULIER") {
        await consignmentService.addNotice(tx, c, cancelChargesNotice(trip, now), { kind: "consignment_updated", summary: `Trip ${trip.ref} cancelled after the haulier confirmed: the cancellation charges are to be recorded, or none`, by });
      }
      // The no-show of the haulier taken off, with the same reason, in the same transaction (Test Council S9-04).
      if (exceptions && c) await exceptions.recordNoShowInTx(tx, actor, c, row, by, why);
    });
    if (c) await deliverDue(c.id);
    return this.get(actor, id);
  }

  /**
   * An LTL trip is cancelled until the truck leaves: its legs go back to the planning board
   * (open), its job cost lines are removed, our warehouse is told the trip is off, and the
   * haulier's link is revoked.
   */
  private async cancelLtl(actor: Actor, trip: TruckingTripRecord, why: string, because: TripCancelCause): Promise<TripDetail> {
    const companyId = actor.companyID;
    if (trip.departedAt) throw APIError.failedPrecondition("The truck has left: the trip can no longer be cancelled");
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      // The run's consignments, then the trip (the one lock order, services/lockOrder.ts).
      const locked = (await lockTripCargo(tx, companyId, [trip.id])).trips[0];
      if (!locked || locked.cancelledAt || locked.version !== trip.version || locked.departedAt) throw APIError.aborted(TRIP_CONFLICT);
      const legs = await legRepository.forTrips(companyId, [trip.id], tx);
      for (const l of legs) await legRepository.update(tx, companyId, l.id, { tripId: null, status: "OPEN", costShareCzk: null }, { tripId: trip.id });
      const row = await tripRepository.update(
        tx,
        companyId,
        trip.id,
        { cancelledAt: new Date(), cancelledBy: by, cancelReason: why, cancelCause: because, status: "CANCELLED" },
        { live: true },
      );
      if (!row) throw APIError.aborted(TRIP_CONFLICT);
      await tripRepository.revokeLinks(tx, companyId, trip.id);
      await ltlTrips.settle(tx, actor, row);
      await ltlTrips.refreshStatuses(tx, companyId, [...new Set(legs.map((l) => l.consignmentId))]);
      // The legs no longer name the trip: its consignments' history says who took them off it, and when.
      for (const l of legs) await appendEvent(tx, companyId, legEvent(row, l, { by, userId: actor.userID }, "off"));
      await appendEvent(tx, companyId, {
        kind: "trip_cancelled",
        tripId: trip.id,
        customerId: trip.haulierCustomerId,
        byUserId: actor.userID || null,
        byName: by,
        payload: {
          changes: { status: { before: trip.status, after: "CANCELLED" } },
          reason: why,
          summary: `Trip ${trip.ref} with ${trip.haulierName} cancelled (${TRIP_CANCEL_CAUSE_LABEL[because]}): ${why}; ${legs.length} leg${legs.length === 1 ? "" : "s"} back to planning`,
          facts: { cause: because, swap: false },
        },
      });
    });
    await deliverDue();
    return this.get(actor, trip.id);
  }
}

export const tripService = new TripService();

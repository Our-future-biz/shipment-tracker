import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { isUuid } from "../../../lib/uuid";
import { db, type Tx } from "../db/db";
import type { AgentBookingsWaiting, AgentBookingToDecide, RequestScreening } from "../interfaces/interfaces";
import { adrOf, boxFigures, countedFigures } from "../lib/boxUtilization";
import { chargeItem, acceptRefusal, acceptRoleRefusal, bookingAdr, declaredGoods, notCountedWhy, packingGroupOf, refusalReasonProblem, shipmentOfBooking } from "../lib/coLoadingBooking";
import { closedByCutoff, linkAsksReason, linkRefusal } from "../lib/coLoadingSailing";
import { canManageServices } from "../lib/coLoadingService";
import { userNameOf } from "../lib/userName";
import { coLoadingAgentBookingRepository as bookings } from "../repositories/coLoadingAgentBooking.repository";
import { coLoadingSailingRepository as sailings } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingAgentBookingRecord } from "../schemas/coLoadingAgentBooking.schema";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { sentences } from "../lib/coLoadingAgentRecord";
import { coLoadingAgentRecordService } from "./coLoadingAgentRecord.service";
import { inChargeOf, requireScreened, moneyOfRequest, screeningOfRequest } from "./coLoadingRequestAccept";
import { backInBox } from "./coLoadingRollShared";
import { rightNow } from "../lib/coLoadingClock";
import { coLoadingTodoService } from "./coLoadingTodo.service";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { inBox } from "./coLoadingWaiting";
import { shipmentService } from "./shipment.service";
import { deliverShipmentPushes, oweAgentCharges } from "./shipmentPush.service";

// Our people's answer to a handling agent's booking (owner's request, 29 Dec 2026): accepted, it becomes a shipment in
// the box - a new one, or the shipment it names - and refused, it leaves the box with the reason. Open to whoever
// may link shipments, routed cargo to managers only; the agent's account is refused it by its guard (lib/agentRole).

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

/** Undoes the transaction that would have accepted the booking. */
const LINKED_MEANWHILE = "The shipment was linked to a sailing meanwhile: the booking was not accepted. Look again.";
const TAKEN_OFF_MEANWHILE = "The shipment was taken off this sailing meanwhile: the booking was not accepted. Look again.";
const SHIPMENT_DELETED = "The shipment this booking names was deleted: the booking can only be refused.";

/** Refuses whoever may not accept a booking of this kind. */
function requireMayAccept(kind: string, actor: { role: string }): void {
  const refusal = acceptRoleRefusal(kind, canManageServices(actor.role));
  if (refusal) throw APIError.permissionDenied(refusal);
}

class CoLoadingBookingDecisionService {
  /** The sailing's bookings that wait, the oldest first - also those that take no room any more, so that they can be refused. */
  async waiting(sailingId: string, companyId: string): Promise<AgentBookingToDecide[]> {
    const sailing = isUuid(sailingId) ? await sailings.get(sailingId, companyId) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    const rows = (await bookings.waitingOf([sailing.id], companyId)).get(sailing.id) ?? [];
    if (rows.length === 0) return [];
    const [cargo, names] = await Promise.all([sailings.cargoOfShipments(rows.flatMap((b) => b.shipmentId ?? []), companyId), this.agentNames(rows)]);
    return rows.map((b): AgentBookingToDecide => {
      const own = b.shipmentId ? cargo.get(b.shipmentId) : undefined;
      const figures = own ? countedFigures(own) : null;
      return {
        ...inBox(b),
        more: b.more ?? null,
        agentName: names.get(b.agentCustomerId) ?? "",
        cargoDescription: b.cargoDescription,
        charges: b.charges.map(chargeItem),
        chargesLog: b.chargesLog,
        notCounted: notCountedWhy(sailing, b) ?? "",
        shipment: b.shipmentId && figures ? { id: b.shipmentId, colli: figures.colli, weightKg: figures.weightKg, volumeCbm: figures.volumeCbm } : null,
        inBox: !!own && b.onSailingId === sailing.id,
        declaredGoods: own ? declaredGoods(b, own.cargoDimensions) : "none",
        ownAdr: own ? adrOf(own.cargoDimensions) : [],
        bookedAt: b.createdAt.toISOString(),
        updatedAt: b.updatedAt.toISOString(),
      };
    });
  }

  async screeningOf(id: string, companyId: string): Promise<RequestScreening> {
    const booking = await this.found(id, companyId);
    const [screening, money] = await Promise.all([screeningOfRequest(booking, companyId), moneyOfRequest(booking.charges, booking.agentCustomerId)]);
    return { ...screening, money };
  }

  private async agentNames(rows: readonly { agentCustomerId: string }[]): Promise<Map<string, string>> {
    try {
      const { customers: found } = await customers._internalCustomerRefs({ customerIds: [...new Set(rows.map((b) => b.agentCustomerId))] });
      return new Map(found.map((c) => [c.id, c.companyName]));
    } catch (err) {
      // The booking is decided without it: who booked it is said beside.
      log.warn(err, "Co-Loading: the agents' companies were not read");
      return new Map();
    }
  }

  /** The bell: who hears of a service's agent (coLoadingAgentRecord.service hearer), and whoever has a shipment a booking names in charge. */
  async waitingFor(actor: Actor): Promise<AgentBookingsWaiting[]> {
    const rows = await bookings.waitingSailings(actor.companyID, await coLoadingAgentRecordService.hearer(actor));
    return rows.map((r) => ({ sailingId: r.sailingId, serviceId: r.serviceId, sailing: [r.vessel, r.voyage].filter(Boolean).join(" "), service: r.service, waiting: r.waiting, dangerous: r.dangerous, since: r.since.toISOString() }));
  }

  /**
   * Accepts a booking: it becomes a shipment in the box. `reason`: asked once the sailing is closed for cargo, as for a
   * shipment linked then. `notes`: what could not be written with it, each a sentence; the booking is accepted either way.
   * One whose shipment is in this box already, linked by hand, is only answered (acceptInBox). `personInCharge` and
   * `screeningReason`: coLoadingRequestAccept.
   */
  async accept(id: string, expected: string, said: { reason?: string; personInCharge?: string; screeningReason?: string }, actor: Actor): Promise<{ shipmentId: string; jobNumber: string; notes: string[] }> {
    const { companyID: companyId, userID } = actor;
    const booking = await this.found(id, companyId);
    requireMayAccept(booking.kind, actor);
    const sailing = await sailings.get(booking.sailingId, companyId);
    if (!sailing) throw APIError.notFound("Sailing not found");
    const [on] = booking.shipmentId ? await sailings.sailingsOf([booking.shipmentId], companyId) : [];
    if (booking.shipmentId && on?.sailingId === sailing.id) return this.acceptInBox(booking, booking.shipmentId, expected, sailing, actor);
    const service = await coLoadingServiceService.requireOpen(sailing.serviceId, companyId);
    const note = (said.reason ?? "").trim();
    const screened = await requireScreened(booking, said.screeningReason, actor);
    const by = { id: userID, name: await userNameOf(userID) };
    const held = async (tx: Parameters<typeof bookings.hold>[0]) => {
      const now = await bookings.hold(tx, booking, expected);
      if (typeof now === "string") throw this.outcome(now);
      const refused = acceptRefusal(now.sailing.stage, note, closedByCutoff(now.sailing, rightNow()));
      if (refused) throw APIError.failedPrecondition(refused);
      return now;
    };
    const taken = async (tx: Parameters<typeof bookings.hold>[0], now: Awaited<ReturnType<typeof held>>, shipment: { id: string; jobNumber: string }) => {
      if (!(await bookings.accept(tx, now, shipment, linkAsksReason(now.sailing, rightNow()) ? note : "", by))) throw APIError.alreadyExists(LINKED_MEANWHILE);
      await this.answered(tx, booking, sailing, shipment, "", actor, by, screened);
    };

    let shipment: { id: string; jobNumber: string };
    let behind: { id: string; jobNumber: string; masterJobId: string }[] = [];
    if (booking.shipmentId) {
      const [named] = await sailings.shipmentsToLink([booking.shipmentId], companyId);
      if (!named) throw APIError.failedPrecondition(SHIPMENT_DELETED);
      const refusal = linkRefusal({ ...named, onSailing: on ? { id: on.sailingId, name: [on.vessel, on.voyage].filter(Boolean).join(" ") } : null }, service.serviceName, sailing.id, service.mode, service.direction);
      if (refusal) throw APIError.failedPrecondition(refusal);
      shipment = { id: named.id, jobNumber: named.jobNumber };
      // One left behind of its Master Job is in the box again, as when it is linked by hand (coLoadingRoll link).
      behind = await sailings.leftBehindAmong([named.id], companyId);
      await db.transaction(async (tx) => taken(tx, await held(tx), shipment));
    } else {
      const values = shipmentOfBooking({ ...booking, weightKg: Number(booking.weightKg), volumeCbm: Number(booking.volumeCbm) }, service, sailing);
      const personInCharge = await inChargeOf(said.personInCharge, service.coordinatorIds, actor);
      let now: Awaited<ReturnType<typeof held>>;
      // Created with no role given: the app's own create, which takes the agent's company as Customer though it has no Customer role.
      const made = await shipmentService.create(companyId, { ...values, personInCharge }, userID, {
        within: {
          before: async (tx) => {
            now = await held(tx);
          },
          after: async (tx, created) => {
            await taken(tx, now, created);
            if (booking.charges.length > 0) await oweAgentCharges(tx, { companyId, shipmentId: created.id, userId: userID, role: actor.role }, booking.id);
          },
        },
      });
      shipment = { id: made.shipment.id, jobNumber: made.shipment.jobNumber };
      // Its cost lines, straight away; what cannot go now is retried (shipmentPush). Never throws.
      if (booking.charges.length > 0) await deliverShipmentPushes(shipment.id);
    }
    await coLoadingSailingService.boxTouched(sailing.id, companyId, [shipment.id]);
    const notes: string[] = [];
    await backInBox(behind, actor, notes);
    if (booking.shipmentId) await this.writeDeclaredGoods(booking, shipment, actor, notes);
    await coLoadingTodoService.keep(sailing.id, notes, actor);
    return { shipmentId: shipment.id, jobNumber: shipment.jobNumber, notes };
  }

  /**
   * Accepts a booking whose shipment one of our people put in this box by hand: it takes its room there already, so only the
   * answer is written, for the agent to read - at any stage, and on a closed service. It could only be refused before, and
   * the agent read "Refused" of cargo that is in the box.
   */
  private async acceptInBox(booking: CoLoadingAgentBookingRecord, shipmentId: string, expected: string, sailing: CoLoadingSailingRecord, actor: Actor): Promise<{ shipmentId: string; jobNumber: string; notes: string[] }> {
    const [named] = await sailings.shipmentsToLink([shipmentId], actor.companyID);
    if (!named) throw APIError.failedPrecondition(SHIPMENT_DELETED);
    const shipment = { id: named.id, jobNumber: named.jobNumber };
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    await db.transaction(async (tx) => {
      const now = await bookings.hold(tx, booking, expected);
      if (typeof now === "string") throw this.outcome(now);
      if (now.sailing.id !== sailing.id || !(await bookings.acceptInBox(tx, now, shipment, by))) throw APIError.aborted(TAKEN_OFF_MEANWHILE);
      await this.answered(tx, booking, sailing, shipment, "", actor, by);
    });
    const notes: string[] = [];
    await this.writeDeclaredGoods(booking, shipment, actor, notes);
    await coLoadingTodoService.keep(sailing.id, notes, actor);
    return { shipmentId: shipment.id, jobNumber: shipment.jobNumber, notes };
  }

  /**
   * The dangerous goods the agent declared on one of our shipments, onto that shipment (lib/coLoadingBooking declaredGoods):
   * they were kept with the booking only, and the box went on saying "not dangerous". Through the shipment's own rules, once
   * the booking is accepted: what is not written is said, with the goods, for a person to enter.
   */
  private async writeDeclaredGoods(booking: CoLoadingAgentBookingRecord, shipment: { id: string; jobNumber: string }, actor: Actor, notes: string[]): Promise<void> {
    if (!booking.dangerous) return;
    const goods = bookingAdr(booking);
    const job = shipment.jobNumber || "The shipment";
    try {
      const own = await shipmentService.getById(shipment.id, actor.companyID);
      if (!own) throw APIError.notFound("it was not found.");
      const lines = own.cargoDimensions ?? [];
      const does = declaredGoods(booking, lines);
      if (does === "none") return;
      if (does === "differs") {
        notes.push(`${job} names ${adrOf(lines).join(", ")}, the agent declared ${goods}: check with the agent which is right, and correct the shipment.`);
        return;
      }
      const [line] = lines;
      const group = packingGroupOf(booking);
      const adr = { adrUn: booking.adrUn, adrClass: booking.adrClass, ...(group ? { adrPackingGroup: group } : {}) };
      // With no line to put them on, a new one: its colli are the shipment's, its weight and volume stay the shipment's totals.
      const blank = { pieces: String(boxFigures({ ...own, cargoDimensions: [], containers: own.containers ?? [] }).colli || booking.colli), lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", volumePerPcM3: "", packageType: "", stackable: "" };
      const data = does === "write" ? { dangerous: "Yes", cargoDimensions: [{ ...(line ?? blank), ...adr }] } : { dangerous: "Yes" };
      await shipmentService.update(shipment.id, actor.companyID, data, actor.userID, actor.role, undefined, undefined, does === "write" ? { expectedCargoDimensions: lines } : {});
      if (does === "write" && booking.adrProperName) notes.push(`${job}: the proper shipping name the agent declared is ${booking.adrProperName}. Add it to the cargo description, where the papers take it from.`);
      if (does === "mark") notes.push(`${job} is marked as dangerous goods. It has several cargo lines: put ${goods} on the right one.`);
    } catch (err) {
      const why = err instanceof APIError ? err.message : "it could not be saved.";
      notes.push(`${job}: the dangerous goods the agent declared, ${goods}, were not written to it - ${why.replace(/\.$/, "")}. Enter them on the shipment.`);
      if (!(err instanceof APIError)) log.warn(err, "Co-Loading: an accepted booking's dangerous goods were not written to its shipment", { shipmentId: shipment.id });
    }
  }

  /** Refuses a booking with the reason, kept with the booking: it leaves the box. At any stage, as it frees its room. */
  async refuse(id: string, expected: string, reason: string, actor: Actor): Promise<void> {
    const problem = refusalReasonProblem(reason);
    if (problem) throw APIError.invalidArgument(problem);
    const booking = await this.found(id, actor.companyID);
    const jobNumber = booking.shipmentId ? ((await sailings.shipmentsToLink([booking.shipmentId], actor.companyID))[0]?.jobNumber ?? "") : "";
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const sailing = await sailings.get(booking.sailingId, actor.companyID);
    const outcome = await bookings.refuse(booking, expected, reason.trim(), jobNumber, by, async (tx) => {
      if (sailing) await this.answered(tx, booking, sailing, booking.shipmentId ? { id: booking.shipmentId, jobNumber } : null, reason.trim(), actor, by);
    });
    if (outcome !== "refused") throw this.outcome(outcome);
  }

  /** Our answer, in the record the agent reads, written with it: accepted, or - with the reason - refused. */
  private answered(tx: Tx, booking: CoLoadingAgentBookingRecord, sailing: CoLoadingSailingRecord, shipment: { id: string; jobNumber: string } | null, refused: string, actor: Actor, by: { name: string }, screened = ""): Promise<void> {
    const what = shipment?.jobNumber || [booking.shipper, booking.reference && `ref. ${booking.reference}`, `${booking.colli} colli`].filter(Boolean).join(", ");
    const words = refused ? { text: sentences(`Refused the agent's booking of ${what}`, refused), agentText: sentences(`Your booking of ${what} was refused`, refused), atOnce: true } : { text: sentences(`Accepted the agent's booking: ${what}`, screened), agentText: `Your booking is accepted: ${what}` };
    return coLoadingAgentRecordService.answered(tx, { serviceId: sailing.serviceId, agentCustomerId: booking.agentCustomerId, sailingId: sailing.id, shipmentIds: shipment ? [shipment.id] : [], ...words }, actor, by);
  }

  private async found(id: string, companyId: string): Promise<CoLoadingAgentBookingRecord> {
    const booking = isUuid(id) ? await bookings.getOfCompany(id, companyId) : null;
    if (!booking) throw APIError.notFound("Booking not found");
    return booking;
  }

  private outcome(why: "gone" | "decided" | "changed"): APIError {
    if (why === "gone") return APIError.notFound("Sailing not found");
    if (why === "decided") return APIError.failedPrecondition("This booking no longer waits: it was accepted, refused or withdrawn meanwhile.");
    return APIError.aborted("The agent changed this booking meanwhile, so nothing was saved: look at it as it is now.");
  }
}

export const coLoadingBookingDecisionService = new CoLoadingBookingDecisionService();

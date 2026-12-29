import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { customers } from "~encore/clients";
import { userEmailOf } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import { db } from "../db/db";
import type { AgentBookingsWaiting, AgentBookingToDecide } from "../interfaces/interfaces";
import { boxFigures } from "../lib/boxUtilization";
import { acceptRefusal, notCountedWhy, refusalReasonProblem, shipmentOfBooking } from "../lib/coLoadingBooking";
import { linkRefusal } from "../lib/coLoadingSailing";
import { canManageServices } from "../lib/coLoadingService";
import { userNameOf } from "../lib/userName";
import { coLoadingAgentBookingRepository as bookings } from "../repositories/coLoadingAgentBooking.repository";
import { coLoadingSailingRepository as sailings } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingAgentBookingRecord } from "../schemas/coLoadingAgentBooking.schema";
import { backInBox } from "./coLoadingRoll.service";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { inBox } from "./coLoadingWaiting";
import { shipmentService } from "./shipment.service";
import { deliverShipmentPushes, oweAgentCharges } from "./shipmentPush.service";

// Our people's answer to a handling agent's booking (owner's request, 29 Dec 2026): accepted, it becomes a shipment in
// the box - a new one, or the shipment it names - and refused, it leaves the box with the reason. Open to whoever
// may link shipments; the agent's account is refused it by its guard (lib/agentRole).

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

/** Undoes the transaction that would have accepted the booking. */
const LINKED_MEANWHILE = "The shipment was linked to a sailing meanwhile: the booking was not accepted. Look again.";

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
      const figures = own ? boxFigures(own) : null;
      return {
        ...inBox(b),
        agentName: names.get(b.agentCustomerId) ?? "",
        cargoDescription: b.cargoDescription,
        charges: b.charges.map((c) => ({ type: c.type, what: c.what, amount: c.amount, currency: c.currency })),
        notCounted: notCountedWhy(sailing, b) ?? "",
        shipment: b.shipmentId && figures ? { id: b.shipmentId, colli: figures.colli, weightKg: figures.weightKg, volumeCbm: figures.volumeCbm } : null,
        bookedAt: b.createdAt.toISOString(),
        updatedAt: b.updatedAt.toISOString(),
      };
    });
  }

  private async agentNames(rows: readonly { agentCustomerId: string }[]): Promise<Map<string, string>> {
    const ids = [...new Set(rows.map((b) => b.agentCustomerId))];
    const found = await Promise.all(
      ids.map(async (id): Promise<[string, string]> => {
        try {
          return [id, (await customers.customerGet({ id })).customer.companyName];
        } catch (err) {
          // The booking is decided without it: who booked it is said beside.
          log.warn(err, "Co-Loading: an agent's company was not read", { agentCustomerId: id });
          return [id, ""];
        }
      }),
    );
    return new Map(found);
  }

  /** The bell: a manager hears of every sailing's waiting bookings, anybody else of those of a sailing or service they made. */
  async waitingFor(actor: Actor): Promise<AgentBookingsWaiting[]> {
    const rows = await bookings.waitingSailings(actor.companyID, canManageServices(actor.role) ? null : actor.userID);
    return rows.map((r) => ({ sailingId: r.sailingId, serviceId: r.serviceId, sailing: [r.vessel, r.voyage].filter(Boolean).join(" "), service: r.service, waiting: r.waiting, since: r.since.toISOString() }));
  }

  /**
   * Accepts a booking: it becomes a shipment in the box. `reason`: asked once the sailing is closed for cargo, as for a
   * shipment linked then. `notes`: what could not be written with it, each a sentence; the booking is accepted either way.
   */
  async accept(id: string, expected: string, reason: string | undefined, actor: Actor): Promise<{ shipmentId: string; jobNumber: string; notes: string[] }> {
    const { companyID: companyId, userID } = actor;
    const booking = await this.found(id, companyId);
    const sailing = await sailings.get(booking.sailingId, companyId);
    if (!sailing) throw APIError.notFound("Sailing not found");
    const service = await coLoadingServiceService.requireOpen(sailing.serviceId, companyId);
    const note = (reason ?? "").trim();
    const by = { id: userID, name: await userNameOf(userID) };
    const held = async (tx: Parameters<typeof bookings.hold>[0]) => {
      const now = await bookings.hold(tx, booking, expected);
      if (typeof now === "string") throw this.outcome(now);
      const refused = acceptRefusal(now.sailing.stage, note);
      if (refused) throw APIError.failedPrecondition(refused);
      return now;
    };
    const taken = async (tx: Parameters<typeof bookings.hold>[0], now: Awaited<ReturnType<typeof held>>, shipment: { id: string; jobNumber: string }) => {
      if (!(await bookings.accept(tx, now, shipment, note, by))) throw APIError.alreadyExists(LINKED_MEANWHILE);
    };

    let shipment: { id: string; jobNumber: string };
    let behind: { id: string; jobNumber: string }[] = [];
    if (booking.shipmentId) {
      const [[named], [on]] = await Promise.all([sailings.shipmentsToLink([booking.shipmentId], companyId), sailings.sailingsOf([booking.shipmentId], companyId)]);
      if (!named) throw APIError.failedPrecondition("The shipment this booking names was deleted: the booking can only be refused.");
      const refusal = linkRefusal({ ...named, onSailing: on ? { id: on.sailingId, name: [on.vessel, on.voyage].filter(Boolean).join(" ") } : null }, service.serviceName, sailing.id, service.mode, service.direction);
      if (refusal) throw APIError.failedPrecondition(refusal);
      shipment = { id: named.id, jobNumber: named.jobNumber };
      // One left behind of its Master Job is in the box again, as when it is linked by hand (coLoadingRoll link).
      behind = await sailings.leftBehindAmong([named.id], companyId);
      await db.transaction(async (tx) => taken(tx, await held(tx), shipment));
    } else {
      const values = shipmentOfBooking({ ...booking, weightKg: Number(booking.weightKg), volumeCbm: Number(booking.volumeCbm) }, service, sailing);
      // Whoever accepts it has it in charge, as a new shipment's creator does; a superadmin is no one's person in charge.
      const personInCharge = actor.role === "superadmin" ? "" : (await userEmailOf(userID)).trim().toLowerCase();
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
    return { shipmentId: shipment.id, jobNumber: shipment.jobNumber, notes };
  }

  /** Refuses a booking with the reason, kept with the booking: it leaves the box. At any stage, as it frees its room. */
  async refuse(id: string, expected: string, reason: string, actor: Actor): Promise<void> {
    const problem = refusalReasonProblem(reason);
    if (problem) throw APIError.invalidArgument(problem);
    const booking = await this.found(id, actor.companyID);
    const jobNumber = booking.shipmentId ? ((await sailings.shipmentsToLink([booking.shipmentId], actor.companyID))[0]?.jobNumber ?? "") : "";
    const outcome = await bookings.refuse(booking, expected, reason.trim(), jobNumber, { id: actor.userID, name: await userNameOf(actor.userID) });
    if (outcome !== "refused") throw this.outcome(outcome);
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

import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { shipments } from "~encore/clients";
import type { Actor } from "../../../lib/rbac";
import { consignmentPickupDecision, tripPlateDecision, type PushDecision, type ShipmentChanges } from "../../../lib/shipmentPush";
import { consignmentRepository } from "../repositories/consignment.repository";
import { followJobNumber } from "../repositories/consignmentJobNumber.repository";
import { appendEvent } from "../repositories/event.repository";
import { inTx } from "../db/db";
import { userName } from "../lib/users";
import { tripRepository } from "../repositories/trip.repository";
import { consignmentService } from "./consignment.service";
import { tripService } from "./trip.service";

// What a person changed on a job in Shipments, taken by its consignments (lib/shipmentPush): the
// pick-up date, and the tractor plate of an FTL trip. Each change goes through Trucking's own edit
// (with its rules); a consignment that holds its own value, or may not change any more, keeps it
// and says why - the job's save in Shipments never fails because of it. Idempotent: a change
// taken already is "same" the second time.
//
// A renamed job (its letters follow the Freight Mode and Load Type in Shipments): every consignment of
// it takes the job's number as Shipments has it now - read there, not the change's copy, so a message
// that comes late or twice never puts an older number back.

/** A refusal of Trucking's own rules (kept, with its sentence); anything else is passed on to be retried. */
const isRefusal = (err: unknown) =>
  err instanceof APIError && [ErrCode.FailedPrecondition, ErrCode.InvalidArgument, ErrCode.AlreadyExists, ErrCode.NotFound].includes(err.code);

class ShipmentChangesService {
  async follow(actor: Actor, shipmentId: string, changes: ShipmentChanges): Promise<{ kept: string[] }> {
    const kept: string[] = [];
    if (changes.jobNumber) await this.followJobNumber(actor, shipmentId);
    const consignments = (await consignmentRepository.list(actor.companyID, { shipmentId })).filter((c) => !c.cancelledAt);
    for (const c of consignments) {
      const take = async (what: string, decision: PushDecision, apply: (to: string) => Promise<void>) => {
        if (decision.kind === "same") return;
        if (decision.kind === "skip") return void kept.push(`${c.ref} ${what}: ${decision.reason}`);
        try {
          await apply(decision.to);
        } catch (err) {
          if (!isRefusal(err)) throw err;
          kept.push(`${c.ref} ${what}: ${(err as APIError).message}`);
        }
      };
      if (changes.pickupDate) {
        await take("pick-up date", consignmentPickupDecision(c, changes.pickupDate), (to) => consignmentService.followJobPickupDate(actor, c, to));
      }
      // The plate of the truck that picks up an FTL consignment; a groupage one travels on its legs' trucks.
      if (changes.plateNumber && c.scope === "FTL" && c.tripId) {
        const trip = await tripRepository.find(actor.companyID, c.tripId);
        if (trip) await take("tractor plate", tripPlateDecision(trip, c, changes.plateNumber), (to) => tripService.followJobPlate(actor, trip, to));
      }
    }
    if (kept.length) log.info("trucking: a job's change in Shipments was not taken", { shipmentId, kept });
    return { kept };
  }

  /** The job's consignments take its number as Shipments has it now, each with a line in its history. */
  private async followJobNumber(actor: Actor, shipmentId: string): Promise<void> {
    const authData = { userID: actor.userID, companyID: actor.companyID, role: actor.role };
    const { shipments: found } = await shipments._internalShipmentBasics({ ids: [shipmentId] }, { authData });
    // A job deleted meanwhile: its consignments are retired by the shipment-deleted message instead.
    const jobNumber = found[0]?.jobNumber?.trim();
    if (!jobNumber) return;
    const by = await userName(actor.userID);
    await inTx(async (tx) => {
      for (const c of await followJobNumber(tx, actor.companyID, shipmentId, jobNumber)) {
        await appendEvent(tx, actor.companyID, {
          kind: "consignment_updated",
          consignmentId: c.id,
          tripId: c.tripId,
          byUserId: actor.userID || null,
          byName: by,
          payload: { changes: { jobNumber: { before: c.from, after: jobNumber } }, summary: `Job ${c.from} was renamed ${jobNumber} in Shipments` },
        });
      }
    });
  }
}

export const shipmentChangesService = new ShipmentChangesService();

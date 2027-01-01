import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { isUuid } from "../../../lib/uuid";
import type { SailingStatusResult } from "../interfaces/interfaces";
import { LINK_AT_ONCE_MAX } from "../lib/coLoadingSailing";
import { CANCELLED_STATUS, isCancelledStatus, SHIPMENT_STATUSES } from "../lib/fieldDefaults";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import { coLoadingServiceService } from "./coLoadingService.service";
import { coLoadingTodoService } from "./coLoadingTodo.service";
import { shipmentService } from "./shipment.service";

type Actor = { userID: string; companyID: string; role: string };

/** What is kept "To put right by hand" of the shipments whose status was not set. */
export const statusNotSet = (status: string, result: Pick<SailingStatusResult, "refused">): string[] => result.refused.map((r) => `${r.jobNumber}: the status "${status}" was not set - ${r.reason}`);

// The status of several shipments of a box in one step (Council Outlay 19, K2, D3): picked by a person, never worked out.
// Each is written through the shipment's own save, so its rules hold; one that refuses is named and the rest go on.
class CoLoadingStatusService {
  /** A status a box can be set to: one of the list. Not Cancelled: a cancellation asks its reason, on the shipment's page. */
  check(status: string): string {
    const picked = SHIPMENT_STATUSES.find((s) => s === status.trim());
    if (!picked) throw APIError.invalidArgument("Pick the status from the Shipment Status list.");
    if (picked === CANCELLED_STATUS) throw APIError.invalidArgument("A shipment is cancelled on its own page, with the reason.");
    return picked;
  }

  /** The ticked ones on Linked shipments. Not while the service is closed. */
  async set(sailingId: string, shipmentIds: readonly string[], status: string, actor: Actor): Promise<SailingStatusResult> {
    const picked = this.check(status);
    const ids = new Set(shipmentIds.map((id) => id.toLowerCase()));
    if (ids.size === 0) throw APIError.invalidArgument("Pick the shipments to set the status of.");
    if (ids.size > LINK_AT_ONCE_MAX) throw APIError.invalidArgument(`At most ${LINK_AT_ONCE_MAX} shipments at once.`);
    const sailing = isUuid(sailingId) ? await repo.get(sailingId, actor.companyID) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const own = (await repo.shipmentFacts(sailing.id, actor.companyID)).filter((s) => ids.has(s.id));
    if (own.length !== ids.size) throw APIError.notFound("A shipment is no longer on this sailing: no status was set. Read the list again.");
    const result = await this.write(own, picked, actor);
    await coLoadingTodoService.keep(sailing.id, statusNotSet(picked, result), actor);
    return result;
  }

  /** The box's Loaded shipments, once it has left ("Departed"'s own choice). Never throws: the stage stands. */
  async setLoaded(sailingId: string, status: string, actor: Actor): Promise<SailingStatusResult> {
    try {
      const loaded = (await repo.linksForDeparture(sailingId, actor.companyID)).filter((l) => l.loadState === "loaded" && !isCancelledStatus(l.status));
      return await this.write(loaded, status, actor);
    } catch (err) {
      log.warn(err, "Co-Loading: the loaded shipments' status could not be set", { sailingId });
      return { set: 0, refused: [{ jobNumber: "The loaded shipments", reason: "They could not be read: set their status yourself." }] };
    }
  }

  private async write(shipments: readonly { id: string; jobNumber: string; status: string }[], status: string, actor: Actor): Promise<SailingStatusResult> {
    const result: SailingStatusResult = { set: 0, refused: [] };
    for (const s of shipments) {
      if (s.status === status) continue;
      if (isCancelledStatus(s.status)) {
        result.refused.push({ jobNumber: s.jobNumber, reason: "It is cancelled: bring it back on its own page." });
        continue;
      }
      try {
        await shipmentService.update(s.id, actor.companyID, { status }, actor.userID, actor.role);
        result.set += 1;
      } catch (err) {
        if (!(err instanceof APIError)) log.warn(err, "Co-Loading: a shipment's status could not be set", { shipmentId: s.id });
        result.refused.push({ jobNumber: s.jobNumber, reason: err instanceof APIError ? err.message : "It could not be saved." });
      }
    }
    return result;
  }
}

export const coLoadingStatusService = new CoLoadingStatusService();

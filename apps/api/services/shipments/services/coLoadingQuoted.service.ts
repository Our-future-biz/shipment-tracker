import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { companyUsers, companyUsersWithRoles } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import type { QuotedSailingOutcome } from "../interfaces/interfaces";
import { countedFigures } from "../lib/boxUtilization";
import { rightNow } from "../lib/coLoadingClock";
import { quotedClosed, quotedNoRoom, quotedNote, quotedNotice, quotedSailingOf } from "../lib/coLoadingQuoted";
import { canManageServices } from "../lib/coLoadingService";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { coLoadingAgentQueueRepository } from "../repositories/coLoadingAgentQueue.repository";
import { coLoadingSailingRepository as repo, type WithinBox } from "../repositories/coLoadingSailing.repository";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingRollService } from "./coLoadingRoll.service";
import { fillOf } from "./coLoadingSailing.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { waitingInBoxes } from "./coLoadingWaiting";

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}
type Service = Awaited<ReturnType<typeof coLoadingServiceService.get>>;

/** Thrown in the linking transaction: something went into the box after it was measured. */
class BoxChanged extends Error {}

const nameOf = (s: { vessel: string; voyage: string }) => [s.vessel, s.voyage].filter(Boolean).join(" ");

// A shipment made from a Sea LCL quote that names its sailing goes on that sailing (Council Outlay 19, S6): while it is open,
// before its cut-off, and the cargo fits the planned box. Else it waits, its note saying why, and the coordinators hear of it.
class CoLoadingQuotedService {
  /** Null for a quote that names no sailing. Never throws: the shipment is made either way. */
  async put(shipment: { id: string; jobNumber: string; status?: string | null }, quote: { quoteNumber: string; data: unknown }, actor: Actor): Promise<QuotedSailingOutcome | null> {
    const wanted = quotedSailingOf(quote.data);
    if (!wanted || shipment.status === CANCELLED_STATUS) return null;
    let sailing = wanted.name;
    let coordinatorIds: string[] = [];
    let why: string;
    try {
      const [row, service] = await Promise.all([repo.get(wanted.id, actor.companyID), coLoadingServiceService.get(wanted.serviceId, actor.companyID).catch(ifMissing)]);
      if (row) sailing = nameOf(row);
      coordinatorIds = service?.coordinatorIds ?? [];
      if (!service || service.closedAt !== null) why = "the service is closed";
      else if (!row || row.serviceId !== service.id) why = "the sailing is no longer there";
      else {
        const put = await this.link(row, service, shipment.id, actor);
        if (typeof put !== "string") return { sailing, linked: true, notes: put };
        why = put;
      }
    } catch (err) {
      if (!(err instanceof APIError)) log.warn(err, "Co-Loading: a shipment made from a quote was not put on the quote's sailing", { shipmentId: shipment.id });
      // Linked all the same, and only what comes after it failed: it does not wait.
      if (await this.isOn(wanted.id, shipment.id, actor.companyID)) return { sailing, linked: true, notes: ["The shipment is on its sailing, but not everything after that worked: check its vessel and dates."] };
      why = err instanceof APIError ? err.message.replace(/\.+$/, "") : "an unexpected error occurred";
    }
    const note = quotedNote(sailing, why);
    const told = await this.wait(shipment, quote.quoteNumber, note, coordinatorIds, actor);
    return { sailing, linked: false, note, told };
  }

  private async isOn(sailingId: string, shipmentId: string, companyId: string): Promise<boolean> {
    try {
      return (await repo.boxShipments(sailingId, companyId)).some((s) => s.id === shipmentId);
    } catch {
      return false;
    }
  }

  /** What linking it had to say, once it is in the box; or why it is not put in. Measured again once when something went into the box meanwhile. */
  private async link(row: CoLoadingSailingRecord, service: Service, shipmentId: string, actor: Actor): Promise<string[] | string> {
    for (let attempt = 1; ; attempt++) {
      const closed = quotedClosed(row, rightNow());
      if (closed) return closed;
      const [planningPct, inside, waiting, cargo] = await Promise.all([
        coLoadingServiceService.planningVolumePct(actor.companyID),
        repo.boxShipments(row.id, actor.companyID),
        waitingInBoxes([row], actor.companyID, [shipmentId]),
        repo.cargoOfShipments([shipmentId], actor.companyID),
      ]);
      const own = cargo.get(shipmentId);
      const box = fillOf(row, service, planningPct, inside, waiting.get(row.id) ?? []);
      const full = quotedNoRoom(box, own ? countedFigures(own) : { volumeCbm: 0, weightKg: 0 });
      if (full) return full;
      const known = new Set(inside.map((s) => s.id));
      let shut: string | null = null;
      // Taken in turns with the handling agent's own changes of the box (holdBox), and with another shipment made from a quote.
      const within: WithinBox = async (tx, now) => {
        const held = await coLoadingAgentQueueRepository.holdBox(tx, now, actor.companyID);
        if (held.inBox.some((id) => !known.has(id))) throw new BoxChanged();
        shut = quotedClosed(now, rightNow());
        if (shut) throw APIError.failedPrecondition(shut);
      };
      try {
        return (await coLoadingRollService.link(row.id, [shipmentId], actor, undefined, undefined, within)).notes;
      } catch (err) {
        if (shut) return shut;
        if (!(err instanceof BoxChanged)) throw err;
        if (attempt === 2) return "the box was being filled by others at that moment";
      }
    }
  }

  /** Kept on the shipment for the waiting list, and said in its chat to the service's coordinators. Each on its own: one that fails is logged. True when somebody was told. */
  private async wait(shipment: { id: string; jobNumber: string }, quoteNumber: string, note: string, coordinatorIds: string[], actor: Actor): Promise<boolean> {
    try {
      await shipmentRepository.setQuotedSailingNote(shipment.id, actor.companyID, note);
    } catch (err) {
      log.warn(err, "Co-Loading: why a shipment was not put on its quote's sailing was not kept", { shipmentId: shipment.id });
    }
    try {
      if (!isUuid(actor.userID)) return false;
      const [users, withRoles] = await Promise.all([companyUsers(), companyUsersWithRoles()]);
      const notice = quotedNotice(shipment.jobNumber, quoteNumber, note, users.filter((u) => coordinatorIds.includes(u.id)), withRoles.filter((u) => canManageServices(u.role)), actor.userID);
      await shipmentCommentRepository.create({ companyId: actor.companyID, shipmentId: shipment.id, authorId: actor.userID, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) });
      return notice.tagged.length > 0;
    } catch (err) {
      log.error(err, "Co-Loading: the coordinators were not told of a shipment not put on its quote's sailing", { shipmentId: shipment.id });
      return false;
    }
  }
}

function ifMissing(err: unknown): null {
  if (err instanceof APIError && err.code === ErrCode.NotFound) return null;
  throw err;
}

export const coLoadingQuotedService = new CoLoadingQuotedService();

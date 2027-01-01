import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { companyUsers } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import type { CancelledSailing, SailingCancelResult } from "../interfaces/interfaces";
import { cancelledNotice, CANCELLED_SHOWN, cancelRefusal, movedByCancel } from "../lib/coLoadingCancel";
import { toTag } from "../lib/coLoadingRoll";
import { LINK_AT_ONCE_MAX } from "../lib/coLoadingSailing";
import { canManageServices } from "../lib/coLoadingService";
import { stuffedRefusal } from "../lib/coLoadingWarehouseRule";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { userNameOf } from "../lib/userName";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import { coLoadingAgentChargeRepository } from "../repositories/coLoadingAgentCharge.repository";
import { forgetBoard } from "./coLoadingBoardKept";
import { coLoadingAgentRecordService } from "./coLoadingAgentRecord.service";
import { coLoadingRollService } from "./coLoadingRoll.service";
import { type Actor, jobsOf, nameOf } from "./coLoadingRollShared";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { rowsOf } from "./coLoadingSailingShared";
import { coLoadingServiceService } from "./coLoadingService.service";
import { coLoadingTodoService } from "./coLoadingTodo.service";
import { waitingOn } from "./coLoadingWaiting";
import { warehouseFactsOf } from "./coLoadingWarehouseFacts";

const chunks = <T>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

// Cancelling a sailing (Council Outlay 19, K14): all its shipments go to another sailing of the service, or to the waiting
// list, with one reason - by the roll's own rules - and then the sailing goes off the board, the schedule and the quotes and
// stays in the record. What can refuse it is asked before anything moves.
class CoLoadingCancelService {
  async cancel(id: string, asked: { reason: string; toSailingId: string | null; copyFacts: boolean }, actor: Actor): Promise<SailingCancelResult> {
    const sailing = isUuid(id) ? await repo.get(id, actor.companyID) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    const service = await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const reason = asked.reason.trim();
    const judged = (stage: string, waitingBookings: number) => {
      const refusal = cancelRefusal({ stage, waitingBookings }, reason, canManageServices(actor.role));
      if (refusal && "denied" in refusal) throw APIError.permissionDenied(refusal.denied);
      if (refusal) throw APIError.failedPrecondition(refusal.refused);
    };
    judged(sailing.stage, (await waitingOn([sailing], actor.companyID)).get(sailing.id)?.toAnswer ?? 0);

    const linked = await repo.boxShipments(sailing.id, actor.companyID);
    const rows = rowsOf(service, linked);
    // A cancelled shipment, and one the box is not for, go on no other sailing (coLoadingSailing.service moveShipments): they are only taken off.
    const goes = new Set(asked.toSailingId ? rows.filter((r) => r.counted && !r.odd).map((r) => r.shipmentId) : []);
    const moving = linked.filter((s) => goes.has(s.id));
    const off = linked.filter((s) => !goes.has(s.id));
    if (asked.toSailingId) await coLoadingSailingService.moveAsked(sailing.id, asked.toSailingId, movedByCancel(reason), actor.companyID, true);
    const stuffed = stuffedRefusal(linked, await warehouseFactsOf(linked.map((s) => s.id)), "moved");
    if (stuffed) throw APIError.failedPrecondition(stuffed);

    const result: SailingCancelResult = { moved: 0, waiting: 0, notes: [] };
    const gone: string[] = [];
    try {
      for (const part of chunks(moving, LINK_AT_ONCE_MAX)) {
        const done = await coLoadingRollService.move(sailing.id, part.map((s) => s.id), asked.toSailingId!, movedByCancel(reason), { copyFacts: asked.copyFacts, leaveMasterJob: true }, actor);
        gone.push(...part.map((s) => s.jobNumber));
        result.moved += part.length;
        result.notes.push(...done.notes);
      }
      for (const part of chunks(off, LINK_AT_ONCE_MAX)) {
        const done = await coLoadingRollService.remove(sailing.id, part.map((s) => s.id), reason, true, actor, false, true);
        gone.push(...part.map((s) => s.jobNumber));
        result.waiting += part.filter((s) => s.status !== CANCELLED_STATUS).length;
        result.notes.push(...done.notes);
      }
    } catch (err) {
      throw this.halfWay(err, gone);
    }
    // The roll keeps its own notes on the sailing (coLoadingRoll.service); what the cancellation itself adds is kept below.
    const rolled = result.notes.length;
    const waits = off.filter((s) => s.status !== CANCELLED_STATUS);
    if (waits.length > 0) await this.tellWaiting(waits, nameOf(sailing), reason, actor, result.notes);
    const odd = rows.filter((r) => asked.toSailingId && r.counted && r.odd);
    if (odd.length > 0) result.notes.push(`${jobsOf(odd)}: not for a box of this service, so taken off and not put on the other sailing.`);

    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    let had: Awaited<ReturnType<typeof repo.cancelJudged>>;
    try {
      had = await repo.cancelJudged(sailing.id, actor.companyID, by, reason, (stage, linkedNow, waitingBookings) => {
        judged(stage, waitingBookings);
        if (linkedNow > 0) throw APIError.failedPrecondition(`${linkedNow === 1 ? "A shipment was" : `${linkedNow} shipments were`} put on the sailing meanwhile: cancel it again.`);
      });
    } catch (err) {
      throw this.halfWay(err, gone);
    }
    if (!had) throw this.halfWay(APIError.notFound("The sailing was removed or cancelled meanwhile."), gone);
    forgetBoard(actor.companyID);
    if (service.handlingAgentId) {
      const words = `Sailing ${nameOf(sailing)} was cancelled`;
      await coLoadingAgentRecordService.add("ours", { serviceId: service.id, agentCustomerId: service.handlingAgentId, sailingId: sailing.id, did: "stage", text: `${words}. Reason: ${reason}`, agentText: words }, actor);
    }
    // Asked once it is cancelled: the agent sends none for it any more. Not read, it is left out - the charge still waits on the service's page.
    const charges = await coLoadingAgentChargeRepository.waitingOnBox(sailing.id, actor.companyID).catch((err: unknown) => {
      log.warn(err, "Co-Loading: the agent's charges for a cancelled sailing's box could not be read", { sailingId: sailing.id });
      return 0;
    });
    const toDo = [
      ...(had.masterJob ? [`The Master Job ${had.masterJob} stays as it is: cancel the booking with the carrier, and the Master Job itself on Master Jobs.`] : []),
      ...(had.costedContainers.length > 0 ? ["Box costs were set on this sailing: they stay in its record and count in no month any more. Book what the carrier still charges elsewhere."] : []),
      ...(charges > 0 ? [`${charges === 1 ? "A charge" : `${charges} charges`} of the handling agent for this box ${charges === 1 ? "waits" : "wait"} for an answer. ${charges === 1 ? "It" : "They"} can only be refused now: what is owed all the same comes with the agent's invoice.`] : []),
    ];
    await coLoadingTodoService.keep(sailing.id, [...result.notes.slice(rolled), ...toDo], actor);
    result.notes.push(...toDo);
    return result;
  }

  /** What stopped it, and what was done by then: a second try goes on from there. */
  private halfWay(err: unknown, gone: readonly string[]): unknown {
    if (gone.length === 0 || !(err instanceof APIError)) return err;
    return APIError.failedPrecondition(`The sailing was not cancelled: ${err.message} Already taken off it: ${gone.join(", ")}.`);
  }

  /** A line in the chat of each shipment that waits for another sailing, for its Person in Charge and Sales Person. Best effort, and said. */
  private async tellWaiting(shipments: readonly { id: string; jobNumber: string }[], sailing: string, reason: string, actor: Actor, notes: string[]): Promise<void> {
    const untold: string[] = [];
    const users = await companyUsers().catch((err: unknown) => {
      log.warn(err, "Co-Loading: the company's users could not be read after a sailing was cancelled");
      return null;
    });
    for (const s of shipments) {
      try {
        const people = users && (await repo.peopleOf(s.id, actor.companyID));
        if (!people) throw new Error("its people could not be read");
        const tagged = toTag(people, users, actor.userID);
        await shipmentCommentRepository.createForCompany(actor.companyID, { shipmentId: s.id, authorId: actor.userID, message: cancelledNotice(s, sailing, reason, tagged), mentionedUserIds: tagged.map((u) => u.id) });
      } catch (err) {
        untold.push(s.jobNumber);
        log.warn(err, "Co-Loading: a shipment's people could not be told that its sailing was cancelled", { shipmentId: s.id });
      }
    }
    if (untold.length > 0) notes.push(`The people of ${untold.join(", ")} could not be told in the chat: tell them yourself.`);
  }

  /** The service's cancelled sailings, the last one first: for everyone, a closed service's too. */
  async list(serviceId: string, companyId: string): Promise<CancelledSailing[]> {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    return coLoadingSailingService.cancelledItems(await repo.cancelledOf([service.id], companyId, CANCELLED_SHOWN), companyId);
  }
}

export const coLoadingCancelService = new CoLoadingCancelService();

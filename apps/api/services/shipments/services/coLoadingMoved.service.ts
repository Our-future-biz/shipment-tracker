import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { companyUsers } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import type { SailingMovedResult } from "../interfaces/interfaces";
import { sailingMovedNotice } from "../lib/coLoadingRoll";
import { LINK_AT_ONCE_MAX } from "../lib/coLoadingSailing";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import { coLoadingCopyService } from "./coLoadingCopy.service";
import { coLoadingMasterJobService } from "./coLoadingMasterJob.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { coLoadingTodoService } from "./coLoadingTodo.service";

type Actor = { userID: string; companyID: string; role: string };

/** What the dialog "The sailing moved" asks for; each part only when ticked. */
export interface MovedAsked {
  /** The shipments of no Master Job to write the sailing's facts to. */
  shipmentIds: string[];
  /** Update the sailing's Master Job, and through it its shipments: the differences as the dialog showed them. */
  masterJob?: { field: string; old: string; next: string }[];
  /** A line in the chat of each shipment that was changed. */
  chat: boolean;
}

// "The sailing moved" (Council Outlay 19, K1): after its vessel or dates were changed, everything that carries them in one
// step - the Master Job, the shipments of none, and a line in each changed shipment's chat. Each part keeps its own rules;
// one refused is named, and the others are still done.
class CoLoadingMovedService {
  async carry(sailingId: string, asked: MovedAsked, actor: Actor): Promise<SailingMovedResult> {
    if (asked.shipmentIds.length > LINK_AT_ONCE_MAX) throw APIError.invalidArgument(`At most ${LINK_AT_ONCE_MAX} shipments at once.`);
    if (asked.shipmentIds.length === 0 && !asked.masterJob) throw APIError.invalidArgument("Tick the Master Job or the shipments to change.");
    const sailing = isUuid(sailingId) ? await repo.get(sailingId, actor.companyID) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    // Read before and after, so each chat says what really changed on its shipment - through the Master Job too.
    const before = asked.chat ? await repo.shipmentFacts(sailing.id, actor.companyID) : [];
    const result: SailingMovedResult = { copied: 0, refused: [] };
    if (asked.masterJob) {
      try {
        await coLoadingMasterJobService.copyFacts(sailing.id, asked.masterJob, actor);
        result.masterJob = { changed: true };
      } catch (err) {
        if (!(err instanceof APIError)) log.warn(err, "Co-Loading: the Master Job could not be changed after its sailing", { sailingId });
        result.masterJob = { changed: false, reason: err instanceof APIError ? err.message : "It could not be saved." };
      }
    }
    if (asked.shipmentIds.length > 0) Object.assign(result, await coLoadingCopyService.copy(sailing.id, asked.shipmentIds, actor));
    if (asked.chat && (result.copied > 0 || result.masterJob?.changed)) Object.assign(result, await this.tell(sailing, before, actor));
    // What was not done stays on the sailing until somebody puts it right (T2); the shipments refused are kept by the copy.
    await coLoadingTodoService.keep(
      sailing.id,
      [
        ...(result.masterJob?.changed === false ? [`The Master Job does not have the sailing's new vessel and dates - ${result.masterJob.reason}`] : []),
        ...(result.notTold?.length ? [`${result.notTold.join(", ")}: that the sailing moved could not be written in the chat - tell their people yourself.`] : []),
      ],
      actor,
    );
    return result;
  }

  private async tell(sailing: { id: string; vessel: string; voyage: string }, before: Awaited<ReturnType<typeof repo.shipmentFacts>>, actor: Actor): Promise<Pick<SailingMovedResult, "told" | "notTold">> {
    const out = { told: 0, notTold: [] as string[] };
    let after: typeof before;
    let users: Awaited<ReturnType<typeof companyUsers>>;
    try {
      [after, users] = await Promise.all([repo.shipmentFacts(sailing.id, actor.companyID), companyUsers()]);
    } catch (err) {
      log.warn(err, "Co-Loading: the changed shipments' chats could not be written", { sailingId: sailing.id });
      return { told: 0, notTold: ["The changed shipments"] };
    }
    const name = [sailing.vessel, sailing.voyage].filter(Boolean).join(" ");
    for (const now of after) {
      const was = before.find((b) => b.id === now.id);
      if (!was) continue;
      try {
        const people = await repo.peopleOf(now.id, actor.companyID);
        const notice = people && sailingMovedNotice(people, name, was, now, users, actor.userID);
        if (!notice) continue;
        await shipmentCommentRepository.createForCompany(actor.companyID, { shipmentId: now.id, authorId: actor.userID, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) });
        out.told += 1;
      } catch (err) {
        out.notTold.push(now.jobNumber);
        log.warn(err, "Co-Loading: a changed shipment's chat could not be written", { shipmentId: now.id });
      }
    }
    return out;
  }
}

export const coLoadingMovedService = new CoLoadingMovedService();

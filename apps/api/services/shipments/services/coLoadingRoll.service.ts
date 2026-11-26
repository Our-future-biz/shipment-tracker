import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { companyUsers } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import { businessDay } from "../../../lib/businessDate";
import type { CoLoadingSailingItem } from "../interfaces/interfaces";
import { actualDepartureRefusal, rolledNotice, shipmentsWords, type AtdOutcome, type RollOptions, type RollOutcome } from "../lib/coLoadingRoll";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { shipmentService } from "./shipment.service";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import { coLoadingCopyService } from "./coLoadingCopy.service";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { masterJobService } from "./masterJob.service";

const nameOf = (s: { vessel: string; voyage: string }) => [s.vessel, s.voyage].filter(Boolean).join(" ");

// A roll: shipments moved from one sailing to another with what belongs to it (Owl Council 2, L4,
// T3, S1, S2). The move itself is the sailing service's, with all its rules (same service, a
// sailing still to come, the reason, all or none). What follows is best effort and said in the
// answer - the move stands either way: off the old sailing's Master Job, the new sailing's facts
// on the shipments, and a line in each shipment's chat for its Person in Charge and Sales Person.
class CoLoadingRollService {
  async move(sailingId: string, shipmentIds: string[], toSailingId: string, reason: string, options: RollOptions, actor: { userID: string; companyID: string; role: string }, single = false): Promise<RollOutcome> {
    // As they stand before the move: which of them sit on the Master Job of the sailing they leave.
    const from = isUuid(sailingId) ? await repo.get(sailingId, actor.companyID) : null;
    const before = from ? (await repo.shipmentFacts(from.id, actor.companyID)).filter((s) => shipmentIds.includes(s.id)) : [];
    if (single) await coLoadingSailingService.moveShipment(sailingId, shipmentIds[0] ?? "", toSailingId, reason, actor);
    else await coLoadingSailingService.moveShipments(sailingId, shipmentIds, toSailingId, reason, actor);
    const outcome: RollOutcome = { moved: before.length || shipmentIds.length, copied: 0, leftMasterJob: 0, notes: [] };
    const to = await repo.get(toSailingId, actor.companyID);
    if (!from || !to) return outcome;

    // Off the Master Job of the old sailing: its Master B/L, container and dates are no longer this shipment's.
    const onOld = from.masterJobId ? before.filter((s) => s.masterJobId === from.masterJobId) : [];
    const stillOn = new Set<string>();
    for (const s of onOld) {
      if (!options.leaveMasterJob) {
        stillOn.add(s.id);
        continue;
      }
      try {
        await masterJobService.unlinkShipment(from.masterJobId!, actor.companyID, s.id);
        outcome.leftMasterJob += 1;
      } catch (err) {
        stillOn.add(s.id);
        outcome.notes.push(`${s.jobNumber} could not be taken off the Master Job of ${nameOf(from)}: ${err instanceof APIError ? err.message : "it could not be saved."}`);
        if (!(err instanceof APIError)) log.warn(err, "Co-Loading roll: a shipment could not be taken off the old Master Job", { shipmentId: s.id });
      }
    }
    if (!options.leaveMasterJob && onOld.length > 0) outcome.notes.push(`${shipmentsWords(onOld.length)} ${onOld.length === 1 ? "is" : "are"} still on the Master Job of ${nameOf(from)}: its Master B/L and dates keep being written to ${onOld.length === 1 ? "it" : "them"}.`);

    // The new sailing's vessel and dates onto the shipments, through each shipment's own rules.
    const copiedIds = new Set<string>();
    if (options.copyFacts) {
      try {
        const facts = await coLoadingCopyService.facts(to.id, actor.companyID);
        const result = await coLoadingCopyService.copy(to.id, before.map((s) => s.id), actor);
        outcome.copied = result.copied;
        const refused = new Set(result.refused.map((r) => r.jobNumber));
        for (const r of result.refused) outcome.notes.push(`${r.jobNumber}: the new sailing's vessel and dates were not written - ${r.reason}`);
        // Written, or already the same: both carry the new sailing's facts now. A skipped one (in a Master Job, departed) does not.
        for (const f of facts) if (before.some((s) => s.id === f.shipmentId) && !f.skipped && !refused.has(f.jobNumber)) copiedIds.add(f.shipmentId);
        const skipped = facts.filter((f) => before.some((s) => s.id === f.shipmentId) && f.skipped);
        for (const f of skipped) outcome.notes.push(`${f.jobNumber}: its vessel and dates were left as they are - ${f.skipped}`);
      } catch (err) {
        outcome.notes.push(`The new sailing's vessel and dates were not written: ${err instanceof APIError ? err.message : "they could not be saved."}`);
        if (!(err instanceof APIError)) log.warn(err, "Co-Loading roll: the new sailing's facts could not be copied", { toSailingId: to.id });
      }
    }

    // Each shipment's people are told in its chat: where it went, why, and what still shows the old sailing.
    try {
      const users = await companyUsers();
      for (const s of before) {
        const people = await repo.peopleOf(s.id, actor.companyID);
        if (!people) continue;
        const notice = rolledNotice(people, { from: nameOf(from), to: nameOf(to), reason: reason.trim() }, { copied: copiedIds.has(s.id), onOldMasterJob: stillOn.has(s.id) }, users, actor.userID);
        await shipmentCommentRepository.createForCompany(actor.companyID, { shipmentId: s.id, authorId: actor.userID, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) });
      }
    } catch (err) {
      outcome.notes.push("The shipments' people could not be told in their chats: tell them yourself.");
      log.warn(err, "Co-Loading roll: the moved shipments' people could not be told", { sailingId: from.id });
    }
    return outcome;
  }
}

/**
 * "Departed" in one step (Owl Council 2, L13): the stage is set by the sailing's own rules, and with
 * it - when a day is given - the Actual Departure is written where it belongs: to the sailing's
 * Master Job, which carries it to its houses, and to each loaded shipment that is in no Master Job,
 * through the shipment's own rules. Best effort after the stage is set, and said in the answer:
 * what could not be written is named. A shipment's status is not changed: its own page offers it.
 */
class CoLoadingDepartureService {
  async setStage(id: string, stage: string, markLoaded: boolean, actualDeparture: string | undefined, actor: { userID: string; companyID: string; role: string }): Promise<CoLoadingSailingItem> {
    const day = (actualDeparture ?? "").trim();
    if (day) {
      const refusal = actualDepartureRefusal(stage, day, businessDay(new Date()));
      if (refusal) throw APIError.invalidArgument(refusal);
    }
    const sailing = await coLoadingSailingService.setStage(id, stage, actor, markLoaded);
    if (!day) return sailing;
    const atd: AtdOutcome = { written: 0, notes: [] };
    try {
      const row = await repo.get(sailing.id, actor.companyID);
      // What sailed: the counted shipments marked Loaded. One left behind gets no departure.
      const loaded = (await repo.boxShipments(sailing.id, actor.companyID)).filter((s) => s.status !== CANCELLED_STATUS && s.loadState === "loaded");
      const own = row?.masterJobId ?? null;
      if (own && loaded.some((s) => s.masterJobId === own)) {
        try {
          await masterJobService.update(own, actor.companyID, { actualDeparture: day }, actor.userID);
          atd.written += loaded.filter((s) => s.masterJobId === own).length;
        } catch (err) {
          atd.notes.push(`The actual departure was not written to the sailing's Master Job: ${err instanceof APIError ? err.message : "it could not be saved."}`);
          if (!(err instanceof APIError)) log.warn(err, "Co-Loading departure: the Master Job did not take the ATD", { sailingId: sailing.id });
        }
      }
      for (const s of loaded) {
        if (s.masterJobId === own && own) continue;
        if (s.masterJobId) {
          atd.notes.push(`${s.jobNumber} is in another Master Job: its actual departure comes from there.`);
          continue;
        }
        if (s.actualDeparture === day) {
          atd.written += 1;
          continue;
        }
        try {
          await shipmentService.update(s.id, actor.companyID, { actualDeparture: day }, actor.userID, actor.role);
          atd.written += 1;
        } catch (err) {
          atd.notes.push(`${s.jobNumber}: the actual departure was not written - ${err instanceof APIError ? err.message : "it could not be saved."}`);
          if (!(err instanceof APIError)) log.warn(err, "Co-Loading departure: a shipment did not take the ATD", { shipmentId: s.id });
        }
      }
    } catch (err) {
      atd.notes.push("The actual departure could not be written to the shipments: set it on them yourself.");
      log.warn(err, "Co-Loading departure: the ATD could not be written", { sailingId: sailing.id });
    }
    return { ...sailing, atd };
  }
}

export const coLoadingRollService = new CoLoadingRollService();
export const coLoadingDepartureService = new CoLoadingDepartureService();

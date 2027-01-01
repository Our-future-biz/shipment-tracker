import { APIError } from "encore.dev/api";
import { AGENT_ROLE } from "../../../lib/agentRole";
import log from "encore.dev/log";
import { companyUsers } from "../../../lib/companyUsers";
import { isUuid } from "../../../lib/uuid";
import type { LoadMarkSaid } from "../interfaces/interfaces";
import { dayWords, listWords, rolledNotice, shipmentsWords, type RollOptions, type RollOutcome, type SailingDeparted } from "../lib/coLoadingRoll";
import { stageHasLeft } from "../lib/coLoadingSailing";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { coLoadingSailingRepository as repo, type WithinBox } from "../repositories/coLoadingSailing.repository";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { keptBehindRefusal, plannedNote, stuffedRefusal, type WarehouseFact } from "../lib/coLoadingWarehouseRule";
import { markWords, sentences } from "../lib/coLoadingAgentRecord";
import { coLoadingAgentRecordService } from "./coLoadingAgentRecord.service";
import { coLoadingCopyService } from "./coLoadingCopy.service";
import { coLoadingTodoService } from "./coLoadingTodo.service";
import { saidOf } from "./coLoadingLoadSaid";
import { readAs } from "./coLoadingReadAs";
import { warehouseFactsOf } from "./coLoadingWarehouseFacts";
import { type Actor, RULE, asStored, backInBox, factsOf, jobsOf, lateDeparture, leftBehindBefore, leftOutOfBox, masterJobToCompare, nameOf, notInBoxAnyMore, notYours, readAgain, takeBack, takeOff, tickedOff, writeOnto } from "./coLoadingRollShared";

// A roll: shipments moved from one sailing to another with what belongs to it (Owl Council 2, L4,
// T3, S1, S2). The move itself is the sailing service's, with all its rules (same service, a
// sailing still to come, the reason, all or none). Before it, each house the roll would take off a
// Master Job is held to its own rule: one refused refuses the roll (Test Council S1-04, V-S1); the
// new sailing's facts are written through each shipment's own rules, so one the person may not
// change is still moved and named (Review R1-m9). What follows is best effort and said in the answer
// - the move stands either way: off the old sailing's Master Job with what it gave the house, its
// departure too where it did not sail in the box (Review R1-M1), the new sailing's facts on the
// shipments, and a line in each shipment's chat for its Person in Charge and Sales Person saying
// exactly what was done (S1-03).
// What a step could not write is kept on the sailing it was taken on, to be put right by hand (Council Outlay 19, T2).
class CoLoadingRollService {
  /** The answer of a step, once its notes are kept on the sailing. */
  private async kept<T extends { notes: string[] }>(sailingId: string, answer: T, actor: Actor): Promise<T> {
    await coLoadingTodoService.keep(sailingId, answer.notes, actor);
    return answer;
  }

  async move(sailingId: string, asked: string[], toSailingId: string, reason: string, options: RollOptions, actor: Actor, single = false, within?: WithinBox): Promise<RollOutcome> {
    return this.kept(sailingId, await this.moveNow(sailingId, asked, toSailingId, reason, options, actor, single, within), actor);
  }

  private async moveNow(sailingId: string, asked: string[], toSailingId: string, reason: string, options: RollOptions, actor: Actor, single: boolean, within?: WithinBox): Promise<RollOutcome> {
    const shipmentIds = asStored(asked);
    // What nobody may do comes first: no one is sent to a colleague or a manager over a move that is refused anyway.
    await coLoadingSailingService.moveAsked(sailingId, toSailingId, reason, actor.companyID, shipmentIds.length > 1);
    // As they stand before the move: which of them sit on the Master Job of the sailing they leave.
    const from = isUuid(sailingId) ? await repo.get(sailingId, actor.companyID) : null;
    const before = from ? (await repo.shipmentFacts(from.id, actor.companyID)).filter((s) => shipmentIds.includes(s.id)) : [];
    const onOld = from?.masterJobId ? before.filter((s) => s.masterJobId === from.masterJobId) : [];
    const leaving = options.leaveMasterJob ? onOld : [];
    const refused = await notYours(leaving, actor);
    if (refused.length > 0) {
      const one = refused.length === 1;
      throw APIError.permissionDenied(
        `${RULE} can take ${jobsOf(refused)} off the Master Job of ${from ? nameOf(from) : "the sailing"}. Nothing was moved: ask ${one ? "its" : "their"} Person in Charge or a manager, or untick "Take ${tickedOff(shipmentIds)} off this sailing's Master Job" to move ${one ? "it" : "them"} without it.`,
      );
    }
    // A house stuffed in a box at the hub would leave in that box all the same (Test Council S5-05): refused before
    // anything moves. While the warehouse does not answer, nothing is known and nothing changes.
    const hub = await warehouseFactsOf(before.map((s) => s.id));
    const stuffed = stuffedRefusal(before, hub, "moved");
    if (stuffed) throw APIError.failedPrecondition(stuffed);
    // One left behind of its Master Job, kept on it and moved back to its sailing, is in the box again.
    const stay = shipmentIds.filter((id) => isUuid(id) && !leaving.some((s) => s.id === id));
    const behind = await repo.leftBehindAmong(stay, actor.companyID);
    if (single) await coLoadingSailingService.moveShipment(sailingId, shipmentIds[0] ?? "", toSailingId, reason, actor);
    else await coLoadingSailingService.moveShipments(sailingId, shipmentIds, toSailingId, reason, actor, within);
    const target = actor.role === AGENT_ROLE ? null : await repo.get(toSailingId, actor.companyID).catch(() => null);
    const where = target ? nameOf(target) : "another sailing";
    await coLoadingAgentRecordService.weDid(sailingId, "moved", shipmentIds, (jobs) => ({ text: sentences(`Moved to ${where}: ${jobs}`, reason.trim() && `Reason: ${reason.trim()}`), agentText: `Moved to ${where}: ${jobs}` }), actor, toSailingId);
    const outcome: RollOutcome = { moved: before.length || shipmentIds.length, copied: 0, leftMasterJob: 0, notes: [] };
    // Only planned into a box at the hub, not stuffed: moved, and the person is told to have it taken off the plan (S5-05).
    const planned = plannedNote(before, hub);
    if (planned) outcome.notes.push(planned);
    const inBoxAgain = await backInBox(behind, actor, outcome.notes);
    // The move is saved: from here on a read that fails is said, never answered as a raw error (second review, Minor 8).
    let to: CoLoadingSailingRecord | null;
    try {
      to = await repo.get(toSailingId, actor.companyID);
    } catch (err) {
      outcome.notes.push("The shipments were moved, but the new sailing could not be read: nothing else was done - no vessel or dates written, none taken off the old Master Job, nobody told in the chat. Do it yourself.");
      log.warn(err, "Co-Loading roll: the new sailing could not be read after the move", { sailingId, toSailingId });
      return outcome;
    }
    if (!from || !to) return outcome;

    // Off the Master Job of the old sailing, read as it stood first: what it gave the house is compared with it -
    // and, rolled off a sailing that has left, the day it left (Review R1-M1).
    // The stage as it is now, after the move: one set to Departed meanwhile may have written its ATD already (COL-2803).
    const old = stageHasLeft(from.stage) ? from : await readAgain(from, actor.companyID, before, outcome.notes);
    const hasLeft = stageHasLeft(old.stage);
    const oldMj = from.masterJobId && (leaving.length > 0 || hasLeft) ? await masterJobToCompare(from, leaving.length > 0 ? leaving : before, actor, outcome.notes) : null;
    const left = leaving.length > 0 ? await takeOff(from, leaving, actor, outcome.notes) : new Map<string, string[]>();
    outcome.leftMasterJob = left.size;
    const stillOn = new Set(onOld.filter((s) => !left.has(s.id)).map((s) => s.id));
    if (!options.leaveMasterJob && onOld.length > 0) outcome.notes.push(`${shipmentsWords(onOld.length)} ${onOld.length === 1 ? "is" : "are"} still on the Master Job of ${nameOf(from)}: its Master B/L and dates keep being written to ${onOld.length === 1 ? "it" : "them"}.`);

    // The new sailing's facts, and what the old box gave them taken off, through each shipment's own rules.
    // A failed read is said as such, not as a service with no transit days: the ETA is then kept and named, never cleared.
    const transit = await coLoadingServiceService.get(from.serviceId, actor.companyID).catch((err: unknown) => {
      log.warn(err, "Co-Loading roll: the service's transit days could not be read", { sailingId: from.id, serviceId: from.serviceId });
      return "unread" as const;
    });
    const next = options.copyFacts ? factsOf(to, transit === "unread" ? null : transit, transit === "unread") : null;
    const departed: SailingDeparted | null = hasLeft ? { departureDate: old.departureDate, masterJobAtd: oldMj?.actualDeparture ?? null } : null;
    const done = new Map<string, { written: string[]; cleared: string[]; stale: string[] }>();
    const keptEtaWarehouse: string[] = [];
    for (const s of before) {
      const off = left.has(s.id);
      // In no Master Job now - never on one, or just taken off it: rolled off a sailing that has left, it gives back the day it left.
      const inNone = off || !s.masterJobId;
      const write = next || off || (departed && inNone) ? await writeOnto(s.id, s.jobNumber, { sailing: factsOf(from, transit === "unread" ? null : transit), masterJob: off ? oldMj : null, departed: inNone ? departed : null }, next, actor, outcome.notes) : null;
      // Copied is what was really written from the new sailing, not "neither skipped nor refused".
      if (write && write.written.length > 0) outcome.copied += 1;
      if (write && write.departure.length > 0) outcome.notes.push(`${s.jobNumber}: its ${listWords(write.departure)} ${write.departure.length === 1 ? "was" : "were"} taken off - it did not sail in ${nameOf(from)}.`);
      if (next && write?.skipped && !write.failed && !inBoxAgain.has(s.id)) outcome.notes.push(`${s.jobNumber}: its vessel and dates were left as they are - ${write.skipped}`);
      if (write?.keptEtaWarehouse && !write.failed) keptEtaWarehouse.push(`${s.jobNumber} (${dayWords(write.keptEtaWarehouse)})`);
      const kept = write?.departureKept ?? [];
      const stale = [
        // The old box's vessel may have been taken off (Review R1-m7): what was not done is that the new one was written.
        // Back in its Master Job's box, it has them from there.
        ...((!next || !write || write.failed || write.skipped) && !inBoxAgain.has(s.id) ? [`the vessel and dates of ${nameOf(to)} were not written to it`] : []),
        ...(kept.length > 0 ? [`its ${listWords(kept)} of ${nameOf(from)} ${kept.length === 1 ? "is" : "are"} still on it`] : []),
        // An ATD left on it as it is neither of the old box's days: one to check (second review, Minor 1).
        ...(write?.toCheck ? [`its ATD ${dayWords(write.toCheck)} is still on it`] : []),
        ...(stillOn.has(s.id) ? [`it is still on the Master Job of ${nameOf(from)}`] : []),
        ...(write && !write.failed ? write.stale : []),
      ];
      done.set(s.id, { written: write?.written ?? [], cleared: [...(left.get(s.id) ?? []), ...(write?.cleared ?? [])], stale });
    }

    // The ETA Warehouse/HUB is not written by a move: the old one is said, for all in one line.
    if (keptEtaWarehouse.length > 0) outcome.notes.push(`The old ETA Warehouse/HUB was kept on ${listWords(keptEtaWarehouse)}: a move writes none. Check it yourself.`);

    // The ETA is the service's transit days: not read, the person who rolled is told too, not only the chat (COL-2744).
    if (next && transit === "unread") {
      const noEta = before.filter((s) => (done.get(s.id)?.written.length ?? 0) > 0);
      if (noEta.length > 0) outcome.notes.push(`No ETA of ${nameOf(to)} was written to ${jobsOf(noEta)}: its service's transit days could not be read. Set it yourself.`);
    }

    // Each shipment's people are told in its chat: where it went, why, what was done and what still shows the old sailing.
    const untold: string[] = [];
    const users = await readAs(actor.role, actor.companyID).then(companyUsers).catch((err: unknown) => {
      log.warn(err, "Co-Loading roll: the company's users could not be read", { sailingId: from.id });
      return null;
    });
    for (const s of before) {
      try {
        const people = await repo.peopleOf(s.id, actor.companyID);
        if (!people) continue;
        if (!users) throw new Error("the company's users could not be read");
        const notice = rolledNotice(people, { from: nameOf(from), to: nameOf(to), reason: reason.trim() }, done.get(s.id) ?? { written: [], cleared: [], stale: [] }, users, actor.userID);
        await shipmentCommentRepository.createForCompany(actor.companyID, { shipmentId: s.id, authorId: actor.userID, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) });
      } catch (err) {
        untold.push(s.jobNumber);
        log.warn(err, "Co-Loading roll: a moved shipment's people could not be told", { shipmentId: s.id });
      }
    }
    // Only the ones not told are named: the others were (Test Council S1-12).
    if (untold.length > 0 && !users) outcome.notes.push(`The people of ${untold.join(", ")} could not be told in ${untold.length === 1 ? "its chat" : "their chats"} - the company's users could not be read: tell them yourself.`);
    else if (untold.length > 0)
      outcome.notes.push(untold.length === before.length ? "The shipments' people could not be told in their chats: tell them yourself." : `The people of ${untold.join(", ")} could not be told in ${untold.length === 1 ? "its chat" : "their chats"}: tell them yourself.`);
    return outcome;
  }

  /**
   * "Remove from sailing", and - when asked (`leaveMasterJob`, the dialog's tick, on by default) -
   * off the sailing's Master Job too, with what the box gave them (Test Council S1-01, S2-06): a house
   * that does not sail in the box would get its ATD through the Master Job and keep its share of the
   * box's costs. Leaving the Master Job is held to each house's own rule before anything is taken off.
   * Removed from a sailing that has left, a shipment in no Master Job then gives back the day it left
   * as its ATD (Review R1-M1). `withSailing`: the sailing is being cancelled (coLoadingCancel.service).
   */
  async remove(sailingId: string, asked: string[], reason: string | undefined, leaveMasterJob: boolean, actor: Actor, single = false, withSailing = false): Promise<{ removed: number; leftMasterJob: number; notes: string[] }> {
    return this.kept(sailingId, await this.removeNow(sailingId, asked, reason, leaveMasterJob, actor, single, withSailing), actor);
  }

  private async removeNow(sailingId: string, asked: string[], reason: string | undefined, leaveMasterJob: boolean, actor: Actor, single: boolean, withSailing: boolean): Promise<{ removed: number; leftMasterJob: number; notes: string[] }> {
    const shipmentIds = asStored(asked);
    const from = isUuid(sailingId) ? await repo.get(sailingId, actor.companyID) : null;
    // Read before they leave the sailing: once off it, they are not its shipments. Always - it may be set to Departed meanwhile.
    const facts = from ? (await repo.shipmentFacts(from.id, actor.companyID)).filter((s) => shipmentIds.includes(s.id)) : [];
    const onMj = leaveMasterJob && from?.masterJobId ? facts.filter((s) => s.masterJobId === from.masterJobId) : [];
    const refused = await notYours(onMj, actor);
    if (refused.length > 0) {
      const one = refused.length === 1;
      throw APIError.permissionDenied(`${RULE} can take ${jobsOf(refused)} off the Master Job of ${nameOf(from!)}. Nothing was removed: ask ${one ? "its" : "their"} Person in Charge or a manager, or untick "Take ${tickedOff(shipmentIds)} off this sailing's Master Job" to remove ${one ? "it" : "them"} all the same.`);
    }
    // As a roll (Test Council S5-05): a house stuffed in a box at the hub is not taken off its sailing - it would leave
    // in the box all the same; one only planned into a box is, with a note. Asked only where the warehouse knows any of them.
    const hub = from ? await warehouseFactsOf(shipmentIds) : new Map<string, WarehouseFact>();
    const inBox = hub.size > 0 ? facts : [];
    const stuffed = stuffedRefusal(inBox, hub, "removed");
    if (stuffed) throw APIError.failedPrecondition(stuffed);
    const removed = single ? (await coLoadingSailingService.unlinkShipment(sailingId, shipmentIds[0] ?? "", actor, reason), 1) : (await coLoadingSailingService.unlinkShipments(sailingId, shipmentIds, actor, reason, withSailing)).removed;
    await coLoadingAgentRecordService.weDid(sailingId, "out", shipmentIds, (jobs) => ({ text: sentences(`Taken out of the box: ${jobs}`, reason?.trim() ? `Reason: ${reason.trim()}` : ""), agentText: `Taken out of the box: ${jobs}` }), actor);
    const answer = { removed, leftMasterJob: 0, notes: [] as string[] };
    const planned = plannedNote(inBox, hub);
    if (planned) answer.notes.push(planned);
    // The stage as it is now, after the removal: one set to Departed meanwhile may have written its ATD already (COL-2803).
    const now = from && !stageHasLeft(from.stage) ? await readAgain(from, actor.companyID, facts, answer.notes) : from;
    const afterLeaving = !!now && stageHasLeft(now.stage);
    if (now && (onMj.length > 0 || afterLeaving)) await takeBack(now, facts, onMj, afterLeaving, actor, answer);
    return answer;
  }

  /**
   * Marks where shipments stand in the box (the sailing service's rules), and with it what belongs
   * to the mark: a house marked Short-shipped is taken off the sailing's Master Job when asked
   * (`leaveMasterJob`, on by default) - held to its own rule first - so the box's ATD never reaches
   * it (Test Council S1-01), and gives back what the box gave it, its departure too; on a sailing that
   * has left, one in no Master Job then gives back the day it left as its ATD (Review R1-M1). A
   * shipment marked Loaded on a sailing that has left takes the day it left (S1-07). One whose Short-shipped mark is
   * taken back while it is on its Master Job takes that one's vessel and actual days (backInBox).
   *
   * `leaveMasterJob` left out: the page did not ask. A shipment to be marked Short-shipped that is on
   * the Master Job is then refused, never silently left on it: the page reads the Master Job again and asks.
   *
   * `said`: Short-shipped takes its reason, always (Council Outlay 18, T6); Loaded may take how many colli went in.
   */
  async mark(sailingId: string, ids: string[], state: string, leaveMasterJob: boolean | undefined, actor: Actor, within?: WithinBox, said?: LoadMarkSaid): Promise<{ marked: number; leftMasterJob: number; notes: string[] }> {
    return this.kept(sailingId, await this.markNow(sailingId, ids, state, leaveMasterJob, actor, within, said), actor);
  }

  private async markNow(sailingId: string, ids: string[], state: string, leaveMasterJob: boolean | undefined, actor: Actor, within?: WithinBox, said?: LoadMarkSaid): Promise<{ marked: number; leftMasterJob: number; notes: string[] }> {
    const shipmentIds = asStored(ids);
    const saying = await saidOf(state, shipmentIds, said, actor.companyID);
    const from = isUuid(sailingId) ? await repo.get(sailingId, actor.companyID) : null;
    // In hub is the warehouse's word where it has a record of the cargo (Council Outlay 19, W3): only the others are marked.
    if (state === "in_hub" && from) {
      const known = await this.knownToWarehouse(from, shipmentIds, actor.companyID);
      if (known.length > 0) {
        const one = known.length === 1;
        const why = `${jobsOf(known)} ${one ? "has" : "have"} a record in our warehouse: In hub is shown from there, not marked by hand.`;
        const others = shipmentIds.filter((id) => !known.some((k) => k.id === id));
        if (others.length === 0) throw APIError.failedPrecondition(`${why} Nothing was marked.`);
        const answer = await this.markNow(sailingId, others, state, leaveMasterJob, actor, within, said);
        return { ...answer, notes: [why, ...answer.notes] };
      }
    }
    const asked = from && (state === "short_shipped" || state === "loaded") ? (await repo.shipmentFacts(from.id, actor.companyID)).filter((s) => shipmentIds.includes(s.id)) : [];
    const onMj = state === "short_shipped" && leaveMasterJob && from?.masterJobId ? asked.filter((s) => s.masterJobId === from.masterJobId) : [];
    const refused = await notYours(onMj, actor);
    if (refused.length > 0) {
      const one = refused.length === 1;
      throw APIError.permissionDenied(`${RULE} can take ${jobsOf(refused)} off the Master Job of ${nameOf(from!)}. Nothing was marked: ask ${one ? "its" : "their"} Person in Charge or a manager, or untick "Take ${tickedOff(shipmentIds)} off this sailing's Master Job" to mark ${one ? "it" : "them"} all the same.`);
    }
    // A Loaded mark given by hand asks the warehouse too (Review 5, M2: ticking every house and marking it Loaded,
    // then Departed, went round the check on "the rest was loaded"). Cargo the warehouse still has at the hub is
    // not marked Loaded. Nothing is known - and nothing changes - when the warehouse does not answer.
    if (state === "loaded" && asked.length > 0) {
      const behind = keptBehindRefusal(asked, await warehouseFactsOf(asked.map((s) => s.id)), "marked");
      if (behind) throw APIError.failedPrecondition(behind);
    }
    // As a roll and a removal: a house stuffed in a box at the hub leaves in it all the same, so it is not left behind.
    if (state === "short_shipped" && asked.length > 0) {
      const stuffed = stuffedRefusal(asked, await warehouseFactsOf(asked.map((s) => s.id)), "marked");
      if (stuffed) throw APIError.failedPrecondition(stuffed);
    }
    const unasked = state === "short_shipped" && leaveMasterJob === undefined && from?.masterJobId ? asked.filter((s) => s.masterJobId === from.masterJobId && s.status !== CANCELLED_STATUS) : [];
    if (unasked.length > 0) {
      const one = unasked.length === 1;
      throw APIError.failedPrecondition(`${jobsOf(unasked)} ${one ? "is" : "are"} on the Master Job of ${nameOf(from!)}. Nothing was marked: read the page again, then say whether to take ${one ? "it" : "them"} off the Master Job too.`);
    }
    const behind = state === "short_shipped" ? [] : await repo.leftBehindAmong(shipmentIds.filter(isUuid), actor.companyID);
    const already = state === "short_shipped" ? await leftBehindBefore(shipmentIds.filter(isUuid), actor) : null;
    const { marked } = await coLoadingSailingService.setLoadStates(sailingId, shipmentIds, state, actor, within, saying, said?.noMrnReason);
    // In hub is our own hub's word: nothing of the agent's.
    if (state !== "in_hub") await coLoadingAgentRecordService.weDid(sailingId, "marked", shipmentIds, (jobs) => ({ text: markWords(state, jobs, saying?.words) }), actor);
    const answer = { marked, leftMasterJob: 0, notes: [] as string[] };
    await backInBox(behind, actor, answer.notes);
    // The stage as it is now, after the mark: one set to Departed while this mark was on its way has
    // written its ATD on the shipment already, and Short-shipped takes it back as after any departure (COL-2803);
    // marked Loaded, a shipment Departed took for left behind has none yet, and gets it below.
    // Departed looks again too, once its dates are written (takeBackLate): whichever of the two ends last finds it.
    const now = from && (state === "short_shipped" || state === "loaded") && !stageHasLeft(from.stage) ? await readAgain(from, actor.companyID, asked, answer.notes) : from;
    const afterLeaving = !!now && state === "short_shipped" && stageHasLeft(now.stage);
    const left = now && (onMj.length > 0 || afterLeaving) ? await takeBack(now, asked, onMj, afterLeaving, actor, answer) : new Map<string, string[]>();
    if (state === "short_shipped") await leftOutOfBox(shipmentIds.filter(isUuid), already, actor);
    // Marked before the box leaves and kept on the Master Job, it follows that one's vessel and dates no more: what it has
    // of them stays on it, and is said (after the departure they are taken back).
    const kept = now && marked > 0 && state === "short_shipped" && !afterLeaving && now.masterJobId ? asked.filter((s) => s.masterJobId === now.masterJobId && !left.has(s.id) && s.status !== CANCELLED_STATUS) : [];
    if (kept.length > 0) {
      const one = kept.length === 1;
      answer.notes.push(`${jobsOf(kept)} ${one ? "stays" : "stay"} on the Master Job with the vessel and dates ${one ? "it has" : "they have"} now, and ${one ? "follows" : "follow"} the Master Job's no more: correct them on the ${one ? "shipment" : "shipments"} yourself.`);
    }
    if (now && state === "loaded" && stageHasLeft(now.stage)) {
      // Left meanwhile: read again too, so an ATD Departed has written since is not written over.
      const sailed = now === from ? asked : await this.asTheyAre(now, asked, actor, answer.notes);
      await lateDeparture(now, sailed, actor, answer.notes);
    }
    return answer;
  }

  /** Those of these shipments on an export sailing that our warehouse has a record of; none while it does not answer. */
  private async knownToWarehouse(sailing: CoLoadingSailingRecord, shipmentIds: readonly string[], companyId: string): Promise<{ id: string; jobNumber: string }[]> {
    if ((await coLoadingServiceService.get(sailing.serviceId, companyId)).direction !== "export") return [];
    const hub = await warehouseFactsOf(shipmentIds);
    return hub.size === 0 ? [] : (await repo.shipmentFacts(sailing.id, companyId)).filter((s) => shipmentIds.includes(s.id) && hub.has(s.id));
  }

  /** These shipments of the sailing as they stand now; none when they cannot be read, and that is said: the mark stands. */
  private async asTheyAre(sailing: CoLoadingSailingRecord, shipments: readonly { id: string; jobNumber: string }[], actor: Actor, notes: string[]) {
    try {
      return (await repo.shipmentFacts(sailing.id, actor.companyID)).filter((s) => shipments.some((x) => x.id === s.id));
    } catch (err) {
      notes.push(`The sailing ${nameOf(sailing)} left meanwhile, and ${jobsOf(shipments)} could not be read again: no actual departure was written - check it yourself.`);
      log.warn(err, "Co-Loading: shipments marked Loaded could not be read again for their departure", { sailingId: sailing.id });
      return [];
    }
  }

  /**
   * Links shipments to the sailing (the sailing service's rules): one linked Loaded to a sailing that has left takes the day it
   * left (Test Council S1-07). The link is saved first: a read after it that fails is said, never a raw error (second review, Minor 8).
   * What a shipment has empty of the sailing's vessel and dates is filled in (Council Outlay 19, K1): `filled` of them;
   * `differs`, those that hold another value, which the page asks about. Not one linked as left behind, and nothing of
   * what an agent's account links: it may change no shipment - our people see the difference on Linked shipments.
   */
  async link(sailingId: string, asked: string[], actor: Actor, reason?: string, loadState?: string, within?: WithinBox, said?: LoadMarkSaid): Promise<{ linked: number; notes: string[]; filled: number; differs: string[] }> {
    return this.kept(sailingId, await this.linkNow(sailingId, asked, actor, reason, loadState, within, said), actor);
  }

  private async linkNow(sailingId: string, asked: string[], actor: Actor, reason?: string, loadState?: string, within?: WithinBox, said?: LoadMarkSaid): Promise<{ linked: number; notes: string[]; filled: number; differs: string[] }> {
    const shipmentIds = asStored(asked);
    const saying = loadState === "short_shipped" ? await saidOf(loadState, shipmentIds, said, actor.companyID) : undefined;
    // A Loaded link to a sailing that has left asks the warehouse first, as a Loaded mark given by hand does: it would
    // give the house the box's departure (Test Council S5-06). Only a sailing that has left keeps the mark on the link;
    // the job numbers are read only where the warehouse knows any of them. Linked Short-shipped, a house stuffed in a
    // box at the hub is refused as a mark is: it leaves in that box all the same.
    if ((loadState === "loaded" || loadState === "short_shipped") && isUuid(sailingId)) {
      const sailing = await repo.get(sailingId, actor.companyID);
      const hub = sailing && stageHasLeft(sailing.stage) ? await warehouseFactsOf(shipmentIds) : new Map<string, WarehouseFact>();
      if (hub.size > 0) {
        const houses = await repo.shipmentsToLink(shipmentIds.filter(isUuid), actor.companyID);
        const refused = loadState === "loaded" ? keptBehindRefusal(houses, hub, "linked") : stuffedRefusal(houses, hub, "linked");
        if (refused) throw APIError.failedPrecondition(refused);
      }
    }
    // One left behind of its Master Job, taken off that sailing and linked to it anew, is in the box again.
    const behind = loadState === "short_shipped" ? [] : await repo.leftBehindAmong(shipmentIds.filter(isUuid), actor.companyID);
    const already = loadState === "short_shipped" ? await leftBehindBefore(shipmentIds.filter(isUuid), actor) : null;
    const { linked } = await coLoadingSailingService.linkShipments(sailingId, shipmentIds, actor, reason, loadState, within, saying);
    await coLoadingAgentRecordService.weDid(sailingId, "put", shipmentIds, (jobs) => ({ text: sentences(`Put in the box: ${jobs}`, saying ? `Short-shipped: ${saying.words}` : "") }), actor);
    const notes: string[] = [];
    await backInBox(behind, actor, notes);
    if (loadState === "short_shipped") await leftOutOfBox(shipmentIds.filter(isUuid), already, actor);
    // Before the day it left is written: a shipment that has departed takes nothing more.
    const { filled, differs } = loadState === "short_shipped" || actor.role === AGENT_ROLE ? { filled: 0, differs: [] } : await coLoadingCopyService.fillEmpty(sailingId, shipmentIds, actor, notes);
    if (loadState === "loaded") {
      try {
        const sailing = await repo.get(sailingId, actor.companyID);
        if (sailing && stageHasLeft(sailing.stage)) await lateDeparture(sailing, (await repo.shipmentFacts(sailing.id, actor.companyID)).filter((s) => shipmentIds.includes(s.id)), actor, notes);
      } catch (err) {
        notes.push("The shipments were linked, but they could not be read again: their actual departure was not written - set it on them yourself.");
        log.warn(err, "Co-Loading: a late link's shipments could not be read for their departure", { sailingId });
      }
    }
    // On its Master Job already, one linked as left behind may hold the departure it gave: as after a mark (takeBack).
    if (loadState === "short_shipped") {
      try {
        const sailing = await repo.get(sailingId, actor.companyID);
        if (sailing && stageHasLeft(sailing.stage)) await notInBoxAnyMore(sailing, (await repo.shipmentFacts(sailing.id, actor.companyID)).filter((s) => shipmentIds.includes(s.id)), actor, notes);
      } catch (err) {
        notes.push("The shipments were linked, but they could not be read again: check their vessel and dates yourself.");
        log.warn(err, "Co-Loading: shipments linked as Short-shipped could not be read for what the box gave them", { sailingId });
      }
    }
    return { linked, notes, filled, differs };
  }
}

export const coLoadingRollService = new CoLoadingRollService();

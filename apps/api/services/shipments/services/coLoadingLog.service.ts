import { APIError } from "encore.dev/api";
import type { SailingLog } from "../interfaces/interfaces";
import { dueDatesOf, dueFor, withDue } from "../lib/coLoadingChecklistDue";
import { checklistFor, checklistOf, SAILING_NOTE_MAX, sailingHistory, tickRefusal } from "../lib/coLoadingLog";
import { userNameOf } from "../lib/userName";
import { coLoadingLogRepository as repo, NoteChangedMeanwhile } from "../repositories/coLoadingLog.repository";
import { coLoadingSailingRepository as sailingRepo } from "../repositories/coLoadingSailing.repository";
import { coLoadingSettingRepository } from "../repositories/coLoadingSetting.repository";
import { coLoadingAgentRecordService } from "./coLoadingAgentRecord.service";
import { masterJobArrivalsOf, toItem, today } from "./coLoadingSailingShared";
import { coLoadingServiceService } from "./coLoadingService.service";

// A sailing's checklist, hand-over note and history (Council Outlay 14, C5). Read by everyone; a
// tick and the note are anyone's to set, not while the service is closed. No money: a container's
// box costs stay on Earnings.
class CoLoadingLogService {
  private async sailing(id: string, companyId: string) {
    const row = await sailingRepo.get(id, companyId);
    if (!row) throw APIError.notFound("Sailing not found");
    return row;
  }

  /** Of a cancelled sailing too: its history stays. */
  async log(id: string, companyId: string): Promise<SailingLog> {
    const sailing = await sailingRepo.getKept(id, companyId);
    if (!sailing) throw APIError.notFound("Sailing not found");
    const [service, setting, ticks, changes, links, agentRecord, arrivals] = await Promise.all([
      coLoadingServiceService.get(sailing.serviceId, companyId),
      coLoadingSettingRepository.get(companyId),
      repo.ticks(sailing.id, companyId),
      repo.sailingChanges(sailing.id, companyId),
      repo.historyLinks(sailing.id, companyId),
      coLoadingAgentRecordService.ofSailing(sailing.id, companyId, null),
      masterJobArrivalsOf([sailing], () => null, companyId),
    ]);
    const steps = checklistFor(setting, service.direction);
    return {
      // No step of a cancelled sailing is due.
      checklist: withDue(checklistOf(steps, ticks), sailing.cancelledAt ? [] : dueFor(setting, service.direction, steps), dueDatesOf({ ...toItem(sailing, service), ...arrivals.get(sailing.id) }), sailing.stage, today()),
      note: sailing.note,
      noteByName: sailing.noteByName,
      noteAt: sailing.noteAt ? sailing.noteAt.toISOString() : null,
      history: sailingHistory(
        sailing,
        changes,
        links.map((l) => ({ ...l, movedTo: [l.movedToVessel, l.movedToVoyage].filter(Boolean).join(" ") })),
      ),
      agentRecord,
    };
  }

  /**
   * Ticks or unticks a step of the sailing's checklist; the tick keeps who and when. A step that
   * already stands that way is left as it is: the checklist is answered as it is now.
   */
  async setTick(id: string, step: string, done: boolean, actor: { userID: string; companyID: string }): Promise<SailingLog> {
    const sailing = await this.sailing(id, actor.companyID);
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const now = await this.log(sailing.id, actor.companyID);
    const refusal = tickRefusal(step, done, now.checklist);
    if (refusal) throw APIError.invalidArgument(refusal);
    // By the list's own words, so "b/l received" ticks "B/L received".
    const named = now.checklist.find((i) => i.step.toLowerCase() === step.trim().toLowerCase())!.step;
    await repo.setTick(sailing.id, actor.companyID, named, done, { id: actor.userID, name: await userNameOf(actor.userID) });
    return this.log(sailing.id, actor.companyID);
  }

  /**
   * Writes the hand-over note; "" clears it. With `expected` - the note the screen showed - a note a
   * colleague changed since is not written over unseen: the save is refused, naming who changed it.
   */
  async setNote(id: string, note: string, expected: string | null, actor: { userID: string; companyID: string }): Promise<SailingLog> {
    const text = (note ?? "").trim();
    if (text.length > SAILING_NOTE_MAX) throw APIError.invalidArgument(`Keep the note to ${SAILING_NOTE_MAX.toLocaleString("en-US")} characters.`);
    const sailing = await this.sailing(id, actor.companyID);
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    try {
      if (!(await repo.setNote(sailing.id, actor.companyID, text, expected === null ? null : expected.trim(), by))) throw APIError.notFound("Sailing not found");
    } catch (err) {
      if (err instanceof NoteChangedMeanwhile)
        throw APIError.aborted(`The hand-over note was changed meanwhile${err.by ? ` by ${err.by}` : ""}. Nothing was saved: read the note again, then write yours.`);
      throw err;
    }
    return this.log(sailing.id, actor.companyID);
  }
}

export const coLoadingLogService = new CoLoadingLogService();

import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { auth } from "~encore/clients";
import { isUuid } from "../../../lib/uuid";
import type { MasterJobCostsChangedEvent } from "../../invoicing/topics";
import type { MasterJobHistoryPage, MasterJobNote } from "../interfaces/interfaces";
import { SAILING_NOTE_MAX } from "../lib/coLoadingLog";
import { closedServiceError } from "../lib/coLoadingService";
import { MASTER_JOB_COST_EVENTS, MASTER_JOB_EVENTS } from "../lib/masterJobHistory";
import { isDetailsManager } from "../lib/shipmentEditRule";
import { FORMER_USER, historyLimit, historyValue } from "../lib/shipmentHistory";
import { userNameOf } from "../lib/userName";
import { NoteChangedMeanwhile } from "../repositories/coLoadingLog.repository";
import { coLoadingSailingRepository } from "../repositories/coLoadingSailing.repository";
import { coLoadingServiceRepository } from "../repositories/coLoadingService.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { masterJobHistoryRepository } from "../repositories/masterJobHistory.repository";
import type { MasterJobRecord } from "../schemas/masterJob.schema";
import { coLoadingLogService } from "./coLoadingLog.service";

/** Who a line is by when no person made the change. */
const THE_APP = "The app";

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

// A master job's history and hand-over note (Council Outlay 17, S4 and S6): read by everyone, its cost lines by managers only (D11).
class MasterJobHistoryService {
  async page(id: string, actor: Actor, opts: { before?: string; limit?: number } = {}): Promise<MasterJobHistoryPage> {
    const masterJob = isUuid(id) ? await masterJobHistoryRepository.find(id, actor.companyID) : null;
    if (!masterJob) throw APIError.notFound("Master job not found");
    const before = (opts.before ?? "").trim();
    if (before && !isUuid(before)) throw APIError.invalidArgument("before must be the id of an entry of the page before");
    const limit = historyLimit(opts.limit);
    const costsShown = isDetailsManager(actor.role);
    // One more than shown, so whether an older page follows is known without asking for it.
    const rows = await masterJobHistoryRepository.page(id, actor.companyID, limit + 1, before || null, costsShown ? [] : MASTER_JOB_COST_EVENTS);
    const shown = rows.slice(0, limit);
    const who = await this.whoOf(shown.flatMap((r) => r.userId ?? []));
    return {
      mczNumber: masterJob.mczNumber,
      deleted: masterJob.deletedAt !== null,
      freightMode: masterJob.freightMode,
      tradeDirection: masterJob.tradeDirection,
      costsShown,
      entries: shown.map((r) => {
        const [was, now] = [historyValue(r.oldValue), historyValue(r.newValue)];
        const person = r.userId ? who?.get(r.userId) : undefined;
        return {
          id: r.id,
          field: r.field,
          subject: r.subject,
          oldValue: was.value,
          newValue: now.value,
          cut: was.cut || now.cut,
          changedAt: r.changedAt.toISOString(),
          userName: !r.userId ? THE_APP : (person?.name ?? (who ? FORMER_USER : "")),
          userEmail: person?.email ?? "",
        };
      }),
      nextBefore: rows.length > limit ? shown.at(-1)!.id : null,
    };
  }

  /** The users by id; null when they could not be read, and the history comes without names. */
  private async whoOf(ids: readonly string[]): Promise<Map<string, { name: string; email: string }> | null> {
    if (ids.length === 0) return new Map();
    try {
      const { users } = await auth.userLookup({ ids: [...new Set(ids)], orSuperadmin: true, withDeactivated: true });
      return new Map(users.map((u) => [u.id, { name: u.name, email: u.email }]));
    } catch (err) {
      log.warn(err, "the people of a master job's history could not be read");
      return null;
    }
  }

  /** The cost changes Invoicing tells of. A failure is thrown, so the event comes again. */
  async costsChanged({ companyId, masterJobId, userId, changedAt, changes }: MasterJobCostsChangedEvent): Promise<void> {
    await masterJobHistoryRepository.addTold(
      { companyId, masterJobId, userId },
      changes.map((c) => ({ id: c.id, field: MASTER_JOB_EVENTS[c.what === "split" ? "split" : "cost"], oldValue: c.before || null, newValue: c.after || null })),
      new Date(changedAt),
    );
  }

  /** The hand-over note: a box on a Co-Loading sailing has the sailing's, never a second one. */
  async noteOf(masterJob: MasterJobRecord): Promise<MasterJobNote> {
    const sailing = await coLoadingSailingRepository.sailingOfMasterJob(masterJob.id, masterJob.companyId);
    const { note, noteByName, noteAt } = sailing ?? masterJob;
    const service = sailing ? await coLoadingServiceRepository.get(sailing.serviceId, masterJob.companyId) : null;
    return { note, byName: noteByName, at: noteAt ? noteAt.toISOString() : null, ofSailing: sailing !== null, ownNote: sailing ? masterJob.note : "", locked: service && closedServiceError(service) ? `The note can't be changed: its sailing's service "${service.name}" is closed` : "" };
  }

  /** Writes the note where it is kept; "" clears it. `expected`: the note the page showed, so a colleague's is not written over unseen. */
  async setNote(id: string, note: string, expected: string, actor: Actor): Promise<MasterJobNote> {
    const text = (note ?? "").trim();
    if (text.length > SAILING_NOTE_MAX) throw APIError.invalidArgument(`Keep the note to ${SAILING_NOTE_MAX.toLocaleString("en-US")} characters.`);
    const masterJob = isUuid(id) ? await masterJobRepository.getByIdForCompany(id, actor.companyID) : null;
    if (!masterJob) throw APIError.notFound("Master job not found");
    const sailing = await coLoadingSailingRepository.sailingOfMasterJob(masterJob.id, actor.companyID);
    if (sailing) {
      await coLoadingLogService.setNote(sailing.id, text, expected, actor);
      return this.noteOf(masterJob);
    }
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    try {
      const saved = await masterJobHistoryRepository.setNote(masterJob.id, actor.companyID, text, expected.trim(), by);
      if (!saved) throw APIError.notFound("Master job not found");
      return await this.noteOf(saved);
    } catch (err) {
      if (!(err instanceof NoteChangedMeanwhile)) throw err;
      throw APIError.aborted(`The hand-over note was changed meanwhile${err.by ? ` by ${err.by}` : ""}. Nothing was saved: read the note again, then write yours.`);
    }
  }
}

export const masterJobHistoryService = new MasterJobHistoryService();

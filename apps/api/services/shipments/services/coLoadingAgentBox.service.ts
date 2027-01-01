import log from "encore.dev/log";
import { APIError, ErrCode } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";
import type { AgentArrival, AgentBoxCorrection, AgentBoxDetails, AgentBoxDetailsShown, BoxCorrectionKind, SailingAgentBox } from "../interfaces/interfaces";
import { boxCopy, boxDetailsClosed, boxDetailsWords, checkBoxDetails, CORRECTION_MAX, correctionProblem, CORRECTIONS_OPEN_MAX, correctionWords } from "../lib/coLoadingAgentBox";
import { agentRunsBoxes, latestDayAnywhere } from "../lib/coLoadingAgentQueue";
import { sentences } from "../lib/coLoadingAgentRecord";
import { aboard } from "../lib/coLoadingLoadState";
import { sameChanges } from "../lib/coLoadingMasterJob";
import { stageHasLeft } from "../lib/coLoadingSailing";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { userNameOf } from "../lib/userName";
import { coLoadingAgentBoxRepository as repo } from "../repositories/coLoadingAgentBox.repository";
import { coLoadingSailingRepository as sailingRepo } from "../repositories/coLoadingSailing.repository";
import { masterJobPlannedContainerRepository as planRepo } from "../repositories/masterJobPlannedContainer.repository";
import type { CoLoadingBoxCorrectionRecord } from "../schemas/coLoadingBoxCorrection.schema";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingAgentRecordService as record } from "./coLoadingAgentRecord.service";
import { lackingOf, masterJobSeals } from "./coLoadingBoxSeals";
import { coLoadingServiceService } from "./coLoadingService.service";
import { masterJobService } from "./masterJob.service";
import { masterJobContainerPlanService } from "./masterJobContainerPlan.service";

interface Actor {
  userID: string;
  companyID: string;
  role: string;
}

interface AgentService {
  id: string;
  direction: string;
  mode: string;
  handlingAgentId: string | null;
}

/** Written out field by field: a field added later reaches the agent only once it is named here. */
const detailsShown = (d: AgentBoxDetails | null): AgentBoxDetails | null =>
  d && {
    masterBolNumber: d.masterBolNumber,
    bookingNumber: d.bookingNumber,
    stuffingDate: d.stuffingDate,
    containers: d.containers.map((c) => ({ containerNumber: c.containerNumber, sealNumber: c.sealNumber, tareKg: c.tareKg, vgmKg: c.vgmKg })),
  };

/** `toAgent`: our people are not named. */
const correctionItem = (r: CoLoadingBoxCorrectionRecord, toAgent: boolean): AgentBoxCorrection => ({
  id: r.id,
  kind: r.kind as BoxCorrectionKind,
  text: r.text,
  sentByName: r.sentByName,
  sentAt: r.createdAt.toISOString(),
  doneAt: r.doneAt?.toISOString() ?? null,
  doneByName: toAgent ? "" : r.doneByName,
  answer: r.answer,
});

const CHANGED = "The box details were changed meanwhile, so nothing was saved: look at them as they are now.";

// The box's data between us and a handling agent (Council Outlay 18, step 6): on an import service the agent gives container,
// seal, weights and Master B/L of the box it closed, and corrects it once it has left; on an export service it reads from
// our Master Job what is coming to it. The rules: lib/coLoadingAgentBox. Who the agent is, is judged by the caller.
class CoLoadingAgentBoxService {
  /** What the portal shows of an import box; null on an export service. */
  async detailsFor(sailing: CoLoadingSailingRecord, service: AgentService, companyId: string): Promise<AgentBoxDetailsShown | null> {
    if (!agentRunsBoxes(service)) return null;
    return { details: detailsShown(sailing.agentBox), at: sailing.agentBoxAt?.toISOString() ?? null, lacking: stageHasLeft(sailing.stage) ? "" : lackingOf(sailing, service, await masterJobSeals(sailing.masterJobId, companyId)) };
  }

  /** What the agent at the destination needs to receive an export box, once it is closed for cargo; null before, and on an import service. */
  async arrivalFor(sailing: CoLoadingSailingRecord, service: AgentService, companyId: string): Promise<AgentArrival | null> {
    if (service.direction !== "export" || sailing.stage === "open") return null;
    const detail = await this.masterJobOf(sailing, companyId);
    return {
      masterBolNumber: detail?.masterJob.masterBolNumber ?? "",
      carrier: detail?.masterJob.shippingLine ?? "",
      containers: (detail?.containers ?? []).map((c) => ({ containerNumber: c.containerNumber, sealNumber: c.sealNumber, type: c.type })),
      actualDeparture: detail?.masterJob.actualDeparture ?? null,
      estimatedArrival: detail?.masterJob.estimatedArrival ?? null,
      actualArrival: detail?.masterJob.actualArrival ?? null,
    };
  }

  async correctionsFor(sailingId: string, agentCustomerId: string, companyId: string): Promise<AgentBoxCorrection[]> {
    return (await repo.correctionsOf(sailingId, companyId, agentCustomerId)).map((r) => correctionItem(r, true));
  }

  /** The agent's details, all of them, while the box is here. `expected`: when they were last saved, as the form showed it. Answers when they are now. */
  async save(sailing: CoLoadingSailingRecord, service: AgentService, agentCustomerId: string, input: AgentBoxDetails, expected: string | null, caller: Actor): Promise<{ at: string | null }> {
    // The form's own check comes first, by the sailing as it is now; how many containers it has is judged again under its lock.
    const latest = latestDayAnywhere(new Date());
    const check = (now: CoLoadingSailingRecord) => {
      const checked = checkBoxDetails(input, now.containerCount, latest);
      if ("error" in checked) throw APIError.invalidArgument(checked.error);
      return checked.details;
    };
    const details = check(sailing);
    const was = await repo.saveDetails(sailing.id, caller.companyID, details, await this.by(caller), (now) => {
      const closed = boxDetailsClosed(now.stage);
      if (closed) throw APIError.failedPrecondition(closed);
      if ((now.agentBoxAt?.toISOString() ?? null) !== expected) throw APIError.aborted(CHANGED);
      check(now);
    });
    if (!was) throw APIError.notFound("Sailing not found");
    const text = boxDetailsWords(was.agentBox, details);
    if (text) await record.add("agent", { serviceId: service.id, agentCustomerId, sailingId: sailing.id, did: "details", text }, caller);
    return { at: (await sailingRepo.get(sailing.id, caller.companyID))?.agentBoxAt?.toISOString() ?? null };
  }

  /** A correction of a box that has left: told to us, and it waits on the sailing until one of us answers it. */
  async correct(sailing: CoLoadingSailingRecord, service: AgentService, agentCustomerId: string, kind: string, text: string, caller: Actor): Promise<void> {
    const problem = correctionProblem(kind, text);
    if (problem) throw APIError.invalidArgument(problem);
    const row = await repo.addCorrection(sailing.id, caller.companyID, { agentCustomerId, kind, text: text.trim() }, await this.by(caller), (now, waiting) => {
      if (!stageHasLeft(now.stage)) throw APIError.failedPrecondition("This box has not left yet: change its details instead.");
      if (waiting >= CORRECTIONS_OPEN_MAX) throw APIError.failedPrecondition(`${waiting} corrections of this box wait for us: no more can be sent until some are answered.`);
    });
    if (!row) throw APIError.notFound("Sailing not found");
    await record.add("agent", { serviceId: service.id, agentCustomerId, sailingId: sailing.id, did: "correction", text: sentences("Sent a correction", correctionWords(kind, text)) }, caller);
  }

  // ─── Our people's side ───

  async ofSailing(sailingId: string, companyId: string): Promise<SailingAgentBox> {
    const sailing = await this.sailing(sailingId, companyId);
    const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
    const corrections = (await repo.correctionsOf(sailing.id, companyId)).map((r) => correctionItem(r, false));
    const asked = agentRunsBoxes(service) && !!service.handlingAgentId;
    const { mczNumber, copy } = sailing.agentBox ? await this.copyOf(sailing, sailing.agentBox, companyId) : { mczNumber: null, copy: null };
    return {
      shown: asked || !!sailing.agentBox || corrections.length > 0,
      details: detailsShown(sailing.agentBox),
      byName: sailing.agentBoxByName,
      at: sailing.agentBoxAt?.toISOString() ?? null,
      lacking: stageHasLeft(sailing.stage) ? "" : lackingOf(sailing, service, await masterJobSeals(sailing.masterJobId, companyId)),
      mczNumber,
      changes: copy?.changes ?? [],
      corrections,
    };
  }

  /**
   * Copies the agent's details to the sailing's Master Job, by the Master Job's own rules and only as the person saw it
   * (`seen`): its containers, their weights and loading day, then the Master B/L and the booking. Three writes of the Master
   * Job; when a later one is refused, those before it stand and it is said, and the next copy offers only the rest.
   * `confirmDuplicateMasterBol`: the person said to have a Master B/L another Master Job has on both.
   */
  async copy(sailingId: string, seen: { field: string; old: string; next: string }[], actor: Actor, confirmDuplicateMasterBol = false): Promise<SailingAgentBox> {
    const sailing = await this.sailing(sailingId, actor.companyID);
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    if (!sailing.agentBox) throw APIError.failedPrecondition("The agent gave no box details yet.");
    const { detail, copy, mczNumber } = await this.copyOf(sailing, sailing.agentBox, actor.companyID);
    if (!detail || !copy) throw APIError.failedPrecondition("This sailing has no Master Job yet: make it or link one first.");
    if (!sameChanges(seen, copy.changes)) throw APIError.aborted(`The box details or ${mczNumber} were changed meanwhile, so nothing was saved: look at the differences again.`);
    const id = detail.masterJob.id;
    const done: string[] = [];
    const write = async (what: string, work: () => Promise<unknown>) => {
      try {
        await work();
        done.push(what);
      } catch (err) {
        if (done.length === 0 || !(err instanceof APIError)) throw err;
        log.warn(err, "Co-Loading: the agent's box details were copied to the Master Job in part", { sailingId, what });
        // Its details go along: a Master B/L of another Master Job is asked about by them. Something was saved by now.
        const refused = new APIError(err.code, `On ${mczNumber} now: ${done.join(" and ")}. The rest was refused: ${err.message.replace(", so nothing was saved", "")}`);
        throw err.details ? refused.withDetails(err.details) : refused;
      }
    };
    if (copy.containers) {
      const { containers, renamed } = copy;
      await write("the containers", () => masterJobService.setContainers(id, actor.companyID, containers, actor.userID, actor, detail.containers, renamed));
    }
    if (copy.plan.length > 0) await write("the weights and loading days", () => masterJobContainerPlanService.takeBoxes(id, actor, copy.plan));
    if (Object.keys(copy.fields).length > 0)
      await write("the Master B/L and booking", () => {
        const expected = Object.fromEntries(Object.keys(copy.fields).map((field) => [field, detail.masterJob[field as keyof typeof copy.fields]]));
        return masterJobService.update(id, actor.companyID, copy.fields, actor.userID, { userID: actor.userID, role: actor.role }, { expected, ...(confirmDuplicateMasterBol ? { confirmDuplicateMasterBol } : {}) });
      });
    return this.ofSailing(sailing.id, actor.companyID);
  }

  /** Marks a correction done, with our answer: the agent reads it on the sailing and in its news. */
  async settle(id: string, answer: string, actor: Actor): Promise<void> {
    const words = answer.trim();
    if (!words) throw APIError.invalidArgument("Write the agent an answer.");
    if (words.length > CORRECTION_MAX) throw APIError.invalidArgument(`Keep it to ${CORRECTION_MAX} characters.`);
    const row = isUuid(id) ? await repo.correction(id, actor.companyID) : null;
    if (!row) throw APIError.notFound("Correction not found");
    const sailing = await this.sailing(row.sailingId, actor.companyID);
    if (!(await repo.settle(row.id, actor.companyID, words, await this.by(actor)))) throw APIError.failedPrecondition("A colleague answered this correction meanwhile.");
    const about = correctionWords(row.kind, row.text);
    await record.add(
      "ours",
      { serviceId: sailing.serviceId, agentCustomerId: row.agentCustomerId, sailingId: sailing.id, did: "answered", text: sentences("Answered the agent's correction", about, `Our answer: ${words}`), agentText: sentences("Your correction is done", about, `Our answer: ${words}`) },
      actor,
    );
  }

  private async copyOf(sailing: CoLoadingSailingRecord, details: AgentBoxDetails, companyId: string) {
    const detail = await this.masterJobOf(sailing, companyId);
    if (!detail) return { detail: null, copy: null, mczNumber: null };
    const { masterJob, containers, shipments } = detail;
    const [plan, linked, corrections] = await Promise.all([planRepo.list(masterJob.id, companyId), sailingRepo.boxShipments(sailing.id, companyId), repo.correctionsOf(sailing.id, companyId)]);
    // On the Master Job and in this box: one Short-shipped is on no container of it.
    const leftBehind = new Set(linked.filter((s) => !aboard({ counted: s.status !== CANCELLED_STATUS, loadState: s.loadState ?? undefined })).map((s) => s.id));
    const inBox = shipments.filter((h) => h.status !== CANCELLED_STATUS && !leftBehind.has(h.id)).map((h) => h.id);
    const copy = boxCopy(details, { masterBolNumber: masterJob.masterBolNumber, bookingNumber: masterJob.bookingNumber ?? "", containers, plan }, sailing, inBox, corrections.length > 0);
    return { detail, copy, mczNumber: masterJob.mczNumber };
  }

  /** The sailing's Master Job; null for none, and for one deleted since. */
  private async masterJobOf(sailing: CoLoadingSailingRecord, companyId: string) {
    if (!sailing.masterJobId) return null;
    try {
      return await masterJobService.get(sailing.masterJobId, companyId);
    } catch (err) {
      if (err instanceof APIError && err.code === ErrCode.NotFound) return null;
      throw err;
    }
  }

  private async sailing(id: string, companyId: string): Promise<CoLoadingSailingRecord> {
    const row = isUuid(id) ? await sailingRepo.get(id, companyId) : null;
    if (!row) throw APIError.notFound("Sailing not found");
    return row;
  }

  private async by({ userID }: Actor) {
    return { id: userID, name: await userNameOf(userID) };
  }
}

export const coLoadingAgentBoxService = new CoLoadingAgentBoxService();

import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { isUuid } from "../../../lib/uuid";
import { businessDay } from "../../../lib/businessDate";
import type { CoLoadingSailingItem, SailingDeparture } from "../interfaces/interfaces";
import { actualDepartureRefusal, dayWords, departurePlan, keepsOwnDays, notSailedWords, type AtdOutcome, type DepartureHouse, type DeparturePlan, type NotSailedHouse } from "../lib/coLoadingRoll";
import { isSailingStage, LINK_AT_ONCE_MAX, stageChange, stageHasLeft } from "../lib/coLoadingSailing";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { shipmentService } from "./shipment.service";
import { coLoadingSailingRepository as repo } from "../repositories/coLoadingSailing.repository";
import { masterJobRepository } from "../repositories/masterJob.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { ownBoxLackingOf } from "./coLoadingBoxSeals";
import { coLoadingServiceService } from "./coLoadingService.service";
import { masterJobService } from "./masterJob.service";
import { keptBehindRefusal } from "../lib/coLoadingWarehouseRule";
import { isLeaving, notMarked } from "../lib/coLoadingLoadState";
import { coLoadingStatusService } from "./coLoadingStatus.service";
import { coLoadingTodoService } from "./coLoadingTodo.service";
import { warehouseFactsOf } from "./coLoadingWarehouseFacts";
import { type Actor, RULE, asStored, jobsOf, nameOf, notYours, once, takeBack, whyNot } from "./coLoadingRollShared";

/** What "Departed" (or a set-back) is asked to do with the stage. */
export interface DepartureInput {
  markLoaded: boolean;
  /** How many unmarked shipments the dialog showed (Test Council S1-12). */
  unmarkedSeen?: number;
  /** The day it left, YYYY-MM-DD: its departure date becomes it (S1-Q2 (b)). */
  actualDeparture?: string;
  /** Write that day as the ATD to the Master Job and the loaded shipments; left out, it is written (as before). */
  writeAtd?: boolean;
  /** Write it over an ATD already recorded that differs (S1-02); left out, theirs stays. */
  replaceAtd?: boolean;
  /**
   * The houses of the Master Job that did not sail which the person agreed to take off it first, as
   * the dialog showed them (S1-01, Review R1-M2): only those still not-sailed houses of it are taken
   * off; any other stays, and while one does - but for a Short-shipped one, which keeps its own dates -
   * the Master Job's ATD is left unwritten.
   */
  leaveMasterJobIds?: string[];
  /** The houses of the Master Job on no sailing that the person says sailed in this box: counted as sailed, they get the ATD through the Master Job (Review R1-M2). */
  sailedInBoxIds?: string[];
  /** On a manager's set-back of a sailing that has left: clear the ATD where it is still its departure date (S1-08). */
  clearAtd?: boolean;
  /** A manager's reason to go ahead with a screening match aboard (S2-Q2 (b)). */
  screeningReason?: string;
  /** With markLoaded: why those with no export MRN are loaded all the same (Council Outlay 19, C5). */
  noMrnReason?: string;
  /** As the sailing leaves: the status to set its loaded shipments to (Council Outlay 19, D3); left out, none is changed. */
  shipmentStatus?: string;
}

/** What the dialog asks the departure preview for: the day typed and its ticks and answers, as the stage change would send them (Review R1-m10). */
export type DepartureAsked = Pick<DepartureInput, "actualDeparture" | "replaceAtd" | "leaveMasterJobIds" | "sailedInBoxIds"> & { markLoaded?: boolean };

/** What the plan takes of a stage change's ticks and answers. */
type DepartureOptions = { leaveMasterJobIds: string[]; sailedInBoxIds: string[]; replace: boolean };

/** The houses a request names, each once, at most what one call takes: only ids, the rest is no house. */
const idsOf = (ids: readonly string[] | undefined): string[] => [...new Set(asStored((ids ?? []).filter(isUuid)))].slice(0, LINK_AT_ONCE_MAX);

const optionsOf = (asked: { replaceAtd?: boolean; leaveMasterJobIds?: string[]; sailedInBoxIds?: string[] }): DepartureOptions => ({
  leaveMasterJobIds: idsOf(asked.leaveMasterJobIds),
  sailedInBoxIds: idsOf(asked.sailedInBoxIds),
  replace: asked.replaceAtd === true,
});

/**
 * The houses that stay on the Master Job and did not sail, in words for the note that its ATD was not written (Review
 * R1-M2), and the step that puts it right once the sailing has left and Departed's dialog opens no more (second review,
 * Minor 5): the Master Job's own page.
 */
function stillOnWords(houses: readonly NotSailedHouse[]): string {
  const said = houses.filter((h) => h.place !== "off_sailing");
  const unsaid = houses.filter((h) => h.place === "off_sailing");
  const is = (n: number) => (n === 1 ? "is" : "are");
  const pronoun = (n: number) => (n === 1 ? "it is" : "they are");
  const why = [
    ...(said.length > 0 ? [`${said.map((h) => `${h.jobNumber} (${notSailedWords(h)})`).join(", ")} ${is(said.length)} on it and did not sail in this box`] : []),
    ...(unsaid.length > 0 ? [`${jobsOf(unsaid)} ${is(unsaid.length)} on it and on no sailing, not said to have sailed in this box`] : []),
  ].join("; ");
  const once =
    said.length > 0 && unsaid.length > 0
      ? `${jobsOf(said)} ${is(said.length)} taken off it, and ${jobsOf(unsaid)} taken off it or known to have sailed in this box`
      : said.length > 0
        ? `${pronoun(said.length)} taken off it`
        : `${pronoun(unsaid.length)} taken off it, or known to have sailed in this box`;
  return `${why}. Write the ATD on the Master Job's page once ${once}.`;
}

/**
 * How an ATD left as it is because it differs is put right once the sailing has left and Departed's dialog opens no
 * more (second review, Minor 5): on the Master Job's own page, or a manager sets the sailing back and Departed again.
 */
const replaceLater = (day: string, over: string) => `To put ${dayWords(day)} over ${over}, write it on the Master Job's page, or a manager sets the sailing back and sets Departed again with "Replace" ticked.`;

/** A shipment of the Master Job as "Departed" weighs it. */
const houseOf = (s: { id: string; jobNumber: string; status: string; actualDeparture: string | null; personInCharge: string; holidayCover: string; masterJobId: string | null }): DepartureHouse => ({
  id: s.id,
  jobNumber: s.jobNumber,
  status: s.status,
  actualDeparture: s.actualDeparture,
  personInCharge: s.personInCharge,
  holidayCover: s.holidayCover,
  masterJobId: s.masterJobId,
});

/**
 * "Departed" in one step (Owl Council 2, L13): the stage is set by the sailing's own rules, the day
 * it left becomes its departure date (Test Council S1-Q2 (b)), and - unless unticked - that day is
 * written as the Actual Departure where it belongs: to the sailing's Master Job, which carries it to
 * its houses, and to each loaded shipment that is in no Master Job, through the shipment's own rules.
 * What it writes is worked out first (lib/coLoadingRoll departurePlan): never through the Master Job
 * onto a house that did not sail (S1-01), never over an ATD already recorded unasked (S1-02), and
 * only where the one who sets it may change the house - checked before the stage is touched (S1-04).
 * A shipment's status is not changed: its own page offers it.
 */
class CoLoadingDepartureService {
  /**
   * The sailing's box as "Departed" weighs it: its shipments with their marks, its Master Job and
   * that Master Job's houses - for each house not on this sailing, the other live sailing it is on,
   * by name (Review R1-M2).
   */
  private async boxOf(sailing: CoLoadingSailingRecord, companyId: string) {
    const links = await repo.linksForDeparture(sailing.id, companyId);
    const masterJob = sailing.masterJobId ? await masterJobRepository.getByIdForCompany(sailing.masterJobId, companyId) : null;
    const houses = masterJob ? (await shipmentRepository.findByMasterJobId(masterJob.id, companyId)).map(houseOf) : [];
    const onThis = new Set(links.map((l) => l.id));
    const away = houses.filter((h) => !onThis.has(h.id)).map((h) => h.id);
    const elsewhere = new Map((away.length > 0 ? await repo.sailingsOf(away, companyId) : []).map((l) => [l.shipmentId, nameOf(l)]));
    const leftBehind = masterJob && away.length > 0 ? await repo.leftBehindOf(masterJob.id, companyId) : new Set<string>();
    return { links, masterJob, houses, elsewhere, leftBehind };
  }

  private planFrom(box: Awaited<ReturnType<CoLoadingDepartureService["boxOf"]>>, day: string, markLoaded: boolean, options: DepartureOptions): DeparturePlan & { mczNumber: string; masterJobAtd: string | null } {
    const { links, masterJob, houses, elsewhere, leftBehind } = box;
    const plan = departurePlan({ day, masterJob: masterJob && { id: masterJob.id, mczNumber: masterJob.mczNumber, actualDeparture: masterJob.actualDeparture }, houses, links, elsewhere, leftBehind, markLoaded, ...options, cancelledStatus: CANCELLED_STATUS });
    return { ...plan, mczNumber: masterJob?.mczNumber ?? "", masterJobAtd: masterJob?.actualDeparture ?? null };
  }

  private async planOf(sailing: CoLoadingSailingRecord, day: string, markLoaded: boolean, options: DepartureOptions, companyId: string): Promise<DeparturePlan & { mczNumber: string; masterJobAtd: string | null }> {
    return this.planFrom(await this.boxOf(sailing, companyId), day, markLoaded, options);
  }

  /** What a box we send ourselves has no record of as it leaves (Council Outlay 19, C3); "" where it could not be read: the stage change judges again. */
  private async boxLackingOf(sailing: CoLoadingSailingRecord, companyId: string): Promise<string> {
    try {
      return await ownBoxLackingOf(sailing, await coLoadingServiceService.get(sailing.serviceId, companyId), companyId);
    } catch (err) {
      log.warn(err, "Co-Loading: what the box lacks could not be read for the Departed dialog", { sailingId: sailing.id });
      return "";
    }
  }

  /**
   * What "Departed" would write, for its dialog: no write, for everyone. Its houses that did not sail
   * are listed whatever was answered for them; what differs and what the person may not change follow
   * the day, the ticks and the answers the dialog holds (`asked`), as the step would weigh them - the
   * shipments it would really change (Review R1-m10).
   */
  async preview(id: string, actor: Actor, asked: DepartureAsked = {}): Promise<SailingDeparture> {
    // The list's length is not checked on a query by its type, as it is on the stage change's body.
    for (const ids of [asked.leaveMasterJobIds, asked.sailedInBoxIds])
      if (ids && ids.length > LINK_AT_ONCE_MAX) throw APIError.invalidArgument(`At most ${LINK_AT_ONCE_MAX} shipments at once.`);
    const sailing = isUuid(id) ? await repo.get(id, actor.companyID) : null;
    if (!sailing) throw APIError.notFound("Sailing not found");
    const box = await this.boxOf(sailing, actor.companyID);
    const day = /^\d{4}-\d{2}-\d{2}$/.test(asked.actualDeparture ?? "") ? asked.actualDeparture! : "";
    const plan = this.planFrom(box, day, asked.markLoaded === true, optionsOf(asked));
    const counted = box.links.filter((l) => l.status !== CANCELLED_STATUS);
    return {
      masterJob: box.masterJob ? { mczNumber: box.masterJob.mczNumber, actualDeparture: box.masterJob.actualDeparture } : null,
      notSailed: plan.notSailed.map((h) => ({ shipmentId: h.id, jobNumber: h.jobNumber, place: h.place, ...(h.sailing !== undefined ? { sailing: h.sailing } : {}) })),
      recorded: counted.flatMap((l) => (l.actualDeparture ? [{ shipmentId: l.id, jobNumber: l.jobNumber, actualDeparture: l.actualDeparture }] : [])),
      differing: plan.differing,
      notYours: (await notYours(once(plan.touched), actor)).map((h) => h.jobNumber).sort(),
      // Counted nowhere but still on the Master Job, so its save writes them: the dialog names them as cancelled (second review, Minor 4).
      cancelledOnMasterJob: box.houses.filter((h) => h.status === CANCELLED_STATUS).map((h) => h.jobNumber).sort(),
      boxLacking: stageHasLeft(sailing.stage) ? "" : await this.boxLackingOf(sailing, actor.companyID),
    };
  }

  async setStage(id: string, stage: string, input: DepartureInput, actor: Actor): Promise<CoLoadingSailingItem> {
    // Checked before anything is set: a stage is not set over a status that cannot be.
    const status = input.shipmentStatus?.trim() ? coLoadingStatusService.check(input.shipmentStatus) : null;
    if (status && !stageHasLeft(stage)) throw APIError.invalidArgument("The loaded shipments' status is set as the sailing leaves.");
    const sailing = await this.stageNow(id, stage, input, actor);
    if (status) sailing.statuses = await coLoadingStatusService.setLoaded(sailing.id, status, actor);
    await coLoadingTodoService.keep(sailing.id, [...(sailing.atd?.notes ?? []), ...(sailing.statuses?.refused ?? []).map((r) => `${r.jobNumber}: the status "${status}" was not set - ${r.reason}`)], actor);
    return sailing;
  }

  private async stageNow(id: string, stage: string, input: DepartureInput, actor: Actor): Promise<CoLoadingSailingItem> {
    const day = (input.actualDeparture ?? "").trim();
    // No stage at all is said first, not that its day does not go with it.
    const picked = stageChange("", stage);
    if ("error" in picked) throw APIError.invalidArgument(picked.error);
    if (day) {
      const refusal = actualDepartureRefusal(stage, day, businessDay(new Date()));
      if (refusal) throw APIError.invalidArgument(refusal);
      if (input.clearAtd) throw APIError.invalidArgument("Either write the actual departure or clear it, not both.");
    }
    const writeAtd = !!day && input.writeAtd !== false;
    const options = optionsOf(input);
    const before = isUuid(id) && (writeAtd || input.clearAtd || input.markLoaded) ? await repo.get(id, actor.companyID) : null;
    const box = writeAtd && before ? await this.boxOf(before, actor.companyID) : null;
    const plan = box ? this.planFrom(box, day, input.markLoaded, options) : null;
    if (plan) {
      // Who may write it is judged before the stage is touched: a refusal leaves everything as it was.
      const refused = await notYours(plan.touched, actor);
      if (refused.length > 0) {
        // A cancelled house still on the Master Job is named as such, with how it comes off (second review, Minor 4).
        const cancelled = refused.filter((h) => h.status === CANCELLED_STATUS);
        const named = refused.map((h) => (h.status === CANCELLED_STATUS ? `${h.jobNumber} (cancelled, still on the Master Job)` : h.jobNumber)).join(", ");
        const offIt = cancelled.length === 0 ? "" : ` ${cancelled.length === 1 ? "A cancelled one is" : "Cancelled ones are"} taken off on the Master Job's page, or by ${cancelled.length === 1 ? "its" : "their"} Person in Charge.`;
        throw APIError.permissionDenied(`${RULE} can change ${named}, which the actual departure would be written to or taken off the Master Job for. Nothing was set: untick writing the actual departure to set the stage alone, or ask their Person in Charge or a manager.${offIt}`);
      }
    }
    // "The rest was loaded" is not said over cargo the warehouse still has at the hub (Test Council S5-06), and neither
    // is "sailed in this box" of a Master Job's house on no sailing, which then takes the ATD through the Master Job:
    // asked before the stage is touched, only for the shipments the step would count as sailed that nobody marked.
    // Marked Short-shipped, the step then offers to take such a house
    // off the Master Job (leaveMasterJobIds), so the box's departure never reaches it.
    if (before && isSailingStage(stage) && isLeaving(before.stage, stage)) {
      const links = input.markLoaded ? (box?.links ?? (await repo.linksForDeparture(before.id, actor.companyID))) : [];
      const unmarked = links.filter((l) => l.status !== CANCELLED_STATUS && notMarked(l.loadState));
      const said = plan?.saidSailed ?? [];
      if (unmarked.length + said.length > 0) {
        const hub = await warehouseFactsOf([...unmarked, ...said].map((h) => h.id));
        const behind = keptBehindRefusal(unmarked, hub) ?? keptBehindRefusal(said, hub, "said");
        if (behind) throw APIError.failedPrecondition(behind);
      }
    }
    const sailing = await coLoadingSailingService.setStage(id, stage, actor, {
      markLoaded: input.markLoaded,
      unmarkedSeen: input.unmarkedSeen,
      departureDate: day || undefined,
      screeningReason: input.screeningReason,
      noMrnReason: input.noMrnReason,
      // Left out stays left out: a set-back of a sailing that has left is refused without the answer (stale page).
      clearAtd: input.clearAtd,
    });
    if (input.clearAtd) return { ...sailing, atd: await this.clear(sailing.id, before?.departureDate ?? null, actor) };
    if (!writeAtd) return sailing;
    return { ...sailing, atd: await this.write(sailing.id, day, options, actor) };
  }

  /** The writes, after the stage is set, on the box as it is now - its marks set with the stage. Best effort: what is not written is named. */
  private async write(sailingId: string, day: string, options: DepartureOptions, actor: Actor): Promise<AtdOutcome> {
    const atd: AtdOutcome = { written: 0, notes: [] };
    try {
      const row = await repo.get(sailingId, actor.companyID);
      if (!row) return atd;
      const plan = await this.planOf(row, day, false, options, actor.companyID);
      const refused = new Set((await notYours(plan.touched, actor)).map((h) => h.id));
      // 1. Off the Master Job first: the houses the person agreed to take off that are still its houses that did not sail -
      //    with what the box gave them, their departure too (Review R1-M1, R1-M2). Any other stays on it.
      let stillOn: NotSailedHouse[] = plan.staying;
      if (plan.leaving.length > 0 && row.masterJobId) {
        for (const h of plan.leaving.filter((x) => refused.has(x.id))) atd.notes.push(`${RULE} can take ${h.jobNumber} off the Master Job ${plan.mczNumber}: it stays on it.`);
        const allowed = plan.leaving.filter((h) => !refused.has(h.id));
        const left = await takeBack(row, allowed, allowed, false, actor, { leftMasterJob: 0, notes: atd.notes });
        stillOn = [...plan.staying, ...plan.leaving.filter((h) => !left.has(h.id) && !keepsOwnDays(h))];
      }
      // 2. The Master Job, which carries it to its houses: only once no house that did not sail and would get it is on it.
      const step = plan.masterJob === "write" && stillOn.length > 0 ? "blocked" : plan.masterJob;
      if (step === "write") {
        // Its save writes every house on it: each is held to its rule, cancelled ones too (Review R1-M2).
        const notMine = plan.staysOn.filter((h) => refused.has(h.id));
        if (notMine.length > 0) atd.notes.push(`The actual departure was not written to the Master Job ${plan.mczNumber}: ${RULE} can change ${jobsOf(notMine)}.`);
        else
          try {
            await masterJobService.update(row.masterJobId!, actor.companyID, { actualDeparture: day }, actor.userID, { userID: actor.userID, role: actor.role });
            atd.written += plan.throughMasterJob.length;
          } catch (err) {
            atd.notes.push(`The actual departure was not written to the sailing's Master Job: ${whyNot(err)}`);
            if (!(err instanceof APIError)) log.warn(err, "Co-Loading departure: the Master Job did not take the ATD", { sailingId: row.id });
          }
      } else if (step === "same") {
        atd.written += plan.throughMasterJob.length;
      } else if (step === "differs" && plan.masterJobAtd) {
        atd.notes.push(`The Master Job ${plan.mczNumber} carries the actual departure ${dayWords(plan.masterJobAtd)}: left as it is. ${replaceLater(day, "it")}`);
      } else if (step === "differs") {
        // Its own ATD is empty, but a house on it carries another: a save of the Master Job would write over it (Review R1-m1).
        const one = plan.otherDays.length === 1;
        atd.notes.push(
          `The actual departure was not written to the Master Job ${plan.mczNumber}: ${plan.otherDays.map((h) => `${h.jobNumber} ${dayWords(h.actualDeparture ?? "")}`).join(", ")} on it ${one ? "carries" : "carry"} another actual departure, left as it is. ${replaceLater(day, one ? "it" : "them")}`,
        );
      } else if (step === "blocked") {
        atd.notes.push(`The actual departure was not written to the Master Job ${plan.mczNumber}: ${stillOnWords(stillOn)}`);
      }
      // 3. The loaded shipments in no Master Job: an empty ATD is filled, one that differs is left unless replaced.
      for (const o of plan.own) {
        if (o.step === "same") {
          atd.written += 1;
          continue;
        }
        if (o.step === "differs") {
          atd.notes.push(`${o.link.jobNumber} carries the actual departure ${dayWords(o.link.actualDeparture ?? "")}: left as it is.`);
          continue;
        }
        if (refused.has(o.link.id)) {
          atd.notes.push(`${o.link.jobNumber}: the actual departure was not written - ${RULE} can change it.`);
          continue;
        }
        try {
          await shipmentService.update(o.link.id, actor.companyID, { actualDeparture: day }, actor.userID, actor.role);
          atd.written += 1;
        } catch (err) {
          atd.notes.push(`${o.link.jobNumber}: the actual departure was not written - ${whyNot(err)}`);
          if (!(err instanceof APIError)) log.warn(err, "Co-Loading departure: a shipment did not take the ATD", { shipmentId: o.link.id });
        }
      }
      for (const l of plan.otherMasterJob) atd.notes.push(`${l.jobNumber} is in another Master Job: its actual departure comes from there.`);
      // Said to have sailed in this box, but marked Short-shipped: it keeps its own dates on the Master Job, so it is not counted.
      for (const h of plan.notSailed.filter((x) => keepsOwnDays(x) && options.sailedInBoxIds.includes(x.id)))
        atd.notes.push(`${h.jobNumber} was marked Short-shipped, so it keeps its own dates on the Master Job ${plan.mczNumber}: the actual departure was not written to it. If it did sail in this box, put it on the sailing as Loaded.`);
      await this.takeBackLate(row, day, [...plan.own.map((o) => o.link), ...plan.throughMasterJob], actor, atd);
    } catch (err) {
      atd.notes.push("The actual departure could not be written to the shipments: set it on them yourself.");
      log.warn(err, "Co-Loading departure: the ATD could not be written", { sailingId });
    }
    return atd;
  }

  /**
   * The box read again once the ATD is written (COL-2803): a shipment marked Short-shipped, removed or moved to
   * another sailing while it was being written may have had nothing to give back yet when that was done, and got
   * the day after it. It is taken off here then. What is saved after this read finds the day written, and takes it
   * off itself. Of one that left the sailing only the ATD is taken: the rest may be its new sailing's by now.
   */
  private async takeBackLate(row: CoLoadingSailingRecord, day: string, sailed: readonly { id: string; jobNumber: string }[], actor: Actor, atd: AtdOutcome): Promise<void> {
    try {
      const links = new Map((await repo.linksForDeparture(row.id, actor.companyID)).map((l) => [l.id, l]));
      const late = sailed.flatMap((s) => links.get(s.id) ?? []).filter((l) => l.loadState === "short_shipped" && !l.masterJobId && l.actualDeparture === day);
      if (late.length > 0) {
        await takeBack(row, late, [], true, actor, { leftMasterJob: 0, notes: atd.notes });
        atd.written = Math.max(0, atd.written - late.length);
      }
      for (const s of sailed.filter((x) => !links.has(x.id))) {
        const gone = await shipmentRepository.getByIdForCompany(s.id, actor.companyID);
        if (!gone || gone.masterJobId || gone.status === CANCELLED_STATUS || gone.actualDeparture !== day) continue;
        try {
          await shipmentService.update(s.id, actor.companyID, { actualDeparture: null }, actor.userID, actor.role);
          atd.written = Math.max(0, atd.written - 1);
          atd.notes.push(`${s.jobNumber} was taken off this sailing meanwhile: the actual departure ${dayWords(day)} was not left on it.`);
        } catch (err) {
          atd.notes.push(`${s.jobNumber} was taken off this sailing meanwhile, but the actual departure ${dayWords(day)} is still on it - ${whyNot(err)}`);
          if (!(err instanceof APIError)) log.warn(err, "Co-Loading departure: a shipment taken off meanwhile did not give back the ATD", { shipmentId: s.id });
        }
      }
    } catch (err) {
      // The dates are written: only whether something changed in between is not known - and that is said (review of system-29).
      log.warn(err, "Co-Loading departure: the box could not be read again after the ATD was written", { sailingId: row.id });
      if (sailed.length > 0) {
        atd.notes.push(
          `The sailing could not be read again after the actual departure ${dayWords(day)} was written: a shipment marked Short-shipped, removed or moved meanwhile may still carry it - check the actual departure of ${jobsOf(sailed)} yourself.`,
        );
      }
    }
  }

  /**
   * A manager set a sailing that had left back (Test Council S1-08): the ATD it wrote is cleared
   * where it is still its departure date - on the Master Job, which clears it on its houses, and on
   * the shipments in no Master Job. Best effort: what is not cleared is named.
   */
  private async clear(sailingId: string, day: string | null, actor: Actor): Promise<AtdOutcome> {
    const atd: AtdOutcome = { written: 0, cleared: 0, notes: [] };
    if (!day) {
      atd.notes.push("The sailing has no departure date: no actual departure was cleared.");
      return atd;
    }
    try {
      const row = await repo.get(sailingId, actor.companyID);
      if (!row) return atd;
      const { links, masterJob, houses, leftBehind } = await this.boxOf(row, actor.companyID);
      // One left behind keeps its own dates on the Master Job: its save clears nothing there.
      const behind = new Set([...leftBehind, ...links.filter((l) => l.loadState === "short_shipped").map((l) => l.id)]);
      if (masterJob?.actualDeparture === day) {
        try {
          await masterJobService.update(masterJob.id, actor.companyID, { actualDeparture: null }, actor.userID, { userID: actor.userID, role: actor.role });
          atd.cleared! += houses.filter((h) => h.actualDeparture === day && !behind.has(h.id)).length;
        } catch (err) {
          atd.notes.push(`The actual departure was not cleared on the Master Job ${masterJob.mczNumber}: ${whyNot(err)}`);
        }
      } else if (masterJob?.actualDeparture) {
        atd.notes.push(`The Master Job ${masterJob.mczNumber} carries the actual departure ${dayWords(masterJob.actualDeparture)}, not ${dayWords(day)}: left as it is.`);
      }
      const kept = houses.filter((h) => behind.has(h.id) && h.status !== CANCELLED_STATUS && h.actualDeparture === day);
      if (masterJob && kept.length > 0) {
        const one = kept.length === 1;
        atd.notes.push(`${jobsOf(kept)} ${one ? "is" : "are"} Short-shipped and ${one ? "keeps its" : "keep their"} own dates on the Master Job ${masterJob.mczNumber}: the actual departure ${dayWords(day)} is still on ${one ? "it" : "them"} - clear it on the shipment${one ? "" : "s"} yourself.`);
      }
      for (const l of links) {
        if (l.status === CANCELLED_STATUS || l.masterJobId || l.actualDeparture !== day) continue;
        try {
          await shipmentService.update(l.id, actor.companyID, { actualDeparture: null }, actor.userID, actor.role);
          atd.cleared! += 1;
        } catch (err) {
          atd.notes.push(`${l.jobNumber}: the actual departure was not cleared - ${whyNot(err)}`);
        }
      }
    } catch (err) {
      atd.notes.push("The actual departure could not be cleared on the shipments: clear it on them yourself.");
      log.warn(err, "Co-Loading set-back: the ATD could not be cleared", { sailingId });
    }
    return atd;
  }
}
export const coLoadingDepartureService = new CoLoadingDepartureService();

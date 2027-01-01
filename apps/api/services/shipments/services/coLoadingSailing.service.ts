import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { AGENT_ROLE } from "../../../lib/agentRole";
import { isUuid } from "../../../lib/uuid";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import type { BoxUtilization, CoLoadingSailingItem, CoLoadingServiceItem, CoLoadingSettings } from "../interfaces/interfaces";
import { serviceDefaultCosts } from "../lib/coLoadingBoxCosts";
import { rightNow } from "../lib/coLoadingClock";
import { canManageServices } from "../lib/coLoadingService";
import { coLoadingBoxCostRepository as boxCostRepo } from "../repositories/coLoadingBoxCost.repository";
import { dangerousAboard, dangerousNotNamed, dangerousUnnamedIn, declaredRows } from "../lib/boxUtilization";
import { boxOverNotice, dangerousSinceLinkedNotice } from "../lib/coLoadingBoxOverNotice";
import { aboard, goesAhead, isLeaving, isLoadState, joinsClosedRefusal, linkMarkRefusal, LOAD_STATE_LABEL, loadedWithMatchRefusal, loadMarkRefusal, marksLoadedOnLeaving, notMarked, removalReasonRefusal, SCREENING_UNREAD_NOTE, goAheadHolds, goAheadNote, stageMoveRefusal } from "../lib/coLoadingLoadState";
import { moneyOfRow } from "../lib/coLoadingServiceMoney";
import { boxIsOver, overByHand, overStep } from "../lib/coLoadingCargoChange";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { stageHasLeft } from "../lib/coLoadingSailing";
import { checkSailingInput, closedByCutoff, isSailingStage, linkAsksReason, LINK_AT_ONCE_MAX, SAILING_STAGE_LABEL, linkReasonRefusal, linkRefusal, moveRefusal, stageChange, oddInBox, sailingEdit, sailingRemovalRefusal, type SailingDetails, type SailingInput } from "../lib/coLoadingSailing";
import { checkSeveral, sameSailing } from "../lib/coLoadingSeveral";
import { userNameOf } from "../lib/userName";
import { companyUsers, companyUsersWithRoles } from "../../../lib/companyUsers";
import { detailsTold, earlierSaves, goodsCompleted, isDangerousNotice, type CargoLinesSave } from "../lib/coLoadingDangerousDetails";
import { shipmentAuditRepository } from "../repositories/shipmentAudit.repository";
import { shipmentCommentRepository } from "../repositories/shipmentComment.repository";
import { coLoadingSailingRepository as repo, SailingChangedMeanwhile, type MoveJudge, type RemovalJudge, type SaidOfMark, type SailingShown, type WithinBox } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingServiceService } from "./coLoadingService.service";
import { hasContainers, departWithoutBoxRefusal } from "../lib/coLoadingAgentBox";
import { forgetBoard } from "./coLoadingBoardKept";
import { lackingOf, masterJobSeals, needsVgm, ownBoxLacking, vgmOnRecord } from "./coLoadingBoxSeals";
import { exportMrnOf, noMrnRefusal, noMrnWords } from "../lib/coLoadingCustoms";
import { sailingScreening, screeningProof } from "../lib/coLoadingScreening";
import { readAs } from "./coLoadingReadAs";
import { datesChangedWords, stageWords } from "../lib/coLoadingAgentRecord";
import { coLoadingAgentRecordService } from "./coLoadingAgentRecord.service";
import { coLoadingPartyScreeningService } from "./coLoadingPartyScreening.service";
import { SERVICE_DEFAULT, type StageOptions, fillOf, listWords, rowsOf, toItem, today } from "./coLoadingSailingShared";
import { CoLoadingSailingMoney } from "./coLoadingSailingMoney";
export { type StageOptions, fillOf, masterJobArrivalsOf, toItem } from "./coLoadingSailingShared";

/** What holds shipments from coming aboard late (lib/coLoadingLoadState loadedWithMatchRefusal, joinsClosedRefusal). */
type Aboard = { hits: number; read: boolean; unscreened: number; dangerousUnnamed?: number };

// A Co-Loading service's sailings: listed on its page, made with "Create new sailing" by anyone
// in the company - not while the service is closed (requireOpen).
class CoLoadingSailingService extends CoLoadingSailingMoney {
  /**
   * "Edit sailing": its vessel, voyage, ports, HUB and container type, its number of containers, its
   * cut-off and its departure date (Council Outlay 14, A2). Not while the service is closed. The
   * container type, the number of containers and the departure date move the box costs, so once a
   * box cost is set only managers and admins change them (Council Review 7, K13), and every change
   * goes into the record of changes, written with it. The change is judged on the sailing as
   * it is under its lock (repository setDetailsRecorded), so no box cost is set in between. A
   * service's default costs, untouched since the sailing was made, lock nothing (B4). The box's
   * "told that it is over" mark follows the new box, quietly (boxTouched). `expected` is the sailing
   * as the form showed it: a save over a colleague's change since then is refused, nothing written
   * (Owl Council 2, T6).
   */
  async setDetails(id: string, details: SailingDetails, actor: { userID: string; companyID: string; role: string }, expected: SailingShown | null = null): Promise<CoLoadingSailingItem> {
    const sailing = await this.get(id, actor.companyID);
    const service = await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    // The name first: the record keeps it, and a lookup that fails must leave nothing written.
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const context = { today: today(), mayMoveCosts: canManageServices(actor.role), costsShown: expected?.costedContainers ?? null };
    const judge = (now: CoLoadingSailingRecord, costedContainers: number[]) => {
      const edit = sailingEdit(now, details, { ...context, costedContainers });
      if ("invalid" in edit) throw APIError.invalidArgument(edit.invalid);
      if ("denied" in edit) throw APIError.permissionDenied(edit.denied);
      return edit;
    };
    let row: CoLoadingSailingRecord | null;
    try {
      // A container added here gets the service's default box costs, as each does when a sailing is made (create).
      row = await repo.setDetailsRecorded(sailing.id, actor.companyID, details, by, judge, expected, { lines: serviceDefaultCosts(moneyOfRow(service).defaultBoxCosts), by: SERVICE_DEFAULT });
    } catch (err) {
      // Named: what was changed, and by whom it was last (Test Council S1-10). The dialog reads the
      // sailing again on this refusal and shows it as it is now, with what was typed in it kept.
      if (err instanceof SailingChangedMeanwhile) {
        const fields = err.fields ?? [];
        const what = fields.length > 0 ? `This sailing's ${listWords(fields)} ${fields.length === 1 ? "was" : "were"} changed meanwhile` : "This sailing was changed meanwhile";
        throw APIError.failedPrecondition(`${what}${err.by ? ` by ${err.by}` : ""}. Nothing was saved: the dialog now shows the sailing as it is, with your changes kept - check them and save again.`);
      }
      throw err;
    }
    if (!row) throw APIError.notFound("Sailing not found");
    await this.boxTouched(row.id, actor.companyID);
    await coLoadingAgentRecordService.weChanged(row.id, "dates", datesChangedWords(sailing, row), actor);
    return toItem(row, await this.serviceOrNone(row.serviceId, actor.companyID));
  }

  /**
   * Sets the sailing's stage by hand (Council Outlay 14, C3): Open, Closed for cargo, Departed,
   * Arrived, Devanned. Not while the service is closed. The change goes into the sailing's record of
   * changes. Three rules, all judged under the sailing's lock:
   * - It leaves (Departed or later) only once every counted shipment is marked Loaded or
   *   Short-shipped; with `markLoaded` the ones not marked yet are marked Loaded in the same turn -
   *   the word of whoever sets the stage (L1).
   * - It does not leave while agents' bookings wait on it: they are answered first.
   * - Once it has left, only a manager or an admin sets it back to an earlier stage (C11).
   * Test Council S1, S2: the confirmed count of unmarked shipments must still hold (S1-12); a sailing
   * leaves with the day it left - given, it becomes its departure date in the same turn, and one with
   * no departure date is refused without it (S1-Q2 (b), S2-08); and closing it for cargo or letting
   * it leave while a party aboard matched in sanctions screening is a manager's step with a reason
   * (S2-Q2 (b)) - the marks read as the sailing's screening card serves them.
   */
  async setStage(id: string, stage: string, actor: { userID: string; companyID: string; role?: string }, options: StageOptions | boolean = false): Promise<CoLoadingSailingItem> {
    const opts: StageOptions = typeof options === "boolean" ? { markLoaded: options } : options;
    const markLoaded = opts.markLoaded === true;
    const sailing = await this.get(id, actor.companyID);
    const service = await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const isManager = canManageServices(actor.role ?? "");
    // The seals its Master Job holds, asked for where a box of containers leaves (Council Outlay 18, D12; Outlay 19, C3),
    // and whether its VGM is on record where it is an export box.
    const masterJobId = stageHasLeft(stage) && hasContainers(service.mode) ? ((await repo.get(sailing.id, actor.companyID))?.masterJobId ?? null) : null;
    const seals = stageHasLeft(stage) && hasContainers(service.mode) ? await masterJobSeals(masterJobId, actor.companyID) : [];
    const vgmKnown = stageHasLeft(stage) && needsVgm(service) ? await vgmOnRecord(masterJobId, actor.companyID, sailing.containerCount) : true;
    const screened = stage === "closed" || stageHasLeft(stage) ? await this.screening(sailing.id, actor.companyID) : null;
    const screeningHits = screened?.hits ?? 0;
    const screeningUnread = screened?.read === false;
    // Parties nobody screened hold it as a match does (Council Outlay 19, C1); none are counted while the screening could not be read.
    const unscreened = screened?.read ? screened.unscreened : 0;
    // Dangerous goods nobody named hold it too (C4), and the ones "the rest was loaded" marks with no export MRN ask why (C5).
    const inBox = screened ? rowsOf(service, await repo.boxShipments(sailing.id, actor.companyID)) : [];
    const dangerousUnnamed = dangerousUnnamedIn(inBox);
    const noMrn = markLoaded ? inBox.filter((r) => r.counted && notMarked(r.loadState) && r.exportMrn === "missing").map((r) => r.jobNumber) : [];
    const reason = (opts.screeningReason ?? "").trim();
    const row = await repo.setStageRecorded(
      sailing.id,
      actor.companyID,
      stage,
      by,
      (now, unmarked, nowRow, waitingBookings) => {
        // What a box we send ourselves has no record of as it leaves: a manager's step, with the reason (Council Outlay 19, C3).
        const boxLacking = nowRow && isLeaving(now, stage) ? ownBoxLacking(nowRow, service, seals, vgmKnown) : "";
        const holds = { screeningHits, unscreened, dangerousUnnamed, boxLacking };
        const judged = stageChange(now, stage, goAheadNote(goAheadHolds(now, stage, holds), reason) || (screeningUnread && goesAhead(now, stage) ? SCREENING_UNREAD_NOTE : ""));
        if ("error" in judged) throw APIError.invalidArgument(judged.error);
        // The stage is already this one - a colleague's change won, or the call was sent again: nothing is recorded,
        // so the day it left and the clearing of the ATD, which follow the change, are refused rather than done anyway
        // (a second Departed would write its day over the first one's ATDs; clearing is a manager's set-back only, S1-08).
        if (!judged.change && opts.departureDate) throw APIError.failedPrecondition(`This sailing is set to ${isSailingStage(now) ? SAILING_STAGE_LABEL[now] : now} already: no actual departure was written. Read the sailing again.`);
        if (!judged.change && opts.clearAtd) throw APIError.invalidArgument("The actual departure is cleared only when a sailing that has left is set back.");
        if (!judged.change || !isSailingStage(stage)) return judged.change;
        const refuse = (refusal: ReturnType<typeof stageMoveRefusal>) => {
          if (refusal && "denied" in refusal) throw APIError.permissionDenied(refusal.denied);
          if (refusal) throw APIError.failedPrecondition(refusal.refused);
        };
        // What no reason gets past comes first; what a manager's reason gets past is asked last (below), so nobody
        // writes a reason for a step that is then refused all the same (Council Outlay 19, C1, C3).
        const judgedOn = { unmarked, markLoaded, isManager, unmarkedSeen: opts.unmarkedSeen, waitingBookings };
        refuse(stageMoveRefusal(now, stage, judgedOn));
        // A set-back of a sailing that has left asks whether its ATD is cleared (S1-08): a call that says nothing
        // either way was judged on the sailing before it left, so it is refused for the page to read it again and ask.
        if (stageHasLeft(now) && !stageHasLeft(stage) && opts.clearAtd === undefined)
          throw APIError.failedPrecondition("This sailing has left meanwhile: read it again and say whether to clear its actual departure as it is set back. Nothing was changed.");
        const leaving = isLeaving(now, stage);
        const unsealed = leaving && nowRow ? departWithoutBoxRefusal(lackingOf(nowRow, service, seals)) : null;
        if (unsealed) throw APIError.failedPrecondition(unsealed);
        if (opts.departureDate && !leaving) throw APIError.invalidArgument("The actual departure is written when the sailing leaves: set it to Departed, Arrived or Devanned from Open or Closed for cargo.");
        if (leaving && !opts.departureDate && nowRow && !nowRow.departureDate) throw APIError.invalidArgument("This sailing has no departure date: give the day it left.");
        if (opts.clearAtd && !(stageHasLeft(now) && !stageHasLeft(stage))) throw APIError.invalidArgument("The actual departure is cleared only when a sailing that has left is set back.");
        refuse(stageMoveRefusal(now, stage, { ...judgedOn, ...holds, screeningReason: reason, screeningUnread }));
        const unlicensed = marksLoadedOnLeaving(now, stage, markLoaded) ? noMrnRefusal(noMrn, opts.noMrnReason) : null;
        if (unlicensed) throw APIError.failedPrecondition(unlicensed);
        return judged.change;
      },
      { cancelledStatus: CANCELLED_STATUS, markLoaded: (now) => isSailingStage(stage) && marksLoadedOnLeaving(now, stage, markLoaded), departureOnLeaving: opts.departureDate, loadedWords: noMrnWords(noMrn, opts.noMrnReason), screeningProof: screened ? screeningProof(screened) : undefined },
    );
    if (!row) throw APIError.notFound("Sailing not found");
    if (row.stage !== sailing.stage) await coLoadingAgentRecordService.weChanged(row.id, "stage", stageWords(row.stage, row.departureDate), actor);
    forgetBoard(actor.companyID);
    return toItem(row, await this.serviceOrNone(row.serviceId, actor.companyID));
  }

  /**
   * Marks where these shipments stand in the sailing's box (Owl Council 2, L1): Booked, In hub,
   * Loaded or Short-shipped, all or none, by anyone - not while the service is closed. The mark is
   * what "sailed" and the load list go by, and a Short-shipped one takes no room in the box and no share of its costs. Once the
   * sailing has left, only managers and admins set one back to Booked or In hub (Test Council
   * S1-06) - judged again on the stage under the sailing's lock, which a stage change takes too: one
   * set to Departed while the mark waited for it holds (Review R1-m11). Export cargo with no MRN is
   * marked Loaded only with a reason, which the history keeps (Council Outlay 19, C5).
   */
  async setLoadStates(id: string, shipmentIds: string[], state: string, actor: { userID: string; companyID: string; role?: string }, within?: WithinBox, said?: SaidOfMark, noMrnReason?: string): Promise<{ marked: number }> {
    const ids = this.several(shipmentIds, "mark");
    if (!isLoadState(state)) throw APIError.invalidArgument(`Pick the mark: ${Object.values(LOAD_STATE_LABEL).join(", ")}.`);
    const sailing = await this.get(id, actor.companyID);
    const service = await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const isManager = canManageServices(actor.role ?? "");
    const notYours = loadMarkRefusal(sailing.stage, state, isManager);
    if (notYours) throw APIError.permissionDenied(notYours);
    // Read before the lock (it asks the Customer Database), judged under it: a Short-shipped one marked Loaded comes aboard.
    // On an open sailing too: a colleague may set it to Departed in between.
    const aboard = state === "loaded" && !isManager ? await this.screeningAboard(sailing.id, ids, actor.companyID) : null;
    // Not of one Loaded already, nor of the handling agent: our customs papers are not theirs to answer for.
    const noMrn =
      state === "loaded" && service.direction === "export" && actor.role !== AGENT_ROLE
        ? rowsOf(service, await repo.boxShipments(sailing.id, actor.companyID)).filter((r) => ids.includes(r.shipmentId) && r.loadState !== "loaded" && r.exportMrn === "missing").map((r) => r.jobNumber)
        : [];
    const unlicensed = noMrnRefusal(noMrn, noMrnReason);
    if (unlicensed) throw APIError.failedPrecondition(unlicensed);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const judged = (now: CoLoadingSailingRecord) => {
      const refusal = loadMarkRefusal(now.stage, state, isManager) ?? loadedWithMatchRefusal(now.stage, state, isManager, aboard);
      if (refusal) throw APIError.permissionDenied(refusal);
    };
    if (!(await repo.setLoadStates(sailing.id, ids, actor.companyID, state, by, judged, within, said, noMrnWords(noMrn, noMrnReason)))) throw APIError.notFound("A shipment is no longer on this sailing: nothing was marked. Read the list again.");
    // Short-shipped takes it out of the box, any other mark puts it back: the "told that it is over" mark follows.
    await this.boxTouched(sailing.id, actor.companyID, [], false);
    if (state !== "short_shipped") await this.tellDangerousAboard(sailing.id, ids, actor);
    return { marked: ids.length };
  }

  /**
   * Dangerous goods declared on a shipment while it was Short-shipped were told to nobody: it was not in the box. Marked
   * back into it, they are told now, once (tellDangerous claims it). Best effort: the mark stands.
   */
  private async tellDangerousAboard(sailingId: string, shipmentIds: string[], actor: { userID: string; companyID: string; role?: string }): Promise<void> {
    try {
      const sailing = await repo.get(sailingId, actor.companyID);
      if (!sailing) return;
      const service = await coLoadingServiceService.get(sailing.serviceId, actor.companyID);
      const box = fillOf(sailing, service, await coLoadingServiceService.planningVolumePct(actor.companyID), await repo.boxShipments(sailing.id, actor.companyID));
      for (const row of box.rows) if (shipmentIds.includes(row.shipmentId) && row.dangerousSinceLinked) await this.tellDangerous(sailing, box, row.shipmentId, actor.companyID, actor.userID, undefined, actor.role);
    } catch (err) {
      log.warn(err, "Co-Loading: the box could not be read for dangerous goods after a mark", { sailingId });
    }
  }

  /**
   * What holds these shipments of the sailing from coming aboard a box that has left: how many of their parties matched in
   * sanctions screening, how many nobody screened, whether that could be read, and how many carry dangerous goods nobody
   * named. Counted as if aboard; one Loaded already is aboard, and asked nothing again.
   */
  private async screeningAboard(sailingId: string, shipmentIds: readonly string[], companyId: string): Promise<Aboard> {
    const [linked, box] = await Promise.all([repo.partiesOf([sailingId], companyId), repo.boxShipments(sailingId, companyId)]);
    const comes = (loadState: string | null | undefined, id: string) => shipmentIds.includes(id) && loadState !== "loaded";
    const parties = linked.filter((p) => comes(p.loadState, p.shipmentId)).map((p) => ({ ...p, loadState: "loaded" }));
    const known = await this.lastScreenings(parties, companyId);
    const own = sailingScreening(parties, known?.byId ?? null, today(), CANCELLED_STATUS, known?.matchedByName, null, known?.validDays);
    const dangerousUnnamed = box.filter((s) => s.status !== CANCELLED_STATUS && comes(s.loadState, s.id) && dangerousNotNamed(s)).length;
    return { hits: own.hits, read: own.read, unscreened: own.unscreened, dangerousUnnamed };
  }

  /** The same of shipments not linked to a sailing yet: how many of them have a party that matched, or that nobody screened. */
  private async screeningToLink(shipmentIds: readonly string[], companyId: string): Promise<Aboard> {
    const { read, shipments } = await coLoadingPartyScreeningService.ofShipments(shipmentIds, companyId);
    return { read, hits: shipments.filter((s) => s.hits > 0).length, unscreened: shipments.filter((s) => s.unscreened > 0).length };
  }

  /**
   * Removes a sailing made by mistake (Council Outlay 14, D4): a manager or admin, while it holds no
   * shipment, no waiting booking of an agent, no Master Job and no box cost a person set - the service's untouched defaults do not
   * keep it (B4) - and not while the service is closed. Judged under the sailing's lock, which a link,
   * a move, setting its Master Job and a save of its box costs wait for, so nothing comes in between.
   */
  async remove(id: string, actor: { userID: string; companyID: string; role: string }): Promise<void> {
    const sailing = await this.get(id, actor.companyID);
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const mayRemove = canManageServices(actor.role);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const gone = await repo.removeJudged(sailing.id, actor.companyID, by, (linkedShipments, costedContainers, masterJob, cancelledShipments, waitingBookings) => {
      const refusal = sailingRemovalRefusal({ linkedShipments, cancelledShipments, costedContainers, masterJob, waitingBookings }, mayRemove);
      if (refusal && "denied" in refusal) throw APIError.permissionDenied(refusal.denied);
      if (refusal) throw APIError.failedPrecondition(refusal.refused);
    });
    if (!gone) throw APIError.notFound("Sailing not found");
  }

  /**
   * What refuses a move whoever asks for it and whatever is moved: a closed service, a sailing it cannot go to, no reason.
   * A roll asks it before the shipments' people and the warehouse (coLoadingRoll.service move). The sailing they leave,
   * and the day it was judged on.
   */
  async moveAsked(sailingId: string, toSailingId: string, reason: string, companyId: string, several = false): Promise<{ from: CoLoadingSailingItem; day: string }> {
    const from = await this.get(sailingId, companyId);
    await coLoadingServiceService.requireOpen(from.serviceId, companyId);
    const day = today();
    const to = isUuid(toSailingId) ? await repo.get(toSailingId, companyId) : null;
    const refusal = moveRefusal(from, to, reason, day, several);
    if (refusal) throw APIError.invalidArgument(refusal);
    return { from, day };
  }

  /**
   * "Move to another sailing": the shipment leaves this sailing for another of the same service,
   * with the reason it is left behind here, in one turn. Not while the service is closed.
   */
  async moveShipment(sailingId: string, shipmentId: string, toSailingId: string, reason: string, actor: { userID: string; companyID: string; role?: string }): Promise<void> {
    const { from, day } = await this.moveAsked(sailingId, toSailingId, reason, actor.companyID);
    // A shipment the box is not for stays out of the next box too (K3): it is taken off, not moved on.
    const service = await coLoadingServiceService.get(from.serviceId, actor.companyID);
    const [moved] = isUuid(shipmentId) ? await repo.shipmentsToLink([shipmentId], actor.companyID) : [];
    const odd = moved ? oddInBox(service.mode, moved, service.direction) : null;
    if (moved && odd) throw APIError.failedPrecondition(`${moved.jobNumber} is ${odd}: it cannot go on another sailing of this service. Remove it from this one instead.`);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const outcome = isUuid(shipmentId) ? await repo.move(from.id, toSailingId, shipmentId, actor.companyID, by, reason.trim(), await this.moveJudged(reason, day, [shipmentId], actor)) : "not_on_it";
    if (outcome === "gone") throw APIError.notFound("Sailing not found");
    if (outcome === "not_on_it") throw APIError.notFound("The shipment is not on this sailing.");
    await Promise.all([this.boxTouched(toSailingId, actor.companyID, [shipmentId], false), this.boxTouched(from.id, actor.companyID, [], false)]);
  }

  /**
   * A move judged again on both sailings as they are under their lock (repository moveMany): the
   * target may have left or been removed since it was read. The new links keep the reason when the
   * target is closed for cargo (Council Outlay 14, C3) or past its cut-off; a shipment with a party that matched goes
   * into such a box only by a manager (Council Outlay 19, C8) - its screening is read before the lock.
   */
  private async moveJudged(reason: string, day: string, shipmentIds: readonly string[], actor: { companyID: string; role?: string }): Promise<MoveJudge> {
    const isManager = canManageServices(actor.role ?? "");
    const closed = (s: Parameters<typeof closedByCutoff>[0]) => s.stage === "closed" || (actor.role !== AGENT_ROLE && closedByCutoff(s, rightNow()));
    // Of an open one too: it may be closed before the lock is held.
    const screened = isManager ? null : await this.screeningToLink(shipmentIds, actor.companyID);
    return (from, to) => {
      const refusal = moveRefusal(from, to, reason, day);
      if (refusal) throw APIError.invalidArgument(refusal);
      const matched = to ? joinsClosedRefusal(closed(to), isManager, screened) : null;
      if (matched) throw APIError.permissionDenied(matched);
      return to && linkAsksReason(to, rightNow()) ? reason.trim() : "";
    };
  }

  /**
   * A manager sets a lower cargo weight for the service's inland leg, or takes it off (null). Its
   * sailings still to come are weighed against the new limit: their "told that it is over" marks
   * follow (marksUpToDate).
   */
  async setInlandWeight(serviceId: string, inlandWeightKg: number | null, companyId: string, expected?: number | null, userId?: string): Promise<CoLoadingServiceItem> {
    const service = await coLoadingServiceService.setInlandWeight(serviceId, inlandWeightKg, companyId, expected, userId);
    await this.marksUpToDate(await repo.comingOfServices([service.id], companyId, today()), [service], companyId);
    return service;
  }

  /**
   * A manager sets the company's planning share (50 to 100 percent). Every box still to come of an
   * open service is measured by it: their "told that it is over" marks follow (marksUpToDate).
   */
  async savePlanningPct(planningVolumePct: number, actor: { userID: string; companyID: string; role: string }, expected?: number): Promise<CoLoadingSettings> {
    const settings = await coLoadingServiceService.saveSettings(planningVolumePct, actor, expected);
    const open = await coLoadingServiceService.list(actor.companyID, "user");
    await this.marksUpToDate(await repo.comingOfServices(open.map((s) => s.id), actor.companyID, today()), open, actor.companyID);
    return settings;
  }

  /**
   * Sets each of these sailings' "told that it is over" mark to how its box stands now, quietly, as
   * boxTouched does: a change of the boxes' limits tells nobody in a chat. A box it takes over is
   * marked as told, so a later cargo change that did not take it over posts nothing; one it brings
   * back within its limits is told about again once cargo takes it over. All the boxes in two reads.
   * Best effort: what was saved stays saved.
   */
  private async marksUpToDate(sailings: readonly CoLoadingSailingRecord[], services: readonly { id: string; mode: string; direction: string; inlandWeightKg: number | null }[], companyId: string): Promise<void> {
    if (sailings.length === 0) return;
    try {
      const [cargo, planningPct] = await Promise.all([repo.boxShipmentsOf(sailings.map((s) => s.id), companyId), coLoadingServiceService.planningVolumePct(companyId)]);
      for (const sailing of sailings) {
        const service = services.find((s) => s.id === sailing.serviceId);
        if (!service) continue;
        const over = boxIsOver(fillOf(sailing, service, planningPct, cargo.get(sailing.id) ?? []));
        if (over !== sailing.overNotified) await repo.setOverNotified(sailing.id, companyId, over);
      }
    } catch (err) {
      log.warn(err, "Co-Loading: the boxes' over-the-limit marks could not be brought up to date", { sailings: sailings.length });
    }
  }

  /**
   * After the box changed by hand - its shipments linked, moved or taken off, a shipment of it
   * deleted, the sailing edited: remembers what each of `linked` counts now as its figures of the day
   * of linking, and sets the sailing's "told that it is over" mark to how the box stands - quietly:
   * whoever links over the limit was warned on the screen, and the sailing's page marks a box over
   * its limit under its header (Council Outlay 14, C4). `marksOver` false - a move, a removal - only
   * clears the mark: nobody was told in a chat, so cargo that makes the box worse later is still told
   * about (cargoChanged). Best effort: the change itself is made either way.
   */
  async boxTouched(sailingId: string, companyId: string, linked: readonly string[] = [], marksOver = true): Promise<void> {
    forgetBoard(companyId);
    try {
      const sailing = await repo.get(sailingId, companyId);
      if (!sailing) return;
      const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
      const box = fillOf(sailing, service, await coLoadingServiceService.planningVolumePct(companyId), await repo.boxShipments(sailing.id, companyId));
      if (linked.length > 0) await repo.rememberLinked(sailing.id, companyId, declaredRows(box).filter((r) => linked.includes(r.shipmentId)));
      const over = boxIsOver(box);
      if (over !== sailing.overNotified && (marksOver || !over)) await repo.setOverNotified(sailing.id, companyId, over);
    } catch (err) {
      log.warn(err, "Co-Loading: a box's remembered figures could not be brought up to date", { sailingId });
    }
  }

  /**
   * A shipment's cargo, or whether it counts (its status), was changed (Council Outlay 14, C4): when
   * that takes its sailing's box over the limit, a line goes into the shipment's chat tagging its
   * Person in Charge and Holiday Cover and whoever made the sailing (D11) - once, until the box is
   * back within its limits. The telling is claimed before the line is written, so of two saves at one
   * moment one tells, and a line that cannot be written gives the claim back for the next change to
   * tell. A change no person made (an internal call for the company, `authorId` "") is written as the
   * company's service identity. A box a roll left over its limit is told about once cargo in it changes,
   * not for a save that leaves the cargo as it was (overByHand) - unless it brings a cancelled shipment
   * back into the box (`countsAgain`). `lines`: the cargo lines before and after a save that filled in the details of
   * dangerous goods (tellDangerous). Best effort, after the shipment is saved: it never fails the save.
   */
  async cargoChanged(shipmentId: string, companyId: string, authorId: string, countsAgain = false, lines?: CargoLinesSave): Promise<void> {
    try {
      const [link] = await repo.sailingsOf([shipmentId], companyId);
      if (!link) return;
      const sailing = await repo.get(link.sailingId, companyId);
      if (!sailing) return;
      const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
      const linked = await repo.boxShipments(sailing.id, companyId);
      const box = fillOf(sailing, service, await coLoadingServiceService.planningVolumePct(companyId), linked);
      // Its own try: a failure here must not keep an over box from being told about, nor the other way round.
      await this.tellDangerous(sailing, box, shipmentId, companyId, authorId, lines);
      const step = overStep(boxIsOver(box), sailing.overNotified);
      if (step === "clear") await repo.setOverNotified(sailing.id, companyId, false);
      if (step !== "tell") return;
      // Short-shipped, it is not in the box: nothing changed on it took the box over.
      if (!box.rows.some((r) => r.shipmentId === shipmentId && aboard(r))) return;
      // Only where its figures of the day of linking are remembered: else "unchanged" is not known.
      const own = linked.find((s) => s.id === shipmentId);
      if (!countsAgain && own?.linkedWeightKg != null && own.linkedVolumeCbm != null && overByHand(box, shipmentId)) return;
      const row = box.rows.find((r) => r.shipmentId === shipmentId);
      const shipment = row ? await repo.peopleOf(shipmentId, companyId) : null;
      // Off the box, or deleted, meanwhile: nobody is told now, and the mark stays unset for the next change to tell.
      if (!row || !shipment) return;
      const author = isUuid(authorId) ? authorId : (await serviceActor(companyId)).userID;
      const notice = boxOverNotice(shipment, { name: [sailing.vessel, sailing.voyage].filter(Boolean).join(" "), createdById: sailing.createdById }, await companyUsers(), box, { now: row, change: row.sinceLinked ?? null }, author);
      if (!(await repo.claimOverNotice(sailing.id, companyId))) return;
      try {
        await shipmentCommentRepository.createForCompany(companyId, { shipmentId, authorId: author, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) });
      } catch (err) {
        await repo.setOverNotified(sailing.id, companyId, false);
        throw err;
      }
    } catch (err) {
      log.warn(err, "Co-Loading: a cargo change could not be checked against its box", { shipmentId });
    }
  }

  /**
   * A shipment that is dangerous goods now and was not on the day it was linked (Owl Council 2, C10):
   * a line goes into its chat tagging its Person in Charge and Holiday Cover and whoever made the
   * sailing - once: the telling is claimed on its link first, and given back when the line cannot be
   * written. A link from before this was remembered tells nothing. Told while a line was half filled, it is
   * told once more by the save that completes the line for the first time (`lines`; lib/coLoadingDangerousDetails).
   * `role`: of who did it, for whom the users are read as (readAs). Best effort, never throws.
   */
  private async tellDangerous(sailing: CoLoadingSailingRecord, box: BoxUtilization, shipmentId: string, companyId: string, authorId: string, lines?: CargoLinesSave, role?: string): Promise<void> {
    try {
      const row = box.rows.find((r) => r.shipmentId === shipmentId);
      if (!row || !dangerousAboard(row) || !row.dangerousSinceLinked) return;
      const shipment = await repo.peopleOf(shipmentId, companyId);
      if (!shipment) return;
      const tell = async (completed: boolean, since: Date, said: (messages: string[]) => boolean): Promise<void> => {
        const author = isUuid(authorId) ? authorId : (await serviceActor(companyId)).userID;
        // Once the box has sailed, the managers hear of it too (Test Council S1-11); the line is worded by the stage.
        const as = await readAs(role, companyId);
        const managers = stageHasLeft(sailing.stage) ? (await companyUsersWithRoles(as)).filter((u) => canManageServices(u.role)) : [];
        const notice = dangerousSinceLinkedNotice(shipment, { name: [sailing.vessel, sailing.voyage].filter(Boolean).join(" "), createdById: sailing.createdById, stage: sailing.stage }, await companyUsers(as), row.adr, author, managers, completed);
        await shipmentCommentRepository.createUnless(companyId, { shipmentId, authorId: author, message: notice.message, mentionedUserIds: notice.tagged.map((u) => u.id) }, since, said);
      };
      const claiming = new Date();
      if (!(await repo.claimDangerousNotice(sailing.id, shipmentId, companyId))) {
        const toldAt = lines && goodsCompleted(lines).length > 0 ? await repo.dangerousToldAt(sailing.id, shipmentId, companyId) : null;
        if (!lines || !toldAt) return;
        // A little before the claim: the app's clock wrote that one, the database's the lines and the history.
        const since = new Date(toldAt.getTime() - 5_000);
        const goods = goodsCompleted(lines, earlierSaves(await shipmentAuditRepository.listByShipmentId(shipmentId, companyId, ["cargoDimensions"], 200), lines, since));
        if (goods.length > 0) await tell(true, since, (messages) => detailsTold(messages, goods));
        return;
      }
      try {
        // The save that completed the goods may have told of them while this one was on its way: nothing is left to say.
        await tell(false, claiming, (messages) => messages.some(isDangerousNotice));
      } catch (err) {
        await repo.unclaimDangerousNotice(sailing.id, shipmentId, companyId);
        throw err;
      }
    } catch (err) {
      log.warn(err, "Co-Loading: a shipment turned dangerous goods after linking could not be told about", { shipmentId });
    }
  }

  /** The shipments named, each once: at least one, at most what one call takes. */
  private several(shipmentIds: string[], doing: string): string[] {
    const ids = [...new Set(shipmentIds)];
    if (ids.length === 0) throw APIError.invalidArgument(`Pick the shipments to ${doing}.`);
    if (ids.length > LINK_AT_ONCE_MAX) throw APIError.invalidArgument(`At most ${LINK_AT_ONCE_MAX} shipments at once.`);
    if (!ids.every(isUuid)) throw APIError.notFound("A shipment is not on this sailing.");
    return ids;
  }

  /**
   * Moves several shipments to another sailing of the service with one reason, all or none (Council
   * Outlay 14, A9): the rules of a single move hold for each. Not while the service is closed.
   */
  async moveShipments(sailingId: string, shipmentIds: string[], toSailingId: string, reason: string, actor: { userID: string; companyID: string; role?: string }, within?: WithinBox): Promise<{ moved: number }> {
    const ids = this.several(shipmentIds, "move");
    const { from, day } = await this.moveAsked(sailingId, toSailingId, reason, actor.companyID, ids.length > 1);
    // A shipment the box is not for stays out of the next box too (K3): none is moved while one of them is such.
    const service = await coLoadingServiceService.get(from.serviceId, actor.companyID);
    const odd = (await repo.shipmentsToLink(ids, actor.companyID)).flatMap((s) => {
      const why = oddInBox(service.mode, s, service.direction);
      return why ? [`${s.jobNumber} is ${why}`] : [];
    });
    if (odd.length > 0) throw APIError.failedPrecondition(`${odd.join(", ")}: ${odd.length === 1 ? "it" : "they"} cannot go on another sailing of this service. Remove ${odd.length === 1 ? "it" : "them"} from this one instead. Nothing was moved.`);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const outcome = await repo.moveMany(from.id, toSailingId, ids, actor.companyID, by, reason.trim(), await this.moveJudged(reason, day, ids, actor), within);
    if (outcome === "gone") throw APIError.notFound("Sailing not found");
    if (outcome === "not_on_it") throw APIError.notFound("A shipment is no longer on this sailing: nothing was moved. Read the list again.");
    await Promise.all([this.boxTouched(toSailingId, actor.companyID, ids, false), this.boxTouched(from.id, actor.companyID, [], false)]);
    return { moved: ids.length };
  }

  /**
   * A removal judged on the sailing as it is under its lock (repository unlinkMany): once it is no
   * longer Open - closed for cargo, or left - a shipment is taken off only with a reason, which its
   * link keeps (Owl Council 2, C11). An Open sailing asks none and keeps none.
   */
  private removalJudged(reason: string | undefined): RemovalJudge {
    return (now) => {
      const refusal = removalReasonRefusal(now.stage, reason);
      if (refusal) throw APIError.invalidArgument(refusal);
      return now.stage === "open" ? "" : (reason ?? "").trim();
    };
  }

  /** Takes several shipments off the sailing, all or none, with the reason once it is no longer Open. Not while the service is closed. `withSailing`: as their sailing is cancelled, with its reason. */
  async unlinkShipments(sailingId: string, shipmentIds: string[], actor: { userID: string; companyID: string }, reason?: string, withSailing = false): Promise<{ removed: number }> {
    const ids = this.several(shipmentIds, "remove");
    const sailing = await this.get(sailingId, actor.companyID);
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    if (!(await repo.unlinkMany(sailing.id, ids, actor.companyID, by, withSailing ? () => (reason ?? "").trim() : this.removalJudged(reason), withSailing ? "cancelled" : "removed"))) throw APIError.notFound("A shipment is no longer on this sailing: nothing was removed. Read the list again.");
    await this.boxTouched(sailing.id, actor.companyID, [], false);
    return { removed: ids.length };
  }

  /**
   * Links the shipments to the sailing (its box), all or none: each must be the service's own (its
   * Service Name) and on no sailing yet. Not while the service is closed. A sailing closed for cargo
   * or at a later stage takes them only with a reason - judged again on its stage under its lock,
   * which a removal of the sailing waits for (repository link). On a sailing that has left, the
   * links start with `loadState` - Loaded or Short-shipped, as the one who links says - so a shipment
   * linked late is on "Sailed", or said to be left behind, instead of Booked for ever (Test Council
   * S1-07); without one, a link to a sailing that has left is refused, under its lock too (Review
   * R1-m5): every screen that links to one asks first. Linked Loaded there with a party that matched in
   * sanctions screening is a manager's word, as marking it Loaded is (loadedWithMatchRefusal).
   */
  async linkShipments(sailingId: string, shipmentIds: string[], actor: { userID: string; companyID: string; role?: string }, reason?: string, loadState?: string, within?: WithinBox, said?: SaidOfMark): Promise<{ linked: number }> {
    const ids = [...new Set(shipmentIds)];
    if (ids.length === 0) throw APIError.invalidArgument("Pick the shipments to link.");
    // The API takes no more (MaxLen); never some of them in silence.
    if (ids.length > LINK_AT_ONCE_MAX) throw APIError.invalidArgument(`Link at most ${LINK_AT_ONCE_MAX} shipments at once.`);
    if (loadState !== undefined && loadState !== "loaded" && loadState !== "short_shipped") throw APIError.invalidArgument("A shipment linked to a sailing that has left is Loaded or Short-shipped.");
    const sailing = await this.get(sailingId, actor.companyID);
    const service = await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const noMark = linkMarkRefusal(sailing.stage, loadState);
    if (noMark) throw APIError.invalidArgument(noMark);
    // Closed for cargo or later: the shipment still goes on it, with the reason kept on its link (C3).
    // So does one past its cut-off though nobody closed it (Council Outlay 19, K12). Not asked of the handling agent, who runs its own boxes.
    const late = (s: Parameters<typeof closedByCutoff>[0]) => actor.role !== AGENT_ROLE && closedByCutoff(s, rightNow());
    const noReason = linkReasonRefusal(sailing.stage, reason, late(sailing));
    if (noReason) throw APIError.invalidArgument(noReason);
    const found = await repo.shipmentsToLink(ids.filter(isUuid), actor.companyID);
    if (found.length !== ids.length) throw APIError.notFound("A shipment to link was not found.");
    const onSailing = new Map((await repo.sailingsOf(ids, actor.companyID)).map((l) => [l.shipmentId, { id: l.sailingId, name: [l.vessel, l.voyage].filter(Boolean).join(" ") }]));
    const refusals = found.flatMap((s) => linkRefusal({ ...s, onSailing: onSailing.get(s.id) ?? null }, service.serviceName, sailingId, service.mode, service.direction) ?? []);
    if (refusals.length > 0) throw APIError.failedPrecondition(refusals.join(" "));
    // Read before the lock (it asks the Customer Database), judged under it: on an open sailing too, as it may be closed in between.
    const isManager = canManageServices(actor.role ?? "");
    // So is one put in a box closed for cargo (Council Outlay 19, C8).
    const closed = (s: Parameters<typeof closedByCutoff>[0]) => s.stage === "closed" || late(s);
    const aboard = !isManager && loadState !== "short_shipped" ? await this.screeningToLink(ids, actor.companyID) : null;
    if (aboard && loadState === "loaded") aboard.dangerousUnnamed = [...(await repo.cargoOfShipments(ids, actor.companyID)).values()].filter(dangerousNotNamed).length;
    // Why it joins so late is asked already; that it went without an export MRN is kept with it (C5).
    const missing = loadState === "loaded" ? found.filter((s) => exportMrnOf(s, service.direction) === "missing").map((s) => s.jobNumber) : [];
    const noMrn = missing.length > 0 ? `no export MRN on ${missing.sort().join(", ")}` : "";
    const outcome = await repo.link(sailing.id, ids, actor.companyID, { id: actor.userID, name: await userNameOf(actor.userID) }, (now) => {
      const refused = linkMarkRefusal(now.stage, loadState) ?? linkReasonRefusal(now.stage, reason, late(now));
      if (refused) throw APIError.invalidArgument(refused);
      const matched = loadState === "loaded" ? loadedWithMatchRefusal(now.stage, loadState, isManager, aboard, "link") : joinsClosedRefusal(closed(now), isManager, aboard);
      if (matched) throw APIError.permissionDenied(matched);
      const note = now.stage === "open" && !late(now) ? "" : [(reason ?? "").trim(), noMrn].filter(Boolean).join(" · ");
      return loadState && stageHasLeft(now.stage) ? { note, loadState } : note;
    }, within, said);
    if (outcome === "gone") throw APIError.notFound("Sailing not found");
    // Linked meanwhile by someone else: nothing is linked, and the list read again shows where.
    if (outcome === "taken") throw APIError.alreadyExists("A shipment was linked to a sailing meanwhile: nothing was linked. Try again.");
    await this.boxTouched(sailingId, actor.companyID, ids);
    return { linked: ids.length };
  }

  /** Takes a shipment off the sailing, with the reason once the sailing is no longer Open. Not while the service is closed. */
  async unlinkShipment(sailingId: string, shipmentId: string, actor: { userID: string; companyID: string }, reason?: string): Promise<void> {
    const sailing = await this.get(sailingId, actor.companyID);
    await coLoadingServiceService.requireOpen(sailing.serviceId, actor.companyID);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    if (!isUuid(shipmentId) || !(await repo.unlink(sailingId, shipmentId, actor.companyID, by, this.removalJudged(reason)))) throw APIError.notFound("The shipment is not on this sailing.");
    await this.boxTouched(sailingId, actor.companyID, [], false);
  }

  /**
   * A deleted shipment leaves the box it was in, and the sailing's history says so; the box's "told
   * that it is over" mark follows the lighter box, quietly (boxTouched). Best effort: the shipment is
   * gone either way, and a link left behind is not counted (its shipment is deleted).
   */
  async shipmentDeleted(shipmentId: string, companyId: string, userId?: string): Promise<void> {
    // A name that cannot be read is left out (userNameOf logs it): the link must not stay for it, as nobody drops it later.
    const name = userId ? await userNameOf(userId).catch(() => "") : "";
    const left = await repo.dropDeletedShipment(shipmentId, companyId, { id: userId ?? null, name });
    if (left) await this.boxTouched(left, companyId, [], false);
  }

  async create(serviceId: string, input: SailingInput, actor: { userID: string; companyID: string }, within?: Parameters<typeof repo.create>[1]): Promise<CoLoadingSailingItem> {
    const checked = checkSailingInput(input, today());
    if ("error" in checked) throw APIError.invalidArgument(checked.error);
    // A closed service takes nothing new until it is reopened.
    const service = await coLoadingServiceService.requireOpen(serviceId, actor.companyID);
    const by = { id: actor.userID, name: await userNameOf(actor.userID) };
    const row = await repo.create({
      companyId: actor.companyID,
      serviceId: service.id,
      ...checked.values,
      createdById: by.id,
      createdByName: by.name,
    }, within);
    await this.withDefaultCosts(row, service, actor.companyID);
    return toItem(row, await this.serviceOrNone(row.serviceId, actor.companyID));
  }

  /**
   * The service's next sailings made in one go (Council Outlay 19, K9), all of them or none; `skipped`: those the service
   * has by then, by their day of departure - a colleague's, or a second press of the button.
   */
  async createSeveral(serviceId: string, inputs: SailingInput[], actor: { userID: string; companyID: string }): Promise<{ created: CoLoadingSailingItem[]; skipped: number }> {
    const checked = checkSeveral(inputs, today());
    if ("error" in checked) throw APIError.invalidArgument(checked.error);
    const service = await coLoadingServiceService.requireOpen(serviceId, actor.companyID);
    const by = { createdById: actor.userID, createdByName: await userNameOf(actor.userID) };
    const rows = await repo.createSeveral(service.id, actor.companyID, checked.values.map((v) => ({ companyId: actor.companyID, serviceId: service.id, ...v, ...by })), sameSailing);
    for (const row of rows) await this.withDefaultCosts(row, service, actor.companyID);
    const of = await this.serviceOrNone(service.id, actor.companyID);
    return { created: rows.map((r) => toItem(r, of)), skipped: inputs.length - rows.length };
  }

  private async withDefaultCosts(row: CoLoadingSailingRecord, service: Parameters<typeof moneyOfRow>[0], companyId: string): Promise<void> {
    // The service's default box costs, on each of the new sailing's containers (Council Outlay 14, B4):
    // it has costs from day one, which a manager corrects. Set by nobody, so they lock neither Edit
    // sailing nor a removal of a sailing made by mistake (coLoadingBoxCost.repository costedContainers).
    // A cost with no amount says nothing of a default. Best effort - the sailing is made either way.
    const defaults = moneyOfRow(service).defaultBoxCosts;
    if (defaults) {
      try {
        for (let containerNo = 1; containerNo <= row.containerCount; containerNo++) await boxCostRepo.save(row.id, companyId, containerNo, defaults.map((d) => ({ ...d, note: d.note || (d.amount === null ? "" : "Service default") })), null, SERVICE_DEFAULT);
      } catch (err) {
        log.warn(err, "Co-Loading: a new sailing did not get its service's default box costs", { sailingId: row.id });
      }
    }
  }
}

export const coLoadingSailingService = new CoLoadingSailingService();

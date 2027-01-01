import { isDeepStrictEqual } from "node:util";
import { APIError, ErrCode } from "encore.dev/api";
import { customers } from "~encore/clients";
import log from "encore.dev/log";
import { AGENT_ROLE } from "../../../lib/agentRole";
import { businessDay } from "../../../lib/businessDate";
import { asCompany } from "../../../lib/internalCall";
import { isUuid } from "../../../lib/uuid";
import type { Tx } from "../db/db";
import type { AgentAskedCargo, AgentBookingInput, AgentBoxProposal, AgentNewsLine, AgentQueue, AgentQueueCount, AgentQueueShipment, AgentWork, BoxUtilization, LoadMarkSaid, MeasuredFigures, RequestScreening, ServiceAgentQueue } from "../interfaces/interfaces";
import { adrOf, boxFigures, countedFigures } from "../lib/boxUtilization";
import { ACTS_SHOWN_DAYS, actWords, agentRunsBoxes, ASKED_MAX, boxCorrectionsWords, boxTakesNoCargo, isAgentMark, latestDayAnywhere, markRefusal, overRealBox, PROPOSAL_NOTE_MAX, PROPOSALS_MAX, queueStatus, receivedDayProblem, REFUSED_SHOWN_DAYS, refuseReasonProblem, takeOutRefusal } from "../lib/coLoadingAgentQueue";
import { moreItem } from "../lib/coLoadingAgent";
import { checkMeasured, measuredItem, measuredWords } from "../lib/coLoadingAgentMeasure";
import { agentPlan } from "../lib/coLoadingAgentPlan";
import { agentWords, holdReasonProblem, holdReasonWords, isHoldReason, jobsWords, loadNoteOf, NEWS_SHOWN_DAYS, noteProblem, sentences, type ActKind } from "../lib/coLoadingAgentRecord";
import { chargeItem, NO_MORE, acceptRoleRefusal, bookingFreightTons, checkBooking, isBookingKind, shipmentOfBooking, type BookingFields, type BookingKind } from "../lib/coLoadingBooking";
import { checkSailingInput, LINK_AT_ONCE_MAX, stageHasLeft, linkRefusal, MOVE_REASON_MAX, type SailingInput, type ProposedBoxValues } from "../lib/coLoadingSailing";
import { canManageServices } from "../lib/coLoadingService";
import { requestIdOf } from "../lib/requestId";
import { userNameOf } from "../lib/userName";
import { coLoadingAgentQueueRepository as queueRepo, ConfirmedMeanwhile, type Told } from "../repositories/coLoadingAgentQueue.repository";
import { coLoadingAgentRecordRepository as recordRepo } from "../repositories/coLoadingAgentRecord.repository";
import { coLoadingSailingRepository as sailingRepo, type WithinBox } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingAgentCargoRecord } from "../schemas/coLoadingAgentCargo.schema";
import type { CoLoadingBoxProposalRecord } from "../schemas/coLoadingBoxProposal.schema";
import type { CoLoadingSailingRecord } from "../schemas/coLoadingSailing.schema";
import { coLoadingAgentService } from "./coLoadingAgent.service";
import { dayStart, requireUnderDaily, withDailyLimit } from "./coLoadingAgentLimit";
import { coLoadingAgentMailService as mails } from "./coLoadingAgentMail.service";
import { coLoadingAgentRecordService as record } from "./coLoadingAgentRecord.service";
import { saidOf } from "./coLoadingLoadSaid";
import { inChargeOf, requireScreened, moneyOfRequest, screeningOfRequest } from "./coLoadingRequestAccept";
import { coLoadingDepartureService } from "./coLoadingDeparture.service";
import { coLoadingRollService } from "./coLoadingRoll.service";
import { coLoadingSailingService, fillOf } from "./coLoadingSailing.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { waitingInBoxes } from "./coLoadingWaiting";
import { shipmentService } from "./shipment.service";
import { deliverShipmentPushes, oweAgentCharges } from "./shipmentPush.service";

interface Caller {
  userID: string;
  companyID: string;
  role: string;
}

const nameOf = (s: { vessel: string; voyage: string }) => [s.vessel, s.voyage].filter(Boolean).join(" ");
const today = () => businessDay(new Date());
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);

const dayWords = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
/** Where a shipment is still to be collected or loaded: the agent plans it. */
const PLANNED: ReadonlySet<string> = new Set(["waiting_box", "in_box", "short_shipped"]);
const NOT_LISTED = () => APIError.notFound("A shipment is no longer in your list: nothing was saved. Read the list again.");
/** Cargo asked for, as the record names it: "Acme Ltd, ref. 123, 4 colli". */
const cargoWords = (c: { shipper: string; reference: string; colli: number }) => [c.shipper, c.reference && `ref. ${c.reference}`, `${c.colli} colli`].filter(Boolean).join(", ");
const ofRow = (row: { serviceId: string; agentCustomerId: string }) => ({ serviceId: row.serviceId, agentCustomerId: row.agentCustomerId });

const isDangerous = (own: { dangerous: string; cargoDimensions: Parameters<typeof adrOf>[0] }) => own.dangerous.trim().toLowerCase() === "yes" || adrOf(own.cargoDimensions).length > 0;

/** The ids a request names, each once, as the database stores them. */
function idsOf(ids: readonly string[]): string[] {
  const once = [...new Set(ids.map((id) => id.toLowerCase()))];
  if (once.length === 0) throw APIError.invalidArgument("Pick the shipments first.");
  if (once.length > LINK_AT_ONCE_MAX) throw APIError.invalidArgument(`At most ${LINK_AT_ONCE_MAX} shipments at once.`);
  if (!once.every(isUuid)) throw APIError.notFound("A shipment was not found.");
  return once;
}

/** Written out field by field: a field added to the row later reaches the agent only once it is named here. */
const askedItem = (r: CoLoadingAgentCargoRecord & { jobNumber: string }): AgentAskedCargo => ({
  id: r.id,
  serviceId: r.serviceId,
  kind: r.kind as AgentAskedCargo["kind"],
  status: r.status === "refused" || r.status === "confirmed" ? r.status : "asked",
  jobNumber: r.jobNumber,
  shipper: r.shipper,
  consignee: r.consignee,
  reference: r.reference,
  cargoDescription: r.cargoDescription,
  colli: r.colli,
  weightKg: Number(r.weightKg),
  volumeCbm: Number(r.volumeCbm),
  freightTons: bookingFreightTons(Number(r.weightKg), Number(r.volumeCbm)),
  dangerous: r.dangerous,
  adrUn: r.adrUn,
  adrClass: r.adrClass,
  adrProperName: r.adrProperName,
  adrPackingGroup: r.adrPackingGroup,
  dangerousStated: r.dangerousStated,
  ...(r.more ? { more: moreItem(r.more) } : {}),
  charges: r.charges.map(chargeItem),
  reason: r.status === "refused" ? r.refusedReason : "",
  askedByName: r.askedByName,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

const proposalItem = (r: CoLoadingBoxProposalRecord): AgentBoxProposal => ({
  id: r.id,
  serviceId: r.serviceId,
  status: r.status === "refused" ? "refused" : "waiting",
  vessel: r.vessel,
  voyage: r.voyage,
  pol: r.pol,
  pod: r.pod,
  hub: r.hub,
  containerType: r.containerType,
  containerCount: r.containerCount,
  cutoffDate: r.cutoffDate,
  departureDate: r.departureDate,
  note: r.note,
  reason: r.status === "refused" ? r.refusedReason : "",
  proposedByName: r.proposedByName,
  createdAt: r.createdAt.toISOString(),
});

// The queue of a handling agent who runs the consolidation of an import service (owner's request, 31 Dec 2026; rules
// in lib/coLoadingAgentQueue). Our people confirm cargo to the agent; the agent puts it in our sailings' boxes, takes it
// out, moves and marks it and closes the box, at once, through the same services as our own pages - and proposes new
// boxes, which we approve. What it does is told in our bell.
class CoLoadingAgentQueueService {
  // ─── The agent's side ───

  /** The agent's queue. Our own people read it as an agent (`asked`). */
  async queue(caller: Caller, asked?: string): Promise<AgentQueue> {
    const agent = await coLoadingAgentService.agentOf(caller, asked);
    const services = (await coLoadingAgentService.servicesOf(agent, caller.companyID)).filter(agentRunsBoxes);
    const { shipments, more, counts, asked: cargo, proposals } = await this.read(services.map((s) => s.id), agent, caller.companyID);
    return { services: services.map((s) => ({ id: s.id, name: s.name, origin: s.origin, destination: s.destination })), shipments, asked: cargo, proposals, more, counts };
  }

  private async read(serviceIds: string[], agent: string, companyId: string) {
    const since = daysAgo(REFUSED_SHOWN_DAYS);
    const [{ rows, more }, asked, proposals] = await Promise.all([queueRepo.shipmentsOf(serviceIds, agent, companyId), queueRepo.askedOf(serviceIds, agent, companyId, since), queueRepo.proposalsOf(serviceIds, agent, companyId, since)]);
    const [cargo, contacts] = await Promise.all([sailingRepo.cargoOfShipments(rows.map((r) => r.id), companyId), this.contactsOf(rows, companyId)]);
    const shipments = rows.map((r): AgentQueueShipment => {
      const own = cargo.get(r.id);
      const figures = own ? boxFigures(own) : { colli: 0, weightKg: 0, volumeCbm: 0 };
      const adr = own ? adrOf(own.cargoDimensions) : [];
      const sailing = r.sailingId ? { id: r.sailingId, name: nameOf({ vessel: r.vessel ?? "", voyage: r.voyage ?? "" }), stage: r.stage ?? "open", cutoffDate: r.cutoffDate, cutoffTime: r.cutoffTime ?? "", departureDate: r.departureDate } : null;
      const status = queueStatus({ cancelled: r.cancelled, sailing: sailing && { stage: sailing.stage, loadState: r.loadState ?? "booked" } });
      return {
        id: r.id,
        serviceId: r.serviceId,
        jobNumber: r.jobNumber,
        houseBolNumber: r.houseBolNumber,
        shipper: r.shipper,
        consignee: r.consignee,
        reference: r.reference,
        bookingId: r.bookingId,
        cargoDescription: r.cargoDescription,
        colli: figures.colli,
        weightKg: figures.weightKg,
        volumeCbm: figures.volumeCbm,
        dangerous: !!own && isDangerous(own),
        adr,
        status,
        sailing,
        receivedOn: r.receivedOn,
        confirmedAt: r.confirmedAt?.toISOString() ?? null,
        ourNote: r.ourNote,
        hold: status === "waiting_box" && isHoldReason(r.holdReason) && r.holdAt ? { reason: r.holdReason, note: r.holdNote, at: r.holdAt.toISOString() } : null,
        loadNote: loadNoteOf(r, figures.colli),
        measured: measuredItem(r, figures),
        damage: r.damage,
        plan: PLANNED.has(status) ? agentPlan(r, own?.cargoDimensions ?? [], contacts) : null,
      };
    });
    return { shipments, more, counts: more ? await this.countsOf(serviceIds, agent, companyId) : null, asked: asked.map(askedItem), proposals: proposals.map(proposalItem) };
  }

  /** The shippers' contacts as the Customer Database has them now. Not read, the names on the shipments are shown: the list never fails for them. */
  private async contactsOf(rows: readonly { shipperId: string | null; shipperContactId: string | null }[], companyId: string) {
    const customerIds = [...new Set(rows.flatMap((r) => (r.shipperId && r.shipperContactId ? [r.shipperId] : [])))];
    if (customerIds.length === 0) return [];
    try {
      // For the company: an agent's own account reaches no other service.
      return (await customers._internalCustomerRefs({ customerIds }, asCompany(companyId))).contacts;
    } catch (err) {
      log.warn(err, "Co-Loading: the shippers' contacts could not be read for the handling agent's list");
      return [];
    }
  }

  /** How many shipments stand at each status, by service: asked for when the list is cut short, as it can no longer be counted from it. */
  private async countsOf(serviceIds: string[], agent: string, companyId: string): Promise<AgentQueueCount[]> {
    const counts = new Map<string, AgentQueueCount>();
    for (const g of await queueRepo.standing(serviceIds, agent, companyId)) {
      const status = queueStatus({ cancelled: g.cancelled, sailing: g.stage === null ? null : { stage: g.stage, loadState: g.loadState ?? "booked" } });
      const key = `${g.serviceId} ${status}`;
      counts.set(key, { serviceId: g.serviceId, status, count: (counts.get(key)?.count ?? 0) + g.n });
    }
    return [...counts.values()];
  }

  /** The import service of this agent, open and named on it; not found otherwise. */
  private async runBy(serviceId: string, agent: string, companyId: string) {
    const service = (await coLoadingAgentService.servicesOf(agent, companyId)).find((s) => s.id === serviceId.toLowerCase());
    if (!service || !agentRunsBoxes(service)) throw APIError.notFound("Service not found");
    return service;
  }

  /** The judge of a write that holds the service: still open, still an import one, still this agent's. */
  private stillRuns(agent: string) {
    return (service: { closedAt: Date | null; direction: string; handlingAgentId: string | null } | undefined) => {
      if (!service || service.closedAt || !agentRunsBoxes(service) || service.handlingAgentId !== agent) throw APIError.notFound("Service not found");
    };
  }

  /** Asks us to confirm cargo we do not have yet, with no box picked. A second send of one form (`requestId`) books it once. */
  async ask(serviceId: string, kind: string, input: AgentBookingInput, requestId: string | undefined, caller: Caller): Promise<{ id: string }> {
    const agent = await coLoadingAgentService.bookingAgent(caller);
    const service = await this.runBy(serviceId, agent, caller.companyID);
    if (!isBookingKind(kind)) throw APIError.invalidArgument("A shipment is either Nominated or Routed.");
    const request = requestIdOf(requestId);
    const fields = this.checked(kind, input);
    const still = this.stillRuns(agent);
    const row = await withDailyLimit({ serviceId: service.id, agentCustomerId: agent }, caller, async () => queueRepo.ask({ serviceId: service.id, agentCustomerId: agent, kind, fields, requestId: request }, caller.companyID, await this.by(caller), (now, waiting, requests) => {
      still(now);
      requireUnderDaily(requests);
      if (waiting >= ASKED_MAX) throw APIError.failedPrecondition(`You have ${waiting} bookings waiting for us: no more can be added until some are answered.`);
    }, dayStart()));
    if (!("earlier" in row)) {
      await this.agentDid({ serviceId: service.id, agentCustomerId: agent, did: "booked", text: `Asked us to confirm ${cargoWords(fields)}` }, caller);
      return { id: row.id };
    }
    const sent = row.earlier;
    const kept = { ...sent, weightKg: Number(sent.weightKg), volumeCbm: Number(sent.volumeCbm), more: sent.more ?? NO_MORE };
    const same = sent.serviceId === service.id && sent.kind === kind && (sent.status === "asked" || sent.status === "confirmed") && (Object.keys(fields) as (keyof BookingFields)[]).every((k) => isDeepStrictEqual(fields[k], kept[k]));
    if (!same) throw APIError.failedPrecondition("This booking was sent already, before your last changes: close this form and look at it in your list.");
    return { id: sent.id };
  }

  async changeAsked(id: string, input: AgentBookingInput, expected: string, caller: Caller): Promise<void> {
    const row = await this.ownAsked(id, caller);
    // A page from before more was asked leaves it out: what was said stays.
    this.settled(await queueRepo.change(row.id, this.checked(row.kind as BookingKind, { ...input, more: input.more ?? row.more ?? undefined }), caller.companyID, expected, await userNameOf(caller.userID)));
  }

  async withdrawAsked(id: string, expected: string, caller: Caller): Promise<void> {
    const row = await this.ownAsked(id, caller);
    this.settled(await queueRepo.change(row.id, null, caller.companyID, expected, ""));
    await this.agentDid({ ...ofRow(row), did: "booked", text: `Withdrew its booking of ${cargoWords(row)}` }, caller);
  }

  private async ownAsked(id: string, caller: Caller) {
    const agent = await coLoadingAgentService.bookingAgent(caller);
    const row = isUuid(id) ? await queueRepo.cargoOf(id, caller.companyID) : null;
    if (!row || row.agentCustomerId !== agent) throw APIError.notFound("Booking not found");
    await this.runBy(row.serviceId, agent, caller.companyID);
    return row;
  }

  /** Says on which day the cargo came to the agent's warehouse, and of one shipment what was measured there; null takes both back. */
  async received(shipmentIds: string[], day: string | null, sent: (MeasuredFigures & { damage: string }) | undefined, caller: Caller): Promise<void> {
    const agent = await coLoadingAgentService.bookingAgent(caller);
    const ids = idsOf(shipmentIds);
    const problem = day === null ? null : receivedDayProblem(day, latestDayAnywhere(new Date()));
    if (problem) throw APIError.invalidArgument(problem);
    const measured = day === null || sent === undefined ? null : checkMeasured(sent);
    if (measured && "error" in measured) throw APIError.invalidArgument(measured.error);
    if (measured && ids.length > 1) throw APIError.invalidArgument("Give what was measured for one shipment at a time.");
    await this.rowsFor(ids, agent, caller.companyID);
    const own = measured ? (await sailingRepo.cargoOfShipments(ids, caller.companyID)).get(ids[0]!) : undefined;
    const words = measured ? sentences(measured.figures ? measuredWords(measured.figures, own ? boxFigures(own) : { colli: 0, weightKg: 0, volumeCbm: 0 }) : "", measured.damage && `Damage: ${measured.damage}`) : "";
    const changed = await queueRepo.setReceived(agent, ids, day, caller.companyID, await this.by(caller), measured ? { ...measured, words } : undefined);
    if (!changed) throw NOT_LISTED();
    await this.ofEachService(changed, "agent", agent, "received", (jobs) => ({ text: day === null ? `Not received after all: ${jobs}` : sentences(`Received on ${dayWords(day)}: ${jobs}`, words) }), caller);
    // What was accepted may count no more.
    for (const { shipmentId } of changed.filter((r) => r.accepted !== null)) await this.recount(shipmentId, caller.companyID);
  }

  /** The box of a shipment whose accepted figures changed, measured again. Answers whether it is over its limit now. */
  private async recount(shipmentId: string, companyId: string): Promise<boolean> {
    const [on] = await sailingRepo.sailingsOf([shipmentId], companyId);
    if (!on) return false;
    await coLoadingSailingService.boxTouched(on.sailingId, companyId);
    return (await sailingRepo.get(on.sailingId, companyId))?.overNotified ?? false;
  }

  /** Says why the agent's cargo waits, or - with no reason - that it waits for nothing any more. Our people see it beside the shipment and hear it in the bell. */
  async hold(shipmentIds: string[], reason: string, note: string, caller: Caller): Promise<void> {
    const agent = await coLoadingAgentService.bookingAgent(caller);
    const ids = idsOf(shipmentIds);
    const problem = reason ? holdReasonProblem(reason, note) : null;
    if (problem) throw APIError.invalidArgument(problem);
    const changed = await queueRepo.setHold(agent, ids, reason, reason ? note.trim() : "", caller.companyID);
    if (!changed) throw NOT_LISTED();
    await this.ofEachService(changed, "agent", agent, "hold", (jobs) => ({ text: reason ? `On hold: ${jobs}. ${holdReasonWords(reason, note)}` : `No longer on hold: ${jobs}` }), caller);
  }

  /** What we did that this person of the agent has not taken off yet. Our own people read it as an agent, all of it. */
  async news(caller: Caller, asked?: string): Promise<AgentNewsLine[]> {
    const agent = await coLoadingAgentService.agentOf(caller, asked);
    const services = await coLoadingAgentService.servicesOf(agent, caller.companyID);
    const rows = await recordRepo.newsOf(services.map((s) => s.id), agent, caller.companyID, caller.role === AGENT_ROLE ? caller.userID : null, daysAgo(NEWS_SHOWN_DAYS));
    return rows.map((n) => ({ id: n.id, at: n.at.toISOString(), serviceId: n.serviceId, service: n.service, sailingId: n.sailingId, sailing: nameOf(n), text: agentWords(n, caller) }));
  }

  async newsSeen(ids: string[], caller: Caller): Promise<void> {
    const agentCustomerId = await coLoadingAgentService.bookingAgent(caller);
    await recordRepo.seen([...new Set(ids.filter(isUuid))], caller.companyID, caller.userID, { side: "ours", agentCustomerId });
  }

  /** Those of the agent's shipments our people put in a box themselves get their row, so that what the agent says of them is kept. */
  private async rowsFor(ids: string[], agent: string, companyId: string): Promise<void> {
    const services = (await coLoadingAgentService.servicesOf(agent, companyId)).filter(agentRunsBoxes).map((s) => s.id);
    const { rows } = await queueRepo.shipmentsOf(services, agent, companyId, ids);
    const bare = rows.filter((r) => r.confirmedAt === null && r.sailingId !== null);
    for (const serviceId of new Set(bare.map((r) => r.serviceId))) await queueRepo.ensureConfirmed(serviceId, agent, bare.filter((r) => r.serviceId === serviceId).map((r) => r.id), companyId);
  }

  /** The box, of an import service this agent runs. */
  private async boxOf(sailingId: string, agent: string, companyId: string) {
    const { row, service } = await coLoadingAgentService.found(sailingId, agent, companyId);
    if (!agentRunsBoxes(service)) throw APIError.failedPrecondition("On an export service we put the cargo in the boxes: book it on the sailing.");
    return { row, service };
  }

  /** The box as it is filled now, and the check for the transaction that adds to it: it holds nothing more than was measured here, and the service is still this agent's. `ids`: the shipments that are to go in. */
  private async measured(row: CoLoadingSailingRecord, service: Parameters<typeof fillOf>[1], ids: string[], agent: string, companyId: string): Promise<{ box: BoxUtilization; unchanged: WithinBox }> {
    const [planningPct, inside, waiting] = await Promise.all([coLoadingServiceService.planningVolumePct(companyId), sailingRepo.boxShipments(row.id, companyId), waitingInBoxes([row], companyId, ids)]);
    const box = fillOf(row, service, planningPct, inside, waiting.get(row.id) ?? []);
    const inBox = new Set(box.rows.filter((r) => r.loadState !== "short_shipped").map((r) => r.shipmentId));
    const still = this.stillRuns(agent);
    const unchanged: WithinBox = async (tx, now) => {
      const held = await queueRepo.holdBox(tx, now, companyId);
      still(held.service);
      if (held.inBox.some((id) => !inBox.has(id))) throw APIError.aborted("Something was put in this box meanwhile: nothing was changed. Look at it again.");
    };
    return { box, unchanged };
  }

  /**
   * Refuses cargo that does not fit in the real box, and answers the check to run in the transaction that puts it in: the
   * box holds nothing more than what was measured here, is still open, and the service still this agent's.
   */
  private async fits(row: CoLoadingSailingRecord, service: Parameters<typeof fillOf>[1], ids: string[], agent: string, companyId: string, confirmed: boolean): Promise<WithinBox> {
    const closed = boxTakesNoCargo(row, today());
    if (closed) throw APIError.failedPrecondition(closed);
    const [{ box, unchanged }, cargo] = await Promise.all([this.measured(row, service, ids, agent, companyId), sailingRepo.cargoOfShipments(ids, companyId)]);
    const added = { weightKg: 0, volumeCbm: 0 };
    for (const own of cargo.values()) {
      const f = countedFigures(own);
      added.weightKg += f.weightKg;
      added.volumeCbm += f.volumeCbm;
    }
    const over = overRealBox(box, added);
    if (over) throw APIError.failedPrecondition(over);
    return async (tx, now) => {
      const shut = boxTakesNoCargo(now, today());
      if (shut) throw APIError.failedPrecondition(shut);
      await unchanged(tx, now);
      if (confirmed && (await queueRepo.holdConfirmed(tx, agent, ids, companyId)) !== ids.length) throw APIError.failedPrecondition("A shipment is no longer in your list: nothing was changed. Read the list again.");
      await queueRepo.endHold(tx, ids, companyId);
    };
  }

  /** Puts confirmed shipments in the box, all or none, at once. */
  async put(sailingId: string, shipmentIds: string[], caller: Caller): Promise<void> {
    const { companyID: companyId } = caller;
    const agent = await coLoadingAgentService.bookingAgent(caller);
    const ids = idsOf(shipmentIds);
    const { row, service } = await this.boxOf(sailingId, agent, companyId);
    const { rows: mine } = await queueRepo.shipmentsOf([service.id], agent, companyId, ids);
    if (mine.length !== ids.length) throw APIError.notFound("A shipment is not in your list for this service. Read the list again.");
    const placed = mine.filter((r) => r.sailingId !== null);
    if (placed.length > 0) throw APIError.failedPrecondition(`${placed.map((r) => r.jobNumber).join(", ")} ${placed.length === 1 ? "is" : "are"} in a box already: use Move.`);
    // Changed since it was confirmed - its Service Name, its load type: said for all of them, as our own link does.
    const refusals = (await sailingRepo.shipmentsToLink(ids, companyId)).flatMap((s) => linkRefusal({ ...s, onSailing: null }, service.serviceName, row.id, service.mode, service.direction) ?? []);
    if (refusals.length > 0) throw APIError.failedPrecondition(refusals.join(" "));
    const within = await this.fits(row, service, ids, agent, companyId, true);
    const { notes } = await coLoadingRollService.link(row.id, ids, caller, undefined, undefined, within);
    const goods = await this.dangerousAmong(mine, companyId);
    await this.told(row, agent, "put", (more) => actWords("put", mine.map((r) => r.jobNumber), "", [...goods, ...more]), notes, ids, caller, undefined, goods.length > 0);
  }

  /** Takes shipments out of an open box: they wait for a box again. */
  async takeOut(sailingId: string, shipmentIds: string[], caller: Caller): Promise<void> {
    const { row, service, ids, mine, agent } = await this.ownIn(sailingId, shipmentIds, caller);
    const refusal = takeOutRefusal(row.stage, mine, "take out");
    if (refusal) throw APIError.failedPrecondition(refusal);
    await queueRepo.ensureConfirmed(service.id, agent, ids, caller.companyID);
    const { notes } = await coLoadingRollService.remove(row.id, ids, undefined, false, caller);
    await this.told(row, agent, "out", (more) => actWords("out", mine.map((s) => s.jobNumber), "", more), notes, ids, caller);
  }

  /** Moves shipments to another box of the service, with the reason: from an open box, or those marked Short-shipped from any. */
  async move(sailingId: string, shipmentIds: string[], toSailingId: string, reason: string, caller: Caller): Promise<void> {
    const { row, service, ids, mine, agent } = await this.ownIn(sailingId, shipmentIds, caller);
    const why = reason.trim();
    if (!why) throw APIError.invalidArgument("Say why the cargo is moved.");
    if (why.length > MOVE_REASON_MAX) throw APIError.invalidArgument(`Keep the reason to ${MOVE_REASON_MAX} characters.`);
    const refusal = takeOutRefusal(row.stage, mine, "move");
    if (refusal) throw APIError.failedPrecondition(refusal);
    const to = await this.boxOf(toSailingId, agent, caller.companyID);
    if (to.service.id !== service.id) throw APIError.failedPrecondition("A shipment moves only to another box of the same service.");
    if (to.row.id === row.id) throw APIError.invalidArgument("Pick another box to move it to.");
    const fits = await this.fits(to.row, service, ids, agent, caller.companyID, false);
    const within: WithinBox = async (tx, now, from) => {
      // Closed meanwhile.
      const shut = from ? takeOutRefusal(from.stage, mine, "move") : null;
      if (shut) throw APIError.failedPrecondition(shut);
      await fits(tx, now);
    };
    await queueRepo.ensureConfirmed(service.id, agent, ids, caller.companyID);
    // The shipments' own people are told in their chats by the move itself.
    const { notes } = await coLoadingRollService.move(row.id, ids, to.row.id, why, { copyFacts: false, leaveMasterJob: false }, caller, false, within);
    const goods = await this.dangerousAmong(mine, caller.companyID);
    await this.told(row, agent, "moved", (more) => actWords("moved", mine.map((s) => s.jobNumber), nameOf(to.row), [`Reason: ${why}`, ...goods, ...more]), notes, ids, caller, to.row.id, goods.length > 0);
  }

  /**
   * Marks shipments Loaded or Short-shipped, or takes the mark back, until the box leaves. One Short-shipped takes no room:
   * any other mark puts it back in the box, so it has to fit there as cargo put in does. `said`: why it was left behind, which
   * is asked, or how many of its colli were loaded.
   */
  async mark(sailingId: string, shipmentIds: string[], state: string, said: LoadMarkSaid, caller: Caller): Promise<void> {
    if (!isAgentMark(state)) throw APIError.invalidArgument("Pick the mark: Loaded, Short-shipped or none.");
    const { row, service, ids, mine, agent } = await this.ownIn(sailingId, shipmentIds, caller);
    const saying = await saidOf(state, ids, said, caller.companyID);
    const open = (stage: string) => {
      const refusal = markRefusal(stage);
      if (refusal) throw APIError.failedPrecondition(refusal);
    };
    open(row.stage);
    const back = state === "short_shipped" ? [] : mine.filter((s) => s.loadState === "short_shipped").map((s) => s.id);
    const measured = back.length > 0 ? await this.measured(row, service, back, agent, caller.companyID) : null;
    if (measured) {
      const added = measured.box.rows.filter((r) => r.counted && back.includes(r.shipmentId));
      const over = overRealBox(measured.box, { weightKg: added.reduce((n, r) => n + r.weightKg, 0), volumeCbm: added.reduce((n, r) => n + r.volumeCbm, 0) });
      if (over) throw APIError.failedPrecondition(over);
    }
    // Judged again as it stands when they are marked: it may have left, or been filled, meanwhile.
    const within: WithinBox = async (tx, now) => {
      open(now.stage);
      await measured?.unchanged(tx, now);
    };
    // One on our Master Job stays on it: taking it off is ours to decide, and the note in the bell says so.
    const { notes } = await coLoadingRollService.mark(row.id, ids, state, false, caller, within, said);
    await this.told(row, agent, "marked", (more) => actWords(state, mine.map((s) => s.jobNumber), "", more, saying?.words), notes, ids, caller);
  }

  /** Closes an open box for cargo. */
  async close(sailingId: string, caller: Caller): Promise<void> {
    const agent = await coLoadingAgentService.bookingAgent(caller);
    const { row } = await this.boxOf(sailingId, agent, caller.companyID);
    if (row.stage !== "open") throw APIError.failedPrecondition("This box is closed already.");
    try {
      await coLoadingDepartureService.setStage(row.id, "closed", { markLoaded: false }, caller);
    } catch (err) {
      // Held back for a manager of ours, by the sanctions screening: why is not the agent's to read.
      if (err instanceof APIError && err.code === ErrCode.PermissionDenied) {
        await record.add("agent", { serviceId: row.serviceId, agentCustomerId: agent, sailingId: row.id, did: "closed", text: "The agent tried to close the box: a manager has to do it. Look at the sailing", agentText: "Asked us to close the box" }, caller);
        throw APIError.failedPrecondition("This box can't be closed from here just now. We were told and will close it.");
      }
      throw err;
    }
    await this.told(row, agent, "closed", () => actWords("closed", []), [], [], caller);
  }

  private async ownIn(sailingId: string, shipmentIds: string[], caller: Caller) {
    const agent = await coLoadingAgentService.bookingAgent(caller);
    const ids = idsOf(shipmentIds);
    const { row, service } = await this.boxOf(sailingId, agent, caller.companyID);
    const mine = (await queueRepo.ownInBox(row.id, agent, ids, caller.companyID)).map((s) => ({ ...s, onMasterJob: row.masterJobId !== null && s.masterJobId === row.masterJobId }));
    if (mine.length !== ids.length) throw APIError.notFound("A shipment is no longer in this box: nothing was changed. Read the page again.");
    return { row, service, ids, mine, agent };
  }

  /** "Dangerous goods: CZ1 (UN 1263 · class 3)", for the bell line of what goes in a box; none when nothing of it is. */
  private async dangerousAmong(shipments: readonly { id: string; jobNumber: string }[], companyId: string): Promise<string[]> {
    const cargo = await sailingRepo.cargoOfShipments(shipments.map((s) => s.id), companyId);
    const goods = shipments.flatMap((s) => {
      const own = cargo.get(s.id);
      const adr = own ? adrOf(own.cargoDimensions) : [];
      return adr.length > 0 ? [`${s.jobNumber} (${adr.join(", ")})`] : own && isDangerous(own) ? [s.jobNumber] : [];
    });
    return goods.length > 0 ? [`Dangerous goods: ${goods.join(", ")}`] : [];
  }

  /** The record, and with it our bell. `notes`: what could not be done with it, for our people only. */
  private told(sailing: CoLoadingSailingRecord, agentCustomerId: string, did: ActKind, words: (notes: string[]) => string, notes: string[], shipmentIds: string[], caller: Caller, toSailingId?: string, dangerous = false): Promise<void> {
    return record.add("agent", { serviceId: sailing.serviceId, agentCustomerId, sailingId: sailing.id, toSailingId, did, dangerous, shipmentIds, text: words(notes), agentText: words([]) }, caller);
  }

  private agentDid(act: { serviceId: string; agentCustomerId: string; did: ActKind; text: string }, caller: Caller): Promise<void> {
    return record.add("agent", act, caller);
  }

  /** One line for each service of these shipments. */
  private async ofEachService(shipments: readonly Told[], side: "agent" | "ours", agentCustomerId: string, did: ActKind, words: (jobs: string) => { text: string; agentText?: string }, actor: Caller): Promise<void> {
    for (const serviceId of new Set(shipments.map((s) => s.serviceId))) {
      const own = shipments.filter((s) => s.serviceId === serviceId);
      await record.add(side, { serviceId, agentCustomerId, did, shipmentIds: own.map((s) => s.shipmentId), ...words(jobsWords(own.map((s) => s.jobNumber))) }, actor);
    }
  }

  /** Proposes a new box, which waits for us. A second send of one form (`requestId`) proposes it once. */
  async propose(serviceId: string, input: SailingInput, note: string, requestId: string | undefined, caller: Caller): Promise<{ id: string }> {
    const agent = await coLoadingAgentService.bookingAgent(caller);
    const service = await this.runBy(serviceId, agent, caller.companyID);
    const request = requestIdOf(requestId);
    const checked = checkSailingInput(input, today());
    if ("error" in checked) throw APIError.invalidArgument(checked.error);
    const { vessel, voyage, pol, pod, hub, containerType, containerCount, cutoffDate, departureDate } = checked.values;
    const box: ProposedBoxValues = { vessel, voyage, pol, pod, hub, containerType, containerCount, cutoffDate, departureDate };
    const words = note.trim();
    if (words.length > PROPOSAL_NOTE_MAX) throw APIError.invalidArgument(`Keep the note to ${PROPOSAL_NOTE_MAX} characters.`);
    const still = this.stillRuns(agent);
    const made = await withDailyLimit({ serviceId: service.id, agentCustomerId: agent }, caller, async () => queueRepo.propose({ serviceId: service.id, agentCustomerId: agent, note: words, requestId: request, ...box }, caller.companyID, await this.by(caller), (now, waiting, requests) => {
      still(now);
      requireUnderDaily(requests);
      if (waiting >= PROPOSALS_MAX) throw APIError.failedPrecondition(`You have ${waiting} proposed boxes waiting for us: no more can be added until some are answered.`);
    }, dayStart()));
    if ("earlier" in made) {
      const { earlier } = made;
      const same = earlier.status !== "withdrawn" && earlier.serviceId === service.id && earlier.note === words && (Object.keys(box) as (keyof typeof box)[]).every((k) => earlier[k] === box[k]);
      if (!same) throw APIError.failedPrecondition("This box was proposed already, before your last changes: close this form and look at it in your list.");
      return { id: earlier.id };
    }
    await this.agentDid({ serviceId: service.id, agentCustomerId: agent, did: "proposed", text: sentences(`Proposed the box ${nameOf(checked.values)}`, words) }, caller);
    return { id: made.id };
  }

  async withdrawProposal(id: string, caller: Caller): Promise<void> {
    const agent = await coLoadingAgentService.bookingAgent(caller);
    const row = await this.proposalOf(id, caller.companyID);
    if (row.agentCustomerId !== agent) throw APIError.notFound("Proposed box not found");
    if (!(await queueRepo.settleProposal(row.id, caller.companyID, { status: "withdrawn" }, await this.by(caller)))) throw this.answered();
    await this.agentDid({ ...ofRow(row), did: "proposed", text: `Withdrew the proposed box ${nameOf(row)}` }, caller);
  }

  // ─── Our people's side ───

  /** The queue of the agent this import service names; empty lists where it names none. */
  async ofService(serviceId: string, companyId: string): Promise<ServiceAgentQueue> {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    if (!agentRunsBoxes(service) || !service.handlingAgentId) return { toConfirm: [], moreToConfirm: false, shipments: [], more: false, counts: null, asked: [], proposals: [], emailOn: false, reminders: [] };
    const agent = service.handlingAgentId;
    const [{ rows: found, more: moreToConfirm }, { shipments, more, counts, asked, proposals }, standing] = await Promise.all([queueRepo.toConfirm(service, agent, companyId), this.read([service.id], agent, companyId), mails.standing(service.id, agent, companyId)]);
    const cargo = await sailingRepo.cargoOfShipments(found.map((s) => s.id), companyId);
    const toConfirm = found.map((s) => {
      const own = cargo.get(s.id);
      const { colli, weightKg, volumeCbm } = own ? boxFigures(own) : { colli: 0, weightKg: 0, volumeCbm: 0 };
      return { id: s.id, jobNumber: s.jobNumber, customer: s.customer, shipper: s.shipper, consignee: s.consignee, status: s.status, colli, weightKg, volumeCbm };
    });
    return { toConfirm, moreToConfirm, shipments, more, counts, asked, proposals, ...standing };
  }

  /** Confirms our shipments to the service's handling agent, all or none: they are in its queue at once. `note`: our instruction to it, "" for none. */
  async confirm(serviceId: string, shipmentIds: string[], note: string, actor: Caller): Promise<{ confirmed: number }> {
    const ids = idsOf(shipmentIds);
    const long = noteProblem(note);
    if (long) throw APIError.invalidArgument(long);
    const service = await coLoadingServiceService.requireOpen(serviceId, actor.companyID);
    const agent = service.handlingAgentId;
    if (!agentRunsBoxes(service)) throw APIError.failedPrecondition("Shipments are confirmed to the agent on import services only.");
    if (!agent) throw APIError.failedPrecondition("This service has no handling agent: a manager names it first.");
    const changed = "A shipment can't be confirmed any more: it is confirmed or in a box already, or no longer names this agent. Nothing was confirmed. Read the list again.";
    const { rows } = await queueRepo.toConfirm(service, agent, actor.companyID, ids);
    if (rows.length !== ids.length) throw APIError.failedPrecondition(changed);
    try {
      await queueRepo.confirm(service.id, agent, ids, actor.companyID, await this.by(actor), this.stillRuns(agent), note.trim());
    } catch (err) {
      if (err instanceof ConfirmedMeanwhile) throw APIError.failedPrecondition(changed);
      throw err;
    }
    const told = rows.map((r) => ({ serviceId: service.id, shipmentId: r.id, jobNumber: r.jobNumber }));
    await this.ofEachService(told, "ours", agent, "confirmed", (jobs) => ({ text: sentences(`Confirmed to the agent: ${jobs}`, note.trim() && `Our note: ${note.trim()}`), agentText: sentences(`Confirmed to you: ${jobs}`, note) }), actor);
    return { confirmed: ids.length };
  }

  /**
   * Accepts what the agent measured (owner's answer, 31 Dec 2026): recorded on the shipment, which counts by it in its box from now
   * on; its Cargo Details, papers and money stay as declared. By whoever may change the shipment, as our own warehouse's
   * remeasurement. Answers whether the box is over its limit now.
   */
  async acceptMeasured(serviceId: string, shipmentId: string, expected: string, actor: Caller): Promise<{ over: boolean }> {
    const { handlingAgentId: agent } = await coLoadingServiceService.get(serviceId, actor.companyID);
    const [id] = idsOf([shipmentId]) as [string];
    await shipmentService.requireDetailsEditor(id, actor);
    const own = (await sailingRepo.cargoOfShipments([id], actor.companyID)).get(id);
    const gone = "This shipment is no longer with the agent, or what it measured was taken back: read the list again.";
    if (!agent || !own) throw APIError.notFound(gone);
    const words = (m: MeasuredFigures) => measuredWords(m, boxFigures(own));
    const outcome = await queueRepo.acceptMeasured(agent, id, expected, actor.companyID, await this.by(actor), words);
    if (outcome === "gone") throw APIError.notFound(gone);
    if (outcome === "changed") throw APIError.aborted("The agent gave other figures meanwhile, so nothing was accepted: look at them as they are now.");
    if (outcome === "same") throw APIError.failedPrecondition("These figures are accepted already.");
    const said = words(outcome.measured);
    await this.ofEachService([outcome.told], "ours", agent, "accepted", (jobs) => ({ text: `Accepted what the agent measured, for the box: ${jobs}. ${said}`, agentText: `What you measured is accepted: ${jobs}. ${said}` }), actor);
    return { over: await this.recount(id, actor.companyID) };
  }

  /** Takes confirmed shipments back from the agent, while they are in no box. */
  async takeBack(serviceId: string, shipmentIds: string[], actor: Caller): Promise<void> {
    const ids = idsOf(shipmentIds);
    const service = await coLoadingServiceService.get(serviceId, actor.companyID);
    const outcome = await queueRepo.takeBack(service.id, ids, actor.companyID);
    if (outcome === "in_box") throw APIError.failedPrecondition("The agent has put a shipment in a box: remove it from the sailing first. Nothing was taken back.");
    if (outcome === "gone") throw APIError.notFound("A shipment is no longer confirmed to the agent. Read the list again.");
    const agent = service.handlingAgentId;
    if (!agent) return;
    const jobs = await recordRepo.ofAgent(ids, agent, actor.companyID);
    if (jobs.length > 0) await this.ofEachService(jobs.map((s) => ({ serviceId: service.id, shipmentId: s.id, jobNumber: s.jobNumber })), "ours", agent, "taken_back", (words) => ({ text: `Taken back from the agent: ${words}`, agentText: `Taken back from you: ${words}` }), actor);
  }

  /** Writes our instruction to the agent about shipments confirmed to it; "" takes it off. The agent reads it beside them, and in its news. */
  async noteToAgent(serviceId: string, shipmentIds: string[], note: string, actor: Caller): Promise<void> {
    const ids = idsOf(shipmentIds);
    const long = noteProblem(note);
    if (long) throw APIError.invalidArgument(long);
    const { handlingAgentId: agent } = await coLoadingServiceService.requireOpen(serviceId, actor.companyID);
    const changed = agent ? await queueRepo.setOurNote(agent, ids, note.trim(), actor.companyID) : null;
    if (!agent || !changed) throw APIError.notFound("A shipment is no longer confirmed to the agent: nothing was saved. Read the list again.");
    await this.ofEachService(changed, "ours", agent, "note", (jobs) => ({ text: note.trim() ? `Our note to the agent on ${jobs}: ${note.trim()}` : `Our note to the agent taken off: ${jobs}`, agentText: note.trim() ? `Note on ${jobs}: ${note.trim()}` : `Note taken off: ${jobs}` }), actor);
  }

  /** Our reminder to the agent of cargo that waits with it (coLoadingAgentMail.service). Only of what is in its list and has not left. */
  async remind(serviceId: string, shipmentIds: string[], subject: string, text: string, actor: Caller): Promise<{ emailed: boolean }> {
    const ids = idsOf(shipmentIds);
    const { handlingAgentId: agent, ...service } = await coLoadingServiceService.requireOpen(serviceId, actor.companyID);
    const rows = agent && agentRunsBoxes(service) ? (await queueRepo.shipmentsOf([service.id], agent, actor.companyID, ids)).rows.filter((r) => !r.cancelled && !(r.stage && stageHasLeft(r.stage))) : [];
    if (!agent || rows.length !== ids.length) throw APIError.failedPrecondition("A shipment does not wait with the agent any more: nothing was sent or recorded. Read the list again.");
    return mails.remind({ serviceId: service.id, agentCustomerId: agent, shipmentIds: ids, jobs: jobsWords(rows.map((r) => r.jobNumber)) }, subject, text, actor);
  }

  /** Whether this person of the agent is e-mailed; for our own people, and while the app sends no e-mail, null. */
  async mail(caller: Caller): Promise<{ on: boolean } | null> {
    return caller.role === AGENT_ROLE ? mails.wanted(caller) : null;
  }

  async setMail(on: boolean, caller: Caller): Promise<void> {
    await coLoadingAgentService.bookingAgent(caller);
    await mails.want(on, caller);
  }

  async screeningOfAsked(id: string, companyId: string): Promise<RequestScreening> {
    const row = await this.askedOfCompany(id, companyId);
    const [screening, money] = await Promise.all([screeningOfRequest(row, companyId), moneyOfRequest(row.charges, row.agentCustomerId)]);
    return { ...screening, money };
  }

  /** Confirms cargo the agent asked to book: it becomes a shipment, in the agent's queue and in no box. `said`: who has it in charge, and a manager's reason where a party matched (coLoadingRequestAccept). */
  async acceptAsked(id: string, expected: string, said: { personInCharge?: string; screeningReason?: string }, actor: Caller): Promise<{ shipmentId: string; jobNumber: string }> {
    const { companyID: companyId, userID } = actor;
    const row = await this.askedOfCompany(id, companyId);
    const refusal = acceptRoleRefusal(row.kind ?? "", canManageServices(actor.role));
    if (refusal) throw APIError.permissionDenied(refusal);
    const service = await coLoadingServiceService.requireOpen(row.serviceId, companyId);
    if (service.handlingAgentId !== row.agentCustomerId) throw APIError.failedPrecondition("This service has another handling agent now: the booking can only be refused.");
    // No box yet: where it loads is the service's origin, the rest is filled in on the shipment.
    const values = shipmentOfBooking({ ...row, weightKg: Number(row.weightKg), volumeCbm: Number(row.volumeCbm) }, service, { pol: service.origin, pod: "", hub: "" });
    // Its parties are judged as they are held below: one the agent changed meanwhile is refused by `expected`.
    const [screened, personInCharge] = [await requireScreened(row, said.screeningReason, actor), await inChargeOf(said.personInCharge, service.coordinatorIds, actor)];
    const by = await this.by(actor);
    let held: CoLoadingAgentCargoRecord;
    const made = await shipmentService.create(companyId, { ...values, personInCharge }, userID, {
      within: {
        before: async (tx) => {
          const now = await queueRepo.holdAsked(tx, row.id, companyId, expected);
          if (typeof now === "string") throw this.outcome(now, "The agent changed this booking meanwhile, so nothing was saved: look at it as it is now.");
          held = now;
        },
        after: async (tx, created) => {
          await queueRepo.confirmAsked(tx, held, created.id, by);
          if (row.charges.length > 0) await oweAgentCharges(tx, { companyId, shipmentId: created.id, userId: userID, role: actor.role }, row.id);
          await record.answered(tx, { ...ofRow(row), shipmentIds: [created.id], text: sentences(`Accepted the agent's booking of ${cargoWords(row)}: ${created.jobNumber}`, screened), agentText: `Your booking of ${cargoWords(row)} is accepted: ${created.jobNumber}` }, actor, by);
        },
      },
    });
    if (row.charges.length > 0) await deliverShipmentPushes(made.shipment.id);
    return { shipmentId: made.shipment.id, jobNumber: made.shipment.jobNumber };
  }

  async refuseAsked(id: string, expected: string, reason: string, actor: Caller): Promise<void> {
    const problem = refuseReasonProblem(reason);
    if (problem) throw APIError.invalidArgument(problem);
    const row = await this.askedOfCompany(id, actor.companyID);
    const by = await this.by(actor);
    const settle = async (tx: Tx) => {
      const outcome = await queueRepo.refuseAsked(tx, row.id, actor.companyID, expected, reason.trim(), by);
      if (outcome !== "done") throw this.outcome(outcome, "The agent changed this booking meanwhile, so nothing was saved: look at it as it is now.");
    };
    await record.answer(settle, { ...ofRow(row), text: sentences(`Refused the agent's booking of ${cargoWords(row)}`, reason), agentText: sentences(`Your booking of ${cargoWords(row)} was refused`, reason), atOnce: true }, actor, by);
  }

  /** Approves a proposed box: it becomes a sailing of the service, as if one of us had made it. `corrected`: the box as we want it, which the agent is told; left out, as it was proposed. */
  async approve(id: string, corrected: SailingInput | undefined, actor: Caller): Promise<{ sailingId: string }> {
    const row = await this.proposalOf(id, actor.companyID);
    const service = await coLoadingServiceService.requireOpen(row.serviceId, actor.companyID);
    if (service.handlingAgentId !== row.agentCustomerId) throw APIError.failedPrecondition("This service has another handling agent now: the box can only be refused.");
    const { vessel, voyage, pol, pod, hub, containerType, containerCount, cutoffDate, departureDate } = row;
    const box = corrected ?? { vessel, voyage, pol, pod, hub, containerType, containerCount, cutoffDate, departureDate };
    const by = await this.by(actor);
    const sailing = await coLoadingSailingService.create(row.serviceId, box, actor, async (tx, made) => {
      if (!(await queueRepo.settleProposal(row.id, actor.companyID, { status: "approved", sailingId: made.id }, by, tx))) throw this.answered();
      const corrections = boxCorrectionsWords(row, made);
      await record.answered(tx, { ...ofRow(row), sailingId: made.id, text: sentences(`Accepted the box the agent proposed: ${nameOf(row)}`, corrections && `Corrected: ${corrections}`), agentText: sentences(`Your box ${nameOf(row)} is accepted`, corrections && `We changed: ${corrections}`), atOnce: true }, actor, by);
    });
    return { sailingId: sailing.id };
  }

  async refuseProposal(id: string, reason: string, actor: Caller): Promise<void> {
    const problem = refuseReasonProblem(reason);
    if (problem) throw APIError.invalidArgument(problem);
    const row = await this.proposalOf(id, actor.companyID);
    const by = await this.by(actor);
    const settle = async (tx: Tx) => {
      if (!(await queueRepo.settleProposal(row.id, actor.companyID, { status: "refused", refusedReason: reason.trim() }, by, tx))) throw this.answered();
    };
    await record.answer(settle, { ...ofRow(row), text: sentences(`Refused the box the agent proposed: ${nameOf(row)}`, reason), agentText: sentences(`Your box ${nameOf(row)} was refused`, reason), atOnce: true }, actor, by);
  }

  /** The bell (Council Outlay 18, D7): a service's coordinators hear of it - with none named, the managers and whoever made it - and a shipment's person in charge and cover hear of the shipment. */
  async work(actor: Caller): Promise<AgentWork> {
    const hearer = await record.hearer(actor);
    const [waiting, acts] = await Promise.all([queueRepo.waitingForUs(actor.companyID, hearer), recordRepo.bellFor(actor.companyID, hearer, daysAgo(ACTS_SHOWN_DAYS))]);
    return {
      waiting: waiting.map((w) => ({ serviceId: w.serviceId, service: w.service, asked: w.asked, dangerous: w.dangerous, proposals: w.proposals, changes: w.changes, charges: w.charges, files: w.files, since: w.since.toISOString() })),
      acts: acts.map((a) => ({ id: a.id, serviceId: a.serviceId, sailingId: a.sailingId, service: a.service, sailing: nameOf(a), text: a.text, dangerous: a.dangerous, byName: a.byName, at: a.at.toISOString() })),
    };
  }

  async seen(ids: string[], actor: Caller): Promise<void> {
    await recordRepo.seen([...new Set(ids.filter(isUuid))], actor.companyID, actor.userID, { side: "agent" });
  }

  private async askedOfCompany(id: string, companyId: string) {
    const row = isUuid(id) ? await queueRepo.cargoOf(id, companyId) : null;
    if (!row) throw APIError.notFound("Booking not found");
    return row;
  }

  private async proposalOf(id: string, companyId: string) {
    const row = isUuid(id) ? await queueRepo.proposal(id, companyId) : null;
    if (!row) throw APIError.notFound("Proposed box not found");
    return row;
  }

  private answered(): APIError {
    return APIError.failedPrecondition("This proposed box no longer waits: it was accepted, refused or withdrawn meanwhile.");
  }

  private checked(kind: BookingKind, input: AgentBookingInput): BookingFields {
    const result = checkBooking(kind, input);
    if ("error" in result) throw APIError.invalidArgument(result.error);
    return result.fields;
  }

  private outcome(why: "decided" | "changed", changed: string): APIError {
    return why === "changed" ? APIError.aborted(changed) : APIError.failedPrecondition("This booking no longer waits: it was accepted, refused or withdrawn meanwhile.");
  }

  private settled(why: "done" | "decided" | "changed"): void {
    if (why !== "done") throw this.outcome(why, "This booking was changed meanwhile, so nothing was saved: open it again to see it as it is now.");
  }

  private async by({ userID }: Caller) {
    return { id: userID, name: await userNameOf(userID) };
  }
}

export const coLoadingAgentQueueService = new CoLoadingAgentQueueService();

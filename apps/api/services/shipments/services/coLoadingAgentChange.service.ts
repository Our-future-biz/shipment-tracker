import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { invoicing } from "~encore/clients";
import { isUuid } from "../../../lib/uuid";
import { db, type Tx } from "../db/db";
import type { AgentChange, AgentChangeStart, AgentChangeToDecide, ChangedCargo } from "../interfaces/interfaces";
import { cargoChanged, cargoWrite, changeNoteProblem, changeRefusal, changeWords, chargesChanged, isChangeKind, isChangeSource, type ChangeSource } from "../lib/coLoadingAgentChange";
import { REFUSED_SHOWN_DAYS, refuseReasonProblem } from "../lib/coLoadingAgentQueue";
import { sentences } from "../lib/coLoadingAgentRecord";
import { checkChangedCargo, type BookingKind } from "../lib/coLoadingBooking";
import { canManageServices } from "../lib/coLoadingService";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { userNameOf } from "../lib/userName";
import { coLoadingAgentBookingRepository as bookings } from "../repositories/coLoadingAgentBooking.repository";
import { coLoadingAgentChangeRepository as repo, type ListedChange } from "../repositories/coLoadingAgentChange.repository";
import { coLoadingAgentQueueRepository as queue } from "../repositories/coLoadingAgentQueue.repository";
import { coLoadingSailingRepository as sailings } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingAgentChangeRecord } from "../schemas/coLoadingAgentChange.schema";
import { coLoadingAgentService as portal } from "./coLoadingAgent.service";
import { dayStart, requireUnderDaily, withDailyLimit } from "./coLoadingAgentLimit";
import { coLoadingAgentRecordService as record } from "./coLoadingAgentRecord.service";
import { coLoadingRollService } from "./coLoadingRoll.service";
import { coLoadingSailingService } from "./coLoadingSailing.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { shipmentService } from "./shipment.service";
import { deliverShipmentPushes, oweAgentCharges } from "./shipmentPush.service";

interface Caller {
  userID: string;
  companyID: string;
  role: string;
}

const NOT_WAITING = "This request no longer waits: it was accepted, refused or withdrawn meanwhile.";
const nameOf = (s: { vessel: string; voyage: string }) => [s.vessel, s.voyage].filter(Boolean).join(" ");

/** Written out field by field: a field added to the row later reaches the agent only once it is named here. */
const cargoItem = (c: ChangedCargo): ChangedCargo => ({
  colli: c.colli,
  weightKg: c.weightKg,
  volumeCbm: c.volumeCbm,
  packages: c.packages.map((p) => ({ pieces: p.pieces, packageType: p.packageType, lengthCm: p.lengthCm, widthCm: p.widthCm, heightCm: p.heightCm, notStackable: p.notStackable })),
  charges: c.charges.map((x) => ({ type: x.type, what: x.what, amount: x.amount, currency: x.currency })),
});
const item = (r: CoLoadingAgentChangeRecord, jobNumber: string): AgentChange => ({
  id: r.id,
  serviceId: r.serviceId,
  source: r.source as AgentChange["source"],
  sourceId: r.sourceId,
  kind: r.kind as AgentChange["kind"],
  status: r.status === "accepted" || r.status === "refused" ? r.status : "waiting",
  jobNumber,
  was: cargoItem(r.was),
  asked: r.asked && cargoItem(r.asked),
  note: r.note,
  reason: r.status === "refused" ? r.refusedReason : "",
  askedAt: r.createdAt.toISOString(),
  decidedAt: r.decidedAt?.toISOString() ?? null,
  updatedAt: r.updatedAt.toISOString(),
});

// A handling agent asks to change or cancel a booking we accepted, and we answer (Council Outlay 18, K2; rules in
// lib/coLoadingAgentChange). Only of a booking the agent made itself; until we accept, the shipment stays as it is.
class CoLoadingAgentChangeService {
  // ─── The agent's side ───

  /** The agent's own accepted booking with its shipment, of a service it still has. */
  private async ownAccepted(source: string, sourceId: string, caller: Caller) {
    const agent = await portal.bookingAgent(caller);
    const { companyID: companyId } = caller;
    const gone = APIError.notFound("Booking not found");
    if (!isChangeSource(source) || !isUuid(sourceId)) throw gone;
    const services = await portal.servicesOf(agent, companyId);
    const row = source === "booking" ? await bookings.get(sourceId, agent, companyId) : await queue.cargoOf(sourceId, companyId);
    if (!row || row.agentCustomerId !== agent) throw gone;
    const made = "askedById" in row ? row.status === "confirmed" && row.askedById !== null : row.status === "accepted";
    const serviceId = "serviceId" in row ? row.serviceId : (await sailings.get(row.sailingId, companyId))?.serviceId;
    if (!made || !row.shipmentId || !serviceId || !services.some((s) => s.id === serviceId)) throw gone;
    const [shipment] = await sailings.shipmentsToLink([row.shipmentId], companyId);
    // One that names another agent since is no longer this one's.
    if (!shipment || (await record.ofAgent([row.shipmentId], agent, companyId)).length === 0) throw gone;
    const was: ChangedCargo = { colli: row.colli, weightKg: Number(row.weightKg), volumeCbm: Number(row.volumeCbm), packages: row.more?.packages ?? [], charges: row.charges };
    return { agent, source, row, was, serviceId, shipmentId: row.shipmentId, shipment };
  }

  /** Why nothing of this shipment can be changed any more, or null: read as it is now. */
  private async closedWhy(shipmentId: string, status: string, companyId: string): Promise<string | null> {
    const [on] = await sailings.sailingsOf([shipmentId], companyId);
    const sailing = on ? await sailings.get(on.sailingId, companyId) : null;
    return changeRefusal({ cancelled: status === CANCELLED_STATUS }, sailing && { stage: sailing.stage, loadState: on!.loadState });
  }

  async start(source: string, sourceId: string, caller: Caller): Promise<AgentChangeStart> {
    const { row, was, shipmentId, shipment } = await this.ownAccepted(source, sourceId, caller);
    const waiting = await repo.waitingOf(shipmentId, caller.companyID);
    return {
      jobNumber: shipment.jobNumber,
      shipper: row.shipper,
      consignee: row.consignee,
      bookingKind: row.kind === "routed" ? "routed" : "nominated",
      cargo: cargoItem(was),
      waiting: waiting && item(waiting, shipment.jobNumber),
      closed: (await this.closedWhy(shipmentId, shipment.status, caller.companyID)) ?? "",
    };
  }

  async ask(source: string, sourceId: string, kind: string, input: ChangedCargo | null, note: string, caller: Caller): Promise<{ id: string }> {
    if (!isChangeKind(kind)) throw APIError.invalidArgument("Ask for a change or for a cancellation.");
    const problem = changeNoteProblem(kind, note);
    if (problem) throw APIError.invalidArgument(problem);
    const own = await this.ownAccepted(source, sourceId, caller);
    const { agent, was, serviceId, shipmentId, shipment } = own;
    let asked: ChangedCargo | null = null;
    if (kind === "change") {
      const checked = input ? checkChangedCargo((own.row.kind ?? "nominated") as BookingKind, input) : { error: "Give the new figures." };
      if ("error" in checked) throw APIError.invalidArgument(checked.error);
      asked = checked.cargo;
      if (!cargoChanged(was, asked)) throw APIError.invalidArgument("Nothing is different: change a figure or an amount first.");
    }
    const closed = await this.closedWhy(shipmentId, shipment.status, caller.companyID);
    if (closed) throw APIError.failedPrecondition(closed);
    const by = await this.by(caller);
    const id = await withDailyLimit({ serviceId, agentCustomerId: agent }, caller, () =>
      repo.ask({ serviceId, agentCustomerId: agent, source: own.source as ChangeSource, sourceId: own.row.id, shipmentId, kind, was, asked, note: note.trim() }, caller.companyID, by, dayStart(), requireUnderDaily),
    );
    if (id === "waiting") throw APIError.failedPrecondition("A request for this booking waits for us already: withdraw it first to ask for something else.");
    await record.add("agent", { serviceId, agentCustomerId: agent, did: "change", shipmentIds: [shipmentId], text: sentences(asked ? `Asked to change ${shipment.jobNumber}: ${changeWords(was, asked)}` : `Asked to cancel ${shipment.jobNumber}`, note) }, caller);
    return { id };
  }

  async withdraw(id: string, expected: string, caller: Caller): Promise<void> {
    const agent = await portal.bookingAgent(caller);
    const row = await this.found(id, caller.companyID);
    if (row.agentCustomerId !== agent) throw APIError.notFound("Request not found");
    if (!(await repo.settle(row.id, caller.companyID, expected, { status: "withdrawn" }, await this.by(caller)))) throw APIError.failedPrecondition(NOT_WAITING);
    await record.add("agent", { serviceId: row.serviceId, agentCustomerId: agent, did: "change", shipmentIds: [row.shipmentId], text: `Withdrew its request to ${row.kind === "cancel" ? "cancel" : "change"} ${await this.jobOf(row)}` }, caller);
  }

  /** What the agent asked: what waits, and our answers of the last 30 days. Our own people read it as an agent (`asked`). */
  async ofAgent(caller: Caller, asked?: string): Promise<AgentChange[]> {
    const agent = await portal.agentOf(caller, asked);
    const [services, rows] = await Promise.all([portal.servicesOf(agent, caller.companyID), repo.ofAgent(agent, caller.companyID, new Date(Date.now() - REFUSED_SHOWN_DAYS * 86_400_000))]);
    return rows.filter((r) => services.some((s) => s.id === r.serviceId)).map((r) => item(r, r.jobNumber));
  }

  // ─── Our people's side ───

  /** What waits for our answer on a service, the oldest first. */
  async waitingOn(serviceId: string, companyId: string): Promise<AgentChangeToDecide[]> {
    const service = await coLoadingServiceService.get(serviceId, companyId);
    const rows = await repo.waitingOn(service.id, companyId);
    const ids = rows.map((r) => r.shipmentId);
    const [cargo, on] = await Promise.all([sailings.cargoOfShipments(ids, companyId), sailings.sailingsOf(ids, companyId)]);
    const kinds = await Promise.all(rows.map((r) => this.kindOf(r)));
    return rows.map((r: ListedChange, i): AgentChangeToDecide => {
      const own = cargo.get(r.shipmentId);
      const link = on.find((l) => l.shipmentId === r.shipmentId);
      return {
        ...item(r, r.jobNumber),
        shipmentId: r.shipmentId,
        shipper: r.shipper,
        consignee: r.consignee,
        bookingKind: kinds[i]!,
        askedByName: r.askedByName,
        sailing: link ? { id: link.sailingId, name: nameOf(link) } : null,
        money: r.asked !== null && chargesChanged(r.was.charges, r.asked.charges),
        byHand: !!own && r.asked !== null && cargoWrite(own as Parameters<typeof cargoWrite>[0], r.was, r.asked).how === "by_hand",
      };
    });
  }

  private async kindOf(r: CoLoadingAgentChangeRecord): Promise<"nominated" | "routed"> {
    const row = r.source === "booking" ? await bookings.getOfCompany(r.sourceId, r.companyId) : await queue.cargoOf(r.sourceId, r.companyId);
    return row?.kind === "routed" ? "routed" : "nominated";
  }

  /**
   * Accepts what the agent asked for. A change: new figures go into Cargo Details and new amounts onto the job's selling lines. A
   * cancellation: the shipment leaves its box and is Cancelled with the agent's reason. `over`: its box is over its limit now.
   */
  async accept(id: string, expected: string, actor: Caller): Promise<{ jobNumber: string; over: boolean; notes: string[] }> {
    const row = await this.found(id, actor.companyID);
    if (row.status !== "waiting" || row.updatedAt.toISOString() !== expected) throw APIError.failedPrecondition(NOT_WAITING);
    await shipmentService.requireDetailsEditor(row.shipmentId, actor);
    const own = await shipmentService.getById(row.shipmentId, actor.companyID);
    if (!own) throw APIError.failedPrecondition("The shipment was deleted: the request can only be refused.");
    const closed = await this.closedWhy(own.id, own.status, actor.companyID);
    if (closed) throw APIError.failedPrecondition(`${closed} The request can only be refused.`);
    return row.kind === "cancel" ? this.cancel(row, expected, own, actor) : this.change(row, row.asked!, expected, own, actor);
  }

  private async change(row: CoLoadingAgentChangeRecord, asked: ChangedCargo, expected: string, own: NonNullable<Awaited<ReturnType<typeof shipmentService.getById>>>, actor: Caller) {
    const { companyID: companyId, userID: userId, role } = actor;
    const job = own.jobNumber || "The shipment";
    const notes: string[] = [];
    let money = chargesChanged(row.was.charges, asked.charges);
    if (money && !canManageServices(role)) throw APIError.permissionDenied("Only a manager accepts other amounts: they change what the job bills.");
    const lines = own.cargoDimensions ?? [];
    const write = cargoWrite({ ...own, cargoDimensions: lines, containers: own.containers ?? [] }, row.was, asked);
    if (write.how === "by_hand") throw APIError.failedPrecondition(`Cargo Details of ${job} has cargo lines our people entered: put the agent's new figures there first (${asked.colli} colli, ${asked.weightKg} kg, ${asked.volumeCbm} cbm), then accept.`);
    if (money) {
      const { outcome } = await invoicing._internalAgentChargesChange({ shipmentId: own.id, bookingId: row.sourceId, changeId: row.id, was: row.was.charges, charges: asked.charges, check: true });
      if (outcome === "invoiced") throw APIError.failedPrecondition(`The agent's amounts on ${job} are on an invoice: they can't be changed. Credit the invoice first, or refuse.`);
      if (outcome === "by_hand") {
        money = false;
        notes.push(`${job}: the agent's lines on Costs Breakdown were changed by hand since it was booked, so the new amounts were not written. Enter them there yourself.`);
      }
    }
    const by = await this.by(actor);
    const alongside = async (tx: Tx) => {
      if (!(await repo.settle(row.id, companyId, expected, { status: "accepted" }, by, tx))) throw APIError.failedPrecondition(NOT_WAITING);
      await repo.writeToSource(tx, row, asked);
      if (money) await oweAgentCharges(tx, { companyId, shipmentId: own.id, userId, role }, row.sourceId, row.id);
    };
    if (write.how === "write") await shipmentService.update(own.id, companyId, write.data, userId, role, undefined, undefined, { ...(write.data.cargoDimensions ? { expectedCargoDimensions: lines } : {}), alongside });
    else await db.transaction(alongside);
    // Its amounts, straight away; what cannot go now is retried (shipmentPush). Never throws.
    if (money) await deliverShipmentPushes(own.id);
    const words = changeWords(row.was, asked);
    await record.add("ours", { ...this.of(row), did: "answered", shipmentIds: [own.id], text: `Accepted the agent's change of ${job}: ${words}`, agentText: `Your change of ${job} is accepted: ${words}` }, actor);
    return { jobNumber: own.jobNumber, over: await this.recount(own.id, companyId), notes };
  }

  private async cancel(row: CoLoadingAgentChangeRecord, expected: string, own: { id: string; jobNumber: string }, actor: Caller) {
    const { companyID: companyId, userID: userId, role } = actor;
    const job = own.jobNumber || "The shipment";
    if ((await this.invoiced(own.id, companyId)).has(own.id)) throw APIError.failedPrecondition(`${job} has an open invoice: it can't be cancelled from here. Credit the invoice first, or refuse.`);
    const by = await this.by(actor);
    const reason = `Cancelled by the agent: ${row.note}`;
    const notes: string[] = [];
    // Off the box first, by the rules of a removal: refused there, nothing is cancelled.
    const [on] = await sailings.sailingsOf([own.id], companyId);
    if (on) notes.push(...(await coLoadingRollService.remove(on.sailingId, [own.id], reason.slice(0, 300), true, actor)).notes);
    try {
      await shipmentService.update(own.id, companyId, { status: CANCELLED_STATUS, cancelReason: reason }, userId, role, undefined, undefined, {
        alongside: async (tx) => {
          if (!(await repo.settle(row.id, companyId, expected, { status: "accepted" }, by, tx))) throw APIError.failedPrecondition(NOT_WAITING);
        },
      });
    } catch (err) {
      if (on && err instanceof APIError) throw new APIError(err.code, `${job} was taken out of its box, but not cancelled: ${err.message}`);
      throw err;
    }
    await record.add("ours", { ...this.of(row), sailingId: on?.sailingId ?? null, did: "answered", shipmentIds: [own.id], text: sentences(`Accepted the agent's cancellation of ${job}`, row.note), agentText: `Your cancellation of ${job} is accepted`, atOnce: true }, actor);
    return { jobNumber: own.jobNumber, over: false, notes };
  }

  async refuse(id: string, expected: string, reason: string, actor: Caller): Promise<void> {
    const problem = refuseReasonProblem(reason);
    if (problem) throw APIError.invalidArgument(problem);
    const row = await this.found(id, actor.companyID);
    if (!(await repo.settle(row.id, actor.companyID, expected, { status: "refused", refusedReason: reason.trim() }, await this.by(actor)))) throw APIError.failedPrecondition(NOT_WAITING);
    const [what, job] = [row.kind === "cancel" ? "cancellation" : "change", await this.jobOf(row)];
    await record.add("ours", { ...this.of(row), did: "answered", shipmentIds: [row.shipmentId], text: sentences(`Refused the agent's ${what} of ${job}`, reason), agentText: sentences(`Your ${what} of ${job} was refused`, reason), atOnce: true }, actor);
  }

  private async invoiced(shipmentId: string, companyId: string): Promise<Set<string>> {
    try {
      return await shipmentService.openInvoicesAmong([shipmentId], companyId);
    } catch (err) {
      log.warn(err, "Co-Loading: whether a shipment to cancel is invoiced could not be read", { shipmentId });
      throw APIError.unavailable("Whether the shipment is invoiced could not be read: try again in a moment. Nothing was changed.");
    }
  }

  /** The shipment's box, measured again. Whether it is over its limit now. */
  private async recount(shipmentId: string, companyId: string): Promise<boolean> {
    const [on] = await sailings.sailingsOf([shipmentId], companyId);
    if (!on) return false;
    await coLoadingSailingService.boxTouched(on.sailingId, companyId);
    return (await sailings.get(on.sailingId, companyId))?.overNotified ?? false;
  }

  private of = (row: CoLoadingAgentChangeRecord) => ({ serviceId: row.serviceId, agentCustomerId: row.agentCustomerId });

  private async jobOf(row: CoLoadingAgentChangeRecord): Promise<string> {
    return (await sailings.shipmentsToLink([row.shipmentId], row.companyId))[0]?.jobNumber || "a shipment";
  }

  private async found(id: string, companyId: string): Promise<CoLoadingAgentChangeRecord> {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!row) throw APIError.notFound("Request not found");
    return row;
  }

  private async by({ userID }: Caller) {
    return { id: userID, name: await userNameOf(userID) };
  }
}

export const coLoadingAgentChangeService = new CoLoadingAgentChangeService();

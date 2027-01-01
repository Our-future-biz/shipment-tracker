import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { invoicing } from "~encore/clients";
import { isUuid } from "../../../lib/uuid";
import { db, type Tx } from "../db/db";
import type { AgentLineChange } from "../../invoicing/interfaces/interfaces";
import type { AgentCostCharge, AgentCostToDecide, AgentMoney } from "../interfaces/interfaces";
import { boxCostWith, boxKindOfAgent, boxKindOfCharge, checkOwnCharge, extraChargeRefusal, isBoxCostKind, moneyCharges, type OwnChargeInput } from "../lib/coLoadingAgentCharge";
import { BOX_COST_KINDS } from "../lib/coLoadingBoxCosts";
import type { BoxCostKind } from "../interfaces/interfaces";
import { refuseReasonProblem } from "../lib/coLoadingAgentQueue";
import { boxMoneyHidden, sentences } from "../lib/coLoadingAgentRecord";
import { stageHasLeft } from "../lib/coLoadingSailing";
import { canManageServices } from "../lib/coLoadingService";
import { CANCELLED_STATUS } from "../lib/fieldDefaults";
import { requestIdOf } from "../lib/requestId";
import { userNameOf } from "../lib/userName";
import { coLoadingAgentChargeRepository as repo, type ListedCharge } from "../repositories/coLoadingAgentCharge.repository";
import { BoxCostsChangedMeanwhile, coLoadingBoxCostRepository as boxCosts } from "../repositories/coLoadingBoxCost.repository";
import { coLoadingSailingRepository as sailings } from "../repositories/coLoadingSailing.repository";
import type { CoLoadingAgentChargeRecord } from "../schemas/coLoadingAgentCharge.schema";
import { coLoadingAgentService as portal } from "./coLoadingAgent.service";
import { dayStart, requireUnderDaily, withDailyLimit } from "./coLoadingAgentLimit";
import { coLoadingAgentRecordService as record } from "./coLoadingAgentRecord.service";
import { coLoadingServiceService } from "./coLoadingService.service";
import { readAs } from "./coLoadingReadAs";
import { shipmentService } from "./shipment.service";
import { deliverShipmentPushes, oweAgentCost } from "./shipmentPush.service";

interface Caller {
  userID: string;
  companyID: string;
  role: string;
}

/** At most this many shipments in one question to Invoicing. */
const INVOICED_ASK = 200;
const NOT_WAITING = "This charge no longer waits: it was accepted, refused or withdrawn meanwhile.";
const nameOf = (s: { vessel: string; voyage: string }) => [s.vessel, s.voyage].filter(Boolean).join(" ");
const money = (c: { amount: string | number; currency: string }) => `${Number(c.amount).toFixed(2)} ${c.currency}`;

const item = (r: ListedCharge): AgentCostCharge => ({
  id: r.id,
  serviceId: r.serviceId,
  sailing: { id: r.sailingId, name: nameOf(r) },
  jobNumber: r.jobNumber,
  containerNo: r.containerNo,
  what: r.what,
  amount: Number(r.amount),
  currency: r.currency,
  status: r.status === "accepted" || r.status === "refused" ? r.status : "waiting",
  reason: r.status === "refused" ? r.refusedReason : "",
  ...(r.status === "accepted" && r.afterInvoicing ? { afterInvoicing: true } : {}),
  askedAt: r.createdAt.toISOString(),
  decidedAt: r.decidedAt?.toISOString() ?? null,
  updatedAt: r.updatedAt.toISOString(),
});

/** One for the box as anybody but a manager and the agent itself reads it. */
const withoutAmount = <T extends AgentCostCharge>(c: T): T => ({ ...c, amount: 0, currency: "", amountHidden: true });

// The money between us and a handling agent (Council Outlay 18, step 9; rules in lib/coLoadingAgentCharge): what we agreed for
// its bookings and what we made of it since, and what it charges us itself, which a manager accepts or refuses.
class CoLoadingAgentChargeService {
  // ─── The agent's side ───

  /** What we agreed for the agent's bookings, as it is on the job now, and its own charges to us. Our own people read it as an agent (`asked`). */
  async money(caller: Caller, asked?: string): Promise<AgentMoney> {
    const { companyID: companyId } = caller;
    const agent = await portal.agentOf(caller, asked);
    const services = await portal.servicesOf(agent, companyId);
    const [{ rows, more }, charges] = await Promise.all([repo.moneyBookings(agent, services.map((s) => s.id), companyId), repo.list(companyId, { agentCustomerId: agent })]);
    const changes = await this.changesOf(rows.map((b) => b.id), caller);
    const hidden = boxMoneyHidden(caller.role);
    return {
      bookings: rows.map((b) => ({ id: b.id, serviceId: b.serviceId, jobNumber: b.jobNumber, shipper: b.shipper, consignee: b.consignee, reference: b.reference, charges: moneyCharges(b.charges, changes?.get(b.id) ?? []), acceptedAt: b.decidedAt?.toISOString() ?? null })),
      more,
      charges: charges.filter((c) => services.some((s) => s.id === c.serviceId)).map((c) => (hidden && !c.shipmentId ? withoutAmount(item(c)) : item(c))),
      changesRead: changes !== null,
    };
  }

  /** The agreed amounts one of us changed on the job since, by booking; null when Invoicing did not answer: the page says so. */
  private async changesOf(bookingIds: string[], caller: Caller): Promise<Map<string, AgentLineChange[]> | null> {
    if (!bookingIds.length) return new Map();
    try {
      const authData = await readAs(caller.role, caller.companyID);
      const { bookings } = await invoicing._internalAgentAmounts({ bookingIds }, authData && { authData });
      return new Map(bookings.map((b) => [b.bookingId, b.changes]));
    } catch (err) {
      log.warn(err, "Co-Loading: what we changed of an agent's amounts could not be read");
      return null;
    }
  }

  /** The agent charges us: for one of its shipments on the sailing (`shipmentId`), or for a container of a box it handles. A second send of one form (`requestId`) charges us once. */
  async ask(sailingId: string, of: { shipmentId: string | null; containerNo: number }, input: OwnChargeInput, requestId: string | undefined, caller: Caller): Promise<{ id: string }> {
    const { companyID: companyId } = caller;
    const agent = await portal.bookingAgent(caller);
    const { row, service } = await portal.found(sailingId, agent, companyId);
    const request = requestIdOf(requestId);
    const checked = checkOwnCharge(input);
    if ("error" in checked) throw APIError.invalidArgument(checked.error);
    const { charge } = checked;
    let job = "";
    if (of.shipmentId) {
      const own = (await sailings.agentShipmentsOf([row.id], agent, companyId)).some((s) => s.shipmentId === of.shipmentId);
      const [shipment] = own ? await sailings.shipmentsToLink([of.shipmentId], companyId) : [];
      if (!shipment) throw APIError.notFound("The shipment is not among yours on this sailing");
      if (shipment.status === CANCELLED_STATUS) throw APIError.failedPrecondition(`${shipment.jobNumber} is cancelled: call us about its charges.`);
      job = shipment.jobNumber;
    } else if (!Number.isInteger(of.containerNo) || of.containerNo < 1 || of.containerNo > row.containerCount) throw APIError.invalidArgument("Pick the container the charge is for.");
    const by = await this.by(caller);
    const place = of.shipmentId ? { shipmentId: of.shipmentId, containerNo: 0 } : { shipmentId: null, containerNo: of.containerNo };
    const made = await withDailyLimit({ serviceId: service.id, agentCustomerId: agent }, caller, () =>
      repo.ask({ serviceId: service.id, agentCustomerId: agent, sailingId: row.id, requestId: request, ...place, ...charge }, companyId, by, dayStart(), requireUnderDaily),
    );
    if ("earlier" in made) {
      const { earlier } = made;
      const same = earlier.status !== "withdrawn" && earlier.sailingId === row.id && earlier.shipmentId === place.shipmentId && earlier.containerNo === place.containerNo && earlier.code === charge.code && earlier.what === charge.what && Number(earlier.amount) === charge.amount && earlier.currency === charge.currency;
      if (!same) throw APIError.failedPrecondition("This charge was sent already, before your last changes: close this form and look at it in your list.");
      return { id: earlier.id };
    }
    await record.add("agent", { serviceId: service.id, agentCustomerId: agent, sailingId: row.id, did: "charge", shipmentIds: of.shipmentId ? [of.shipmentId] : [], text: `Sent us a charge for ${job || this.containerWords(row, of.containerNo)}: ${charge.what}` }, caller);
    return { id: made.id };
  }

  async withdraw(id: string, expected: string, caller: Caller): Promise<void> {
    const agent = await portal.bookingAgent(caller);
    const row = await this.found(id, caller.companyID);
    if (row.agentCustomerId !== agent) throw APIError.notFound("Charge not found");
    if (!(await repo.settle(row.id, caller.companyID, expected, { status: "withdrawn" }, await this.by(caller)))) throw APIError.failedPrecondition(NOT_WAITING);
    await record.add("agent", { ...this.of(row), did: "charge", text: `Withdrew its charge: ${row.what}` }, caller);
  }

  // ─── Our people's side ───

  /** What waits for our answer on a service, and the shipments its agent's money has not reached yet. The box costs beside it are for managers, as on the sailing. */
  async waitingOn(serviceId: string, actor: Caller): Promise<{ charges: AgentCostToDecide[]; notOnJob: { shipmentId: string; jobNumber: string; failed: boolean }[] }> {
    const { companyID: companyId } = actor;
    const service = await coLoadingServiceService.get(serviceId, companyId);
    const [rows, notOnJob] = await Promise.all([repo.list(companyId, { serviceId: service.id }), repo.notOnJob(service.id, companyId)]);
    const costs = await boxCosts.listOf([...new Set(rows.filter((r) => !r.shipmentId).map((r) => r.sailingId))], companyId);
    const isManager = canManageServices(actor.role);
    const invoiced = await this.invoicedOf(rows.flatMap((r) => r.shipmentId ?? []), actor);
    const costOf = (r: (typeof rows)[number], kind: BoxCostKind) => {
      const now = costs.find((c) => c.sailingId === r.sailingId && c.containerNo === r.containerNo && c.kind === kind);
      return { kind, amount: now?.amount == null ? null : Number(now.amount), currency: now?.currency ?? "", isDefault: !!now && now.amount !== null && !now.updatedById };
    };
    return {
      charges: rows.map((r): AgentCostToDecide => {
        const shown = item(r);
        if (r.shipmentId) return { ...shown, shipmentId: r.shipmentId, ...(invoiced.has(r.shipmentId) ? { invoiced: true } : {}), shipper: r.shipper, askedByName: r.askedByName, boxCost: null };
        // A charge for the box is a box cost: its amount is a manager's to read, as the box costs are (Council Outlay 19, F12).
        if (!isManager) return { ...withoutAmount(shown), shipmentId: null, shipper: r.shipper, askedByName: r.askedByName, boxCost: null };
        // Where its charge code puts it (F1), which the manager may change: all three costs are given.
        const goesTo = boxKindOfCharge(r.code, service);
        return {
          ...shown,
          shipmentId: null,
          shipper: r.shipper,
          askedByName: r.askedByName,
          goesTo,
          boxCosts: BOX_COST_KINDS.map((kind) => costOf(r, kind)),
          boxCost: costOf(r, goesTo === "extra" ? boxKindOfAgent(service.direction) : goesTo),
        };
      }),
      notOnJob,
    };
  }

  /** Of these shipments, those invoiced to their customer: none when Invoicing did not answer - accepting asks it again. */
  private async invoicedOf(shipmentIds: string[], actor: Caller): Promise<Set<string>> {
    if (!shipmentIds.length) return new Set();
    try {
      const authData = await readAs(actor.role, actor.companyID);
      const ids = [...new Set(shipmentIds)];
      const answers = await Promise.all(Array.from({ length: Math.ceil(ids.length / INVOICED_ASK) }, (_, i) => invoicing._internalOpenInvoiceShipments({ shipmentIds: ids.slice(i * INVOICED_ASK, (i + 1) * INVOICED_ASK), own: true }, authData && { authData })));
      return new Set(answers.flatMap((a) => a.shipmentIds));
    } catch (err) {
      log.warn(err, "Co-Loading: which shipments with an agent's charge are invoiced could not be read");
      return new Set();
    }
  }

  /**
   * A manager accepts the charge. One of a shipment becomes an estimated cost of the job with the agent as its supplier; one of
   * a container goes into its box costs - `how`: added to what stands there, or in its place. The real cost is the agent's invoice.
   * `afterInvoicing`: one of a shipment invoiced to its customer is agreed too, as a cost expected after invoicing (Council
   * Outlay 19, F2): the manager says so, as the customer's invoice stays as it is.
   */
  async accept(id: string, expected: string, how: string, actor: Caller, kind?: string, afterInvoicing = false): Promise<void> {
    this.requireManager(actor);
    const row = await this.found(id, actor.companyID);
    if (row.status !== "waiting" || row.updatedAt.toISOString() !== expected) throw APIError.failedPrecondition(NOT_WAITING);
    const by = await this.by(actor);
    const settle = async (tx: Tx, late = false) => {
      if (!(await repo.settle(row.id, actor.companyID, expected, { status: "accepted", ...(late ? { afterInvoicing: true } : {}) }, by, tx))) throw APIError.failedPrecondition(NOT_WAITING);
      const told = late
        ? { text: `Agreed the agent's charge after invoicing: ${row.what}`, agentText: `Agreed, send your invoice: ${money(row)}, ${row.what}` }
        : { text: `Accepted the agent's charge: ${row.what}`, agentText: `Your charge is accepted: ${money(row)}, ${row.what}` };
      await record.answered(tx, { ...this.of(row), ...told }, actor, by);
    };
    if (row.shipmentId) await this.acceptOnJob(row, row.shipmentId, settle, actor, afterInvoicing);
    else await this.acceptOnBox(row, settle, how, actor, by, kind);
  }

  private async acceptOnJob(row: CoLoadingAgentChargeRecord, shipmentId: string, settle: (tx: Tx, late: boolean) => Promise<void>, actor: Caller, afterInvoicing: boolean): Promise<void> {
    const { companyID: companyId, userID: userId, role } = actor;
    const own = await shipmentService.getById(shipmentId, companyId);
    if (!own) throw APIError.failedPrecondition("The shipment was deleted: the charge can only be refused.");
    if (own.status === CANCELLED_STATUS) throw APIError.failedPrecondition(`${own.jobNumber} is cancelled: the charge can only be refused. What is owed all the same comes with the agent's invoice.`);
    const { outcome } = await invoicing._internalAgentCost({ shipmentId, chargeId: row.id, agentId: row.agentCustomerId, code: row.code, what: row.what, amount: Number(row.amount), currency: row.currency, check: true, late: afterInvoicing });
    if (outcome === "billed") throw APIError.failedPrecondition(`${own.jobNumber} is invoiced to the customer, so its estimated costs stay as they are. Look at the charge again: you can answer "Agreed, send your invoice", and it waits on Accounts Payable's Expected list.`);
    await db.transaction(async (tx) => {
      await settle(tx, outcome === "late");
      await oweAgentCost(tx, { companyId, shipmentId, userId, role }, row.id);
    });
    // Straight away; what cannot go now is retried (shipmentPush). Never throws.
    await deliverShipmentPushes(shipmentId);
  }

  private async acceptOnBox(row: CoLoadingAgentChargeRecord, settle: (tx: Tx) => Promise<void>, how: string, actor: Caller, by: { id: string; name: string }, picked?: string): Promise<void> {
    if (how !== "add" && how !== "replace") throw APIError.invalidArgument("Say whether the charge is added to the box cost or put in its place.");
    if (picked !== undefined && !isBoxCostKind(picked)) throw APIError.invalidArgument("Pick the box cost: Origin Costs, Ocean Freight or Destination Costs.");
    const { companyID: companyId } = actor;
    const sailing = await sailings.get(row.sailingId, companyId);
    if (!sailing) throw APIError.failedPrecondition("The sailing was cancelled or removed: the charge can only be refused. What is owed all the same comes with the agent's invoice.");
    if (row.containerNo > sailing.containerCount) throw APIError.failedPrecondition(`The sailing has no container ${row.containerNo} any more: the charge can only be refused.`);
    const service = await coLoadingServiceService.get(sailing.serviceId, companyId);
    // By its charge code, as its invoice will be sorted (Council Outlay 19, F1), unless the manager picked another cost.
    const goesTo = boxKindOfCharge(row.code, service);
    const extra = extraChargeRefusal(goesTo, picked);
    if (extra) throw APIError.failedPrecondition(extra);
    const kind: BoxCostKind = picked !== undefined && isBoxCostKind(picked) ? picked : goesTo === "extra" ? boxKindOfAgent(service.direction) : goesTo;
    const stored = (await boxCosts.list(sailing.id, companyId)).filter((c) => c.containerNo === row.containerNo).map((c) => ({ kind: c.kind, amount: c.amount === null ? null : Number(c.amount), currency: c.currency, note: c.note }));
    const next = boxCostWith(stored.find((c) => c.kind === kind) ?? null, { what: row.what, amount: Number(row.amount), currency: row.currency }, how);
    if ("error" in next) throw APIError.failedPrecondition(next.error);
    try {
      await boxCosts.save(sailing.id, companyId, row.containerNo, [{ kind, ...next.cost }], stored, by, false, stageHasLeft(sailing.stage) ? `The agent's charge: ${row.what}`.slice(0, 300) : "", undefined, settle);
    } catch (err) {
      if (err instanceof BoxCostsChangedMeanwhile) throw APIError.aborted("The box costs were changed meanwhile, so nothing was saved: look at them as they are now.");
      throw err;
    }
  }

  async refuse(id: string, expected: string, reason: string, actor: Caller): Promise<void> {
    this.requireManager(actor);
    const problem = refuseReasonProblem(reason);
    if (problem) throw APIError.invalidArgument(problem);
    const row = await this.found(id, actor.companyID);
    const [by, what] = [await this.by(actor), `${money(row)}, ${row.what}`];
    const settle = async (tx: Tx) => {
      if (!(await repo.settle(row.id, actor.companyID, expected, { status: "refused", refusedReason: reason.trim() }, by, tx))) throw APIError.failedPrecondition(NOT_WAITING);
    };
    await record.answer(settle, { ...this.of(row), text: sentences(`Refused the agent's charge: ${row.what}`, reason), agentText: sentences(`Your charge was refused: ${what}`, reason), atOnce: true }, actor, by);
  }

  private requireManager(actor: Caller): void {
    if (!canManageServices(actor.role)) throw APIError.permissionDenied("Only a manager answers what the agent charges us.");
  }

  private containerWords = (row: { vessel: string; voyage: string; containerCount: number }, no: number) => `${row.containerCount > 1 ? `container ${no} of ` : "the box of "}${nameOf(row)}`;

  private of = (row: CoLoadingAgentChargeRecord) => ({ serviceId: row.serviceId, agentCustomerId: row.agentCustomerId, sailingId: row.sailingId, shipmentIds: row.shipmentId ? [row.shipmentId] : [] });

  private async found(id: string, companyId: string): Promise<CoLoadingAgentChargeRecord> {
    const row = isUuid(id) ? await repo.get(id, companyId) : null;
    if (!row) throw APIError.notFound("Charge not found");
    return row;
  }

  private async by({ userID }: Caller) {
    return { id: userID, name: await userNameOf(userID) };
  }
}

export const coLoadingAgentChargeService = new CoLoadingAgentChargeService();

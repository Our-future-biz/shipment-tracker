import { APIError, ErrCode } from "encore.dev/api";
import log from "encore.dev/log";
import { invoicing, trucking, warehouse } from "~encore/clients";
import { sql } from "drizzle-orm";
import { coLoadingAgentQueueRepository } from "../repositories/coLoadingAgentQueue.repository";
import { coLoadingAgentBookingRepository } from "../repositories/coLoadingAgentBooking.repository";
import { coLoadingAgentChangeRepository } from "../repositories/coLoadingAgentChange.repository";
import { coLoadingAgentChargeRepository } from "../repositories/coLoadingAgentCharge.repository";
import { coLoadingAgentRecordRepository } from "../repositories/coLoadingAgentRecord.repository";
import { shipmentRepository } from "../repositories/shipment.repository";
import { shipmentPushOutboxRepository } from "../repositories/shipmentPushOutbox.repository";
import type { AgentCharge } from "../interfaces/interfaces";
import type { NewShipmentPushOutboxRecord, ShipmentPushOutboxRecord } from "../schemas/shipmentPushOutbox.schema";
import { deliverOutboxRow, runOutboxDelivery, type OutboxHandlers } from "../../../lib/outbox/outboxDelivery";
import { actingAuthNow } from "../../../lib/outbox/shipmentUpdateAs";
import { serviceActor } from "../../../lib/outbox/serviceIdentity";
import { changesToNow, customerChanges, jobNumberChanges, parseShipmentChanges, pushesOwed } from "../../../lib/shipmentPush";
import type { Tx } from "../db/db";

// A person's change of a shipment, sent to Trucking's jobs and the gate records of the shipment
// (lib/shipmentPush), and a new customer, sent to Invoicing (oweBillingFollow). The write turn stores
// the rows (owePushes); after the commit the write sends them (deliverShipmentPushes with the
// shipment's id); what could not go then is retried by the shipments-push-outbox cron (and the local
// minute timer). Each side takes a change by its own rules and answers what it kept instead - a
// refusal there never fails the shipment's save.

/**
 * Stores, in the shipment write's turn, what the write owes Trucking and the gate. Only a person's
 * write owes anything (`byPerson`: an edit, or the master job's values a person saved): the app's
 * own writes - Trucking's and the gate's updates of the shipment - would only loop back.
 */
export async function owePushes(
  tx: Tx,
  row: { companyId: string; shipmentId: string; userId: string; role?: string },
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  written: readonly string[],
  byPerson: boolean,
): Promise<boolean> {
  if (!byPerson) return false;
  const owed = pushesOwed(before, after, written);
  const rows: NewShipmentPushOutboxRecord[] = owed.map(({ target, changes }) => ({
    companyId: row.companyId,
    shipmentId: row.shipmentId,
    target,
    changes,
    actingUserId: row.userId,
    actingRole: row.role ?? "user",
  }));
  if (!rows.length) return false;
  await shipmentPushOutboxRepository.enqueue(tx, rows);
  return true;
}

/**
 * Stores, in the rename's write turn, that Trucking's consignments of the job follow its new number.
 * Owed whoever's write renamed it (the letters follow the Freight Mode and Load Type - a person's
 * edit, a master job's save, the one-off rename): Trucking never renames a job, so nothing loops.
 * Trucking reads the job's number when the row arrives, so of two renames the later one wins.
 */
export async function oweJobNumberPush(
  tx: Tx,
  row: { companyId: string; shipmentId: string; userId: string; role?: string },
  from: string,
  to: string,
): Promise<void> {
  if (from === to) return;
  await shipmentPushOutboxRepository.enqueue(tx, [
    { companyId: row.companyId, shipmentId: row.shipmentId, target: "trucking", changes: jobNumberChanges(from, to), actingUserId: row.userId, actingRole: row.role ?? "user" },
  ]);
}

/**
 * Stores, in the write turn that gave the job a customer or another one, that Invoicing's billing currency
 * follows it: started in the customer's default, or moved from the old customer's default while nothing is
 * priced (invoicing's startOrFollowBilling, which reads the job's customer when the row arrives, so of two
 * changes the later one wins). Owed whoever's write changed the customer. False when nothing is owed.
 */
export async function oweBillingFollow(
  tx: Tx,
  row: { companyId: string; shipmentId: string; userId: string; role?: string },
  from: string | null | undefined,
  to: string | null | undefined,
): Promise<boolean> {
  if (!to || to === (from ?? "")) return false;
  await shipmentPushOutboxRepository.enqueue(tx, [
    { companyId: row.companyId, shipmentId: row.shipmentId, target: "invoicing", changes: customerChanges(from, to), actingUserId: row.userId, actingRole: row.role ?? "user" },
  ]);
  return true;
}

/**
 * Stores, in the turn that accepts a routed agent booking as a job, that Invoicing puts its revenue and collectables
 * on the job (invoicing's agentCharges); with `changeId`, in the turn that accepts the agent's change of them, that they follow. After the row of the job's customer, so its billing currency is started first.
 */
export async function oweAgentCharges(tx: Tx, row: { companyId: string; shipmentId: string; userId: string; role?: string }, bookingId: string, changeId = ""): Promise<void> {
  await shipmentPushOutboxRepository.enqueue(tx, [
    // The clock, not the transaction's start, which the customer's row has.
    { createdAt: sql`clock_timestamp()` as unknown as Date, companyId: row.companyId, shipmentId: row.shipmentId, target: "invoicing", changes: { agentCharges: { from: changeId, to: bookingId } }, actingUserId: row.userId, actingRole: row.role ?? "user" },
  ]);
}

/** Stores, in the turn that accepts a handling agent's own charge for a job, that Invoicing puts it on the job as an estimated cost. */
export async function oweAgentCost(tx: Tx, row: { companyId: string; shipmentId: string; userId: string; role?: string }, chargeId: string): Promise<void> {
  await shipmentPushOutboxRepository.enqueue(tx, [
    { companyId: row.companyId, shipmentId: row.shipmentId, target: "invoicing", changes: { agentCost: { from: "", to: chargeId } }, actingUserId: row.userId, actingRole: row.role ?? "user" },
  ]);
}

/** An accepted charge of the agent's, onto the job's costs. On a job invoiced to its customer it is a cost expected after invoicing (Council Outlay 19, F2); invoiced only since it was accepted, that is said in the bell. */
async function addAgentCost(row: ShipmentPushOutboxRecord, chargeId: string, authData: Awaited<ReturnType<typeof callAs>>): Promise<void> {
  const charge = await coLoadingAgentChargeRepository.get(chargeId, row.companyId);
  const job = await shipmentRepository.getByIdForCompany(row.shipmentId, row.companyId);
  // A job deleted since needs none.
  if (!charge || charge.status !== "accepted" || charge.shipmentId !== row.shipmentId || !job) return;
  const { outcome } = await invoicing._internalAgentCost({ shipmentId: row.shipmentId, chargeId, agentId: charge.agentCustomerId, code: charge.code, what: charge.what, amount: Number(charge.amount), currency: charge.currency, check: false, late: true }, { authData });
  if (outcome !== "late" || charge.afterInvoicing) return;
  await coLoadingAgentChargeRepository.setAfterInvoicing(chargeId, row.companyId);
  const text = `The agent's charge for ${job.jobNumber || "a shipment"} was accepted, and the job was invoiced meanwhile: it waits as a cost after invoicing on Accounts Payable's Expected list. The customer's invoice does not have it`;
  await coLoadingAgentRecordRepository.add({ companyId: row.companyId, serviceId: charge.serviceId, agentCustomerId: charge.agentCustomerId, sailingId: charge.sailingId, side: "agent", did: "unwritten", text, agentText: "", shipmentIds: [row.shipmentId], byId: charge.decidedById ?? row.actingUserId, byName: charge.decidedByName });
}

// Sent as the user who made the change; one who has left since - or nobody, for a job the
// system made - is replaced by the company's service identity.
async function callAs(row: ShipmentPushOutboxRecord) {
  try {
    return await actingAuthNow(row);
  } catch (err) {
    if (!(err instanceof APIError && err.code === ErrCode.PermissionDenied)) throw err;
    return serviceActor(row.companyId);
  }
}

/** An accepted change of an agent's amounts, onto its lines. It was asked whether they can be before it was accepted: invoiced or changed by hand since, that is said in the bell. */
async function followAgentChange(row: ShipmentPushOutboxRecord, changeId: string, booking: { id: string; agentCustomerId: string; charges: AgentCharge[] }, authData: Awaited<ReturnType<typeof callAs>>): Promise<void> {
  const change = await coLoadingAgentChangeRepository.get(changeId, row.companyId);
  if (!change) return;
  const { outcome } = await invoicing._internalAgentChargesChange({ shipmentId: row.shipmentId, bookingId: booking.id, changeId, agentId: booking.agentCustomerId, was: change.was.charges, charges: booking.charges, check: false }, { authData });
  if (outcome === "written" || outcome === "same") return;
  const job = (await shipmentRepository.getByIdForCompany(row.shipmentId, row.companyId))?.jobNumber || "a shipment";
  const text = `The agent's new amounts on ${job} were accepted but not written: its lines were ${outcome === "invoiced" ? "invoiced" : "changed by hand"} meanwhile. Correct Costs Breakdown yourself`;
  await coLoadingAgentRecordRepository.add({ companyId: row.companyId, serviceId: change.serviceId, agentCustomerId: change.agentCustomerId, sailingId: null, side: "agent", did: "unwritten", text, agentText: "", shipmentIds: [row.shipmentId], byId: change.decidedById ?? row.actingUserId, byName: change.decidedByName });
}

const handlers: OutboxHandlers<ShipmentPushOutboxRecord> = {
  async send(row) {
    const authData = await callAs(row);
    if (row.target === "invoicing") {
      const { customerId: customer, agentCharges, agentCost } = parseShipmentChanges(row.changes);
      if (agentCost) return addAgentCost(row, agentCost.to, authData);
      if (agentCharges) {
        // A booking on a sailing, or cargo asked for off any (an import service's queue).
        const booking = (await coLoadingAgentBookingRepository.getOfCompany(agentCharges.to, row.companyId)) ?? (await coLoadingAgentQueueRepository.chargesOf(agentCharges.to, row.companyId));
        // A job deleted since needs none.
        if (booking?.shipmentId !== row.shipmentId || !(await shipmentRepository.getByIdForCompany(row.shipmentId, row.companyId))) return;
        if (agentCharges.from) await followAgentChange(row, agentCharges.from, booking, authData);
        else if (booking.charges.length > 0)
          await invoicing._internalAgentCharges({ shipmentId: row.shipmentId, bookingId: booking.id, agentId: booking.agentCustomerId, charges: booking.charges }, { authData });
        return;
      }
      // A row that names no customer change has nothing to follow: settled as it is.
      if (customer) await invoicing._internalShipmentBillingStart({ shipmentId: row.shipmentId, previousCustomerId: customer.from || null }, { authData });
      return;
    }
    // The shipment's values of now, not of when the row was written; one deleted since is told as it was.
    const shipment = await shipmentRepository.getByIdForCompany(row.shipmentId, row.companyId);
    const owed = parseShipmentChanges(row.changes);
    const req = { shipmentId: row.shipmentId, changes: shipment ? changesToNow(owed, { ...shipment }) : owed };
    const { kept } = row.target === "trucking" ? await trucking._internalShipmentChanged(req, { authData }) : await warehouse._internalShipmentChanged(req, { authData });
    if (kept.length) log.info("shipments: a change was kept out where the other side holds its own", { outboxId: row.id, shipmentId: row.shipmentId, target: row.target, kept });
  },
  errorText: (err) =>
    err instanceof APIError && err.code === ErrCode.Unavailable ? "Trucking, the warehouse or Invoicing could not be reached" : "The shipment's change could not be passed on",
  async onFailed(row, error, err) {
    await shipmentPushOutboxRepository.markFailed(row.id, row.attempts, error);
    log.error(err, "shipments: a shipment's change not passed on for good", { outboxId: row.id, shipmentId: row.shipmentId, target: row.target });
  },
  async onRetry(row, error, nextAttemptAt, err) {
    await shipmentPushOutboxRepository.markRetry(row.id, row.attempts, error, nextAttemptAt);
    log.warn("shipments: a shipment's change will be passed on again", { outboxId: row.id, shipmentId: row.shipmentId, target: row.target, error: err instanceof Error ? err.message : String(err) });
  },
  async onSent(row) {
    await shipmentPushOutboxRepository.markSent(row.id, row.attempts);
  },
};

/** Sends what is due (with a shipment id, only that shipment's changes). Never throws. */
export async function deliverShipmentPushes(shipmentId?: string) {
  return runOutboxDelivery({
    claim: (limit) => shipmentPushOutboxRepository.claimDue(limit, shipmentId),
    deliver: (row) => deliverOutboxRow(row, handlers),
    onError: (err) => log.error(err, "shipments: shipment push run failed"),
  });
}

const TICK_MS = 60_000;
let started = false;

// Encore cron jobs do not fire under `encore run`, so a minute timer does the same job locally (as
// the other outboxes do). In the cloud both run; SKIP LOCKED claims keep them apart.
export function startShipmentPushTimer(): void {
  if (started || process.env.VITEST) return;
  started = true;
  setInterval(() => void deliverShipmentPushes(), TICK_MS).unref();
}

import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { invoicing } from "~encore/clients";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { gateMovementService } from "./gateMovement.service";
import { acceptedPrice, CHARGE_ACCEPTED_EVENT, chargesToBill, dismissalOf, dismissDenied, dismissedEvent, dismissRefusal, proposalToAdd, isChargeKey, proposedAgainEvent, withAccepted, type ChargeToBill, type JobSellingLine, type JobSellingPick } from "./chargesToBill";
import { userName } from "./users";
import { warehouseSwitchService } from "./warehouseSwitch.service";

/**
 * Why nothing is added to (or set aside on) a job's Selling from here yet (Test Council S4-16): a
 * company still on the live Warehouse may hold Warehouse Concept records from trying the prototype
 * or preparing its carry-over, and "Add to Selling" wrote a real selling line from them.
 */
export const NOT_SWITCHED_YET = "This company's warehouse is still the live one — its warehouse charges are billed from Warehouse Concept once it works there";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The charges of one gate record of a job. */
export interface PositionCharges {
  movementId: string;
  /** The position's reference (WCZ...), else the gate reference. */
  ref: string;
  /** The cargo has left (released, or gone in its container): the storage days are final. */
  left: boolean;
  charges: ChargeToBill[];
}

class ChargesToBillService {
  /**
   * What the warehouse did for a job that may be charged, per gate record (archived ones left out),
   * each line with the selling line it was accepted as. `invoicingRead` false: Invoicing could not
   * be asked, so nothing says what is accepted already - the screen then offers no Add.
   */
  async forShipment(companyId: string, shipmentId: string): Promise<{ positions: PositionCharges[]; invoicingRead: boolean; switched: boolean; selling: JobSellingPick[] }> {
    if (!UUID.test(shipmentId)) throw APIError.invalidArgument("Not a shipment id");
    // Whether the company works in Warehouse Concept now: before its cut-over the card is read-only (S4-16).
    const switched = await warehouseSwitchService.switched(companyId);
    const rows = (await gateMovementRepository.listForShipments([shipmentId], companyId)).filter((m) => !m.deletedAt);
    if (!rows.length) return { positions: [], invoicingRead: true, switched, selling: [] };
    const items = await gateMovementService.itemsFor(rows, companyId);
    let lines: Awaited<ReturnType<typeof invoicing._internalWarehouseChargeList>>["lines"] = [];
    // The job's selling lines no warehouse charge made: shown beside a proposal of the same charge code (S4-05).
    let others: JobSellingLine[] = [];
    let invoicingRead = true;
    try {
      const read = await invoicing._internalWarehouseChargeList({ shipmentId });
      lines = read.lines;
      others = read.others ?? [];
    } catch (err) {
      log.warn(err, "charges to bill: the job's selling lines could not be read", { shipmentId });
      invoicingRead = false;
    }
    const byRef = new Map(lines.map((l) => [l.ref, l]));
    const positions = items
      .map((m) => ({
        movementId: m.id,
        ref: m.positionRef || m.gateRef,
        left: !!m.impRelease || !!m.leftAt,
        charges: chargesToBill({ id: m.id, ref: m.positionRef || m.gateRef, storage: m.storage, events: m.events }).map((p) => withAccepted(p, byRef.get(p.ref), { events: m.events, others })),
      }))
      .filter((p) => p.charges.length > 0);
    // What the release gates' "invoiced" tick may name: the warehouse's own lines first (S4-Q2).
    const selling: JobSellingPick[] = [
      ...lines.map((l) => ({ sellingId: l.sellingId, description: l.description, amount: l.amount, currency: l.currency, charge: l.ref.split(":")[2] ?? "" })),
      ...others.map((o) => ({ sellingId: o.sellingId, description: o.description, amount: o.amount, currency: o.currency, charge: "" })),
    ];
    return { positions, invoicingRead, switched, selling };
  }

  /**
   * A proposed charge is set aside (Test Council S4-05): "already billed" - the job's Selling holds
   * it another way, the quote's line or one typed by hand - or "not chargeable". Who and why go to
   * the gate record's History, and the proposal leaves the "to add" count. `again` takes that back.
   * Nothing is written to the job. Storage set aside comes back by itself when its days grow.
   */
  async dismiss(
    companyId: string,
    userId: string,
    shipmentId: string,
    movementId: string,
    key: string,
    input: { how?: string; reason?: string; again?: boolean },
    role = "user",
  ): Promise<{ positions: PositionCharges[]; invoicingRead: boolean; switched: boolean; selling: JobSellingPick[] }> {
    if (!UUID.test(shipmentId) || !UUID.test(movementId)) throw APIError.invalidArgument("Not a shipment or gate record id");
    if (!isChargeKey(key)) throw APIError.invalidArgument("Unknown charge");
    if (!(await warehouseSwitchService.switched(companyId))) throw APIError.failedPrecondition(NOT_SWITCHED_YET);
    const row = await gateMovementRepository.findById(movementId, companyId);
    if (!row || row.shipmentId !== shipmentId) throw APIError.notFound("This gate record is not of the shipment");
    if (row.deletedAt) throw APIError.failedPrecondition("The gate record is archived");
    const [m] = await gateMovementService.itemsFor([row], companyId);
    const proposal = chargesToBill({ id: m!.id, ref: m!.positionRef || m!.gateRef, storage: m!.storage, events: m!.events }).find((p) => p.key === key);
    if (!proposal) throw APIError.failedPrecondition("Nothing of this kind is to bill on the gate record any more — reload");
    const standing = dismissalOf(m!.events, proposal);
    const at = new Date().toISOString();
    if (input.again) {
      // Nothing set aside (any more): asked twice, or the storage grew meanwhile - nothing to write.
      if (standing) await gateMovementRepository.appendEvents(movementId, companyId, [proposedAgainEvent(proposal, at, await userName(userId))]);
      return this.forShipment(companyId, shipmentId);
    }
    const refusal = dismissRefusal(input);
    if (refusal) throw APIError.invalidArgument(refusal);
    const denied = dismissDenied(proposal, (input.how ?? "").trim(), ["manager", "admin", "superadmin"].includes(role));
    if (denied) throw APIError.permissionDenied(denied);
    // On the job's Selling already: there is nothing left to set aside. Invoicing not answering is said in our words (review minor 9).
    const { lines } = await invoicing._internalWarehouseChargeList({ shipmentId }).catch((err) => {
      log.warn(err, "charges to bill: the job's selling lines could not be read for a set-aside", { shipmentId });
      throw APIError.unavailable("Invoicing could not be asked what is on the job already — try again in a moment");
    });
    if (lines.some((l) => l.ref === proposal.ref)) throw APIError.failedPrecondition(`${proposal.label} is on the job's Selling already — change or delete that line on Costs Breakdown`);
    await gateMovementRepository.appendEvents(movementId, companyId, [dismissedEvent(proposal, (input.how ?? "").trim(), input.reason ?? "", at, await userName(userId))]);
    return this.forShipment(companyId, shipmentId);
  }

  /**
   * Operations accept one proposed charge: it becomes a selling line of the job (ticked for the
   * invoice), as the user accepting. What is charged and how much of it is built here from the gate
   * record, never from what a browser sends; the price per unit is the tariff, or the one given (the
   * app has no tariff for most work, and the line can be changed on Costs Breakdown anyway). Logged
   * on the gate record. A charge accepted already adds nothing.
   */
  async accept(
    companyId: string,
    userId: string,
    shipmentId: string,
    movementId: string,
    key: string,
    unitPriceCzk?: number,
    opts: { allDays?: boolean } = {},
  ): Promise<{ positions: PositionCharges[]; invoicingRead: boolean; switched: boolean; selling: JobSellingPick[]; created: boolean }> {
    if (!UUID.test(shipmentId) || !UUID.test(movementId)) throw APIError.invalidArgument("Not a shipment or gate record id");
    if (!isChargeKey(key)) throw APIError.invalidArgument("Unknown charge");
    // A company still on the live Warehouse: its prototype or carry-over records write no real selling line (S4-16).
    if (!(await warehouseSwitchService.switched(companyId))) throw APIError.failedPrecondition(NOT_SWITCHED_YET);
    const row = await gateMovementRepository.findById(movementId, companyId);
    if (!row || row.shipmentId !== shipmentId) throw APIError.notFound("This gate record is not of the shipment");
    if (row.deletedAt) throw APIError.failedPrecondition("The gate record is archived");
    const [m] = await gateMovementService.itemsFor([row], companyId);
    const whole = chargesToBill({ id: m!.id, ref: m!.positionRef || m!.gateRef, storage: m!.storage, events: m!.events }).find((p) => p.key === key);
    if (!whole) throw APIError.failedPrecondition("Nothing of this kind is to bill on the gate record any more — reload");
    // Storage with days set aside before: only the days since are added, unless every day is asked for (review B-M3).
    const proposal = proposalToAdd(whole, m!.events, opts.allDays === true);
    const price = acceptedPrice(proposal, unitPriceCzk);
    if ("refused" in price) throw APIError.invalidArgument(price.refused);
    const { line, created } = await invoicing._internalWarehouseChargeAccept({
      shipmentId,
      ref: proposal.ref,
      category: proposal.category,
      description: proposal.description,
      qty: proposal.qty,
      unitPrice: price.unitPriceCzk,
      currency: "CZK",
    });
    if (created) {
      const by = await userName(userId);
      await gateMovementRepository.appendEvents(movementId, companyId, [
        { kind: CHARGE_ACCEPTED_EVENT, label: `Charge to bill accepted: ${proposal.label} — CZK ${line.amount.toLocaleString("en-GB")} on the job's Selling`, at: new Date().toISOString(), by },
      ]);
    }
    return { ...(await this.forShipment(companyId, shipmentId)), created };
  }
}

export const chargesToBillService = new ChargesToBillService();

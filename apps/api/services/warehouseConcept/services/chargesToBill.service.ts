import { APIError } from "encore.dev/api";
import log from "encore.dev/log";
import { invoicing } from "~encore/clients";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { gateMovementService } from "./gateMovement.service";
import { acceptedPrice, CHARGE_ACCEPTED_EVENT, chargesToBill, isChargeKey, withAccepted, type ChargeToBill } from "./chargesToBill";
import { userName } from "./users";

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
  async forShipment(companyId: string, shipmentId: string): Promise<{ positions: PositionCharges[]; invoicingRead: boolean }> {
    if (!UUID.test(shipmentId)) throw APIError.invalidArgument("Not a shipment id");
    const rows = (await gateMovementRepository.listForShipments([shipmentId], companyId)).filter((m) => !m.deletedAt);
    if (!rows.length) return { positions: [], invoicingRead: true };
    const items = await gateMovementService.itemsFor(rows, companyId);
    let lines: Awaited<ReturnType<typeof invoicing._internalWarehouseChargeList>>["lines"] = [];
    let invoicingRead = true;
    try {
      ({ lines } = await invoicing._internalWarehouseChargeList({ shipmentId }));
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
        charges: chargesToBill({ id: m.id, ref: m.positionRef || m.gateRef, storage: m.storage, events: m.events }).map((p) => withAccepted(p, byRef.get(p.ref))),
      }))
      .filter((p) => p.charges.length > 0);
    return { positions, invoicingRead };
  }

  /**
   * Operations accept one proposed charge: it becomes a selling line of the job (ticked for the
   * invoice), as the user accepting. The line is built here from the gate record - never from what a
   * browser sends - at the tariff, or at the price given when the app has none. Logged on the gate
   * record. A charge accepted already adds nothing.
   */
  async accept(companyId: string, userId: string, shipmentId: string, movementId: string, key: string, unitPriceCzk?: number): Promise<{ positions: PositionCharges[]; invoicingRead: boolean; created: boolean }> {
    if (!UUID.test(shipmentId) || !UUID.test(movementId)) throw APIError.invalidArgument("Not a shipment or gate record id");
    if (!isChargeKey(key)) throw APIError.invalidArgument("Unknown charge");
    const row = await gateMovementRepository.findById(movementId, companyId);
    if (!row || row.shipmentId !== shipmentId) throw APIError.notFound("This gate record is not of the shipment");
    if (row.deletedAt) throw APIError.failedPrecondition("The gate record is archived");
    const [m] = await gateMovementService.itemsFor([row], companyId);
    const proposal = chargesToBill({ id: m!.id, ref: m!.positionRef || m!.gateRef, storage: m!.storage, events: m!.events }).find((p) => p.key === key);
    if (!proposal) throw APIError.failedPrecondition("Nothing of this kind is to bill on the gate record any more — reload");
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

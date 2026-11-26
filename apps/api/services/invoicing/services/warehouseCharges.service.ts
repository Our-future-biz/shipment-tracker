import { APIError } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";
import { toChargeCode } from "../../../lib/chargeCodes";
import { assertShipmentExists } from "../../../lib/shipmentRefs";
import { sellingCostRepository } from "../repositories/sellingCost.repository";
import { statusesFollow } from "./sellingStatusFollow";
import { warehouseChargeValues, type WarehouseChargeInput } from "../lib/warehouseCharge";

/** A selling line that was accepted from a warehouse charge. */
export interface WarehouseChargeLine {
  /** "warehouse:<gate record id>:<charge>" */
  ref: string;
  sellingId: string;
  description: string;
  qty: number;
  /** Per unit */
  unitPrice: number;
  /** qty × unit price */
  amount: number;
  currency: string;
  /** Ticked for the invoice */
  invoice: boolean;
  addedAt: string;
}

const toLine = (r: { id: string; sourceWarehouseRef: string | null; description: string; qty: string | null; amount: string | null; currency: string; invoice: boolean; createdAt: Date }): WarehouseChargeLine => {
  const qty = r.qty === null ? 1 : Number(r.qty);
  const unitPrice = Number(r.amount ?? 0);
  return { ref: r.sourceWarehouseRef ?? "", sellingId: r.id, description: r.description, qty, unitPrice, amount: Math.round(qty * unitPrice * 100) / 100, currency: r.currency, invoice: r.invoice, addedAt: r.createdAt.toISOString() };
};

class WarehouseChargesService {
  /** The warehouse charges already on the job's Selling. */
  async list(companyId: string, shipmentId: string): Promise<WarehouseChargeLine[]> {
    if (!isUuid(shipmentId)) throw APIError.invalidArgument("Not a shipment id");
    return (await sellingCostRepository.listWarehouseLines(shipmentId, companyId)).map(toLine);
  }

  /**
   * Accepts a warehouse charge onto the job's Selling: an ordinary selling line, ticked for the
   * invoice, that keeps its reference. A charge already there is answered as it is (`created`
   * false) - never a second line. The shipment's statuses follow as after a hand-written line.
   */
  async accept(companyId: string, shipmentId: string, input: WarehouseChargeInput): Promise<{ line: WarehouseChargeLine; created: boolean }> {
    if (!isUuid(shipmentId)) throw APIError.invalidArgument("Not a shipment id");
    const checked = warehouseChargeValues(input);
    if ("refused" in checked) throw APIError.invalidArgument(checked.refused);
    await assertShipmentExists(shipmentId);
    const follow = statusesFollow(companyId, shipmentId);
    const { row, created } = await sellingCostRepository.createWarehouseLine(
      companyId,
      { shipmentId, ...checked.values, category: toChargeCode(checked.values.category || "storage"), customer: "", invoice: true },
      follow.after,
    );
    if (created) await follow.deliver();
    return { line: toLine(row), created };
  }
}

export const warehouseChargesService = new WarehouseChargesService();

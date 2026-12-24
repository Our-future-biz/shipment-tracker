import { APIError } from "encore.dev/api";
import { isUuid } from "../../../lib/uuid";
import { toChargeCode } from "../../../lib/chargeCodes";
import { assertShipmentExists } from "../../../lib/shipmentRefs";
import { invoiceRepository } from "../repositories/invoice.repository";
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
  /** On an issued, not credited invoice: the line can't be changed (fault 95) */
  invoiced: boolean;
  addedAt: string;
}

/**
 * A selling line of the job that no warehouse charge made (Test Council S4-05): the quote's "CFS
 * deconsolidation", storage typed by hand. Warehouse shows it beside a proposal of the same
 * charge code, so nobody bills the same work twice.
 */
export interface JobSellingLine {
  sellingId: string;
  /** Charge code, or text typed before the catalogue. */
  category: string;
  description: string;
  /** qty × unit price */
  amount: number;
  currency: string;
}

const toLine = (r: { id: string; sourceWarehouseRef: string | null; description: string; qty: string | null; amount: string | null; currency: string; invoice: boolean; createdAt: Date }, invoiced: boolean): WarehouseChargeLine => {
  const qty = r.qty === null ? 1 : Number(r.qty);
  const unitPrice = Number(r.amount ?? 0);
  return { ref: r.sourceWarehouseRef ?? "", sellingId: r.id, description: r.description, qty, unitPrice, amount: Math.round(qty * unitPrice * 100) / 100, currency: r.currency, invoice: r.invoice, invoiced, addedAt: r.createdAt.toISOString() };
};

class WarehouseChargesService {
  /** The warehouse charges already on the job's Selling. */
  async list(companyId: string, shipmentId: string): Promise<WarehouseChargeLine[]> {
    if (!isUuid(shipmentId)) throw APIError.invalidArgument("Not a shipment id");
    const rows = await sellingCostRepository.listWarehouseLines(shipmentId, companyId);
    const invoiced = rows.length ? await invoiceRepository.invoicedSellingRowIds(shipmentId, companyId) : new Set<string>();
    return rows.map((r) => toLine(r, invoiced.has(r.id)));
  }

  /**
   * The job's selling lines as Warehouse's "charges to bill" reads them, in one read: the
   * lines accepted from a warehouse charge, and the others (a credit note's row left out - it is no
   * charge of its own).
   */
  async jobLines(companyId: string, shipmentId: string): Promise<{ lines: WarehouseChargeLine[]; others: JobSellingLine[] }> {
    if (!isUuid(shipmentId)) throw APIError.invalidArgument("Not a shipment id");
    const rows = await sellingCostRepository.listByShipmentId(shipmentId, companyId);
    const others = rows
      .filter((r) => !r.sourceWarehouseRef && !r.sourceCreditNoteId)
      .map((r) => {
        const qty = r.qty === null ? 1 : Number(r.qty);
        return { sellingId: r.id, category: r.category ?? "", description: r.description, amount: Math.round(qty * Number(r.amount ?? 0) * 100) / 100, currency: r.currency };
      });
    const own = rows.filter((r) => !!r.sourceWarehouseRef);
    const invoiced = own.length ? await invoiceRepository.invoicedSellingRowIds(shipmentId, companyId) : new Set<string>();
    return { lines: own.map((r) => toLine(r, invoiced.has(r.id))), others };
  }

  /**
   * Accepts a warehouse charge onto the job's Selling: an ordinary selling line, ticked for the
   * invoice, that keeps its reference. A charge already there is answered as it is (`created`
   * false) - never a second line, but for the days storage grew by since it was invoiced (`beyondQty`,
   * what the invoiced lines bill). The shipment's statuses follow as after a hand-written line.
   */
  async accept(companyId: string, shipmentId: string, input: WarehouseChargeInput, beyondQty?: number): Promise<{ line: WarehouseChargeLine; created: boolean }> {
    if (!isUuid(shipmentId)) throw APIError.invalidArgument("Not a shipment id");
    const checked = warehouseChargeValues(input);
    if ("refused" in checked) throw APIError.invalidArgument(checked.refused);
    await assertShipmentExists(shipmentId);
    const follow = statusesFollow(companyId, shipmentId);
    const { row, created } = await sellingCostRepository.createWarehouseLine(
      companyId,
      { shipmentId, ...checked.values, category: toChargeCode(checked.values.category || "storage"), customer: "", invoice: true },
      follow.after,
      beyondQty,
    );
    if (created) await follow.deliver();
    const invoiced = !created && (await invoiceRepository.invoicedSellingRowIds(shipmentId, companyId)).has(row.id);
    return { line: toLine(row, invoiced), created };
  }
}

export const warehouseChargesService = new WarehouseChargesService();

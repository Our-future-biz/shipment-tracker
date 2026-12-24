import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

// A warehouse charge accepted onto a job's Selling (Owl Council 2, F5), against the invoicing
// database: one live line per charge, however often it is accepted; deleting the line lets the charge
// be accepted again. Runs only under `encore test` (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

vi.mock("../../../../lib/shipmentRefs", () => ({ assertShipmentExists: async () => undefined }));
vi.mock("../../services/sellingStatusFollow", () => ({ statusesFollow: () => ({ after: async () => undefined, afterSet: async () => undefined, deliver: async () => undefined }) }));

import { invoiceRepository } from "../../repositories/invoice.repository";
import { sellingCostRepository } from "../../repositories/sellingCost.repository";
import { warehouseChargesService } from "../../services/warehouseCharges.service";

const charge = (movementId: string, key = "storage", unitPrice = 120) => ({ ref: `warehouse:${movementId}:${key}`, category: "cfs_storage", description: `Warehouse ${key}`, qty: 5, unitPrice, currency: "CZK" });

describe("a warehouse charge on the job's Selling", () => {
  it("is added once: a second accept answers the line that is there", async () => {
    const [companyId, shipmentId, movementId] = [randomUUID(), randomUUID(), randomUUID()];
    const first = await warehouseChargesService.accept(companyId, shipmentId, charge(movementId));
    expect(first).toMatchObject({ created: true, line: { ref: `warehouse:${movementId}:storage`, qty: 5, unitPrice: 120, amount: 600, currency: "CZK", invoice: true } });
    // Accepted again, at another price: nothing is added and nothing changes.
    const again = await warehouseChargesService.accept(companyId, shipmentId, charge(movementId, "storage", 999));
    expect(again).toMatchObject({ created: false, line: { sellingId: first.line.sellingId, amount: 600 } });
    // Two clicks at once add one line.
    const other = charge(movementId, "reweigh", 50);
    const both = await Promise.all([warehouseChargesService.accept(companyId, shipmentId, other), warehouseChargesService.accept(companyId, shipmentId, other)]);
    expect(both.filter((r) => r.created)).toHaveLength(1);
    expect((await warehouseChargesService.list(companyId, shipmentId)).map((l) => l.ref).sort()).toEqual([`warehouse:${movementId}:reweigh`, `warehouse:${movementId}:storage`]);
    const rows = await sellingCostRepository.listByShipmentId(shipmentId, companyId);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.sourceWarehouseRef?.endsWith(":storage"))).toMatchObject({ category: "cfs_storage", qty: "5.00", amount: "120.00", invoice: true, sourceTruckingRef: null });
  });

  it("is the company's and the shipment's own; a line deleted lets the charge be accepted again", async () => {
    const [companyId, shipmentId, movementId] = [randomUUID(), randomUUID(), randomUUID()];
    const { line } = await warehouseChargesService.accept(companyId, shipmentId, charge(movementId));
    expect(await warehouseChargesService.list(randomUUID(), shipmentId)).toEqual([]);
    expect(await warehouseChargesService.list(companyId, randomUUID())).toEqual([]);
    // A hand-written line has no warehouse reference and is not listed.
    await sellingCostRepository.createLine(companyId, { shipmentId, description: "by hand", qty: "1.00", amount: "10.00", currency: "CZK" });
    expect(await warehouseChargesService.list(companyId, shipmentId)).toHaveLength(1);
    await sellingCostRepository.writeUnlessInvoiced(line.sellingId, companyId, shipmentId, { delete: true }, {});
    expect(await warehouseChargesService.list(companyId, shipmentId)).toEqual([]);
    expect(await warehouseChargesService.accept(companyId, shipmentId, charge(movementId))).toMatchObject({ created: true });
  });

  // Test Council S4-05: Warehouse shows the job's other lines of a proposal's charge code beside it.
  it("is read with the job's other selling lines: the hand-written and the quote's, each with qty × price", async () => {
    const [companyId, shipmentId, movementId] = [randomUUID(), randomUUID(), randomUUID()];
    await warehouseChargesService.accept(companyId, shipmentId, charge(movementId));
    await sellingCostRepository.createLine(companyId, { shipmentId, category: "cfs_destination", description: "CFS deconsolidation", qty: "2.00", amount: "925.00", currency: "CZK" });
    const read = await warehouseChargesService.jobLines(companyId, shipmentId);
    expect(read.lines.map((l) => l.ref)).toEqual([`warehouse:${movementId}:storage`]);
    expect(read.others).toEqual([{ sellingId: expect.any(String), category: "cfs_destination", description: "CFS deconsolidation", amount: 1850, currency: "CZK" }]);
    expect(await warehouseChargesService.jobLines(randomUUID(), shipmentId)).toEqual({ lines: [], others: [] });
    await expect(warehouseChargesService.jobLines(companyId, "nope")).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("takes the days storage grew by since its invoice on a second line, only beside invoiced lines that bill what was read (fault 95)", async () => {
    const [companyId, shipmentId, movementId] = [randomUUID(), randomUUID(), randomUUID()];
    const { line } = await warehouseChargesService.accept(companyId, shipmentId, charge(movementId));
    const more = { ...charge(movementId), qty: 2 };
    // Not on an invoice yet: the line there is the answer.
    await expect(warehouseChargesService.accept(companyId, shipmentId, more, 5)).resolves.toMatchObject({ created: false });
    const invoiced = vi.spyOn(invoiceRepository, "invoicedSellingRowIds").mockResolvedValue(new Set([line.sellingId]));
    try {
      await expect(warehouseChargesService.accept(companyId, shipmentId, more, 4)).resolves.toMatchObject({ created: false });
      const both = await Promise.all([warehouseChargesService.accept(companyId, shipmentId, more, 5), warehouseChargesService.accept(companyId, shipmentId, more, 5)]);
      expect(both.filter((r) => r.created)).toHaveLength(1);
      const { lines } = await warehouseChargesService.jobLines(companyId, shipmentId);
      expect(lines.map((l) => [l.qty, l.invoiced])).toEqual([[5, true], [2, false]]);
    } finally {
      invoiced.mockRestore();
    }
  });

  it("refuses what is no warehouse charge", async () => {
    await expect(warehouseChargesService.accept(randomUUID(), randomUUID(), { ...charge(randomUUID()), ref: "trucking:consignment:x" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(warehouseChargesService.accept(randomUUID(), "nope", charge(randomUUID()))).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

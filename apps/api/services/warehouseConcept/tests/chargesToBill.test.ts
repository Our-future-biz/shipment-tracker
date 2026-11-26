import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { acceptedPrice, CHARGE_ACCEPTED_EVENT, chargeRef, chargesToBill, withAccepted, type ChargeSource } from "../services/chargesToBill";

// Owl Council 2, F5: no chargeable warehouse work reached an invoice line. The warehouse proposes a
// job's charges; Operations accept them onto the job's Selling.

const lines = vi.hoisted(() => ({ list: [] as { ref: string; sellingId: string; description: string; qty: number; unitPrice: number; amount: number; currency: string; invoice: boolean; addedAt: string }[], accept: vi.fn() }));
vi.mock("~encore/clients", async () => ({
  shipments: { shipmentUpdate: vi.fn(async () => ({})), shipmentGet: vi.fn((await import("./shipmentFakes")).getShipment) },
  invoicing: {
    ...(await import("./shipmentFakes")).invoicingFake,
    _internalWarehouseChargeList: vi.fn(async () => ({ lines: lines.list })),
    _internalWarehouseChargeAccept: lines.accept,
  },
  auth: (await import("./authFake")).authFake([]),
}));

import { chargesToBillService } from "../services/chargesToBill.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { gateMovementService } from "../services/gateMovement.service";
import { addDays, pragueDate } from "../services/storage";

const ID = "27e6061e-7274-4e4b-9807-f0d254018d38";
const event = (kind: string) => ({ kind, label: kind, at: "2026-11-20T09:00:00.000Z", by: "Eva" });
const source = (over: Partial<ChargeSource> = {}): ChargeSource => ({
  id: ID,
  ref: "WCZ2026000045",
  storage: { started: true, stopped: false, startDate: "2026-11-10", stopDate: "", freeDays: 7, chargeableDays: 0, wm: 4, dailyCzk: 120, estimatedCzk: 0 },
  events: [],
  ...over,
});
const chargeable = (over = {}) => ({ ...source().storage, chargeableDays: 5, wm: 10, dailyCzk: 220, estimatedCzk: 1100, ...over });

describe("what a gate record proposes to bill", () => {
  it("is nothing for cargo within its free time that nothing was done to", () => {
    expect(chargesToBill(source())).toEqual([]);
  });

  it("is the storage, priced by the storage clock", () => {
    const [storage] = chargesToBill(source({ storage: chargeable() }));
    expect(storage).toEqual({
      key: "storage",
      ref: `warehouse:${ID}:storage`,
      label: "Storage",
      category: "cfs_storage",
      description: "Warehouse storage WCZ2026000045: 5 days after 7 free",
      qty: 5,
      unit: "day",
      unitPriceCzk: 220,
      amountCzk: 1100,
      basis: "In the warehouse from 2026-11-10 (still in the warehouse); 10 W/M × CZK 22 a day, at least CZK 120 a day",
      running: true,
    });
    // Once the cargo has left the days are final.
    expect(chargesToBill(source({ storage: chargeable({ stopped: true, stopDate: "2026-11-21", chargeableDays: 1 }) }))[0]).toMatchObject({ qty: 1, description: expect.stringMatching(/: 1 day after/), running: false, basis: expect.stringMatching(/\(2026-11-21\)/) });
  });

  it("is the work that was done, for the one accepting to price", () => {
    const got = chargesToBill(source({ events: [event("tallyReceived"), event("reweighed"), event("reweighed"), event("labelPrinted"), event("surveySaved"), event("surveySaved"), event("leftInContainer")] }));
    expect(got.map((c) => [c.key, c.qty, c.unit, c.unitPriceCzk, c.category])).toEqual([
      ["stripping", 1, "position", null, "cfs_destination"],
      ["stuffing", 1, "position", null, "cfs_origin"],
      ["reweigh", 2, "weighing", null, "handling"],
      ["labels", 1, "print", null, "handling"],
      ["survey", 1, "survey", null, "handling"],
    ]);
    expect(got.find((c) => c.key === "reweigh")).toMatchObject({ description: "Re-weighing WCZ2026000045", basis: "Re-weighed 2 times", amountCzk: null });
  });

  it("leaves out work that was taken back", () => {
    expect(chargesToBill(source({ events: [event("tallyReceived"), event("tallyVoided"), event("leftInContainer"), event("leftInContainerVoided")] }))).toEqual([]);
  });

  it("is accepted at its tariff, or at the price given when the app has none", () => {
    const [storage] = chargesToBill(source({ storage: chargeable() }));
    const [reweigh] = chargesToBill(source({ events: [event("reweighed")] }));
    expect(acceptedPrice(storage!, undefined)).toEqual({ unitPriceCzk: 220 });
    expect(acceptedPrice(storage!, 200)).toEqual({ unitPriceCzk: 200 });
    expect(acceptedPrice(reweigh!, undefined)).toEqual({ refused: expect.stringMatching(/give the price per weighing/) });
    expect(acceptedPrice(reweigh!, 150.456)).toEqual({ unitPriceCzk: 150.46 });
    expect(acceptedPrice(reweigh!, -1)).toEqual({ refused: expect.stringMatching(/0 or more/) });
  });

  it("says when an accepted line no longer agrees with the tariff", () => {
    const [storage] = chargesToBill(source({ storage: chargeable() }));
    const line = (amount: number, currency = "CZK") => ({ sellingId: "s1", qty: 3, unitPrice: 220, amount, currency, addedAt: "2026-11-20T09:00:00.000Z" });
    expect(withAccepted(storage!, undefined)).toMatchObject({ accepted: null, differsByCzk: null });
    expect(withAccepted(storage!, line(1100))).toMatchObject({ accepted: { amount: 1100 }, differsByCzk: null });
    // Accepted at three days, five by now.
    expect(withAccepted(storage!, line(660))).toMatchObject({ differsByCzk: 440 });
    expect(withAccepted(storage!, line(660, "EUR"))).toMatchObject({ differsByCzk: null });
    expect(chargeRef(ID.toUpperCase(), "storage")).toBe(`warehouse:${ID}:storage`);
  });
});

describe("charges to bill of a job (database)", () => {
  const user = randomUUID();
  beforeEach(() => {
    lines.list = [];
    lines.accept.mockReset();
    lines.accept.mockImplementation(async (req: { ref: string; description: string; qty: number; unitPrice: number; currency: string }) => {
      const line = { ref: req.ref, sellingId: randomUUID(), description: req.description, qty: req.qty, unitPrice: req.unitPrice, amount: req.qty * req.unitPrice, currency: req.currency, invoice: true, addedAt: new Date().toISOString() };
      lines.list.push(line);
      return { line, created: true };
    });
  });

  // An outbound position of a shipment, received 12 days ago: 5 days over its 7 free.
  async function stored() {
    const c = randomUUID();
    const shipmentId = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, user, [shipmentId]);
    const id = r!.movementId!;
    await gateMovementRepository.update(id, c, { loadInDate: addDays(pragueDate(new Date()), -11), measureCbm: 10, weightKg: 1000, status: "In Warehouse" });
    return { c, shipmentId, id };
  }

  it("lists the storage, and an accepted charge becomes one selling line, logged on the gate record", async () => {
    const { c, shipmentId, id } = await stored();
    const before = await chargesToBillService.forShipment(c, shipmentId);
    expect(before.invoicingRead).toBe(true);
    expect(before.positions).toHaveLength(1);
    expect(before.positions[0]!.charges).toMatchObject([{ key: "storage", qty: 5, unitPriceCzk: 220, amountCzk: 1100, accepted: null, running: true }]);

    const after = await chargesToBillService.accept(c, user, shipmentId, id, "storage");
    expect(lines.accept).toHaveBeenCalledWith({ shipmentId, ref: `warehouse:${id}:storage`, category: "cfs_storage", description: expect.stringMatching(/^Warehouse storage .*: 5 days after 7 free$/), qty: 5, unitPrice: 220, currency: "CZK" });
    expect(after).toMatchObject({ created: true, positions: [{ movementId: id, charges: [{ key: "storage", accepted: { amount: 1100, currency: "CZK" }, differsByCzk: null }] }] });
    expect((await gateMovementService.get(id, c)).events.at(-1)).toMatchObject({ kind: CHARGE_ACCEPTED_EVENT, label: "Charge to bill accepted: Storage — CZK 1,100 on the job's Selling" });
  });

  it("refuses a charge of another shipment, one that is not there, and work without a price", async () => {
    const { c, shipmentId, id } = await stored();
    await expect(chargesToBillService.accept(c, user, randomUUID(), id, "storage")).rejects.toMatchObject({ code: "not_found" });
    await expect(chargesToBillService.accept(c, user, shipmentId, id, "demurrage")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(chargesToBillService.accept(c, user, shipmentId, id, "survey")).rejects.toMatchObject({ code: "failed_precondition" });
    await gateMovementRepository.appendEvents(id, c, [{ kind: "surveySaved", label: "Survey saved", at: new Date().toISOString(), by: "Eva" }]);
    await expect(chargesToBillService.accept(c, user, shipmentId, id, "survey")).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/give the price per survey/) });
    await chargesToBillService.accept(c, user, shipmentId, id, "survey", 350);
    expect(lines.accept).toHaveBeenLastCalledWith(expect.objectContaining({ ref: `warehouse:${id}:survey`, qty: 1, unitPrice: 350 }));
    expect(lines.accept).toHaveBeenCalledTimes(1);
  });

  it("offers nothing to add when Invoicing cannot be asked", async () => {
    const { c, shipmentId } = await stored();
    const { invoicing } = await import("~encore/clients");
    vi.mocked(invoicing._internalWarehouseChargeList).mockRejectedValueOnce(new Error("down"));
    expect(await chargesToBillService.forShipment(c, shipmentId)).toMatchObject({ invoicingRead: false, positions: [{ charges: [{ key: "storage", accepted: null }] }] });
  });
});

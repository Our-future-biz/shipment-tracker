import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { copiedDangerous, importedDangerous, refreshedDangerous } from "../services/copiedCargo";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementService } from "../services/gateMovement.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { warehouseRecordsService as records } from "../services/warehouseRecords.service";
import { containerService } from "../services/container.service";
import { shipmentData } from "./shipmentFakes";

// Owl Council 2, T8: dangerous cargo did not travel to the warehouse - the import copied no
// dangerous mark and no UN number, and the gate had a hand-typed field of its own.

vi.mock("~encore/clients", async () => {
  const { getShipment } = await import("./shipmentFakes");
  return {
    shipments: { shipmentUpdate: vi.fn(async () => ({})), shipmentGet: vi.fn(getShipment) },
    invoicing: (await import("./shipmentFakes")).invoicingFake,
    auth: (await import("./authFake")).authFake([]),
  };
});

const user = randomUUID();
const line = (adrUn = "", adrClass = "") => ({ adrUn, adrClass });

describe("the shipment's dangerous mark", () => {
  it("is its own tick, or a cargo line that names a UN number or a class", () => {
    expect(copiedDangerous({ dangerous: "Yes" })).toEqual({ dangerous: true, said: true, unNumber: "" });
    expect(copiedDangerous({ dangerous: "", cargoDimensions: [line("1263", "3"), line(), line("1263", "3"), line("1993")] })).toEqual({ dangerous: true, said: true, unNumber: "UN 1263 · class 3; UN 1993" });
    expect(copiedDangerous({ dangerous: "No", cargoDimensions: [line("", "9")] })).toMatchObject({ dangerous: true, unNumber: "class 9" });
    expect(copiedDangerous({ dangerous: "No" })).toEqual({ dangerous: false, said: true, unNumber: "" });
    expect(copiedDangerous({})).toEqual({ dangerous: false, said: false, unNumber: "" });
  });

  it("starts a new gate record: dangerous, not dangerous when the shipment says so, else not known", () => {
    expect(importedDangerous(copiedDangerous({ dangerous: "yes", cargoDimensions: [line("1263")] }))).toEqual({ dangerousGoods: true, unNumber: "UN 1263" });
    expect(importedDangerous(copiedDangerous({ dangerous: "No" }))).toEqual({ dangerousGoods: false, unNumber: "" });
    expect(importedDangerous(copiedDangerous({}))).toEqual({ dangerousGoods: null, unNumber: "" });
  });

  it("only ever turns the gate's mark on at a refresh, and never takes off one set by hand", () => {
    const dg = copiedDangerous({ dangerous: "Yes", cargoDimensions: [line("1263", "3")] });
    expect(refreshedDangerous({ dangerousGoods: null, unNumber: "" }, dg)).toEqual({ dangerousGoods: true, unNumber: "UN 1263 · class 3" });
    expect(refreshedDangerous({ dangerousGoods: false, unNumber: "" }, dg)).toEqual({ dangerousGoods: true, unNumber: "UN 1263 · class 3" });
    // Already as the shipment says: nothing to change.
    expect(refreshedDangerous({ dangerousGoods: true, unNumber: "UN 1263 · class 3" }, dg)).toBeNull();
    // The shipment is ticked and names no number: the one typed at the gate stays.
    expect(refreshedDangerous({ dangerousGoods: true, unNumber: "UN 3082" }, copiedDangerous({ dangerous: "Yes" }))).toBeNull();
    expect(refreshedDangerous({ dangerousGoods: false, unNumber: "" }, copiedDangerous({ dangerous: "Yes" }))).toEqual({ dangerousGoods: true, unNumber: "" });
    // A shipment that says nothing, or "No", leaves the warehouse's own mark alone.
    expect(refreshedDangerous({ dangerousGoods: true, unNumber: "UN 3082" }, copiedDangerous({ dangerous: "No" }))).toBeNull();
    expect(refreshedDangerous({ dangerousGoods: true, unNumber: "UN 3082" }, copiedDangerous({}))).toBeNull();
  });
});

describe("dangerous goods travel to the warehouse (database)", () => {
  it("comes with the import, follows a refresh, and shows on the container's houses", async () => {
    const c = randomUUID();
    const [dgShipment, plainShipment] = [randomUUID(), randomUUID()];
    shipmentData.set(dgShipment, { dangerous: "Yes", cargoDimensions: [{ pieces: "2", adrUn: "1263", adrClass: "3" }] } as never);
    shipmentData.set(plainShipment, { dangerous: "No" } as never);
    const [dg, plain] = await warehouseImportService.importShipments(c, user, [dgShipment, plainShipment]);
    expect(await gateMovementService.get(dg!.movementId!, c)).toMatchObject({ dangerousGoods: true, unNumber: "UN 1263 · class 3" });
    expect(await gateMovementService.get(plain!.movementId!, c)).toMatchObject({ dangerousGoods: false, unNumber: "" });

    // The second shipment turns dangerous after the import: Refresh from shipment brings the mark, and says so.
    shipmentData.set(plainShipment, { dangerous: "No", cargoDimensions: [{ pieces: "1", adrUn: "1993", adrClass: "3" }] } as never);
    await warehouseImportService.refreshFromShipment(plain!.movementId!, c, user);
    const refreshed = await gateMovementService.get(plain!.movementId!, c);
    expect(refreshed).toMatchObject({ dangerousGoods: true, unNumber: "UN 1993 · class 3" });
    expect(JSON.stringify(refreshed.events.at(-1))).toMatch(/dangerous goods/);

    // A mark the warehouse set by hand stays when the shipment says nothing of it.
    shipmentData.set(dgShipment, {} as never);
    await gateMovementRepository.update(dg!.movementId!, c, { unNumber: "UN 3082" });
    await warehouseImportService.refreshFromShipment(dg!.movementId!, c, user);
    expect(await gateMovementService.get(dg!.movementId!, c)).toMatchObject({ dangerousGoods: true, unNumber: "UN 3082" });

    // On the tally of the box they came in, each house carries the mark.
    const box = await records.createContainer(c, { number: "MSKU 611 902-7", equipment: "40' HC", direction: "Unloading" }, user);
    const withHouses = await containerService.addPositions(box.id, c, user, [dg!.movementId!, plain!.movementId!]);
    expect(withHouses.positions.map((h) => [h.dangerous, h.unNumber]).sort()).toEqual([
      [true, "UN 1993 · class 3"],
      [true, "UN 3082"],
    ]);
    expect(withHouses.totals).toMatchObject({ capacityCbm: 64.9, insideCbm: 76.4, planningPct: 85 });
  });

  // Test Council S5-04: the DGD arrives after the cargo, and nobody presses "Refresh from shipment".
  it("follows the shipment's mark by itself (the customs follow), and takes a mark off a linked record only on a manager's reason", async () => {
    const c = randomUUID();
    const shipment = randomUUID();
    shipmentData.set(shipment, { dangerous: "No" } as never);
    const [r] = await warehouseImportService.importShipments(c, user, [shipment]);
    const id = r!.movementId!;
    expect(await gateMovementService.get(id, c)).toMatchObject({ dangerousGoods: false });
    // Declared in Shipments on Wednesday: the follow turns the mark on and brings the UN number, logged.
    shipmentData.set(shipment, { dangerous: "Yes", cargoDimensions: [{ pieces: "1", adrUn: "1263", adrClass: "3" }] } as never);
    expect(await gateMovementService.followShipments(c, { id, force: true })).toBe(1);
    const followed = await gateMovementService.get(id, c);
    expect(followed).toMatchObject({ dangerousGoods: true, unNumber: "UN 1263 · class 3" });
    expect(followed.events.find((e) => e.kind === "dangerousFromShipment")).toMatchObject({ label: "Dangerous goods from shipment: UN 1263 · class 3", by: "Shipments", detail: "was not marked" });
    // Read again: nothing changes twice.
    expect((await gateMovementService.get(id, c)).events.filter((e) => e.kind === "dangerousFromShipment")).toHaveLength(1);
    // Anyone could switch the mark off, with no trace: now a manager's, with a reason, in the History.
    await expect(gateMovementService.update(id, c, user, { dangerousGoods: false })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(gateMovementService.update(id, c, user, { dangerousGoods: false }, "manager")).rejects.toThrow(/Say why the dangerous-goods mark is taken off/);
    const off = await gateMovementService.update(id, c, user, { dangerousGoods: false, dangerousReason: "DGD withdrawn by the shipper" }, "manager");
    expect(off).toMatchObject({ dangerousGoods: false, unNumber: "" });
    expect(off.events.at(-1)).toMatchObject({ kind: "dangerousGoods", label: "Dangerous goods mark taken off", detail: "was UN 1263 · class 3 · reason: DGD withdrawn by the shipper" });
    // The shipment still says dangerous: the next follow puts the mark back.
    await gateMovementService.followShipments(c, { id, force: true });
    expect(await gateMovementService.get(id, c)).toMatchObject({ dangerousGoods: true, unNumber: "UN 1263 · class 3" });
  });

  it("logs a mark the floor sets from the labels, and owes the shipment's people the word (Test Council S5-04)", async () => {
    const c = randomUUID();
    const shipment = randomUUID();
    shipmentData.set(shipment, {} as never);
    const [r] = await warehouseImportService.importShipments(c, user, [shipment]);
    const marked = await gateMovementService.update(r!.movementId!, c, user, { dangerousGoods: true, unNumber: "UN 3480 · class 9" });
    expect(marked.events.at(-1)).toMatchObject({ kind: "dangerousGoods", label: "Dangerous goods marked at the gate: UN 3480 · class 9" });
    // The notice to the shipment's chat goes through the gate's outbox (here nobody answers it, so it waits).
    expect(marked.shipmentUpdate).not.toBeNull();
  });
});

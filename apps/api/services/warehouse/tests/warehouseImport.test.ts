import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { gateFieldsFromShipment, MAX_IMPORT, warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementService } from "../services/gateMovement.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { warehouseTaskRepository } from "../repositories/warehouseTask.repository";
import { failingShipments, notFound, shipmentData } from "./shipmentFakes";

vi.mock("~encore/clients", async () => {
  const { getShipment } = await import("./shipmentFakes");
  return {
    shipments: { shipmentUpdate: vi.fn(async () => ({})), shipmentGet: vi.fn(getShipment), _internalCustomsClearedBy: vi.fn(async () => ({ name: "Eva Nova" })) },
    invoicing: (await import("./shipmentFakes")).invoicingFake,
    auth: (await import("./authFake")).authFake([]),
  };
});

const user = randomUUID();
afterEach(() => vi.restoreAllMocks());

describe("shipment to gate mapping", () => {
  const map = (s: Parameters<typeof gateFieldsFromShipment>[0]) => gateFieldsFromShipment(s);

  it("takes the direction from the trade direction", () => {
    expect(map({ tradeDirection: "Export" })).toMatchObject({ handling: "Export", visit: "příjem" });
    expect(map({ tradeDirection: "Import" })).toMatchObject({ handling: "Import", visit: "výdej" });
    expect(map({})).toMatchObject({ handling: "Import", visit: "výdej" });
  });

  it("maps the operation type from load type, freight mode and container", () => {
    expect(map({ loadType: "Full Load", freightMode: "Sea Freight", tradeDirection: "Import" }).operationType).toBe("FCL stripping");
    expect(map({ loadType: "Full Load", freightMode: "Rail Freight", tradeDirection: "Export" }).operationType).toBe("FCL stuffing");
    expect(map({ loadType: "Full Load", freightMode: "Road Freight", containerNumber: "MSKU1234567" }).operationType).toBe("FCL stripping");
    expect(map({ loadType: "Full Load", freightMode: "Road Freight" }).operationType).toBe("Cargo storage");
    expect(map({ loadType: "Full Load", freightMode: "Air Freight" }).operationType).toBe("Cargo storage");
    expect(map({ loadType: "Consolidation", freightMode: "Sea Freight" }).operationType).toBe("LCL consolidation");
    expect(map({ loadType: "Project Shipment", freightMode: "Sea Freight" }).operationType).toBe("Cargo storage");
    expect(map({ loadType: "" }).operationType).toBe("LCL consolidation");
  });

  it("keeps a customs procedure the gate knows, else SCP; a valid customs status, else the first", () => {
    expect(map({ customsProcedure: "T1" }).customsMode).toBe("T1");
    expect(map({ customsProcedure: "c-goods" }).customsMode).toBe("C-Goods");
    expect(map({ customsProcedure: "JSD" }).customsMode).toBe("JSD");
    expect(map({ customsProcedure: "Something else" }).customsMode).toBe("SCP");
    expect(map({ customsStatus: "Under Customs Clearance" }).customsStatus).toBe("Under Customs Clearance");
    expect(map({ customsStatus: "nonsense" }).customsStatus).toBe("Waiting For Commercial Paperwork");
  });
});

describe("import in one request", () => {
  it("reports created, already in the warehouse and failed per shipment, using no reference on failure", async () => {
    const c = randomUUID();
    const [ok, gone, already] = [randomUUID(), randomUUID(), randomUUID()];
    failingShipments.set(gone, notFound());
    shipmentData.set(ok, { jobNumber: "SEA-1", tradeDirection: "Export", loadType: "Full Load", freightMode: "Sea Freight", customsProcedure: "T1", customer: "Alpine" });
    await warehouseImportService.importShipments(c, user, [already]);

    const results = await warehouseImportService.importShipments(c, user, [ok, gone, already, ok]);
    expect(results.map((r) => [r.shipmentId, r.outcome])).toEqual([
      [ok, "created"],
      [gone, "failed"],
      [already, "already"],
    ]);
    expect(results[0]).toMatchObject({ jobNumber: "SEA-1", ref: expect.stringMatching(/000002$/), movementId: expect.any(String) });
    expect(results[1]).toMatchObject({ reason: "Shipment not found", taskId: null, ref: "" });
    expect(results[2]).toMatchObject({ ref: expect.stringMatching(/000001$/), movementId: expect.any(String) });

    const row = await gateMovementService.get(results[0]!.movementId!, c);
    expect(row).toMatchObject({ handling: "Export", visit: "příjem", operationType: "FCL stuffing", customsMode: "T1", customer: "Alpine", jobNumber: "SEA-1" });
    expect(row.releaseGates.map((g) => g.g)).toContain("VGM submitted");
    // The failed shipment used no number: the next one continues at 000003.
    expect((await warehouseImportService.importShipments(c, user, [randomUUID()]))[0]!.ref).toMatch(/000003$/);
  });

  it("makes one position when the same shipment is imported twice at once", async () => {
    const c = randomUUID();
    const s = randomUUID();
    const res = await Promise.all([1, 2, 3].map(() => warehouseImportService.importShipments(c, user, [s])));
    expect(res.map((r) => r[0]!.outcome).sort()).toEqual(["already", "already", "created"]);
    expect(new Set(res.map((r) => r[0]!.taskId)).size).toBe(1);
    expect((await gateMovementService.list(c)).filter((m) => m.shipmentId === s)).toHaveLength(1);
  });

  it("rolls the position back when its gate record cannot be made", async () => {
    const c = randomUUID();
    const s = randomUUID();
    vi.spyOn(gateMovementRepository, "create").mockRejectedValueOnce(new Error("insert failed"));
    expect((await warehouseImportService.importShipments(c, user, [s]))[0]).toMatchObject({ outcome: "failed", reason: "The position could not be made — try again" });
    expect(await warehouseTaskRepository.listAll(c)).toEqual([]);
    expect((await warehouseImportService.importShipments(c, user, [s]))[0]).toMatchObject({ outcome: "created", ref: expect.stringMatching(/000001$/) });
  });

  it("refuses an empty or too large import", async () => {
    await expect(warehouseImportService.importShipments(randomUUID(), user, [])).rejects.toThrow(/at least one/);
    await expect(warehouseImportService.importShipments(randomUUID(), user, Array.from({ length: MAX_IMPORT + 1 }, () => randomUUID()))).rejects.toThrow(/At most/);
  });
});

// Screen test of 6-warehouse: the gate said "no release MRN recorded" of a cleared shipment until the first follow.
describe("a cleared shipment brought in", () => {
  const MRN = "26CZ51000012345678";
  const bring = async (s: Parameters<typeof shipmentData.set>[1]) => {
    const c = randomUUID();
    const id = randomUUID();
    shipmentData.set(id, { customsStatus: "Customs Cleared/Released", mrn: MRN, ...s });
    const [r] = await warehouseImportService.importShipments(c, user, [id]);
    return { c, id: r!.movementId!, m: await gateMovementService.get(r!.movementId!, c) };
  };
  const customs = (m: { releaseGates: { g: string; s: string; note: string }[] }) => m.releaseGates.find((g) => g.g === "Customs");

  it("has its release MRN from the start, as the follow would copy it, and the follow has nothing left to do", async () => {
    const { c, id, m } = await bring({ mrn: ` ${MRN.toLowerCase()} ` });
    expect(m).toMatchObject({ departureMrn: MRN, departureMrnBy: "Eva Nova (Shipments)" });
    expect(customs(m)).toMatchObject({ s: "OK", note: expect.stringContaining(MRN) });
    expect(m.events).toEqual([expect.objectContaining({ kind: "created" }), expect.objectContaining({ kind: "customsFromShipment", label: `Release MRN from shipment: ${MRN}`, detail: "cleared by Eva Nova (Shipments)" })]);
    await gateMovementService.followShipments(c, { id, force: true });
    expect((await gateMovementService.get(id, c)).events).toHaveLength(2);
    // Export cargo: the same number is its export MRN.
    expect((await bring({ tradeDirection: "Export" })).m).toMatchObject({ visit: "příjem", departureMrn: MRN });
  });

  it("takes none of a shipment not cleared, with no valid MRN, or domestic", async () => {
    expect((await bring({ customsStatus: "Under Customs Clearance" })).m.departureMrn).toBe("");
    expect((await bring({ mrn: "26CZ5100" })).m.departureMrn).toBe("");
    expect((await bring({ tradeDirection: "Domestic" })).m.departureMrn).toBe("");
  });

  it("the copy is no transit document: a T1 whose customs falls back still waits", async () => {
    const { c, id, m } = await bring({ customsProcedure: "T1" });
    expect(m).toMatchObject({ customsMode: "T1", departureMrn: MRN });
    shipmentData.set(m.shipmentId!, { customsProcedure: "T1", mrn: MRN, customsStatus: "Under Customs Clearance" });
    await gateMovementService.followShipments(c, { id, force: true });
    expect(customs(await gateMovementService.get(id, c))).toMatchObject({ s: "Pending" });
  });
});

describe("repair of positions without a gate record", () => {
  it("is for managers and makes records only from shipments it can read", async () => {
    const c = randomUUID();
    const [a, b] = [randomUUID(), randomUUID()];
    const ta = (await warehouseTaskRepository.createForShipment(c, a)).task;
    const tb = (await warehouseTaskRepository.createForShipment(c, b)).task;
    failingShipments.set(b, new Error("shipments unavailable"));
    await expect(warehouseImportService.repairMissingRows(c, user, "user")).rejects.toThrow(/manager/);
    const res = await warehouseImportService.repairMissingRows(c, user, "manager");
    expect(res).toEqual({ created: 1, failed: [{ taskId: tb.id, ref: tb.taskId, reason: "The shipment could not be read — try again" }] });
    const rows = await gateMovementService.list(c);
    expect(rows.map((m) => m.warehouseTaskId)).toEqual([ta.id]);
    expect((await warehouseImportService.repairMissingRows(c, user, "admin")).created).toBe(0);
  });
});

describe("refresh from shipment", () => {
  it("copies the shipment again and rebuilds the gates only before a stamp", async () => {
    const c = randomUUID();
    const s = randomUUID();
    const [r] = await warehouseImportService.importShipments(c, user, [s]);
    const id = r!.movementId!;
    // (The B/L line of a linked import record follows the shipment, Owl Council 2, W4: Charges is ticked by hand.)
    await gateMovementService.setReleaseGate(id, c, user, "Charges", false);

    shipmentData.set(s, { customer: "New Customer", loadType: "Full Load", freightMode: "Sea Freight", customsProcedure: "T1", customsStatus: "Customs Cleared/Released", mrn: "26CZ51000012345678" });
    const { movement, changed, differs } = await warehouseImportService.refreshFromShipment(id, c, user);
    // (Cleared with the declaration's MRN on the shipment: the record takes it as its release MRN, Owl Council 2, C3.)
    expect(changed).toEqual(expect.arrayContaining(["customer", "load type", "freight mode", "customs status", "release MRN"]));
    expect(movement.departureMrn).toBe("26CZ51000012345678");
    // Test Council S3-Q2 (b) - this test pinned Refresh copying the procedure: the shipment's T1 is not put on the
    // record by a Refresh (any user's); it is kept, said, and a manager's to change with a reason.
    expect(changed).not.toContain("customs mode");
    expect(differs).toEqual(["customs procedure: gate SCP, shipment T1 (a manager changes it here, with a reason)"]);
    expect(movement).toMatchObject({ customer: "New Customer", operationType: "FCL stripping", customsMode: "SCP", customsStatus: "Customs Cleared/Released" });
    expect(movement.releaseGates.find((g) => g.g === "Customs")).toMatchObject({ s: "OK" });
    // The Pick-up PIN line is kept, the FCL lines are new.
    expect(movement.releaseGates.map((g) => g.g)).toEqual(expect.arrayContaining(["Delivery order + PIN from carrier", "Interchange signed", "Pick-up PIN verified"]));
    expect(movement.events.at(-1)).toMatchObject({ kind: "refreshedFromShipment", label: expect.stringMatching(/^Refreshed from shipment: .*release gates rebuilt/) });

    // After a stamp the operation type stays.
    await gateMovementService.stamp(id, c, user, "gateIn");
    shipmentData.set(s, { customer: "Third", loadType: "Consolidation", customsStatus: "Customs Cleared/Released" });
    const again = await warehouseImportService.refreshFromShipment(id, c, user);
    expect(again.movement).toMatchObject({ customer: "Third", operationType: "FCL stripping", loadType: "Consolidation" });
    expect(again.changed).not.toContain("customs mode");
    expect(again.movement.events.at(-1)!.detail).toMatch(/customer: New Customer → Third/);

    // Once stamped, values the gate may have corrected are kept; blank ones are filled.
    await gateMovementRepository.update(id, c, { colli: 12, containerNumber: "" });
    shipmentData.set(s, { customer: "Third", loadType: "Consolidation", customsStatus: "Customs Cleared/Released", pcs: "10", containerNumber: "MSCU1234567" } as never);
    const third = await warehouseImportService.refreshFromShipment(id, c, user);
    expect(third.movement).toMatchObject({ colli: 12, containerNumber: "MSCU1234567" });
    expect(third.changed).toEqual(["container"]);
    expect(third.differs).toEqual(["colli: gate 12, shipment 10"]);
    expect(third.movement.events.at(-1)!.detail).toMatch(/kept \(differs from shipment\) — colli: gate 12, shipment 10/);
  });

  it("gives a record linked to a shipment later the shipment's B/L note, and one not linked the generic one (WHC-1259)", async () => {
    const c = randomUUID();
    const bl = (m: { releaseGates: { g: string }[] }) => m.releaseGates.find((g) => g.g === "B/L / release order");
    const own = await gateMovementService.create(c, user, { gateRef: "LINK-LATER", handling: "Import", visit: "výdej" });
    expect(bl(own)).toMatchObject({ s: "Pending", note: "original or telex awaited" });
    const { task } = await warehouseTaskRepository.createForShipment(c, randomUUID());
    await gateMovementService.update(own.id, c, user, { warehouseTaskId: task.id }, "manager");
    const linked = await gateMovementService.get(own.id, c);
    expect(linked.shipmentId).toBe(task.shipmentId);
    expect(bl(linked)).toMatchObject({ s: "Pending", note: "the shipment's own original, telex release or delivery order awaited — recorded in Shipments" });
  });

  it("is only for records linked to a shipment", async () => {
    const c = randomUUID();
    const m = await gateMovementService.create(c, user, { gateRef: "X1" });
    await expect(warehouseImportService.refreshFromShipment(m.id, c, user)).rejects.toThrow(/not linked/);
  });
});

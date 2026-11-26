import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { gateMovementService } from "../services/gateMovement.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { failingShipments, shipmentData } from "./shipmentFakes";
import { db } from "../db/db";

const { shipmentGet } = vi.hoisted(() => ({ shipmentGet: vi.fn() }));
vi.mock("~encore/clients", async () => ({
  shipments: { shipmentUpdate: vi.fn(async () => ({})), shipmentGet },
  invoicing: (await import("./shipmentFakes")).invoicingFake,
  auth: (await import("./authFake")).authFake([]),
}));

const user = randomUUID();

beforeEach(async () => {
  const { getShipment } = await import("./shipmentFakes");
  shipmentGet.mockReset();
  shipmentGet.mockImplementation(getShipment);
});

async function linked(customsStatus = "Paperwork Verified") {
  const c = randomUUID();
  const s = randomUUID();
  shipmentData.set(s, { customsStatus });
  const [r] = await warehouseImportService.importShipments(c, user, [s]);
  // As if last read long ago.
  await gateMovementRepository.markShipmentChecked([r!.movementId!], c, new Date(Date.now() - 60 * 60_000));
  shipmentGet.mockClear();
  return { c, s, id: r!.movementId! };
}

const customsOf = (m: { releaseGates: { g: string; s: string; note: string }[] }) => m.releaseGates.find((g) => g.g === "Customs");

describe("customs status follows the shipment", () => {
  it("updates the status and the Customs line when the job is opened, logged", async () => {
    const { c, s, id } = await linked();
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released" });
    let m = (await gateMovementService.followShipments(c, { id }), await gateMovementService.get(id, c));
    expect(m.customsStatus).toBe("Customs Cleared/Released");
    // Owl Council 2, C3: cleared with no MRN behind it, the line waits (stored, it follows the status).
    expect(customsOf(m)).toEqual({ g: "Customs", s: "Pending", note: expect.stringMatching(/^Cleared, but no release MRN recorded/) });
    expect(customsOf((await gateMovementRepository.findById(id, c))!)).toEqual({ g: "Customs", s: "OK", note: "released" });
    expect(m.events.at(-1)).toMatchObject({ kind: "customsFromShipment", label: "Customs status from shipment: Customs Cleared/Released", by: "Shipments" });
    expect(m.shipmentCheckedAt).not.toBeNull();
    // The declaration's MRN recorded on the shipment: the record takes it, and the line passes with it.
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", mrn: " 26cz51000012345678 " });
    m = (await gateMovementService.followShipments(c, { id, force: true }), await gateMovementService.get(id, c));
    expect(m).toMatchObject({ departureMrn: "26CZ51000012345678", armed: false });
    expect(customsOf(m)).toEqual({ g: "Customs", s: "OK", note: expect.stringMatching(/^released · MRN 26CZ51000012345678 · recorded by .*Shipments/) });
    expect(m.events.at(-1)).toMatchObject({ kind: "customsFromShipment", label: "Release MRN from shipment: 26CZ51000012345678", by: "Shipments" });
    // An MRN recorded here is kept: a later one on the shipment does not write over it.
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", mrn: "26CZ51000099999999" });
    await gateMovementService.followShipments(c, { id, force: true });
    expect((await gateMovementService.get(id, c)).departureMrn).toBe("26CZ51000012345678");
  });

  // Owl Council 2, W4: the gate could tick its own B/L line.
  it("sets the B/L line by the shipment's originals, telex release or delivery order, and takes no tick by hand", async () => {
    const { c, s, id } = await linked();
    const blOf = (m: { releaseGates: { g: string; s: string; note: string }[] }) => m.releaseGates.find((g) => g.g === "B/L / release order");
    await expect(gateMovementService.setReleaseGate(id, c, user, "B/L / release order", true)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/follows the shipment/) });
    shipmentData.set(s, { customsStatus: "Paperwork Verified", telexReleaseReceivedDate: "2026-11-24" });
    let m = (await gateMovementService.followShipments(c, { id }), await gateMovementService.get(id, c));
    expect(blOf(m)).toEqual({ g: "B/L / release order", s: "OK", note: "telex release 24.11.2026 (Shipments)" });
    expect(m.events.at(-1)).toMatchObject({ kind: "blFromShipment", label: "B/L / release order from shipment: OK", by: "Shipments" });
    // Taken back in Shipments: the line goes back to Pending.
    shipmentData.set(s, { customsStatus: "Paperwork Verified", telexReleaseReceivedDate: null });
    m = (await gateMovementService.followShipments(c, { id, force: true }), await gateMovementService.get(id, c));
    expect(blOf(m)).toMatchObject({ s: "Pending" });
    // A record of its own is ticked by hand as before.
    const own = await gateMovementService.create(c, user, { gateRef: "WCZ2026112601", visit: "výdej", handling: "Import" });
    expect(blOf(await gateMovementService.setReleaseGate(own.id, c, user, "B/L / release order", true))).toMatchObject({ s: "OK" });
  });

  it("brings the ETA Warehouse/HUB up to date with the shipment (a record from before it was kept, or a lost change), logged", async () => {
    const { c, s, id } = await linked();
    shipmentData.set(s, { customsStatus: "Paperwork Verified", etaWarehouse: "2026-11-18" });
    const m = (await gateMovementService.followShipments(c, { id }), await gateMovementService.get(id, c));
    expect(m.etaWarehouse).toBe("2026-11-18");
    expect(m.events.at(-1)).toMatchObject({ kind: "etaWarehouseFromShipment", label: "ETA warehouse from shipment: 2026-11-18", by: "Shipments" });
  });

  // User council c8: a record kept CZ00000010 after the job became CZPROJECT00000010.
  it("takes the job's new number when Shipments renumbered the job, logged", async () => {
    const { c, s, id } = await linked();
    const before = await gateMovementService.get(id, c);
    shipmentData.set(s, { customsStatus: "Paperwork Verified", jobNumber: "CZPROJECT00000010" });
    const m = (await gateMovementService.followShipments(c, { id }), await gateMovementService.get(id, c));
    expect(m.jobNumber).toBe("CZPROJECT00000010");
    expect(m.events.some((e) => e.kind === "jobNumberFromShipment" && e.label === "Job number from shipment: CZPROJECT00000010" && e.detail === `was ${before.jobNumber}`)).toBe(true);
  });

  it("does not write an older ETA Warehouse/HUB over one Shipments pushed while the shipment was read", async () => {
    const { c, s, id } = await linked();
    shipmentData.set(s, { customsStatus: "Paperwork Verified", etaWarehouse: "2026-11-18" });
    // The shipment is read with the 18th; meanwhile a person's change to the 25th reaches the record.
    shipmentGet.mockImplementationOnce(async (req: { shipmentId: string }) => {
      const { getShipment } = await import("./shipmentFakes");
      const answer = await getShipment(req);
      await gateMovementRepository.conditionalUpdate(id, c, { etaWarehouse: "2026-11-25" });
      return answer;
    });
    const m = (await gateMovementService.followShipments(c, { id }), await gateMovementService.get(id, c));
    expect(m.etaWarehouse).toBe("2026-11-25");
    expect(m.events.some((e) => e.kind === "etaWarehouseFromShipment")).toBe(false);
  });

  it("reads a shipment again only after a while, unless asked to refresh", async () => {
    const { c, id } = await linked();
    (await gateMovementService.followShipments(c, { id }), await gateMovementService.get(id, c));
    (await gateMovementService.followShipments(c, { id }), await gateMovementService.get(id, c));
    await gateMovementService.followShipments(c);
    expect(shipmentGet).toHaveBeenCalledTimes(1);
    (await gateMovementService.followShipments(c, { id, force: true }), await gateMovementService.get(id, c));
    expect(shipmentGet).toHaveBeenCalledTimes(2);
  });

  it("follows in the list too", async () => {
    const { c, s, id } = await linked();
    shipmentData.set(s, { customsStatus: "Under Customs Clearance" });
    await gateMovementService.followShipments(c);
    const rows = await gateMovementService.list(c);
    expect(rows.find((m) => m.id === id)).toMatchObject({ customsStatus: "Under Customs Clearance" });
    // Reads never fetch (or write).
    shipmentGet.mockClear();
    await gateMovementService.list(c);
    expect(shipmentGet).not.toHaveBeenCalled();
  });

  it("leaves released records as they were released, but for the job's number when the record is opened (mock council S11-6)", async () => {
    const { c, s, id } = await linked();
    await gateMovementRepository.update(id, c, { impRelease: new Date(), status: "Released" });
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", etaWarehouse: "2026-11-18", jobNumber: "CZLCL00000077" });
    const before = await gateMovementService.get(id, c);
    // The list and the cron never read it.
    await gateMovementService.followShipments(c);
    expect(shipmentGet).not.toHaveBeenCalled();
    const m = (await gateMovementService.followShipments(c, { id, force: true }), await gateMovementService.get(id, c));
    expect(m.customsStatus).toBe("Paperwork Verified");
    expect(m.etaWarehouse).toBe(before.etaWarehouse);
    expect(m.jobNumber).toBe("CZLCL00000077");
    expect(m.events.at(-1)).toMatchObject({ kind: "jobNumberFromShipment", detail: `was ${before.jobNumber}` });
  });

  // Review of the step 7 fixes: only customs clears the Customs line (Q18 (b)), not a status typed at the gate.
  it("refuses a customs status typed on a linked record: it follows the shipment", async () => {
    const { c, id } = await linked();
    await expect(gateMovementService.update(id, c, user, { customsStatus: "Customs Cleared/Released" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringMatching(/follows the shipment/),
    });
    await expect(gateMovementService.update(id, c, user, { customsStatus: "Customs Cleared/Released" }, "manager")).rejects.toMatchObject({ code: "failed_precondition" });
    const m = await gateMovementService.get(id, c);
    expect(m.customsStatus).toBe("Paperwork Verified");
    expect(customsOf(m)).toMatchObject({ s: "Pending" });
    // Sent back as it is (a whole form), it is no change; a record of its own still takes a typed one.
    expect((await gateMovementService.update(id, c, user, { customsStatus: "Paperwork Verified", note: "two pallets" })).note).toBe("two pallets");
    const own = await gateMovementService.create(c, user, { gateRef: "WCZ2026112101", visit: "výdej" });
    expect(customsOf(await gateMovementService.update(own.id, c, user, { customsStatus: "Customs Cleared/Released", departureMrn: "26CZ51000012345678" }))).toMatchObject({ s: "OK" });
  });

  // Owl Council 2, C1: any user could switch a linked job to T1 and type an MRN past the Customs line.
  it("asks a manager, with a reason, to change the customs procedure or a recorded MRN of a linked record", async () => {
    const { c, id } = await linked();
    await expect(gateMovementService.update(id, c, user, { customsMode: "T1" })).rejects.toMatchObject({ code: "permission_denied", message: expect.stringMatching(/only a manager changes its customs procedure/) });
    await expect(gateMovementService.update(id, c, user, { customsMode: "T1" }, "manager")).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/^Give a reason/) });
    // Anyone records an MRN the first time; changing it afterwards is the manager's.
    expect((await gateMovementService.update(id, c, user, { mrn: "26CZ51000011111111" })).mrn).toBe("26CZ51000011111111");
    await expect(gateMovementService.update(id, c, user, { mrn: "26CZ51000022222222" })).rejects.toMatchObject({ code: "permission_denied" });
    const changed = await gateMovementService.update(id, c, user, { customsMode: "T1", mrn: "26CZ51000022222222" }, "manager", "", "", "Onward T1 opened by the broker");
    expect(changed).toMatchObject({ customsMode: "T1", mrn: "26CZ51000022222222" });
    expect(changed.events.filter((e) => e.kind === "customsEdited").slice(-2).map((e) => [e.label, e.detail])).toEqual([
      ["Customs procedure: T1", expect.stringMatching(/^was \w+ · reason: Onward T1 opened by the broker$/)],
      ["MRN: 26CZ51000022222222", "was 26CZ51000011111111 · reason: Onward T1 opened by the broker"],
    ]);
  });

  // Security review of system-22: the refusal is judged again under the row lock, not only on the load before it.
  it("refuses a status sent as loaded over one the shipment set between the load and the lock", async () => {
    const { c, id } = await linked();
    const transaction = db.transaction.bind(db);
    const spy = vi.spyOn(db, "transaction").mockImplementationOnce(async (run) => {
      await gateMovementRepository.update(id, c, { customsStatus: "Customs Cleared/Released" });
      return transaction(run as never);
    });
    await expect(
      gateMovementService.update(id, c, user, { customsStatus: "Paperwork Verified", note: "two pallets" }).finally(() => spy.mockRestore()),
    ).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/follows the shipment/) });
    const m = await gateMovementService.get(id, c);
    expect(m.customsStatus).toBe("Customs Cleared/Released");
    expect(m.note ?? "").not.toBe("two pallets");
  });

  it("leaves the record unchanged when the shipment cannot be read", async () => {
    const { c, s, id } = await linked();
    failingShipments.set(s, new Error("shipments unavailable"));
    const m = (await gateMovementService.followShipments(c, { id }), await gateMovementService.get(id, c));
    expect(m.customsStatus).toBe("Paperwork Verified");
    expect(m.events.some((e) => e.kind === "customsFromShipment")).toBe(false);
    failingShipments.delete(s);
  });

  it("does not let a slow Shipments hold up the list", async () => {
    const { c, id } = await linked();
    shipmentGet.mockImplementation(() => new Promise(() => {}));
    const started = Date.now();
    await gateMovementService.followShipments(c);
    const rows = await gateMovementService.list(c);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(rows.find((m) => m.id === id)!.customsStatus).toBe("Paperwork Verified");
  });
});

import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { armedSql, gateMovementService } from "../services/gateMovement.service";
import { eq, sql } from "drizzle-orm";
import { gateMovementTable } from "../schemas/gateMovement.schema";
import { pragueDate } from "../services/storage";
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
    // Test Council S3-03: the copy follows a corrected MRN on the shipment (a declaration made again) ...
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", mrn: "26CZ51000099999999" });
    m = (await gateMovementService.followShipments(c, { id, force: true }), await gateMovementService.get(id, c));
    expect(m.departureMrn).toBe("26CZ51000099999999");
    expect(m.events.at(-1)).toMatchObject({ kind: "customsFromShipment", label: "Release MRN from shipment: 26CZ51000099999999", detail: expect.stringMatching(/^was 26CZ51000012345678 · cleared by /) });
    // ... but an MRN recorded at the gate is kept: a later one on the shipment does not write over it.
    await gateMovementService.update(id, c, user, { departureMrn: "26CZ51000077777777" }, "manager", "", "", "The broker's onward document");
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", mrn: "26CZ51000088888888" });
    await gateMovementService.followShipments(c, { id, force: true });
    expect((await gateMovementService.get(id, c)).departureMrn).toBe("26CZ51000077777777");
  });

  // Test Council S3-03: a release MRN copied from a cleared shipment stayed when the shipment fell back from
  // cleared, and on T1 cargo the release then read it as an onward transit document and let the cargo out.
  it("does not let an MRN copied from the shipment pass T1 cargo once the shipment is no longer cleared", async () => {
    const c = randomUUID();
    const s = randomUUID();
    shipmentData.set(s, { customsStatus: "Paperwork Verified", customsProcedure: "T1" });
    const [r] = await warehouseImportService.importShipments(c, user, [s]);
    const id = r!.movementId!;
    expect(await gateMovementService.get(id, c)).toMatchObject({ customsMode: "T1", visit: "výdej" });
    // Cleared in Shipments with the declaration's MRN: copied, and the Customs line passes as cleared.
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", customsProcedure: "T1", mrn: "26CZ51000012345678" });
    let m = (await gateMovementService.followShipments(c, { id, force: true }), await gateMovementService.get(id, c));
    expect(m.departureMrn).toBe("26CZ51000012345678");
    expect(customsOf(m)).toMatchObject({ s: "OK", note: expect.stringMatching(/^released · MRN 26CZ51000012345678/) });
    // The clearance is set back (entered on the wrong job, the declaration cancelled): the status follows, the
    // copied MRN stays on the record - and no longer passes the line as a transit document.
    shipmentData.set(s, { customsStatus: "Paperwork Verified", customsProcedure: "T1", mrn: "26CZ51000012345678" });
    m = (await gateMovementService.followShipments(c, { id, force: true }), await gateMovementService.get(id, c));
    expect(m).toMatchObject({ customsStatus: "Paperwork Verified", departureMrn: "26CZ51000012345678", armed: false });
    expect(customsOf(m)).toMatchObject({ s: "Pending" });
    // Every other line ticked and the cargo received: the WH release is still refused, and the release's own
    // SQL (what the stamp's UPDATE checks) agrees with the rule the screens read.
    const row = (await gateMovementRepository.findById(id, c))!;
    await gateMovementRepository.update(id, c, {
      // Received today (the typed date): within free time whenever the test runs, so "Storage settled" stays OK.
      loadInDate: pragueDate(new Date()),
      releaseGates: row.releaseGates.map((g) => (g.g === "Customs" ? g : { ...g, s: "OK" as const })),
    });
    const armedInSql = async () => (await db.select({ armed: sql<boolean>`${armedSql}` }).from(gateMovementTable).where(eq(gateMovementTable.id, id)))[0]!.armed;
    expect(await armedInSql()).toBe(false);
    await expect(gateMovementService.stamp(id, c, user, "impRelease", "manager")).rejects.toThrow(/NOT armed/);
    expect((await gateMovementService.get(id, c)).impRelease).toBeNull();
    // An onward transit MRN recorded at the gate by a manager (with a reason) passes it, as before (R27).
    await gateMovementService.update(id, c, user, { departureMrn: "26CZ51000055555555" }, "manager", "", "", "Onward T1 opened by the broker");
    m = await gateMovementService.get(id, c);
    expect(customsOf(m)).toMatchObject({ s: "OK", note: expect.stringMatching(/^T1 transit — leaves under departure MRN 26CZ51000055555555/) });
    expect(m.armed).toBe(true);
    expect(await armedInSql()).toBe(true);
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

  // Mock test WHC-2420: the shipment's customs procedure, kept on the record as read, for the "differs from shipment"
  // mark - written by the import, the follow and Refresh; the one-record read answers it from the row, with no call.
  it("keeps the shipment's customs procedure as read, without a History line or a live read per open", async () => {
    const c = randomUUID();
    const s = randomUUID();
    shipmentData.set(s, { customsStatus: "Paperwork Verified", tradeDirection: "Import", customsProcedure: "t1" });
    const [r] = await warehouseImportService.importShipments(c, user, [s]);
    const id = r!.movementId!;
    shipmentGet.mockClear();
    let m = await gateMovementService.get(id, c);
    expect(m).toMatchObject({ customsMode: "T1", shipmentCustomsMode: "T1" });
    expect(shipmentGet).not.toHaveBeenCalled();
    // Changed in Shipments alone: the follow on opening keeps it, the record's own procedure stays (S3-Q2).
    await gateMovementRepository.markShipmentChecked([id], c, new Date(Date.now() - 60 * 60_000));
    shipmentData.set(s, { customsStatus: "Paperwork Verified", tradeDirection: "Import", customsProcedure: "T2L" });
    const before = (await gateMovementRepository.findById(id, c))!;
    await gateMovementService.followShipments(c, { id });
    m = await gateMovementService.get(id, c);
    expect(m).toMatchObject({ customsMode: "T1", shipmentCustomsMode: "T2L" });
    expect(m.events).toHaveLength(before.events.length);
    expect(m.updatedAt).toBe(before.updatedAt.toISOString());
    expect(shipmentGet).toHaveBeenCalledTimes(1);
    // Opened again: no live read.
    await gateMovementService.get(id, c);
    expect(shipmentGet).toHaveBeenCalledTimes(1);
    // Refresh from shipment keeps it too, not named among the changes.
    shipmentData.set(s, { customsStatus: "Paperwork Verified", tradeDirection: "Import", customsProcedure: "" });
    const refreshed = await warehouseImportService.refreshFromShipment(id, c, user);
    expect(refreshed.movement).toMatchObject({ customsMode: "T1", shipmentCustomsMode: "SCP" });
    expect(refreshed.changed).toEqual([]);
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

  // Test Council S3-Q6 (b): the Gate Log's bulk WH release reads each linked record's shipment first and leaves
  // out one Shipments cannot answer for; what Shipments says now is on the record before the release checks it.
  it("says whether Shipments answered when a record is read before its release", async () => {
    const { c, s, id } = await linked();
    shipmentData.set(s, { customsStatus: "Under Customs Clearance" });
    await expect(gateMovementService.followBeforeRelease(c, id)).resolves.toEqual({ changed: 1, read: true });
    expect((await gateMovementService.get(id, c)).customsStatus).toBe("Under Customs Clearance");
    // Read again at once (no 30-second wait: every call reads), nothing new.
    await expect(gateMovementService.followBeforeRelease(c, id)).resolves.toEqual({ changed: 0, read: true });
    expect(shipmentGet).toHaveBeenCalledTimes(2);
    failingShipments.set(s, new Error("shipments unavailable"));
    try {
      await expect(gateMovementService.followBeforeRelease(c, id)).resolves.toEqual({ changed: 0, read: false });
    } finally {
      failingShipments.delete(s);
    }
    // A record of its own has nothing to read.
    const own = await gateMovementService.create(c, user, { gateRef: "WCZ2026112801", visit: "výdej", handling: "Import" });
    await expect(gateMovementService.followBeforeRelease(c, own.id)).resolves.toEqual({ changed: 0, read: true });
  });

  // Mock test CU30-2194: customs taken back a moment before held nothing until the 5-minute follow.
  it("the WH release reads the shipment first: customs taken back hold it, and it waits while the shipment cannot be read", async () => {
    const { c, s, id } = await linked("Customs Cleared/Released");
    const m = (await gateMovementRepository.findById(id, c))!;
    const ready = { releaseGates: m.releaseGates.map((g) => ({ ...g, s: "OK" as const })), departureMrn: "26CZ51000012345678", departureMrnBy: "Eva", loadInDate: pragueDate(new Date()), receivedAt: new Date() };
    await gateMovementRepository.update(id, c, ready);
    shipmentData.set(s, { customsStatus: "Under Customs Clearance", telexReleaseReceivedDate: "2026-11-24" });
    await expect(gateMovementService.stamp(id, c, user, "impRelease", "user", { freshShipment: true })).rejects.toThrow(/NOT armed: still open Customs — .*Customs must clear the cargo first/);
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", telexReleaseReceivedDate: "2026-11-24" });
    failingShipments.set(s, new Error("shipments unavailable"));
    try {
      await gateMovementRepository.update(id, c, { ...ready, customsStatus: "Customs Cleared/Released" });
      await expect(gateMovementService.stamp(id, c, user, "impRelease", "user", { freshShipment: true })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/could not be read just now.*try again in a moment$/) });
      // A reason is a manager's only; a manager is asked for one, and it is not a lost connection to the phone.
      await expect(gateMovementService.stamp(id, c, user, "impRelease", "user", { freshShipment: true, shipmentUnreadReason: "papers seen" })).rejects.toThrow(/try again in a moment$/);
      await expect(gateMovementService.stamp(id, c, user, "impRelease", "manager", { freshShipment: true })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/As a manager you can release it all the same: give a reason/) });
    } finally {
      failingShipments.delete(s);
    }
    expect((await gateMovementService.get(id, c)).impRelease).toBeNull();
    expect((await gateMovementService.stamp(id, c, user, "impRelease", "user", { freshShipment: true })).impRelease).not.toBeNull();
  });

  it("a manager releases a record whose shipment cannot be read with a reason, recorded with the release; not when it was read", async () => {
    const release = async (fails: boolean) => {
      const { c, s, id } = await linked("Customs Cleared/Released");
      const m = (await gateMovementRepository.findById(id, c))!;
      await gateMovementRepository.update(id, c, { releaseGates: m.releaseGates.map((g) => ({ ...g, s: "OK" as const })), departureMrn: "26CZ51000012345678", departureMrnBy: "Eva", loadInDate: pragueDate(new Date()), receivedAt: new Date() });
      shipmentData.set(s, { customsStatus: "Customs Cleared/Released", telexReleaseReceivedDate: "2026-11-24" });
      if (fails) failingShipments.set(s, new Error("shipments unavailable"));
      try {
        return await gateMovementService.stamp(id, c, user, "impRelease", "manager", { freshShipment: true, shipmentUnreadReason: "papers seen by phone" });
      } finally {
        failingShipments.delete(s);
      }
    };
    const unread = await release(true);
    expect(unread.impRelease).not.toBeNull();
    expect(unread.events.filter((e) => e.kind === "shipmentNotRead")).toEqual([expect.objectContaining({ label: expect.stringMatching(/could not be read.*reason: papers seen by phone$/) })]);
    const read = await release(false);
    expect(read.impRelease).not.toBeNull();
    expect(read.events.some((e) => e.kind === "shipmentNotRead")).toBe(false);
  });

  // Mock test CU30-2920 / 2923: cargo of a job cancelled in Shipments was released with nothing shown.
  it("puts a cancelled job on the release gates, takes it off when the job is taken up again, and an override lets the cargo go", async () => {
    const { c, s, id } = await linked("Customs Cleared/Released");
    const line = (m: { releaseGates: { g: string; s: string }[] }) => m.releaseGates.find((g) => g.g === "Job not cancelled");
    const read = async () => (await gateMovementService.followShipments(c, { id, force: true }), gateMovementService.get(id, c));
    expect(line(await read())).toBeUndefined();
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", status: "Cancelled Shipment", telexReleaseReceivedDate: "2026-11-24" });
    const held = await read();
    expect(line(held)).toMatchObject({ s: "Blocked" });
    // (The telex came with the same read: the B/L line follows it after, with an event of its own.)
    expect(held.events.filter((e) => e.kind === "jobCancelledFromShipment")).toEqual([expect.objectContaining({ label: "Job cancelled in Shipments — cargo on hold", by: "Shipments" })]);
    // Read again: one line only. Never ticked by hand.
    expect((await read()).releaseGates.filter((g) => g.g === "Job not cancelled")).toHaveLength(1);
    await expect(gateMovementService.setReleaseGate(id, c, user, "Job not cancelled", true)).rejects.toThrow(/follows the shipment/);
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", telexReleaseReceivedDate: "2026-11-24" });
    expect(line(await read())).toBeUndefined();

    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", status: "Cancelled Shipment", telexReleaseReceivedDate: "2026-11-24" });
    const again = await read();
    await gateMovementRepository.update(id, c, {
      releaseGates: again.releaseGates.map((g) => (g.g === "Job not cancelled" ? g : { ...g, s: "OK" as const })),
      departureMrn: "26CZ51000012345678",
      departureMrnBy: "Eva",
      loadInDate: pragueDate(new Date()),
      receivedAt: new Date(),
    });
    await expect(gateMovementService.stamp(id, c, user, "impRelease")).rejects.toThrow(/cancelled in Shipments/);
    await gateMovementService.override(id, c, user, "back to the customer");
    expect((await gateMovementService.stamp(id, c, user, "impRelease", "user", { freshShipment: true })).impRelease).not.toBeNull();
  });

  it("a request waiting for its second person ends when the job is cancelled: it can no longer be confirmed for it", async () => {
    const { c, s, id } = await linked("Customs Cleared/Released");
    const asked = await gateMovementService.override(id, c, user, "telex confirmed by phone");
    expect(asked.overrideRequest).toMatchObject({ reason: "telex confirmed by phone" });
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", status: "Cancelled Shipment" });
    await gateMovementService.followShipments(c, { id, force: true });
    const held = await gateMovementService.get(id, c);
    expect(held.overrideRequest).toBeNull();
    expect(held.events.filter((e) => e.kind === "overrideCleared")).toHaveLength(1);
    // The second person now asks anew, as for any other override.
    expect((await gateMovementService.override(id, c, randomUUID(), "agreed")).overridden).toBe(false);
  });

  it("the same WH release sent twice is an answer, also when the first one stamps while the second reads the shipment", async () => {
    const { c, id } = await linked("Customs Cleared/Released");
    const m = (await gateMovementRepository.findById(id, c))!;
    await gateMovementRepository.update(id, c, { releaseGates: m.releaseGates.map((g) => ({ ...g, s: "OK" as const })), departureMrn: "26CZ51000012345678", departureMrnBy: "Eva", loadInDate: pragueDate(new Date()), receivedAt: new Date() });
    const clientRequestId = randomUUID();
    const reading = vi.spyOn(gateMovementService, "followBeforeRelease").mockImplementationOnce(async () => {
      await gateMovementService.stampWithOutcome(id, c, user, "impRelease", "user", { clientRequestId });
      return { changed: 0, read: true };
    });
    try {
      const second = await gateMovementService.stampWithOutcome(id, c, user, "impRelease", "user", { clientRequestId, freshShipment: true });
      expect(second.outcome).toBe("already_stamped");
      expect(second.movement.impRelease).not.toBeNull();
    } finally {
      reading.mockRestore();
    }
  });

  it("an override given while the job was cancelled goes with its line when the job is taken up again, logged", async () => {
    const { c, s, id } = await linked("Customs Cleared/Released");
    const read = async (status?: string) => {
      shipmentData.set(s, { customsStatus: "Customs Cleared/Released", ...(status ? { status } : {}) });
      await gateMovementService.followShipments(c, { id, force: true });
      return gateMovementService.get(id, c);
    };
    const cleared = (m: { events: { kind: string; label: string }[] }) => m.events.filter((e) => e.kind === "overrideCleared").map((e) => e.label);
    await read("Cancelled Shipment");
    await gateMovementRepository.update(id, c, { overridden: true });
    const again = await read();
    expect(again.releaseGates.some((g) => g.g === "Job not cancelled")).toBe(false);
    expect(again.overridden).toBe(false);
    expect(cleared(again)).toEqual([expect.stringMatching(/Job not cancelled is gone: it was given while the job was cancelled/)]);
    // With no override in force nothing is said of one.
    await read("Cancelled Shipment");
    expect(cleared(await read())).toHaveLength(1);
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

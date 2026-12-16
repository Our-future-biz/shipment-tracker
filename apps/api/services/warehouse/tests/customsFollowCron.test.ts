import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { gateMovementService } from "../services/gateMovement.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { followAllCompanies } from "../services/customsFollow.service";
import { dueForListFollow } from "../services/shipmentFollow.service";
import { eq } from "drizzle-orm";
import { db } from "../db/db";
import { gateMovementTable } from "../schemas/gateMovement.schema";
import { failingShipments, shipmentData } from "./shipmentFakes";

// The customs follow on a clock (Council Outlay 5, step 2): no user calls it, so Shipments is read
// as the company's service identity; a record whose shipment was deleted is not read again.

const { shipmentGet, internalServiceUser } = vi.hoisted(() => ({ shipmentGet: vi.fn(), internalServiceUser: vi.fn(async () => ({ userId: "svc-warehouse" })) }));
// Who is signed in on the request, for the reads a floor action makes itself ("" = nobody: the cron, the tests' own calls).
const signedIn = vi.hoisted(() => ({ role: "" }));
vi.mock("~encore/auth", () => ({ getAuthData: () => (signedIn.role ? { userID: "floor-user", companyID: "", role: signedIn.role } : null) }));
vi.mock("~encore/clients", async () => ({
  shipments: { shipmentUpdate: vi.fn(async () => ({})), shipmentGet },
  invoicing: (await import("./shipmentFakes")).invoicingFake,
  auth: { ...(await import("./authFake")).authFake([]), _internalServiceUser: internalServiceUser },
}));

const user = randomUUID();

beforeEach(async () => {
  const { getShipment } = await import("./shipmentFakes");
  shipmentGet.mockReset();
  shipmentGet.mockImplementation(getShipment);
});

async function linked() {
  const c = randomUUID();
  const s = randomUUID();
  shipmentData.set(s, { customsStatus: "Paperwork Verified" });
  const [r] = await warehouseImportService.importShipments(c, user, [s]);
  await gateMovementRepository.markShipmentChecked([r!.movementId!], c, new Date(Date.now() - 60 * 60_000));
  shipmentGet.mockClear();
  return { c, s, id: r!.movementId! };
}

describe("customs follow cron", () => {
  it("finds the companies with linked open records and reads their shipments as the service identity", async () => {
    const { c, s, id } = await linked();
    expect(await gateMovementRepository.companiesFollowingShipments()).toContain(c);

    // Cleared with the declaration's MRN on the shipment (Owl Council 2, C3): the record takes it as its release MRN.
    shipmentData.set(s, { customsStatus: "Customs Cleared/Released", mrn: "26CZ51000012345678" });
    const spy = vi.spyOn(gateMovementRepository, "companiesFollowingShipments").mockResolvedValueOnce([c]);
    expect(await followAllCompanies()).toBe(1);
    spy.mockRestore();

    expect(shipmentGet).toHaveBeenCalledWith({ shipmentId: s }, { authData: { userID: "svc-warehouse", companyID: c, role: "user" } });
    const m = await gateMovementService.get(id, c);
    expect(m.customsStatus).toBe("Customs Cleared/Released");
    expect(m.departureMrn).toBe("26CZ51000012345678");
    expect(m.releaseGates.find((g) => g.g === "Customs")).toMatchObject({ s: "OK", note: expect.stringMatching(/^released · MRN 26CZ51000012345678 · recorded by /) });
  });

  it("does not read a shipment deleted in Shipments again", async () => {
    const { c, id } = await linked();
    await gateMovementRepository.appendEvents(id, c, [{ kind: "shipmentDeleted", label: "Shipment deleted in Shipments — position kept (its gate record has stamps)", at: new Date().toISOString(), by: "" }]);
    await gateMovementService.followShipments(c, { asService: true });
    expect(shipmentGet).not.toHaveBeenCalled();
  });

  // A list call (and each cron run) loaded every record of the company to keep 25; the due ones
  // are picked in SQL now, in the order the follow reads them.
  it("picks the due records in SQL: never read first, then the longest ago; not those read lately, released, gone or unlinked", async () => {
    const c = randomUUID();
    const shipmentIds = Array.from({ length: 6 }, () => randomUUID());
    for (const s of shipmentIds) shipmentData.set(s, { customsStatus: "Paperwork Verified" });
    const [never, longAgo, hourAgo, lately, released, gone] = (await warehouseImportService.importShipments(c, user, shipmentIds)).map((r) => r.movementId!);
    const now = new Date();
    const ago = (min: number) => new Date(now.getTime() - min * 60_000);
    await db.update(gateMovementTable).set({ shipmentCheckedAt: null }).where(eq(gateMovementTable.id, never!));
    await gateMovementRepository.markShipmentChecked([longAgo!, released!, gone!], c, ago(180));
    await gateMovementRepository.markShipmentChecked([hourAgo!], c, ago(60));
    await gateMovementRepository.markShipmentChecked([lately!], c, ago(1));
    await gateMovementRepository.update(released!, c, { impRelease: now });
    await gateMovementRepository.appendEvents(gone!, c, [{ kind: "shipmentDeleted", label: "Shipment deleted in Shipments", at: now.toISOString(), by: "" }]);
    await gateMovementService.create(c, user, { gateRef: "NO-SHIPMENT", handling: "Import", visit: "výdej" });
    expect((await dueForListFollow(c, now)).map((m) => m.id)).toEqual([never, longAgo, hourAgo]);
    expect(await gateMovementRepository.dueForShipmentFollow(c, { checkedBefore: ago(5), limit: 2, goneEvent: "shipmentDeleted" })).toHaveLength(2);
  });

  it("one company's failure does not stop the others", async () => {
    const a = await linked();
    const b = await linked();
    shipmentData.set(b.s, { customsStatus: "Customs Cleared/Released" });
    const follow = vi.spyOn(gateMovementService, "followShipments");
    follow.mockRejectedValueOnce(new Error("boom"));
    const spy = vi.spyOn(gateMovementRepository, "companiesFollowingShipments").mockResolvedValueOnce([a.c, b.c]);
    expect(await followAllCompanies()).toBe(1);
    spy.mockRestore();
    follow.mockRestore();
    expect((await gateMovementService.get(b.id, b.c)).customsStatus).toBe("Customs Cleared/Released");
  });
});

// Test Council S3-Q4 (b): after a deploy that changes what the Customs and B/L lines read, 25 records every
// 5 minutes left a hub an hour behind. A manager's catch-up reads every linked open record now and names the
// records still held, for the Persons in Charge to check.
describe("the catch-up of every linked open record", () => {
  it("reads them all at once as the service identity, moves on past a shipment that does not answer, and lists the records still held", async () => {
    const c = randomUUID();
    const [cleared, noMrn, down] = [randomUUID(), randomUUID(), randomUUID()];
    for (const s of [cleared, noMrn, down]) shipmentData.set(s, { customsStatus: "Paperwork Verified" });
    const made = await warehouseImportService.importShipments(c, user, [cleared, noMrn, down]);
    shipmentGet.mockClear();
    shipmentData.set(cleared, { customsStatus: "Customs Cleared/Released", mrn: "26CZ51000012345678", telexReleaseReceivedDate: "2026-11-24" });
    shipmentData.set(noMrn, { customsStatus: "Customs Cleared/Released" });
    failingShipments.set(down, new Error("shipments unavailable"));
    try {
      const res = await gateMovementService.followAllNow(c);
      expect(res).toMatchObject({ read: 2, changed: 2, notRead: 1, more: false, heldCount: 2 });
      // Each shipment asked once: the one that did not answer does not keep the rounds turning.
      expect(shipmentGet).toHaveBeenCalledTimes(3);
      expect(shipmentGet).toHaveBeenCalledWith({ shipmentId: cleared }, { authData: { userID: "svc-warehouse", companyID: c, role: "user" } });
      const heldOf = (movementId: string) => res.held.find((h) => h.id === movementId);
      // Cleared with its MRN and a telex release: nothing holds it.
      expect(heldOf(made[0]!.movementId!)).toBeUndefined();
      // Cleared with no release MRN: the Customs line waits for it, and the B/L line for its day in Shipments.
      expect(heldOf(made[1]!.movementId!)).toMatchObject({ ref: made[1]!.ref, lines: [expect.stringMatching(/^B\/L \/ release order: /), expect.stringMatching(/^Customs: Cleared, but no release MRN recorded/)] });
      expect(heldOf(made[2]!.movementId!)?.lines).toHaveLength(2);
      expect((await gateMovementService.get(made[0]!.movementId!, c)).departureMrn).toBe("26CZ51000012345678");
    } finally {
      failingShipments.delete(down);
    }
  });

  it("does not name a record whose B/L line a supervisor override cleared, as the Need attention filter does not (WC-0245)", async () => {
    const c = randomUUID();
    const [kept, overridden] = [randomUUID(), randomUUID()];
    for (const s of [kept, overridden]) shipmentData.set(s, { customsStatus: "Customs Cleared/Released", mrn: "26CZ51000012345678" });
    const made = await warehouseImportService.importShipments(c, user, [kept, overridden]);
    await gateMovementRepository.update(made[1]!.movementId!, c, { overridden: true });
    const res = await gateMovementService.followAllNow(c);
    expect(res.held.map((h) => h.id)).toEqual([made[0]!.movementId!]);
    expect(res.held[0]!.lines).toEqual([expect.stringMatching(/^B\/L \/ release order: /)]);
    expect(res.heldCount).toBe(1);
    expect((await gateMovementService.get(made[1]!.movementId!, c)).needsAttention).toBe(false);
  });
});

// Test Council B2 (S3-01 / X-09): a warehouse account is refused by Shipments' exposed endpoints, so a record it
// opened on the floor phone never followed its shipment (the refusal was only logged) until the 5-minute run.
describe("a record opened by a warehouse account", () => {
  it("follows its shipment read as the service identity; anybody else reads with their own access, as before", async () => {
    const { c, s, id } = await linked();
    shipmentData.set(s, { customsStatus: "Under Customs Clearance" });
    signedIn.role = "warehouse";
    try {
      expect(await gateMovementService.followShipments(c, { id, force: true })).toBe(1);
      expect(shipmentGet).toHaveBeenLastCalledWith({ shipmentId: s }, { authData: { userID: "svc-warehouse", companyID: c, role: "user" } });
      expect((await gateMovementService.get(id, c)).customsStatus).toBe("Under Customs Clearance");
      signedIn.role = "user";
      shipmentGet.mockClear();
      await gateMovementService.followShipments(c, { id, force: true });
      expect(shipmentGet).toHaveBeenLastCalledWith({ shipmentId: s }, undefined);
    } finally {
      signedIn.role = "";
    }
  });
});

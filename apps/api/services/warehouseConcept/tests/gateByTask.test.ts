import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../db/db";
import { gateMovementTable } from "../schemas/gateMovement.schema";
import { gateMovementRepository } from "../repositories/gateMovement.repository";
import { gateMovementService } from "../services/gateMovement.service";
import { warehouseImportService } from "../services/warehouseImport.service";
import { shipmentData } from "./shipmentFakes";

// The gate record of one position, live or archived (GET /warehouse-concept/gate-by-task/:taskId,
// Test Council W14): Remeasurement / Release read the live Gate Log, which leaves out cargo gone
// more than 30 days and archived records - such a position said "no gate record yet".

const { shipmentGet } = vi.hoisted(() => ({ shipmentGet: vi.fn() }));
vi.mock("~encore/clients", async () => ({
  shipments: { shipmentUpdate: vi.fn(async () => ({})), shipmentGet },
  invoicing: (await import("./shipmentFakes")).invoicingFake,
  auth: (await import("./authFake")).authFake([]),
}));

beforeEach(async () => {
  const { getShipment } = await import("./shipmentFakes");
  shipmentGet.mockReset();
  shipmentGet.mockImplementation(getShipment);
});

async function position(company: string) {
  const s = randomUUID();
  shipmentData.set(s, { tradeDirection: "Import", customer: "Odra s.r.o." });
  const [r] = await warehouseImportService.importShipments(company, randomUUID(), [s]);
  return { taskId: r!.taskId!, movementId: r!.movementId! };
}

const byTask = async (taskId: string, company: string) => {
  const id = await gateMovementRepository.idForTaskAny(taskId, company);
  return id ? gateMovementService.get(id, company) : null;
};

describe("the gate record of a position", () => {
  it("is found when its cargo left more than 30 days ago, though the live Gate Log leaves it out", async () => {
    const company = randomUUID();
    const p = await position(company);
    const longAgo = new Date(Date.now() - 45 * 86_400_000);
    await db.update(gateMovementTable).set({ impRelease: longAgo, leftAt: longAgo, updatedAt: longAgo }).where(eq(gateMovementTable.id, p.movementId));

    expect((await gateMovementService.list(company)).map((m) => m.id)).not.toContain(p.movementId);
    expect((await byTask(p.taskId, company))?.id).toBe(p.movementId);
  });

  it("is found when it is archived, and says so", async () => {
    const company = randomUUID();
    const p = await position(company);
    await db.update(gateMovementTable).set({ deletedAt: new Date() }).where(eq(gateMovementTable.id, p.movementId));

    const m = await byTask(p.taskId, company);
    expect(m?.id).toBe(p.movementId);
    expect(m?.archivedAt).toBeTruthy();
  });

  it("is only the company's own, and none for a position without one", async () => {
    const company = randomUUID();
    const p = await position(company);
    expect(await gateMovementRepository.idForTaskAny(p.taskId, randomUUID())).toBeNull();
    expect(await gateMovementRepository.idForTaskAny(randomUUID(), company)).toBeNull();
    expect(await gateMovementRepository.idForTaskAny("not-a-uuid", company)).toBeNull();
  });
});

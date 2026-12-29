import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { shipmentAuditRepository } from "../../repositories/shipmentAudit.repository";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";
import { shipmentTable } from "../../schemas/shipment.schema";

// Cost changes told by Invoicing, against the shipments database (fault 25).
describe("cost changes in a shipment's History", () => {
  const newJob = async (companyId: string) => {
    const [row] = await db
      .insert(shipmentTable)
      .values({ companyId, jobNumber: `CZ${randomUUID().slice(0, 8)}`, tradeDirection: "Import", freightMode: "Sea Freight" })
      .returning();
    return row!.id;
  };
  const line = () => ({ id: randomUUID(), userId: randomUUID(), field: "buyingCost", oldValue: null, newValue: "Freight · real 900.00 EUR", changedAt: new Date("2026-12-29T10:00:00Z") });
  const kept = (shipmentId: string) => db.select().from(shipmentAuditTable).where(eq(shipmentAuditTable.shipmentId, shipmentId));

  it("writes a line once, however often it is delivered", async () => {
    const companyId = randomUUID();
    const shipmentId = await newJob(companyId);
    const told = line();
    await shipmentAuditRepository.createWithIds(companyId, shipmentId, [told]);
    await shipmentAuditRepository.createWithIds(companyId, shipmentId, [told]);
    expect(await kept(shipmentId)).toMatchObject([{ ...told, companyId }]);
  });

  it("writes nothing on another company's shipment", async () => {
    const shipmentId = await newJob(randomUUID());
    await shipmentAuditRepository.createWithIds(randomUUID(), shipmentId, [line()]);
    expect(await kept(shipmentId)).toEqual([]);
  });
});

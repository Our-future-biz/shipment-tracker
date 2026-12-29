import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { db } from "../../db/db";
import { coLoadingSailingRepository as repo } from "../../repositories/coLoadingSailing.repository";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { shipmentTable } from "../../schemas/shipment.schema";

// Which shipments of a sailing are the handling agent's own in the agent portal, against the shipments database.
// Runs only under `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

describe("the agent's own shipments of a sailing", () => {
  it("are the live ones linked to it that name its company, in one company only", async () => {
    const [companyId, other, agent, rival, sailing] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const put = async (jobNumber: string, more: Partial<typeof shipmentTable.$inferInsert>, { company = companyId, off = false } = {}) => {
      const [row] = await db.insert(shipmentTable).values({ companyId: company, jobNumber, tradeDirection: "Import", shipper: "Tools", consignee: "Trade", houseBolNumber: "HBL1", ...more }).returning();
      await db.insert(links).values({ companyId: company, sailingId: sailing, shipmentId: row!.id, deletedAt: off ? new Date() : null });
      return row!.id;
    };
    const mine = await put("T1", { agentId: agent });
    await put("T2", { agentId: rival });
    // The name only typed: nobody's own.
    await put("T3", { agent: "Shanghai Agency" });
    await put("T4", { agentId: agent }, { off: true });
    await put("T5", { agentId: agent, deletedAt: new Date() });
    await put("T6", { agentId: agent }, { company: other });
    expect(await repo.agentShipmentsOf([sailing], agent, companyId)).toEqual([{ sailingId: sailing, shipmentId: mine, shipper: "Tools", consignee: "Trade", houseBolNumber: "HBL1" }]);
    expect(await repo.agentShipmentsOf([], agent, companyId)).toEqual([]);
    expect(await repo.agentShipmentsOf([randomUUID()], agent, companyId)).toEqual([]);
  });
});

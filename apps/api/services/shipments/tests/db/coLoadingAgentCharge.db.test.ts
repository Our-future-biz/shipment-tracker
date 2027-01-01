import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

// The handling agents' own charges to us, against the shipments database. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).
import { db } from "../../db/db";
import { coLoadingAgentChargeRepository as repo } from "../../repositories/coLoadingAgentCharge.repository";
import { coLoadingBoxCostRepository as boxCosts } from "../../repositories/coLoadingBoxCost.repository";
import { queueWaiting } from "../../repositories/coLoadingAgentQueue.repository";
import { requestsSince } from "../../repositories/coLoadingAgentChange.repository";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingServiceTable as services } from "../../schemas/coLoadingService.schema";

const DAY = new Date(Date.now() - 86_400_000);
const pass = () => undefined;

async function world() {
  const [companyId, agent, by] = [randomUUID(), randomUUID(), { id: randomUUID(), name: "Wang" }];
  const [service] = await db.insert(services).values({ companyId, name: "Shanghai LCL", serviceName: `Shanghai ${companyId}`, direction: "import", mode: "sea_lcl", origin: "Shanghai", destination: "Prague", handlingAgentId: agent } as typeof services.$inferInsert).returning();
  const [sailing] = await db.insert(sailings).values({ companyId, serviceId: service!.id, vessel: "MSC ANNA", voyage: "041E", pol: "Shanghai", pod: "Hamburg", hub: "", containerType: "40HC", containerCount: 2 } as typeof sailings.$inferInsert).returning();
  const ask = (more: object = {}, judge: (n: number) => void = pass) =>
    repo.ask({ serviceId: service!.id, agentCustomerId: agent, sailingId: sailing!.id, shipmentId: null, containerNo: 1, requestId: null, code: "cfs_origin", what: "CFS", amount: 60, currency: "USD", ...more }, companyId, by, DAY, judge);
  return { companyId, agent, by, service: service!, sailing: sailing!, ask };
}

describe("a charge of the agent's", () => {
  it("waits on its service, counts as a request, and is settled once, as it was shown", async () => {
    const w = await world();
    const { id } = (await w.ask()) as { id: string };
    await w.ask({}, (n) => expect(n).toBe(1));
    expect(await db.transaction((tx) => requestsSince(tx, w.by.id, w.companyId, DAY))).toBe(2);
    expect(await db.transaction((tx) => queueWaiting(tx, w.service.id, w.companyId))).toBe(2);
    expect(await repo.list(w.companyId, { serviceId: w.service.id })).toMatchObject([{ id, vessel: "MSC ANNA", jobNumber: "", amount: "60.00" }, {}]);
    expect(await repo.list(randomUUID(), { serviceId: w.service.id })).toEqual([]);
    const row = (await repo.get(id, w.companyId))!;
    expect(await repo.get(id, randomUUID())).toBeNull();
    const settle = (set: Parameters<typeof repo.settle>[3], expected = row.updatedAt.toISOString()) => repo.settle(id, w.companyId, expected, set, w.by);
    expect(await settle({ status: "accepted" }, new Date(0).toISOString())).toBe(false);
    expect((await Promise.all([settle({ status: "accepted" }), settle({ status: "withdrawn" })])).filter(Boolean)).toHaveLength(1);
  });

  it("counts for the box it was sent for while it waits, a shipment's own not", async () => {
    const w = await world();
    const { id } = (await w.ask()) as { id: string };
    await w.ask({ shipmentId: randomUUID(), containerNo: 0 });
    expect([await repo.waitingOnBox(w.sailing.id, w.companyId), await repo.waitingOnBox(w.sailing.id, randomUUID())]).toEqual([1, 0]);
    await repo.settle(id, w.companyId, (await repo.get(id, w.companyId))!.updatedAt.toISOString(), { status: "refused", refusedReason: "x" }, w.by);
    expect(await repo.waitingOnBox(w.sailing.id, w.companyId)).toBe(0);
  });

  it("is sent once by one form, two sends at once too, and again once it was deleted", async () => {
    const w = await world();
    const requestId = randomUUID();
    const sent = await Promise.all([w.ask({ requestId }), w.ask({ requestId }), w.ask({ requestId })]);
    expect(sent.filter((s) => "id" in s)).toHaveLength(1);
    expect(await repo.list(w.companyId, { serviceId: w.service.id })).toHaveLength(1);
    // A second send is found before it is counted: the limit does not turn it away.
    expect(await w.ask({ requestId }, () => { throw new Error("limit"); })).toHaveProperty("earlier");
    expect(await w.ask({ requestId: randomUUID() })).toHaveProperty("id");
  });

  it("goes into the box costs with its acceptance, or neither is written", async () => {
    const w = await world();
    const save = (alongside: () => Promise<void>) => boxCosts.save(w.sailing.id, w.companyId, 1, [{ kind: "origin", amount: 60, currency: "USD", note: "Agent: CFS" }], null, w.by, false, "", undefined, alongside);
    await expect(save(() => Promise.reject(new Error("no longer waits")))).rejects.toThrow("no longer waits");
    expect(await boxCosts.list(w.sailing.id, w.companyId)).toEqual([]);
    await save(async () => undefined);
    expect(await boxCosts.list(w.sailing.id, w.companyId)).toMatchObject([{ kind: "origin", amount: "60.00", containerNo: 1 }]);
  });

  it("is told apart from what has reached the job", async () => {
    const w = await world();
    expect(await repo.notOnJob(w.service.id, w.companyId)).toEqual([]);
    expect(await repo.moneyBookings(w.agent, [w.service.id], w.companyId)).toEqual({ rows: [], more: false });
    await db.delete(sailings).where(eq(sailings.id, w.sailing.id));
  });
});

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "../../db/db";
import type { AgentBoxDetails } from "../../interfaces/interfaces";
import { coLoadingAgentBoxRepository as repo } from "../../repositories/coLoadingAgentBox.repository";
import { coLoadingSailingRepository } from "../../repositories/coLoadingSailing.repository";
import { coLoadingServiceRepository } from "../../repositories/coLoadingService.repository";
import { masterJobPlannedContainerRepository } from "../../repositories/masterJobPlannedContainer.repository";
import { coLoadingChangeTable } from "../../schemas/coLoadingChange.schema";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { coLoadingServiceTable as services } from "../../schemas/coLoadingService.schema";
import { masterJobTable } from "../../schemas/masterJob.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { masterJobContainerPlanService } from "../../services/masterJobContainerPlan.service";

// The agent's details of a box and its corrections, against the shipments database. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const WANG = { id: randomUUID(), name: "Agent Wang" };
const pass = () => undefined;
const details: AgentBoxDetails = { masterBolNumber: "MAEU1", bookingNumber: "", stuffingDate: "2026-12-30", containers: [{ containerNumber: "MSKU6119029", sealNumber: "S1", tareKg: 2200, vgmKg: null }] };

async function world(direction = "import") {
  const [companyId, agent] = [randomUUID(), randomUUID()];
  const [service] = await db.insert(services).values({ companyId, name: `S${randomUUID()}`, serviceName: "ISHA", mode: "sea_lcl", direction, origin: "Shanghai", destination: "Praha", frequency: "weekly", handlingAgentId: agent, createdById: WANG.id } as typeof services.$inferInsert).returning();
  const [sailing] = await db.insert(sailings).values({ companyId, serviceId: service!.id, vessel: "WEEK 2", pol: "A", pod: "B", hub: "C", containerType: "40' HC", stage: "departed" }).returning();
  return { companyId, agent, service: service!, sailing: sailing! };
}

describe("the agent's details of a box", () => {
  it("are kept on the sailing with who and when, in its own company only, and not when refused", async () => {
    const w = await world();
    expect(w.sailing).toMatchObject({ agentBox: null, agentBoxAt: null, agentBoxByName: "" });
    expect(await repo.saveDetails(w.sailing.id, randomUUID(), details, WANG, pass)).toBeNull();
    await expect(repo.saveDetails(w.sailing.id, w.companyId, details, WANG, () => { throw new Error("no"); })).rejects.toThrow("no");
    expect((await coLoadingSailingRepository.get(w.sailing.id, w.companyId))!.agentBox).toBeNull();
    expect((await repo.saveDetails(w.sailing.id, w.companyId, details, WANG, pass))!.agentBox).toBeNull();
    expect(await coLoadingSailingRepository.get(w.sailing.id, w.companyId)).toMatchObject({ agentBox: details, agentBoxByName: "Agent Wang", agentBoxAt: expect.any(Date) });
  });

  it("are saved once when two forms opened on the same details are saved together", async () => {
    const w = await world();
    const save = () => repo.saveDetails(w.sailing.id, w.companyId, details, WANG, (now) => { if (now.agentBoxAt) throw new Error("meanwhile"); });
    const both = await Promise.allSettled([save(), save()]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });
});

describe("a correction", () => {
  it("waits until one of us answers it, once; other companies and agents see none of it", async () => {
    const w = await world();
    const counts: number[] = [];
    const add = (text: string) => repo.addCorrection(w.sailing.id, w.companyId, { agentCustomerId: w.agent, kind: "seal", text }, WANG, (_now, waiting) => void counts.push(waiting));
    const first = (await add("one"))!;
    await add("two");
    expect(counts).toEqual([0, 1]);
    expect((await repo.correctionsOf(w.sailing.id, w.companyId, w.agent)).map((c) => c.text)).toEqual(["two", "one"]);
    expect(await repo.correctionsOf(w.sailing.id, w.companyId, randomUUID())).toEqual([]);
    expect(await repo.correctionsOf(w.sailing.id, randomUUID())).toEqual([]);
    expect(await repo.correction(first.id, randomUUID())).toBeNull();
    expect(await repo.settle(first.id, randomUUID(), "x", WANG)).toBe(false);
    const both = await Promise.all([repo.settle(first.id, w.companyId, "Done", WANG), repo.settle(first.id, w.companyId, "Again", WANG)]);
    expect(both.filter(Boolean)).toHaveLength(1);
    await add("three");
    expect(counts[2]).toBe(1);
  });
});

describe("what the agent of an export service sees", () => {
  it("is on for every service, changed by a manager and kept in the service's history", async () => {
    const w = await world("export");
    expect(w.service.agentManifest).toBe(true);
    expect((await coLoadingServiceRepository.setAgentManifest(w.service.id, w.companyId, false, true, WANG))!.agentManifest).toBe(false);
    const kept = await db.select().from(coLoadingChangeTable).where(eq(coLoadingChangeTable.companyId, w.companyId));
    expect(kept).toMatchObject([{ kind: "agent_manifest", oldValue: "true", newValue: "false" }]);
  });

  it("names the papers of the live shipments in the box, of its own company", async () => {
    const w = await world("export");
    const [s] = await db.insert(shipmentTable).values({ companyId: w.companyId, jobNumber: `T${randomUUID().slice(0, 8)}`, tradeDirection: "Export", shipper: "Kovo", consignee: "Trade", houseBolNumber: "HBL1" }).returning();
    await db.insert(links).values({ companyId: w.companyId, sailingId: w.sailing.id, shipmentId: s!.id });
    expect([...(await coLoadingSailingRepository.boxPapersOf(w.sailing.id, w.companyId))]).toEqual([[s!.id, { shipper: "Kovo", consignee: "Trade", houseBolNumber: "HBL1" }]]);
    expect((await coLoadingSailingRepository.boxPapersOf(w.sailing.id, randomUUID())).size).toBe(0);
  });
});

describe("the weights of an agent's container on the Master Job's plan", () => {
  it("fill the planned container it is, or add one, under its number", async () => {
    const companyId = randomUUID();
    const [mj] = await db.insert(masterJobTable).values({ companyId, mczNumber: `MCZ${randomUUID().slice(0, 8)}` } as typeof masterJobTable.$inferInsert).returning();
    const actor = { userID: randomUUID(), companyID: companyId, role: "user" };
    await masterJobContainerPlanService.takeBoxes(mj!.id, actor as never, [{ rowId: null, containerNumber: "MSKU6119029", type: "40' HC", tareKg: 2200, loadingDay: "2026-12-30" }]);
    const [row] = await masterJobPlannedContainerRepository.list(mj!.id, companyId);
    expect(row).toMatchObject({ containerNumber: "MSKU6119029", tareKg: 2200, vgmKg: null, loadingDay: "2026-12-30" });
    await masterJobContainerPlanService.takeBoxes(mj!.id, actor as never, [{ rowId: row!.id, containerNumber: "MSKU6119029", type: "40' HC", vgmKg: 18000 }]);
    expect(await masterJobPlannedContainerRepository.list(mj!.id, companyId)).toMatchObject([{ containerNumber: "MSKU6119029", tareKg: 2200, vgmKg: 18000 }]);
  });
});

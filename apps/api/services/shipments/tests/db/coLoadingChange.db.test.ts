import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";

import { db } from "../../db/db";
import { ChangedMeanwhile } from "../../lib/coLoadingMeanwhile";
import { coLoadingBoxCostRepository as costs } from "../../repositories/coLoadingBoxCost.repository";
import { coLoadingChangeRepository as history } from "../../repositories/coLoadingChange.repository";
import { coLoadingSailingRepository as sailingRepo } from "../../repositories/coLoadingSailing.repository";
import { coLoadingServiceRepository as services } from "../../repositories/coLoadingService.repository";
import { coLoadingSettingRepository as settings } from "../../repositories/coLoadingSetting.repository";
import { coLoadingBoxCostChangeTable as costChanges } from "../../schemas/coLoadingBoxCost.schema";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";

// What the decisions of 29 Dec 2026 rest on in the database (migration 0010): the history kept in the
// transaction of each change, the figures a sailing leaves with, and "Costs checked". Runs only under
// `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const JANA = { id: randomUUID(), name: "Jana" };
const newService = async (companyId: string) => {
  const [row] = await db.insert(coLoadingServiceTable).values({ companyId, name: `Import ${randomUUID().slice(0, 8)}`, serviceName: "ISHA", direction: "import", mode: "sea_lcl", inlandWeightKg: 18000 }).returning();
  return row!;
};
const newSailing = async (companyId: string, serviceId: string) => {
  const [row] = await db.insert(sailings).values({ companyId, serviceId, vessel: "WEEK 53", voyage: "", pol: "", pod: "", hub: "", containerType: "40' HC", containerCount: 1, departureDate: "2027-01-01" }).returning();
  return row!;
};
const kinds = async (companyId: string, serviceId: string | null) => (await history.list(companyId, serviceId)).map((c) => c.kind);
const setStage = (id: string, companyId: string, stage: string) =>
  sailingRepo.setStageRecorded(id, companyId, stage, JANA, (now) => ({ kind: "stage", oldAmount: null, newAmount: null, oldNote: now, newNote: stage }), { cancelledStatus: "Cancelled", markLoaded: () => false });

describe("the history of a service", () => {
  it("keeps who closed it once it is reopened, and nothing for one that stands so already", async () => {
    const companyId = randomUUID();
    const s = await newService(companyId);
    const closed = await services.setClosed(s.id, companyId, true, JANA);
    expect(closed).toMatchObject({ closedByName: "Jana" });
    expect(await services.setClosed(s.id, companyId, true, { id: randomUUID(), name: "Petr" })).toMatchObject({ closedByName: "Jana" });
    expect(await services.setClosed(s.id, companyId, false, { id: null, name: "Petr" })).toMatchObject({ closedAt: null, closedByName: "" });
    expect((await history.list(companyId, s.id)).map((c) => [c.kind, c.changedByName])).toEqual([["reopened", "Petr"], ["closed", "Jana"]]);
    expect(await services.setClosed(s.id, randomUUID(), true, JANA)).toBeNull();
    expect(await kinds(randomUUID(), s.id)).toEqual([]);
  });

  it("keeps the fields an edit changed, money without its figures, and nothing for a refused save", async () => {
    const companyId = randomUUID();
    const s = await newService(companyId);
    await services.setInlandWeight(s.id, companyId, 20000, 18000, JANA);
    await services.setInlandWeight(s.id, companyId, 20000, 20000, JANA);
    await services.setTransit(s.id, companyId, 25, null, undefined, JANA);
    await services.setMoney(s.id, companyId, { defaultBoxCosts: null, minEarningPerWm: 80 }, JANA);
    await services.setMoney(s.id, companyId, { defaultBoxCosts: null, minEarningPerWm: 80 }, JANA);
    await expect(services.setInlandWeight(s.id, companyId, 1000, 18000, JANA)).rejects.toBeInstanceOf(ChangedMeanwhile);
    const kept = await history.list(companyId, s.id);
    expect(kept.map((c) => [c.kind, c.oldValue, c.newValue])).toEqual([["money", "", ""], ["transit_days", "", "25"], ["inland_weight", "18000", "20000"]]);
  });

  it("names a removed sailing, and keeps nothing when the removal is refused", async () => {
    const companyId = randomUUID();
    const s = await newService(companyId);
    const x = await newSailing(companyId, s.id);
    await expect(sailingRepo.removeJudged(x.id, companyId, JANA, () => { throw new Error("refused"); })).rejects.toThrow("refused");
    expect(await kinds(companyId, s.id)).toEqual([]);
    await sailingRepo.removeJudged(x.id, companyId, JANA, () => undefined);
    expect(await history.list(companyId, s.id)).toMatchObject([{ kind: "sailing_removed", oldValue: "WEEK 53, departure 01.01.2027", changedByName: "Jana" }]);
  });
});

it("keeps the settings' changes apart from the services' and per company", async () => {
  const companyId = randomUUID();
  await settings.savePlanningPct(companyId, 90, JANA);
  await settings.savePlanningPct(companyId, 90, JANA);
  await settings.saveWaitingFrom(companyId, "2026-12-01", JANA, 85);
  await settings.saveChecklist(companyId, "import", ["A"], JANA, 85);
  const kept = await history.list(companyId, null);
  expect(kept.map((c) => c.kind)).toEqual(["checklist_import", "waiting_from", "planning_pct"]);
  expect(kept[2]).toMatchObject({ oldValue: "85", newValue: "90", serviceId: null, changedByName: "Jana" });
  expect(await kinds(randomUUID(), null)).toEqual([]);
});

describe("the figures a sailing leaves with", () => {
  it("are kept on leaving, stay through Arrived whatever changes, and go when it is set back", async () => {
    const companyId = randomUUID();
    const s = await newService(companyId);
    const x = await newSailing(companyId, s.id);
    expect(await setStage(x.id, companyId, "closed")).toMatchObject({ leftPlanningPct: null, leftInlandWeightKg: null });
    // No settings row: the starting share.
    expect(await setStage(x.id, companyId, "departed")).toMatchObject({ leftPlanningPct: 85, leftInlandWeightKg: 18000 });
    await settings.savePlanningPct(companyId, 70, JANA);
    await services.setInlandWeight(s.id, companyId, null, undefined, JANA);
    expect(await setStage(x.id, companyId, "arrived")).toMatchObject({ leftPlanningPct: 85, leftInlandWeightKg: 18000 });
    expect(await setStage(x.id, companyId, "open")).toMatchObject({ leftPlanningPct: null, leftInlandWeightKg: null });
    expect(await setStage(x.id, companyId, "departed")).toMatchObject({ leftPlanningPct: 70, leftInlandWeightKg: null });
  });
});

describe("Costs checked", () => {
  it("is kept once for the date shown, refused for another, and kept again after the next move", async () => {
    const companyId = randomUUID();
    const x = await newSailing(companyId, (await newService(companyId)).id);
    const rows = async () => (await db.select().from(costChanges).where(and(eq(costChanges.companyId, companyId), eq(costChanges.kind, "costs_checked")))).map((c) => c.newNote);
    expect(await costs.setChecked(x.id, companyId, "2026-12-30", JANA)).toBe("moved");
    expect(await costs.setChecked(x.id, companyId, "2027-01-01", JANA)).toBe("done");
    expect(await costs.setChecked(x.id, companyId, "2027-01-01", JANA)).toBe("done");
    expect(await rows()).toEqual(["2027-01-01"]);
    await db.insert(costChanges).values({ companyId, sailingId: x.id, containerNo: 0, kind: "departure", oldNote: "2026-12-30", newNote: "2027-01-01" });
    expect(await costs.setChecked(x.id, companyId, "2027-01-01", JANA)).toBe("done");
    expect(await rows()).toHaveLength(2);
    expect(await costs.setChecked(x.id, randomUUID(), "2027-01-01", JANA)).toBe("gone");
  });
});

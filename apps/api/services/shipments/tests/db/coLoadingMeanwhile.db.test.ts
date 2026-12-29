import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { db } from "../../db/db";
import { DEFAULT_CHECKLIST } from "../../lib/coLoadingLog";
import { ChangedMeanwhile } from "../../lib/coLoadingMeanwhile";
import { coLoadingServiceRepository as services } from "../../repositories/coLoadingService.repository";
import { coLoadingSettingRepository as settings } from "../../repositories/coLoadingSetting.repository";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";

// A save of a service or of the company's Co-Loading settings over a colleague's change since the dialog
// opened, against the shipments database: refused, nothing written, and of two at one moment only one
// goes through - also when the company has no settings row yet. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const USER = { id: randomUUID(), name: "Jana" };
const newService = async (companyId: string) => {
  const [row] = await db
    .insert(coLoadingServiceTable)
    .values({ companyId, name: `Import ${randomUUID().slice(0, 8)}`, serviceName: "ISHA", direction: "import", mode: "sea_lcl", transitDays: 18, hubDays: 3 })
    .returning();
  return row!;
};
/** Of two saves at one moment: how many went through, and that the other was refused as changed meanwhile. */
const oneOfTwo = async (saves: Promise<unknown>[]) => {
  const done = await Promise.allSettled(saves);
  const refused = done.filter((d) => d.status === "rejected");
  expect(refused).toHaveLength(1);
  expect((refused[0] as PromiseRejectedResult).reason).toBeInstanceOf(ChangedMeanwhile);
};

describe("a service saved over a colleague's change", () => {
  it("is refused for each of its dialogs, and written when it stands as shown", async () => {
    const companyId = randomUUID();
    const s = await newService(companyId);
    const values = { name: s.name, serviceName: s.serviceName, frequency: s.frequency, direction: s.direction, mode: s.mode, origin: s.origin, destination: s.destination, note: s.note };
    await expect(services.setTransit(s.id, companyId, 25, 3, { transitDays: 20, hubDays: 3 })).rejects.toBeInstanceOf(ChangedMeanwhile);
    await expect(services.setInlandWeight(s.id, companyId, 20000, 18000)).rejects.toBeInstanceOf(ChangedMeanwhile);
    await expect(services.setMoney(s.id, companyId, { defaultBoxCosts: null, minEarningPerWm: 50 }, USER, { defaultBoxCosts: null, minEarningPerWm: 80 })).rejects.toBeInstanceOf(ChangedMeanwhile);
    await expect(services.update(s.id, companyId, { ...values, note: "x" }, { expected: { ...values, name: "Old name" } })).rejects.toBeInstanceOf(ChangedMeanwhile);
    expect(await services.get(s.id, companyId)).toMatchObject({ transitDays: 18, inlandWeightKg: null, minEarningPerWm: null, note: "" });
    expect(await services.setInlandWeight(s.id, companyId, 20000, null)).toMatchObject({ inlandWeightKg: 20000 });
    expect(await services.setMoney(s.id, companyId, { defaultBoxCosts: null, minEarningPerWm: 50 }, USER, { defaultBoxCosts: null, minEarningPerWm: null })).toMatchObject({ minEarningPerWm: "50.00" });
    expect(await services.update(s.id, companyId, { ...values, note: "x" }, { expected: values })).toMatchObject({ note: "x" });
  });

  it("lets one of two at the same moment through", async () => {
    const companyId = randomUUID();
    const s = await newService(companyId);
    const shown = { transitDays: 18, hubDays: 3 };
    await oneOfTwo([services.setTransit(s.id, companyId, 20, 3, shown), services.setTransit(s.id, companyId, 25, 3, shown)]);
  });
});

describe("a part of the settings saved over a colleague's change", () => {
  it("is refused for a change to that part only", async () => {
    const companyId = randomUUID();
    // No row yet: the starting figures are what the dialog shows.
    await settings.savePlanningPct(companyId, 80, USER, 85);
    await expect(settings.savePlanningPct(companyId, 90, USER, 85)).rejects.toBeInstanceOf(ChangedMeanwhile);
    // The share changed; the day and the checklists did not.
    await settings.saveWaitingFrom(companyId, "2026-12-01", USER, 80, null);
    await settings.saveChecklist(companyId, "import", ["A"], USER, 80, [...DEFAULT_CHECKLIST]);
    await settings.saveChecklist(companyId, "export", ["B"], USER, 80, [...DEFAULT_CHECKLIST]);
    await expect(settings.saveChecklist(companyId, "import", ["C"], USER, 80, [...DEFAULT_CHECKLIST])).rejects.toBeInstanceOf(ChangedMeanwhile);
    await expect(settings.saveWaitingFrom(companyId, null, USER, 80, null)).rejects.toBeInstanceOf(ChangedMeanwhile);
    expect(await settings.get(companyId)).toMatchObject({ planningVolumePct: 80, waitingFrom: "2026-12-01", checklistImport: ["A"], checklistExport: ["B"] });
  });

  it("lets one of two first saves at the same moment through, and leaves no row for a refused one", async () => {
    const companyId = randomUUID();
    await oneOfTwo([settings.savePlanningPct(companyId, 80, USER, 85), settings.savePlanningPct(companyId, 90, USER, 85)]);
    const other = randomUUID();
    await expect(settings.saveWaitingFrom(other, "2026-12-01", USER, 85, "2026-11-01")).rejects.toBeInstanceOf(ChangedMeanwhile);
    expect(await settings.get(other)).toBeNull();
  });
});

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "../../db/db";
import { ChangedMeanwhile } from "../../lib/coLoadingMeanwhile";
import { coLoadingChangeRepository as history } from "../../repositories/coLoadingChange.repository";
import { coLoadingSailingRepository as repo } from "../../repositories/coLoadingSailing.repository";
import { coLoadingSettingRepository as settings } from "../../repositories/coLoadingSetting.repository";
import { coLoadingBoxCostChangeTable as record } from "../../schemas/coLoadingBoxCost.schema";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";
import { coLoadingSettingTable } from "../../schemas/coLoadingSetting.schema";
import { shipmentTable } from "../../schemas/shipment.schema";

// Migration 0034 and the SQL of Council Outlay 19, step 8, against the shipments database: the days a clear screening counts,
// what is kept as a box leaves and is loaded, and the sailings whose people are told of a match. Runs only under `encore test`.
const JANA = { id: randomUUID(), name: "Jana Nová" };
const newService = async (companyId: string, direction: "import" | "export") => (await db.insert(coLoadingServiceTable).values({ companyId, name: direction, serviceName: "ISHA", direction, mode: "sea_lcl" }).returning())[0]!;
const newSailing = async (companyId: string, more: Partial<typeof sailings.$inferInsert> = {}) => (await db.insert(sailings).values({ companyId, serviceId: randomUUID(), vessel: "WEEK 1", voyage: "", pol: "P", pod: "D", hub: "H", containerType: "40' HC", ...more }).returning())[0]!;
const newShipment = async (companyId: string) => (await db.insert(shipmentTable).values({ companyId, jobNumber: "CZ1", customer: "Alfa", tradeDirection: "Export", mrn: "26CZ6500001A2B3C47", customsOffice: "CZ650000" }).returning())[0]!;
const rows = async (sailingId: string) => (await db.select().from(record).where(eq(record.sailingId, sailingId))).map((r) => [r.kind, r.newNote, r.reason]);

describe("how long a clear screening counts", () => {
  it("is kept with its line in the record, not over a colleague's, and only from 30 to 365", async () => {
    const companyId = randomUUID();
    expect(await settings.saveScreeningDays(companyId, 180, JANA, 85, 365)).toMatchObject({ screeningValidDays: 180, planningVolumePct: 85 });
    await expect(settings.saveScreeningDays(companyId, 90, JANA, 85, 365)).rejects.toBeInstanceOf(ChangedMeanwhile);
    expect((await history.list(companyId, null)).map((c) => [c.kind, c.oldValue, c.newValue])).toEqual([["screening_days", "365", "180"]]);
    await expect(db.update(coLoadingSettingTable).set({ screeningValidDays: 10 }).where(eq(coLoadingSettingTable.companyId, companyId))).rejects.toThrow();
    expect(await settings.get(randomUUID())).toBeNull();
  });
});

describe("a box that leaves", () => {
  const change = { kind: "stage", oldAmount: null, newAmount: null, oldNote: "Closed for cargo", newNote: "Departed" };
  it("keeps how its parties stood, once, and why its export cargo went without an MRN", async () => {
    const companyId = randomUUID();
    const [x, s] = [await newSailing(companyId, { stage: "closed" }), await newShipment(companyId)];
    await repo.link(x.id, [s.id], companyId, JANA, () => "");
    const marks = { cancelledStatus: "Cancelled", markLoaded: () => true, loadedWords: "no export MRN on CZ1: promised", screeningProof: "Alfa (Customer): Clear 01.12.2026" };
    await repo.setStageRecorded(x.id, companyId, "departed", JANA, () => change, marks);
    expect((await rows(x.id)).sort()).toEqual([["load_state", "loaded", "no export MRN on CZ1: promised"], ["screening", "", "Alfa (Customer): Clear 01.12.2026"], ["stage", "Departed", ""]].sort());
    await repo.setStageRecorded(x.id, companyId, "arrived", JANA, () => ({ ...change, oldNote: "Departed", newNote: "Arrived" }), { ...marks, markLoaded: () => false });
    expect((await rows(x.id)).filter(([kind]) => kind === "screening")).toHaveLength(1);
  });

  it("marks by hand with the words, and reads the customs facts of its cargo", async () => {
    const companyId = randomUUID();
    const [x, s] = [await newSailing(companyId), await newShipment(companyId)];
    await repo.link(x.id, [s.id], companyId, JANA, () => "");
    await repo.setLoadStates(x.id, [s.id], companyId, "loaded", JANA, undefined, undefined, undefined, "no export MRN on CZ1: system down");
    expect(await rows(x.id)).toEqual([["load_state", "loaded", "no export MRN on CZ1: system down"]]);
    expect((await repo.boxShipments(x.id, companyId))[0]).toMatchObject({ mrn: "26CZ6500001A2B3C47", customsOffice: "CZ650000" });
    expect((await repo.partiesOf([x.id], companyId))[0]!.linkedAt).toBeInstanceOf(Date);
  });
});

it("tells of a match on sailings not finished: an import box until it is devanned, an export box until it arrives", async () => {
  const companyId = randomUUID();
  const [imp, exp] = [await newService(companyId, "import"), await newService(companyId, "export")];
  for (const stage of ["open", "departed", "arrived", "devanned"]) for (const s of [imp, exp]) await newSailing(companyId, { serviceId: s.id, stage, vessel: `${s.name} ${stage}` });
  await newSailing(companyId, { serviceId: imp.id, vessel: "removed", deletedAt: new Date() });
  expect((await repo.notFinished(companyId)).map((s) => s.vessel).sort()).toEqual(["export departed", "export open", "import arrived", "import departed", "import open"]);
  expect(await repo.notFinished(randomUUID())).toEqual([]);
});

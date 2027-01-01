import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "../../db/db";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { coLoadingChangeRepository as history } from "../../repositories/coLoadingChange.repository";
import { coLoadingLogRepository as logRepo } from "../../repositories/coLoadingLog.repository";
import { coLoadingSailingRepository as repo } from "../../repositories/coLoadingSailing.repository";
import { coLoadingSettingRepository as settings } from "../../repositories/coLoadingSetting.repository";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { shipmentTable } from "../../schemas/shipment.schema";

// Migration 0036 against the shipments database (Council Outlay 19, step 10): a cancelled sailing stays in the record and is
// in no list, where the rest of a shipment loaded in part went, and the checklist's due days. Runs only under `encore test`.
const JANA = { id: randomUUID(), name: "Jana Nová" };
const newSailing = async (companyId: string, serviceId: string, vessel = "WEEK 51") => (await db.insert(sailings).values({ companyId, serviceId, vessel, voyage: "", pol: "P", pod: "D", hub: "H", containerType: "40' HC" }).returning())[0]!;
const newShipment = async (companyId: string) => (await db.insert(shipmentTable).values({ companyId, jobNumber: "CZ1", customer: "Alfa", tradeDirection: "Import", pcs: "10" }).returning())[0]!;
const ok = () => undefined;

describe("a cancelled sailing", () => {
  it("is found only as a kept one, with who cancelled it and why, in the service's record too", async () => {
    const [companyId, serviceId] = [randomUUID(), randomUUID()];
    const s = await newSailing(companyId, serviceId);
    const other = await newSailing(companyId, serviceId, "WEEK 52");
    expect(await repo.cancelJudged(s.id, randomUUID(), JANA, "x", ok)).toBeNull();
    const seen: unknown[] = [];
    expect(await repo.cancelJudged(s.id, companyId, JANA, "Blank sailing", (...a) => void seen.push(a))).toEqual({ masterJob: null, costedContainers: [] });
    expect(seen).toEqual([["open", 0, 0]]);
    expect(await repo.get(s.id, companyId)).toBeNull();
    expect((await repo.listByService(serviceId, companyId)).map((r) => r.id)).toEqual([other.id]);
    expect(await repo.getKept(s.id, companyId)).toMatchObject({ cancelledByName: "Jana Nová", cancelReason: "Blank sailing", cancelledAt: expect.any(Date) });
    expect([await repo.getKept(s.id, randomUUID()), await repo.getKept("x", companyId)]).toEqual([null, null]);
    expect((await repo.cancelledOf([serviceId], companyId, 10)).map((r) => r.id)).toEqual([s.id]);
    expect([await repo.cancelledOf([serviceId], companyId, 10, new Date(Date.now() + 60_000)), await repo.cancelledOf([serviceId], randomUUID(), 10), await repo.cancelledOf([], companyId, 10)]).toEqual([[], [], []]);
    expect((await history.list(companyId, serviceId)).map((c) => [c.kind, c.newValue])).toEqual([["sailing_cancelled", "Blank sailing"]]);
    expect((await logRepo.sailingChanges(s.id, companyId)).map((c) => [c.kind, c.newNote])).toEqual([["cancelled", "Blank sailing"]]);
    // A second time there is nothing to cancel.
    expect(await repo.cancelJudged(s.id, companyId, JANA, "x", ok)).toBeNull();
  });

  it("sees what is still on it under its lock, and stays as it was when that refuses it", async () => {
    const companyId = randomUUID();
    const [s, shipment] = [await newSailing(companyId, randomUUID()), await newShipment(companyId)];
    await db.insert(links).values({ companyId, sailingId: s.id, shipmentId: shipment.id });
    await expect(
      repo.cancelJudged(s.id, companyId, JANA, "x", (_stage, linked) => {
        if (linked > 0) throw new Error(`still ${linked}`);
      }),
    ).rejects.toThrow("still 1");
    expect(await repo.get(s.id, companyId)).toMatchObject({ cancelledAt: null, cancelReason: "" });
    // Sent to the waiting list with the reason: its customer is still to be told.
    expect(await repo.unlinkMany(s.id, [shipment.id], companyId, JANA, () => "Blank sailing", "cancelled")).toBeTruthy();
    expect((await logRepo.noticeLinks(s.id, companyId))[0]).toMatchObject({ removedReason: "cancelled", removedNote: "Blank sailing" });
  });
});

describe("the rest of a shipment loaded in part", () => {
  it("is kept on the link and named on the sailing it goes on; open again when that one is cancelled or the mark is taken back", async () => {
    const [companyId, serviceId] = [randomUUID(), randomUUID()];
    const [s, next, shipment] = [await newSailing(companyId, serviceId), await newSailing(companyId, serviceId, "WEEK 52"), await newShipment(companyId)];
    await db.insert(links).values({ companyId, sailingId: s.id, shipmentId: shipment.id, loadState: "loaded", loadedColli: 6 });
    const say = (decision: string, toSailingId: string | null, company = companyId) => repo.setRest(s.id, shipment.id, company, { decision, toSailingId, note: "n" }, JANA, (_l, _f, to) => `words ${to?.vessel ?? "-"}`);
    expect(await say("sailing", next.id, randomUUID())).toBe(false);
    expect(await say("sailing", next.id)).toBe(true);
    expect((await repo.boxShipments(s.id, companyId))[0]!.rest).toMatchObject({ restDecision: "sailing", restSailingId: next.id, restSailing: "WEEK 52", restNote: "n", restByName: "Jana Nová" });
    expect(await repo.restsSaidFor(next.id, companyId)).toMatchObject([{ jobNumber: "CZ1", loadedColli: 6, fromSailingId: s.id, vessel: "WEEK 51" }]);
    expect(await repo.restsSaidFor(next.id, randomUUID())).toEqual([]);
    // A cancelled shipment sends no rest.
    await db.update(shipmentTable).set({ status: CANCELLED_STATUS }).where(eq(shipmentTable.id, shipment.id));
    expect(await repo.restsSaidFor(next.id, companyId)).toEqual([]);
    await db.update(shipmentTable).set({ status: "Booked" }).where(eq(shipmentTable.id, shipment.id));
    expect((await logRepo.sailingChanges(s.id, companyId)).map((c) => [c.kind, c.newNote])).toEqual([["rest", "words WEEK 52"]]);
    await repo.cancelJudged(next.id, companyId, JANA, "x", ok);
    expect((await repo.boxShipments(s.id, companyId))[0]!.rest?.restSailing ?? null).toBeNull();
    expect(await say("", null)).toBe(true);
    const [link] = await db.select().from(links).where(and(eq(links.companyId, companyId), eq(links.shipmentId, shipment.id)));
    expect(link).toMatchObject({ restDecision: "", restSailingId: null, restNote: "", restAt: null });
  });
});

describe("a mark of the cargo", () => {
  it("keeps the day it was given while only what was said of it is put right", async () => {
    const companyId = randomUUID();
    const [s, shipment] = [await newSailing(companyId, randomUUID()), await newShipment(companyId)];
    await db.insert(links).values({ companyId, sailingId: s.id, shipmentId: shipment.id });
    const given = async () => (await db.select().from(links).where(eq(links.shipmentId, shipment.id)))[0]!;
    await repo.setLoadStates(s.id, [shipment.id], companyId, "short_shipped", JANA, undefined, undefined, { shortReason: "no_space", shortNote: "", loadedColli: null, words: "" });
    const first = await given();
    await repo.setLoadStates(s.id, [shipment.id], companyId, "short_shipped", JANA, undefined, undefined, { shortReason: "late", shortNote: "truck", loadedColli: null, words: "" });
    expect(await given()).toMatchObject({ shortReason: "late", shortNote: "truck", loadStateAt: first.loadStateAt });
    await repo.setLoadStates(s.id, [shipment.id], companyId, "loaded", JANA);
    expect((await given()).loadStateAt!.getTime()).toBeGreaterThan(first.loadStateAt!.getTime());
  });
});

describe("who waits, and where a shipment was last", () => {
  it("names the customers on a service's waiting list, and the sailing a shipment came off last", async () => {
    const companyId = randomUUID();
    const make = async (customer: string, serviceName: string, company = companyId) => (await db.insert(shipmentTable).values({ companyId: company, jobNumber: `CZ${Math.random()}`, customer, serviceName, freightMode: "Sea Freight", loadType: "LCL", tradeDirection: "Import" }).returning())[0]!;
    const [waits, sails] = [await make("Alfa", "ISHA "), await make("Beta", "isha")];
    await make("Gama", "other");
    await make("Delta", "ISHA", randomUUID());
    const sailing = await newSailing(companyId, randomUUID());
    await db.insert(links).values({ companyId, sailingId: sailing.id, shipmentId: sails.id });
    expect(await repo.waitingCustomersOf("Isha", companyId)).toEqual([{ customer: "Alfa", customerId: null }]);
    expect(await repo.waitingCustomersOf(" ", companyId)).toEqual([]);
    expect(await repo.lastOffOf(waits.id, companyId)).toBeNull();
    await repo.unlinkMany(sailing.id, [sails.id], companyId, JANA, () => "Blank sailing", "cancelled");
    expect(await repo.lastOffOf(sails.id, companyId)).toEqual({ vessel: "WEEK 51", voyage: "", removedReason: "cancelled" });
    expect(await repo.lastOffOf(sails.id, randomUUID())).toBeNull();
  });
});

describe("the checklist's due days", () => {
  it("are kept with the list, one colleague's not written over, and a step taken off loses its day", async () => {
    const companyId = randomUUID();
    const due = (step: string, days: number) => ({ step, days, side: "before", from: "cutoff" });
    const save = (steps: string[], more?: Parameters<typeof settings.saveChecklist>[6]) => settings.saveChecklist(companyId, "export", steps, JANA, 85, undefined, more);
    await save(["VGM sent", "Seal"], { set: [due("VGM sent", 2), due("Seal", 1)], expected: [] });
    expect(await settings.get(companyId)).toMatchObject({ checklistExport: ["VGM sent", "Seal"], checklistExportDue: [due("VGM sent", 2), due("Seal", 1)], checklistImportDue: null });
    await expect(save(["VGM sent"], { set: [], expected: [] })).rejects.toThrow();
    // A page opened before there were due days sends none: the others stay.
    await save(["Seal"]);
    expect((await settings.get(companyId))!.checklistExportDue).toEqual([due("Seal", 1)]);
  });
});

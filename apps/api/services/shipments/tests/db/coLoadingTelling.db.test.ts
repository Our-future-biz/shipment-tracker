import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";

import { db } from "../../db/db";
import { coLoadingChangeRepository as history } from "../../repositories/coLoadingChange.repository";
import { coLoadingFillerCallRepository as calls } from "../../repositories/coLoadingFillerCall.repository";
import { coLoadingLogRepository as logRepo } from "../../repositories/coLoadingLog.repository";
import { coLoadingSailingRepository as sailingRepo } from "../../repositories/coLoadingSailing.repository";
import { coLoadingServiceRepository as services } from "../../repositories/coLoadingService.repository";
import { shipmentCustomerNoticeRepository as notices } from "../../repositories/shipmentCustomerNotice.repository";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";
import { shipmentTable } from "../../schemas/shipment.schema";

// Migration 0033 against the shipments database (Council Outlay 19, step 7): where a service's cargo is delivered to, which
// links ask for a booking confirmation, the notice of one, and the calls to customers not seen. Runs only under `encore test`.
const JANA = { id: randomUUID(), name: "Jana Nová" };
const newService = async (companyId: string) => (await db.insert(coLoadingServiceTable).values({ companyId, name: "Export", serviceName: "ISHA", frequency: "weekly", direction: "export", mode: "sea_lcl", pol: "P", pod: "D", hub: "H" } as typeof coLoadingServiceTable.$inferInsert).returning())[0]!;
const newSailing = async (companyId: string, vessel = "WEEK 51") => (await db.insert(sailings).values({ companyId, serviceId: randomUUID(), vessel, voyage: "", pol: "P", pod: "D", hub: "H", containerType: "40' HC" }).returning())[0]!;
const newShipment = async (companyId: string, more = {}) => (await db.insert(shipmentTable).values({ companyId, jobNumber: "CZ1", customer: "Alfa", tradeDirection: "Export", estimatedArrival: "2027-02-01", ...more }).returning())[0]!;

describe("where a service's cargo is delivered to", () => {
  it("is kept with its line in the record, not over a colleague's, nor on another company's service", async () => {
    const companyId = randomUUID();
    const s = await newService(companyId);
    expect(s.deliverTo).toBe("");
    expect((await services.setDeliverTo(s.id, companyId, "Sklad\nPraha", "", JANA))?.deliverTo).toBe("Sklad\nPraha");
    await expect(services.setDeliverTo(s.id, companyId, "Jinde", "", JANA)).rejects.toThrow();
    expect(await services.setDeliverTo(s.id, randomUUID(), "Jinde")).toBeNull();
    expect((await history.list(companyId, s.id)).map((c) => [c.kind, c.oldValue, c.newValue, c.changedByName])).toEqual([["deliver_to", "", "Sklad\nPraha", "Jana Nová"]]);
  });
});

describe("a link that asks for a booking confirmation", () => {
  it("is one made by hand, not one made by a move; the notice of it is a kind the database takes, with the ETA told", async () => {
    const companyId = randomUUID();
    const [s, later, shipment] = [await newSailing(companyId), await newSailing(companyId, "WEEK 52"), await newShipment(companyId)];
    await db.insert(links).values({ companyId, sailingId: s.id, shipmentId: shipment.id, toConfirm: true });
    expect((await logRepo.noticeLinks(s.id, companyId))[0]).toMatchObject({ shipmentId: shipment.id, toConfirm: true, consigneeId: null });
    const written = await notices.createForShipments(companyId, [{ shipmentId: shipment.id, kind: "booking_confirmed", channel: "email", toldTo: "Alfa", subject: "", note: "", toldById: JANA.id, etaPod: "2027-02-05" }], new Map());
    expect(written).toHaveLength(1);
    expect((await notices.ofKinds([shipment.id], ["booking_confirmed"], companyId))[0]).toMatchObject({ kind: "booking_confirmed", etaPod: "2027-02-05" });
    expect(later.id).not.toBe(s.id);
    expect((await sailingRepo.sailingsOf([shipment.id], companyId))[0]!.sailingId).toBe(s.id);
  });

  it("reads what its message is written from, of its own company only", async () => {
    const companyId = randomUUID();
    const shipment = await newShipment(companyId, { customerReference: "PO-7", customerPic: "Petr" });
    expect(await logRepo.messageShipments([shipment.id], companyId)).toMatchObject([{ jobNumber: "CZ1", customerReference: "PO-7", customerPic: "Petr", estimatedArrival: "2027-02-01" }]);
    expect(await logRepo.messageShipments([shipment.id], randomUUID())).toEqual([]);
  });
});

describe("the calls to a service's customers not seen", () => {
  it("give the latest to each, of the company's own service only", async () => {
    const [companyId, serviceId, a, b] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const call = (customerId: string, note: string) => calls.add(companyId, { serviceId, customerId, note, calledById: JANA.id, calledByName: JANA.name });
    await call(a, "first");
    await call(a, "second");
    await call(b, "other");
    const latest = await calls.latestOf(serviceId, companyId);
    expect([latest.get(a)?.note, latest.get(b)?.note]).toEqual(["second", "other"]);
    expect((await calls.latestOf(serviceId, randomUUID())).size).toBe(0);
    expect((await calls.latestOf(randomUUID(), companyId)).size).toBe(0);
  });
});

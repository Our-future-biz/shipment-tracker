import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

const { EVA } = vi.hoisted(() => ({ EVA: "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a03" }));
vi.mock("~encore/clients", () => {
  const users = [{ id: EVA, name: "Eva", displayName: "Eva", email: "eva@test.cz" }];
  return {
    auth: { usersList: async () => ({ users }), userLookup: async () => ({ users }), companyUsers: async () => ({ users }) },
    customers: {},
    invoicing: { _internalCustomsInvoiceJobs: async () => ({ shipmentIds: [] }) },
    trucking: {},
    quotes: {},
    warehouse: { _internalPickupPlates: async () => ({ plates: [] }) },
  };
});
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));

import { db } from "../../db/db";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { masterJobDocumentTable } from "../../schemas/masterJobDocument.schema";
import { shipmentAttachmentTable } from "../../schemas/shipmentAttachment.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { masterJobDocumentService as service } from "../../services/masterJobDocument.service";
import { shipmentService } from "../../services/shipment.service";

// A master job's papers, its shipments' papers and the shipments likely to go on it, against the database (Council Outlay 17, step 6).

const SEA = { freightMode: "Sea Freight", tradeDirection: "Import", loadType: "Consolidation" };
const ROUTE = { pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)" };

async function house(companyId: string, jobNumber: string, over: object = {}) {
  const [s] = await db.insert(shipmentTable).values({ companyId, jobNumber, ...SEA, ...ROUTE, ...over }).returning();
  return s!;
}
const master = (companyId: string, over: object = {}) => masterJobRepository.createWithMczNumber(companyId, "", { ...SEA, ...ROUTE, ...over });
const filed = async (companyId: string, masterJobId: string, documentType: string, fileName: string) => {
  await db.insert(masterJobDocumentTable).values({ companyId, masterJobId, documentType, fileName, fileSize: 1, fileType: "application/pdf", storageKey: randomUUID(), uploadedById: EVA });
};
const list = (companyId: string, more: object = {}) => shipmentService.list(companyId, { limit: 50, offset: 0, sortDirection: "desc", ...more });

describe("the booking on the master job", () => {
  it("is each shipment's, on its page and in the list, but not a Short-shipped one's nor another company's", async () => {
    const companyId = randomUUID();
    const mj = await master(companyId);
    const [a, behind, alone] = [await house(companyId, "CZLCL1", { masterJobId: mj.id }), await house(companyId, "CZLCL2", { masterJobId: mj.id }), await house(companyId, "CZLCL3")];
    await filed(companyId, mj.id, "Booking confirmation", "booking.pdf");
    await filed(companyId, mj.id, "Seafreight Charges", "carrier.pdf");
    await filed(companyId, mj.id, "Master Bill of Lading", "mbl.pdf");
    const [sailing] = await db.insert(sailings).values({ companyId, serviceId: randomUUID(), vessel: "ALFA", voyage: "1", ...ROUTE, hub: "Hamburg", containerType: "40' HC", masterJobId: mj.id }).returning();
    await db.insert(links).values({ companyId, sailingId: sailing!.id, shipmentId: behind.id, loadState: "short_shipped" });

    const types = new Map((await list(companyId)).data.map((s) => [s.jobNumber, s.documentTypes]));
    expect([types.get("CZLCL1"), types.get("CZLCL2"), types.get("CZLCL3")]).toEqual([["Booking confirmation"], [], []]);
    expect((await shipmentService.get(a.id, companyId)).documentTypes).toEqual(["Booking confirmation"]);

    const papers = await service.papersForShipment(a.id, companyId);
    expect([papers.mczNumber, papers.documents.map((d) => d.fileName)]).toEqual([mj.mczNumber, ["booking.pdf", "mbl.pdf"]]);
    for (const none of [behind, alone]) expect(await service.papersForShipment(none.id, companyId)).toEqual({ masterJobId: null, mczNumber: "", documents: [] });
    await expect(service.papersForShipment(a.id, randomUUID())).rejects.toThrow("Shipment not found");
  });
});

it("the papers grid reads the shipments' own files, and no other company may", async () => {
  const companyId = randomUUID();
  const mj = await master(companyId);
  const [a, b] = [await house(companyId, "CZLCL1", { masterJobId: mj.id }), await house(companyId, "CZLCL2", { masterJobId: mj.id })];
  const add = (shipmentId: string, documentType: string, more: object = {}) =>
    db.insert(shipmentAttachmentTable).values({ companyId, shipmentId, documentType, fileName: `${documentType}.pdf`, fileSize: 1, fileType: "application/pdf", storageKey: randomUUID(), ...more });
  await add(a.id, "Invoice");
  await add(a.id, "Packing list", { customsStatus: "declined" });
  await add(b.id, "Bill of Lading");
  await add(b.id, "Invoice", { deletedAt: new Date() });
  const grid = new Map((await service.housePapers(mj.id, companyId)).map((h) => [h.shipmentId, [h.bill.state, h.invoice.state, h.packingList.state, h.customs.state]]));
  expect(grid.get(a.id)).toEqual(["missing", "received", "declined", "missing"]);
  expect(grid.get(b.id)).toEqual(["received", "missing", "missing", "missing"]);
  await expect(service.housePapers(mj.id, randomUUID())).rejects.toThrow("Master job not found");
});

describe("the shipments likely to go on a master job", () => {
  it("come first: on none, of its kind, on its route; the others stay listed after them", async () => {
    const companyId = randomUUID();
    const [mj, other] = [await master(companyId), await master(companyId)];
    await house(companyId, "SAME ROUTE", { pol: "SHANGHAI PORT (CNSHA)" });
    await house(companyId, "NO MODE", { freightMode: "", loadType: "" });
    await house(companyId, "OTHER ROUTE", { pol: "Ningbo (CNNGB)" });
    await house(companyId, "FULL LOAD", { loadType: "Full Load" });
    await house(companyId, "BY RAIL", { freightMode: "Rail Freight" });
    await house(companyId, "EXPORT", { tradeDirection: "Export" });
    await house(companyId, "CANCELLED", { status: CANCELLED_STATUS });
    await house(companyId, "ON ANOTHER", { masterJobId: other.id });
    await house(companyId, "ON IT", { masterJobId: mj.id });
    const jobs = async (more: object = {}) => (await list(companyId, { notOnMasterJob: mj.id, likelyFirst: true, ...more })).data.map((s) => s.jobNumber);
    expect(await jobs()).toEqual(["NO MODE", "SAME ROUTE", "OTHER ROUTE", "EXPORT", "BY RAIL", "FULL LOAD", "ON ANOTHER", "CANCELLED"]);
    expect([await jobs({ limit: 3 }), await jobs({ limit: 3, offset: 3 })]).toEqual([["NO MODE", "SAME ROUTE", "OTHER ROUTE"], ["EXPORT", "BY RAIL", "FULL LOAD"]]);
    expect(await jobs({ search: "route" })).toEqual(["SAME ROUTE", "OTHER ROUTE"]);
    // Without it, the newest first as before.
    expect((await jobs({ likelyFirst: false }))[0]).toBe("ON ANOTHER");
  });
  it("a master job that says nothing lists those on none first, by the kind of those on it", async () => {
    const companyId = randomUUID();
    const bare = await master(companyId, { pol: "", pod: "", freightMode: "", loadType: "" });
    const other = await master(companyId);
    await house(companyId, "ON IT", { masterJobId: bare.id });
    await house(companyId, "FREE");
    await house(companyId, "FULL LOAD", { loadType: "Full Load" });
    await house(companyId, "ON ANOTHER", { masterJobId: other.id });
    expect((await list(companyId, { notOnMasterJob: bare.id, likelyFirst: true })).data.map((s) => s.jobNumber)).toEqual(["FREE", "FULL LOAD", "ON ANOTHER"]);
  });
});

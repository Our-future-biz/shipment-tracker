import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

// The papers between us and the handling agents, against the shipments database. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).
import { db } from "../../db/db";
import { coLoadingAgentFileRepository as repo } from "../../repositories/coLoadingAgentFile.repository";
import { queueWaiting } from "../../repositories/coLoadingAgentQueue.repository";
import { coLoadingAgentCargoTable as cargo } from "../../schemas/coLoadingAgentCargo.schema";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { coLoadingServiceTable as services } from "../../schemas/coLoadingService.schema";
import { masterJobTable } from "../../schemas/masterJob.schema";
import { masterJobDocumentTable } from "../../schemas/masterJobDocument.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentAttachmentTable } from "../../schemas/shipmentAttachment.schema";

const DAY = new Date(Date.now() - 86_400_000);
const pass = () => undefined;
let n = 0;
const doc = (companyId: string, documentType: string) => ({ companyId, documentType, fileName: `${documentType}.pdf`, fileType: "application/pdf", fileSize: 5, storageKey: randomUUID() });

/** A box with a Master Job, holding one shipment of the agent's and one of nobody's. */
async function world() {
  const [companyId, agent, by] = [randomUUID(), randomUUID(), { id: randomUUID(), name: "Wang" }];
  const [service] = await db.insert(services).values({ companyId, name: "Shanghai LCL", serviceName: `Shanghai ${companyId}`, direction: "import", mode: "sea_lcl", origin: "Shanghai", destination: "Prague", handlingAgentId: agent } as typeof services.$inferInsert).returning();
  const [mj] = await db.insert(masterJobTable).values({ companyId, mczNumber: `MCZF${Date.now()}${n++}` } as typeof masterJobTable.$inferInsert).returning();
  const [sailing] = await db.insert(sailings).values({ companyId, serviceId: service!.id, vessel: "MSC ANNA", voyage: "041E", pol: "Shanghai", pod: "Hamburg", hub: "", containerType: "40HC", containerCount: 1, masterJobId: mj!.id } as typeof sailings.$inferInsert).returning();
  const ship = async (agentId: string | null, boxed: boolean) => {
    const [s] = await db.insert(shipmentTable).values({ companyId, jobNumber: `CZF${Date.now()}${n++}`, tradeDirection: "Import", freightMode: "Sea Freight", agentId } as typeof shipmentTable.$inferInsert).returning();
    if (boxed) await db.insert(links).values({ companyId, sailingId: sailing!.id, shipmentId: s!.id } as typeof links.$inferInsert);
    return s!;
  };
  const send = (more: object = {}, judge: (sent: number) => void = pass) =>
    repo.add({ serviceId: service!.id, agentCustomerId: agent, sailingId: sailing!.id, shipmentId: null, kind: "manifest", note: "", fileName: "m.pdf", fileType: "application/pdf", fileSize: 5, sha256: "a", storageKey: randomUUID(), ...more }, companyId, by, DAY, judge);
  return { companyId, agent, by, service: service!, sailing: sailing!, mj: mj!, mine: await ship(agent, true), theirs: await ship(null, true), ship, send };
}

describe("a file of the agent's", () => {
  it("waits on its service once, counts by itself against the day, and is settled once", async () => {
    const w = await world();
    const id = (await w.send())!;
    expect(await w.send()).toBeNull();
    await w.send({ sha256: "b" }, (sent) => expect(sent).toBe(1));
    await expect(w.send({ sha256: "c" }, () => { throw new Error("limit"); })).rejects.toThrow("limit");
    expect(await db.transaction((tx) => queueWaiting(tx, w.service.id, w.companyId))).toBe(2);
    expect(await repo.list(w.companyId, { serviceId: w.service.id })).toMatchObject([{ id, vessel: "MSC ANNA", jobNumber: "", mczNumber: w.mj.mczNumber }, {}]);
    expect(await repo.list(randomUUID(), { serviceId: w.service.id })).toEqual([]);
    expect(await repo.list(w.companyId, { agentCustomerId: randomUUID() })).toEqual([]);
    expect(await repo.get(id, randomUUID())).toBeNull();
    const row = (await repo.get(id, w.companyId))!;
    const settle = (set: Parameters<typeof repo.settle>[3], expected = row.updatedAt.toISOString()) => repo.settle(id, w.companyId, expected, set, w.by);
    expect(await settle({ status: "accepted" }, new Date(0).toISOString())).toBe(false);
    expect((await Promise.all([settle({ status: "accepted" }), settle({ status: "withdrawn" })])).filter(Boolean)).toHaveLength(1);
  });

  it("may come again once the first is answered, and knows what it would replace", async () => {
    const w = await world();
    const first = (await repo.get((await w.send())!, w.companyId))!;
    await repo.settle(first.id, w.companyId, first.updatedAt.toISOString(), { status: "accepted" }, w.by);
    const again = (await repo.get((await w.send())!, w.companyId))!;
    expect(await repo.acceptedBefore(again, w.companyId)).toEqual([{ id: first.id, fileName: "m.pdf" }]);
    expect(await repo.acceptedBefore({ ...again, kind: "mbl" }, w.companyId)).toEqual([]);
    expect(await repo.acceptedBefore({ ...again, shipmentId: w.mine.id }, w.companyId)).toEqual([]);
  });
});

describe("whose papers they are", () => {
  it("are the named agent's, in its box or confirmed to it, while the service is open", async () => {
    const w = await world();
    const at = { agentCustomerId: w.agent, serviceId: w.service.id };
    expect(await repo.placeOfShipment(w.mine.id, w.companyId)).toEqual({ ...at, sailingId: w.sailing.id });
    expect(await repo.placeOfShipment(w.theirs.id, w.companyId)).toBeNull();
    expect(await repo.placeOfShipment(w.mine.id, randomUUID())).toBeNull();
    const [other, loose] = [await w.ship(randomUUID(), true), await w.ship(w.agent, false)];
    expect(await repo.placeOfShipment(other.id, w.companyId)).toBeNull();
    expect(await repo.placeOfShipment(loose.id, w.companyId)).toBeNull();
    await db.insert(cargo).values({ companyId: w.companyId, serviceId: w.service.id, agentCustomerId: w.agent, shipmentId: loose.id, status: "confirmed" } as typeof cargo.$inferInsert);
    expect(await repo.placeOfShipment(loose.id, w.companyId)).toEqual({ ...at, sailingId: null });
    expect(await repo.placeOfMasterJob(w.mj.id, w.companyId)).toEqual({ ...at, sailingId: w.sailing.id });
    await db.update(services).set({ closedAt: new Date() }).where(eq(services.id, w.service.id));
    expect(await repo.placeOfShipment(w.mine.id, w.companyId)).toBeNull();
    expect(await repo.placeOfMasterJob(w.mj.id, w.companyId)).toBeNull();
  });
});

describe("our documents the agent sees", () => {
  it("are those switched on, and only while each is there, fit to show, and the agent's", async () => {
    const w = await world();
    const file = async (shipmentId: string, type: string) => (await db.insert(shipmentAttachmentTable).values({ ...doc(w.companyId, type), shipmentId } as typeof shipmentAttachmentTable.$inferInsert).returning())[0]!;
    const [invoice, charges, foreign] = [await file(w.mine.id, "Invoice"), await file(w.mine.id, "Seafreight Charges"), await file(w.theirs.id, "Invoice")];
    const [mbl] = await db.insert(masterJobDocumentTable).values({ ...doc(w.companyId, "Master Bill of Lading"), masterJobId: w.mj.id } as typeof masterJobDocumentTable.$inferInsert).returning();
    const share = (documentId: string, of: { shipmentId: string } | { masterJobId: string }) => repo.share({ agentCustomerId: w.agent, shipmentId: null, masterJobId: null, documentId, ...of }, w.companyId, w.by);
    const seen = async (agent = w.agent, company = w.companyId) => (await repo.shown(company, { agentCustomerId: agent })).map((f) => f.documentId).sort();
    expect(await seen()).toEqual([]);
    expect([await share(invoice.id, { shipmentId: w.mine.id }), await share(invoice.id, { shipmentId: w.mine.id })]).toEqual([true, false]);
    // Even switched on by force, what we pay and another's paper stay hidden.
    await share(charges.id, { shipmentId: w.mine.id });
    await share(foreign.id, { shipmentId: w.theirs.id });
    await share(mbl!.id, { masterJobId: w.mj.id });
    expect(await seen()).toEqual([invoice.id, mbl!.id].sort());
    expect([await seen(randomUUID()), await seen(w.agent, randomUUID())]).toEqual([[], []]);
    expect(await repo.sharedOf({ shipmentId: w.mine.id }, w.agent, w.companyId)).toHaveLength(2);

    const one = (await repo.shown(w.companyId, { agentCustomerId: w.agent })).find((f) => f.documentId === invoice.id)!;
    expect(one).toMatchObject({ serviceId: w.service.id, sailingId: w.sailing.id, jobNumber: w.mine.jobNumber, documentType: "Invoice", sharedByName: "Wang" });
    expect(await repo.shown(w.companyId, { shareId: one.id })).toHaveLength(1);
    // The shipment goes to another agent, and back.
    await db.update(shipmentTable).set({ agentId: randomUUID() }).where(eq(shipmentTable.id, w.mine.id));
    expect(await seen()).toEqual([mbl!.id]);
    await db.update(shipmentTable).set({ agentId: w.agent }).where(eq(shipmentTable.id, w.mine.id));
    expect([await repo.unshare(invoice.id, w.companyId), await repo.unshare(invoice.id, w.companyId)]).toEqual([true, false]);
    expect(await repo.shown(w.companyId, { shareId: one.id })).toEqual([]);
    // Off, it can be switched on again; a deleted document is gone for the agent too.
    expect(await share(invoice.id, { shipmentId: w.mine.id })).toBe(true);
    await db.update(shipmentAttachmentTable).set({ deletedAt: new Date() }).where(eq(shipmentAttachmentTable.id, invoice.id));
    await db.update(services).set({ handlingAgentId: randomUUID() }).where(eq(services.id, w.service.id));
    expect(await seen()).toEqual([]);
  });
});

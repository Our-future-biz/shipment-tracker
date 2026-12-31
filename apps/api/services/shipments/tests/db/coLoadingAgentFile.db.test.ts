import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

// The papers between us and the handling agents, against the shipments database. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).
vi.mock("~encore/clients", () => ({ auth: { usersList: async () => ({ users: [] }), userLookup: async () => ({ users: [] }) }, customers: {}, invoicing: {}, quotes: {}, warehouse: {} }));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));
vi.mock("../../../../lib/outbox/serviceIdentity", () => ({ serviceActor: async () => ({ userID: "svc" }) }));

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
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";
import { coLoadingAgentFileService as service } from "../../services/coLoadingAgentFile.service";
import { coLoadingAgentRecordService as record } from "../../services/coLoadingAgentRecord.service";
import { coLoadingAgentActTable as acts } from "../../schemas/coLoadingAgentAct.schema";
import { agentFileBucket } from "../../storage/agentFileBucket";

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

  it("opens by its link while it waits, and once answered only while the service is still that agent's; its bytes are kept, a withdrawn one's not", async () => {
    const w = await world();
    const sent = async (sha256: string) => (await repo.get((await w.send({ sha256 }))!, w.companyId))!;
    const settle = (row: { id: string; updatedAt: Date }, set: Parameters<typeof repo.settle>[3]) => repo.settle(row.id, w.companyId, row.updatedAt.toISOString(), set, w.by);
    const [waits, refused, withdrawn] = [await sent("1"), await sent("2"), await sent("3")];
    await settle(refused, { status: "refused", refusedReason: "x" });
    await settle(withdrawn, { status: "withdrawn" });
    const opens = async () => (await Promise.all([waits, refused, withdrawn].map((r) => repo.openable(r.id, w.companyId)))).map((r) => r !== null);
    expect(await opens()).toEqual([true, true, false]);
    expect(await repo.openable(waits.id, randomUUID())).toBeNull();
    await db.update(services).set({ handlingAgentId: randomUUID() }).where(eq(services.id, w.service.id));
    expect(await opens()).toEqual([true, false, false]);
    expect(await repo.keptKeys([waits, refused, withdrawn].map((r) => r.storageKey).concat("stray"))).toEqual(new Set([waits.storageKey, refused.storageKey]));
    expect(await repo.keptKeys([])).toEqual(new Set());
  });

  it("is answered together with the line the agent reads, or not at all", async () => {
    const w = await world();
    const row = (await repo.get((await w.send())!, w.companyId))!;
    const actor = { userID: w.by.id, companyID: w.companyId, role: "manager" };
    const settle = async (tx: Parameters<typeof repo.settle>[5]) => void (await repo.settle(row.id, w.companyId, row.updatedAt.toISOString(), { status: "refused", refusedReason: "x" }, w.by, tx));
    const say = (sailingId: string) => record.answer(settle, { serviceId: w.service.id, agentCustomerId: w.agent, sailingId, text: "Refused" }, actor, w.by);
    await expect(say("no sailing")).rejects.toThrow();
    expect(await repo.get(row.id, w.companyId)).toMatchObject({ status: "waiting" });
    await say(w.sailing.id);
    expect(await repo.get(row.id, w.companyId)).toMatchObject({ status: "refused" });
    expect(await db.select().from(acts).where(eq(acts.companyId, w.companyId))).toMatchObject([{ side: "ours", did: "answered", agentText: "Refused", byName: "Wang" }]);
  });

  it("may come again once the first is answered, and knows what it would replace", async () => {
    const w = await world();
    const first = (await repo.get((await w.send())!, w.companyId))!;
    await repo.settle(first.id, w.companyId, first.updatedAt.toISOString(), { status: "accepted" }, w.by);
    const again = (await repo.get((await w.send())!, w.companyId))!;
    const elsewhere = { ...again, id: randomUUID(), shipmentId: w.mine.id };
    const before = await repo.acceptedBefore([again, elsewhere], w.companyId);
    expect(before.get(again.id)).toEqual([{ id: first.id, fileName: "m.pdf" }]);
    expect(before.get(elsewhere.id)).toEqual([]);
    expect((await repo.acceptedBefore([{ ...again, kind: "mbl" }], w.companyId)).get(again.id)).toEqual([]);
    expect(await repo.acceptedBefore([], w.companyId)).toEqual(new Map());
  });
});

describe("our answer to a file", () => {
  it("files it, and one it replaces stands for the paperwork no more: approved by customs, that is a manager's", async () => {
    const w = await world();
    const clerk = { userID: randomUUID(), companyID: w.companyId, role: "user" };
    const boss = { ...clerk, role: "manager" };
    const packing = async (fileName: string) => {
      const storageKey = randomUUID();
      await agentFileBucket.upload(storageKey, Buffer.from(fileName));
      const id = (await w.send({ shipmentId: w.mine.id, kind: "packing", fileName, sha256: fileName, storageKey }))!;
      return { id, at: (await repo.get(id, w.companyId))!.updatedAt.toISOString() };
    };
    const docs = async () => (await db.select().from(shipmentAttachmentTable).where(and(eq(shipmentAttachmentTable.shipmentId, w.mine.id), isNull(shipmentAttachmentTable.deletedAt))).orderBy(shipmentAttachmentTable.createdAt)).map((d) => [d.fileName, d.documentType, d.customsStatus]);
    const first = await packing("1.pdf");
    await service.accept(first.id, first.at, {}, clerk);
    await db.update(shipmentAttachmentTable).set({ customsStatus: "approved", customsReviewedAt: new Date() }).where(eq(shipmentAttachmentTable.shipmentId, w.mine.id));
    const second = await packing("2.pdf");
    await expect(service.accept(second.id, second.at, { how: "replace" }, clerk)).rejects.toMatchObject({ code: "permission_denied" });
    expect(await docs()).toEqual([["1.pdf", "Packing list", "approved"]]);
    expect((await repo.get(second.id, w.companyId))!.status).toBe("waiting");
    await service.accept(second.id, second.at, { how: "replace" }, boss);
    expect(await docs()).toEqual([["REPLACED – 1.pdf", "Other", ""], ["2.pdf", "Packing list", ""]]);
    const history = await db.select().from(shipmentAuditTable).where(and(eq(shipmentAuditTable.shipmentId, w.mine.id), eq(shipmentAuditTable.field, "documentReplaced")));
    expect(history).toMatchObject([{ oldValue: expect.stringMatching(/^1\.pdf \(Packing list\): approved/), newValue: "2.pdf (Packing list), sent by the handling agent" }]);
  });

  it("asks again when a colleague accepted another file of the kind at the same moment", async () => {
    const w = await world();
    const boss = { userID: randomUUID(), companyID: w.companyId, role: "manager" };
    const sent = async (kind: string, sha256: string, shipmentId: string | null) => {
      const storageKey = randomUUID();
      await agentFileBucket.upload(storageKey, Buffer.from(sha256));
      const id = (await w.send({ kind, fileName: `${sha256}.pdf`, sha256, storageKey, shipmentId }))!;
      return { id, at: (await repo.get(id, w.companyId))!.updatedAt.toISOString() };
    };
    // A shipment's papers take turns on the shipment, a box's on the place itself.
    for (const [kind, shipmentId] of [["packing", w.mine.id], ["mbl", null]] as const) {
      const two = [await sent(kind, `${kind}1`, shipmentId), await sent(kind, `${kind}2`, shipmentId)];
      const both = await Promise.allSettled(two.map((f) => service.accept(f.id, f.at, {}, boss)));
      expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(both.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "failed_precondition" } });
      const late = two[both.findIndex((r) => r.status === "rejected")]!;
      expect((await repo.get(late.id, w.companyId))!.status).toBe("waiting");
      await service.accept(late.id, late.at, { how: "add" }, boss);
      expect((await repo.get(late.id, w.companyId))!.status).toBe("accepted");
    }
  });

  it("files a box's paper on the Master Job, the earlier one set aside", async () => {
    const w = await world();
    const boss = { userID: randomUUID(), companyID: w.companyId, role: "manager" };
    for (const [i, name] of ["a.pdf", "b.pdf"].entries()) {
      const storageKey = randomUUID();
      await agentFileBucket.upload(storageKey, Buffer.from(name));
      const id = (await w.send({ kind: "mbl", fileName: name, sha256: name, storageKey }))!;
      await service.accept(id, (await repo.get(id, w.companyId))!.updatedAt.toISOString(), i ? { how: "replace" } : {}, boss);
    }
    const rows = await db.select().from(masterJobDocumentTable).where(eq(masterJobDocumentTable.masterJobId, w.mj.id)).orderBy(masterJobDocumentTable.createdAt);
    expect(rows.map((d) => [d.fileName, d.documentType])).toEqual([["REPLACED – a.pdf", "Other"], ["b.pdf", "Master Bill of Lading"]]);
  });

  it("is asked on the sailing the shipment is in now", async () => {
    const w = await world();
    const id = await w.send({ shipmentId: w.mine.id, kind: "packing", sailingId: null });
    const list = async () => (await repo.list(w.companyId, { serviceId: w.service.id })).find((f) => f.id === id)!;
    expect(await list()).toMatchObject({ sailingId: w.sailing.id, vessel: "MSC ANNA" });
    expect((await repo.get(id!, w.companyId))!.sailingId).toBe(w.sailing.id);
    // On a sailing of another service, which may be another agent's, it is named to nobody.
    const [other] = await db.insert(services).values({ ...w.service, id: randomUUID(), name: "Other lane", serviceName: `Other ${w.companyId}` }).returning();
    await db.update(sailings).set({ serviceId: other!.id }).where(eq(sailings.id, w.sailing.id));
    expect(await list()).toMatchObject({ sailingId: null, vessel: "" });
    await db.update(sailings).set({ serviceId: w.service.id }).where(eq(sailings.id, w.sailing.id));
    await db.update(links).set({ deletedAt: new Date() }).where(eq(links.shipmentId, w.mine.id));
    expect(await list()).toMatchObject({ sailingId: null, vessel: "", jobNumber: w.mine.jobNumber });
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

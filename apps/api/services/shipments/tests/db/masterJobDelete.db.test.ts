import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("~encore/clients", () => ({ auth: {}, customers: {}, invoicing: {}, quotes: {} }));

import { db } from "../../db/db";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobTable } from "../../schemas/masterJob.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { coLoadingBoxCostChangeTable } from "../../schemas/coLoadingBoxCost.schema";
import { coLoadingSailingTable } from "../../schemas/coLoadingSailing.schema";
import { coLoadingServiceTable } from "../../schemas/coLoadingService.schema";
import { masterJobContainerRepository } from "../../repositories/masterJobContainer.repository";
import { masterJobDocumentRepository } from "../../repositories/masterJobDocument.repository";

const JANA = { id: randomUUID(), name: "Jana Malá" };

// Deleting an empty master job against the shipments database. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db); a plain `vitest run` skips it.

const newJob = async (companyId: string) => masterJobRepository.createForCompany(companyId, { mczNumber: `MCZ${randomUUID().slice(0, 8)}` });

describe("deleting an empty master job", () => {
  it("deletes it as it was seen, not once a colleague changed it", async () => {
    const companyId = randomUUID();
    const seen = await newJob(companyId);
    const changed = await newJob(companyId);
    await db.update(masterJobTable).set({ vessel: "MSC ANNA", updatedAt: new Date(Date.now() + 5) }).where(eq(masterJobTable.id, changed.id));

    expect(await masterJobRepository.deleteEmpty(seen.id, companyId, JANA, seen.updatedAt.toISOString())).toMatchObject({ deleted: true });
    expect(await masterJobRepository.deleteEmpty(changed.id, companyId, JANA, changed.updatedAt.toISOString())).toMatchObject({ deleted: false, changed: true });
    // Without the day it was seen, as the Delete button asks: nothing hangs on it, so it goes.
    expect(await masterJobRepository.deleteEmpty(changed.id, companyId, JANA)).toMatchObject({ deleted: true });
  });

  it("keeps one with a shipment, and says there is none for another company", async () => {
    const companyId = randomUUID();
    const job = await newJob(companyId);
    await db.insert(shipmentTable).values({ companyId, jobNumber: "CZ00000001", masterJobId: job.id });
    expect(await masterJobRepository.deleteEmpty(job.id, companyId, JANA)).toMatchObject({ deleted: false, shipments: 1 });
    expect(await masterJobRepository.deleteEmpty(job.id, randomUUID(), JANA)).toBeNull();
  });

  it("takes it off its Co-Loading sailing, so the sailing's money is not read from a deleted one", async () => {
    const companyId = randomUUID();
    const job = await newJob(companyId);
    const [service] = await db.insert(coLoadingServiceTable).values({ companyId, name: "TEST", direction: "import", mode: "sea_lcl" }).returning();
    const [sailing] = await db.insert(coLoadingSailingTable).values({ companyId, serviceId: service!.id, vessel: "EVER TEST", pol: "CNSHA", pod: "DEHAM", hub: "CZPRG", containerType: "40HC", masterJobId: job.id }).returning();
    await masterJobRepository.deleteEmpty(job.id, companyId, JANA);
    expect((await db.select().from(coLoadingSailingTable).where(eq(coLoadingSailingTable.id, sailing!.id)))[0]!.masterJobId).toBeNull();
    expect(await db.select().from(coLoadingBoxCostChangeTable).where(eq(coLoadingBoxCostChangeTable.sailingId, sailing!.id))).toMatchObject([{ kind: "master_job", oldNote: job.mczNumber, newNote: "", changedByName: "Jana Malá" }]);
  });

  it("is brought back as it was, with its sailing - unless that one has got another meanwhile (fault 23)", async () => {
    const companyId = randomUUID();
    const [job, other] = [await newJob(companyId), await newJob(companyId)];
    const [service] = await db.insert(coLoadingServiceTable).values({ companyId, name: "TEST", direction: "import", mode: "sea_lcl" }).returning();
    const [sailing] = await db.insert(coLoadingSailingTable).values({ companyId, serviceId: service!.id, vessel: "EVER TEST", pol: "CNSHA", pod: "DEHAM", hub: "CZPRG", containerType: "40HC", masterJobId: job.id }).returning();
    const masterOfSailing = async () => (await db.select().from(coLoadingSailingTable).where(eq(coLoadingSailingTable.id, sailing!.id)))[0]!.masterJobId;

    const first = await masterJobRepository.deleteEmpty(job.id, companyId, JANA);
    expect(first!.undo).toMatchObject({ mczNumber: job.mczNumber, sailingIds: [sailing!.id] });
    // Another company's, or one deleted another time, is not touched.
    await masterJobRepository.restoreDeleted(job.id, randomUUID(), JANA, first!.undo!);
    await masterJobRepository.restoreDeleted(job.id, companyId, JANA, { ...first!.undo!, deletedAt: new Date(0) });
    expect(await masterJobRepository.getByIdForCompany(job.id, companyId)).toBeNull();
    expect(await masterJobRepository.restoreDeleted(job.id, companyId, JANA, first!.undo!)).toBe(true);
    expect(await masterJobRepository.getByIdForCompany(job.id, companyId)).toMatchObject({ mczNumber: job.mczNumber, deletedAt: null });
    expect(await masterOfSailing()).toBe(job.id);
    expect(await db.select().from(coLoadingBoxCostChangeTable).where(eq(coLoadingBoxCostChangeTable.sailingId, sailing!.id))).toHaveLength(2);

    const second = await masterJobRepository.deleteEmpty(job.id, companyId, JANA);
    await db.update(coLoadingSailingTable).set({ masterJobId: other.id }).where(eq(coLoadingSailingTable.id, sailing!.id));
    expect(await masterJobRepository.restoreDeleted(job.id, companyId, JANA, second!.undo!)).toBe(false);
    expect(await masterJobRepository.getByIdForCompany(job.id, companyId)).not.toBeNull();
    expect(await masterOfSailing()).toBe(other.id);
  });

  it("keeps one whose containers a colleague saved since, and takes no document once deleted", async () => {
    const companyId = randomUUID();
    const job = await newJob(companyId);
    const box = { containerNumber: "MSKU1234565", sealNumber: "", type: "", shipmentIds: [] };
    const paper = { masterJobId: job.id, fileName: "mbl.pdf", fileSize: 3, fileType: "application/pdf", storageKey: "k", documentType: "MBL", uploadedById: JANA.id };
    await new Promise((done) => setTimeout(done, 5));
    await db.transaction((tx) => masterJobContainerRepository.replaceInTurn(tx, job.id, companyId, [box]));
    expect(await masterJobRepository.deleteEmpty(job.id, companyId, JANA, job.updatedAt.toISOString())).toMatchObject({ deleted: false, changed: true });

    expect(await masterJobRepository.deleteEmpty(job.id, companyId, JANA)).toMatchObject({ deleted: true });
    expect(await masterJobDocumentRepository.addToLive(companyId, paper)).toBeNull();
    const live = await newJob(companyId);
    expect(await masterJobDocumentRepository.addToLive(companyId, { ...paper, masterJobId: live.id })).toMatchObject({ masterJobId: live.id });
    expect(await masterJobRepository.deleteEmpty(live.id, companyId, JANA)).toMatchObject({ deleted: false, documents: 1 });
  });
});

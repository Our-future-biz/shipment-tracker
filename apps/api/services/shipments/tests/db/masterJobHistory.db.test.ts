import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

const USER = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a03";
vi.mock("~encore/clients", () => ({
  auth: { userLookup: async () => ({ users: [{ id: USER, name: "Eva", email: "eva@test.cz" }] }), companyUsers: async () => ({ users: [] }), usersList: async () => ({ users: [{ id: USER, email: "eva@test.cz", displayName: "Eva" }] }) },
  customers: {},
  invoicing: {
    openInvoiceCount: async () => ({ count: 0 }),
    _internalInvoicedShipments: async () => ({ shipmentIds: [] }),
    _internalMasterJobShipmentLeft: async () => ({}),
    _internalPaidSupplierInvoices: async () => ({ invoiceNumbers: [], approvedNumbers: [] }),
  },
  trucking: {},
  quotes: {},
  warehouse: { _internalContainersOfMasterJobs: async () => ({ containers: [] }) },
}));
vi.mock("../../topics", () => ({ shipmentDeleted: { publish: vi.fn() }, shipmentPartiesChanged: { publish: vi.fn() } }));

import { db } from "../../db/db";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { NoteChangedMeanwhile } from "../../repositories/coLoadingLog.repository";
import { masterJobAbsenceCoverRepository } from "../../repositories/masterJobAbsenceCover.repository";
import { masterJobRepository } from "../../repositories/masterJob.repository";
import { masterJobHistoryRepository } from "../../repositories/masterJobHistory.repository";
import { masterJobChangeTable } from "../../schemas/masterJobChange.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { handOverService } from "../../services/handOver.service";
import { masterJobService } from "../../services/masterJob.service";
import { shipmentService } from "../../services/shipment.service";

// A master job's history and note against the shipments database (Council Outlay 17, step 4).

const linesOf = async (id: string, companyId: string, without: string[] = []) =>
  (await masterJobHistoryRepository.page(id, companyId, 50, null, without)).map((r) => [r.field, r.subject, r.oldValue, r.newValue]);

describe("a master job's history", () => {
  it("has a manager's hand-over with its reason, beside the change - and one that is Done is not listed for it", async () => {
    const companyId = randomUUID();
    const actor = { userID: USER, companyID: companyId, role: "manager" };
    const [mj, done] = [await masterJobRepository.createWithMczNumber(companyId, "eva@test.cz", { personInCharge: "jan@test.cz" }, undefined, USER), await masterJobRepository.createWithMczNumber(companyId, "", { personInCharge: "jan@test.cz" })];
    await db.insert(shipmentTable).values({ companyId, jobNumber: "CZLCL00000009", masterJobId: done.id, status: "Booked", invoicingStatus: "Invoiced" });
    const listed = await handOverService.jobsOf(companyId, "jan@test.cz");
    expect(listed).toMatchObject({ total: 0, masterJobsTotal: 1, masterJobs: [{ id: mj.id, jobNumber: mj.mczNumber }] });
    const asked = { shipmentIds: [], masterJobIds: [mj.id], handledBy: "eva@test.cz", reason: "Jan is ill" };
    expect(await handOverService.handOver(actor, asked)).toEqual({ changed: 0, skipped: [], masterJobsChanged: 1, masterJobsSkipped: [] });
    expect((await linesOf(mj.id, companyId)).slice(0, 2).sort()).toEqual([
      ["handOver", "", null, "jan@test.cz → eva@test.cz: Jan is ill"],
      ["personInCharge", "", "jan@test.cz", "eva@test.cz"],
    ]);
    expect((await handOverService.jobsOf(companyId, "jan@test.cz")).masterJobsTotal).toBe(0);
    // Another company's manager finds no such master job.
    expect((await handOverService.handOver({ ...actor, companyID: randomUUID() }, asked)).masterJobsSkipped).toMatchObject([{ mczNumber: "", why: "Master job not found" }]);
  });

  it("has the containers of a Full Load changed on a shipment's own page, and one line for a shipment deleted twice at once", async () => {
    const companyId = randomUUID();
    const mj = await masterJobRepository.createWithMczNumber(companyId, "", { loadType: "Full Load" }, undefined, USER);
    const [s] = await db.insert(shipmentTable).values({ companyId, jobNumber: "CZFCL00000001", loadType: "Full Load", masterJobId: mj.id }).returning();
    const save = (containers: object[]) => shipmentService.update(s!.id, companyId, { containers } as never, USER, "manager");
    const box = { containerNumber: "MSKU1234565", sealNumber: "S1", type: "40' HC" };
    await save([box]);
    await save([box]);
    await save([{ ...box, sealNumber: "S2" }]);
    await save([]);
    const gone = await Promise.allSettled([shipmentService.softDelete(s!.id, companyId, USER, "manager"), shipmentService.softDelete(s!.id, companyId, USER, "manager")]);
    expect(gone.map((g) => g.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await linesOf(mj.id, companyId)).slice(0, -1)).toEqual([
      ["shipmentDeleted", "CZFCL00000001", null, null],
      ["container", "MSKU1234565", "40' HC · seal S2 · CZFCL00000001", null],
      ["container", "MSKU1234565", "40' HC · seal S1 · CZFCL00000001", "40' HC · seal S2 · CZFCL00000001"],
      ["container", "MSKU1234565", null, "40' HC · seal S1 · CZFCL00000001"],
    ]);
  });

  it("has its creation, a save, its shipments and containers, and its deletion", async () => {
    const companyId = randomUUID();
    const mj = await masterJobRepository.createWithMczNumber(companyId, "eva@test.cz", {}, undefined, USER);
    const [s] = await db.insert(shipmentTable).values({ companyId, jobNumber: "CZLCL00000001" }).returning();
    const manager = { userID: USER, role: "manager" };
    await masterJobService.update(mj.id, companyId, { vessel: "MSC ANNA" }, USER, manager);
    await masterJobService.linkShipments(mj.id, companyId, [s!.id], USER, { editor: manager });
    await masterJobService.setContainers(mj.id, companyId, [{ containerNumber: "MSKU1234565", sealNumber: "S1", type: "40' HC", shipmentIds: [s!.id] }], USER, manager);
    await masterJobService.unlinkShipment(mj.id, companyId, s!.id, USER);
    expect(await linesOf(mj.id, companyId)).toEqual([
      ["shipmentOff", "CZLCL00000001", null, null],
      ["container", "MSKU1234565", null, "40' HC · seal S1 · CZLCL00000001"],
      ["shipmentOn", "CZLCL00000001", null, null],
      ["vessel", "", null, "MSC ANNA"],
      ["created", "", null, mj.mczNumber],
    ]);
    const deleted = await masterJobRepository.createWithMczNumber(companyId, "eva@test.cz", {}, undefined, USER);
    await masterJobRepository.deleteEmpty(deleted.id, companyId, { id: USER, name: "Eva" });
    expect((await linesOf(deleted.id, companyId))[0]).toEqual(["deleted", "", deleted.mczNumber, null]);
    expect((await masterJobHistoryRepository.find(deleted.id, companyId))?.deletedAt).toBeInstanceOf(Date);
    expect(await masterJobHistoryRepository.find(deleted.id, randomUUID())).toBeNull();
  });

  it("forgets a deletion taken back right away", async () => {
    const companyId = randomUUID();
    const mj = await masterJobRepository.createWithMczNumber(companyId, "");
    const { undo } = (await masterJobRepository.deleteEmpty(mj.id, companyId, { id: USER, name: "Eva" }))!;
    expect(await linesOf(mj.id, companyId)).toHaveLength(2);
    expect(await masterJobRepository.restoreDeleted(mj.id, companyId, { id: USER, name: "Eva" }, undo!)).toBe(true);
    expect((await linesOf(mj.id, companyId)).map((l) => l[0])).toEqual(["created"]);
  });

  it("puts the change that waited its turn after the one it waited for", async () => {
    const [companyId, masterJobId] = [randomUUID(), randomUUID()];
    const of = { companyId, masterJobId, userId: USER };
    // The first to begin writes last.
    await db.transaction(async (tx) => {
      await tx.execute(sql`select 1`);
      await db.transaction((other) => masterJobHistoryRepository.add(other, of, [{ field: "vessel", oldValue: "A", newValue: "B" }]));
      await masterJobHistoryRepository.add(tx, of, [{ field: "vessel", oldValue: "B", newValue: "C" }]);
    });
    expect((await linesOf(masterJobId, companyId)).map((l) => l[3])).toEqual(["C", "B"]);
  });

  it("has a shipment made on it, and that shipment deleted", async () => {
    const companyId = randomUUID();
    const mj = await masterJobRepository.createWithMczNumber(companyId, "");
    const { shipment } = await shipmentService.create(companyId, { masterJobId: mj.id, freightMode: "Sea Freight" } as never, USER);
    await shipmentService.softDelete(shipment.id, companyId, USER, "manager");
    expect((await linesOf(mj.id, companyId)).slice(0, 2)).toEqual([["shipmentDeleted", shipment.jobNumber, null, null], ["shipmentOn", shipment.jobNumber, null, null]]);
  });

  it("writes a line told twice once, and none for a master job the company does not have", async () => {
    const companyId = randomUUID();
    const mj = await masterJobRepository.createWithMczNumber(companyId, "");
    const line = { id: randomUUID(), field: "cost", oldValue: null, newValue: "Ocean Freight" };
    for (let i = 0; i < 2; i++) await masterJobHistoryRepository.addTold({ companyId, masterJobId: mj.id, userId: USER }, [line], new Date());
    await masterJobHistoryRepository.addTold({ companyId: randomUUID(), masterJobId: mj.id, userId: USER }, [{ ...line, id: randomUUID() }], new Date());
    expect(await db.select().from(masterJobChangeTable).where(eq(masterJobChangeTable.masterJobId, mj.id))).toHaveLength(2);
    expect((await linesOf(mj.id, companyId, ["cost", "split"])).map((l) => l[0])).toEqual(["created"]);
  });

  it("goes on from the page before, its lines of one moment too", async () => {
    const companyId = randomUUID();
    const masterJobId = randomUUID();
    await db.transaction((tx) => masterJobHistoryRepository.add(tx, { companyId, masterJobId, userId: null }, ["a", "b", "c"].map((field) => ({ field, oldValue: null, newValue: "x" }))));
    const all = await masterJobHistoryRepository.page(masterJobId, companyId, 10, null, []);
    const first = await masterJobHistoryRepository.page(masterJobId, companyId, 2, null, []);
    const rest = await masterJobHistoryRepository.page(masterJobId, companyId, 2, first[1]!.id, []);
    expect([...first, ...rest].map((r) => r.id)).toEqual(all.map((r) => r.id));
  });

  it("says the Holiday Cover the app set and took off as the app's own", async () => {
    const companyId = randomUUID();
    const mj = await masterJobRepository.createWithMczNumber(companyId, "", { personInCharge: "eva@test.cz" });
    const cover = { absenceId: randomUUID(), absentUserId: USER, absentEmail: "eva@test.cz", absentName: "Eva", coverEmail: "jan@test.cz", fromDate: "2026-12-28", toDate: "2026-12-31" };
    await masterJobAbsenceCoverRepository.setFor(companyId, cover as never);
    await masterJobAbsenceCoverRepository.clear(companyId, mj.id, "jan@test.cz");
    const rows = await masterJobHistoryRepository.page(mj.id, companyId, 2, null, []);
    expect(rows.map((r) => [r.field, r.oldValue, r.newValue, r.userId])).toEqual([
      ["holidayCover", "jan@test.cz", null, null],
      ["holidayCover", null, "jan@test.cz", null],
    ]);
  });

  it("sets the cover where only cancelled shipments are linked - its booking still runs - and not on one that is Done", async () => {
    const companyId = randomUUID();
    const make = async (of: { status?: string; invoicingStatus?: string }[]) => {
      const mj = await masterJobRepository.createWithMczNumber(companyId, "", { personInCharge: "eva@test.cz" });
      for (const over of of) await db.insert(shipmentTable).values({ companyId, jobNumber: `CZ${randomUUID().slice(0, 8)}`, masterJobId: mj.id, ...over });
      return mj.id;
    };
    const cancelled = await make([{ status: CANCELLED_STATUS }]);
    const done = await make([{ invoicingStatus: "Invoiced" }, { status: CANCELLED_STATUS }]);
    const cover = { absenceId: randomUUID(), absentUserId: USER, absentEmail: "eva@test.cz", absentName: "Eva", coverEmail: "jan@test.cz", fromDate: "2026-12-28", toDate: "2026-12-31" };
    expect(await masterJobAbsenceCoverRepository.setFor(companyId, cover as never)).toBe(1);
    const covered = await masterJobAbsenceCoverRepository.coveredOf(companyId);
    expect(covered.map((c) => [c.id, c.holidayCover, c.active])).toEqual([[cancelled, "jan@test.cz", true]]);
    expect(covered.some((c) => c.id === done)).toBe(false);
  });
});

describe("a master job's hand-over note", () => {
  it("is written with who and when, never over a colleague's change, and leaves a line", async () => {
    const companyId = randomUUID();
    const mj = await masterJobRepository.createWithMczNumber(companyId, "");
    const by = { id: USER, name: "Eva" };
    expect(await masterJobHistoryRepository.setNote(mj.id, companyId, "Seal to check", "", by)).toMatchObject({ note: "Seal to check", noteByName: "Eva", noteAt: expect.any(Date) });
    await expect(masterJobHistoryRepository.setNote(mj.id, companyId, "Mine", "", by)).rejects.toBeInstanceOf(NoteChangedMeanwhile);
    expect(await masterJobHistoryRepository.setNote(mj.id, randomUUID(), "Mine", "Seal to check", by)).toBeNull();
    await masterJobHistoryRepository.setNote(mj.id, companyId, "", "Seal to check", by);
    expect((await linesOf(mj.id, companyId)).slice(0, 2)).toEqual([["note", "", "Seal to check", null], ["note", "", null, "Seal to check"]]);
  });
});

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";

import { db } from "../../db/db";
import { constraintOf, isUniqueViolation } from "../../../../lib/db/errors";
import { coLoadingBoxCostRepository as boxCosts } from "../../repositories/coLoadingBoxCost.repository";
import { coLoadingSailingRepository as repo } from "../../repositories/coLoadingSailing.repository";
import { coLoadingInvoicesInTable as ticks } from "../../schemas/coLoadingInvoicesIn.schema";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { coLoadingBoxCostChangeTable as changes, coLoadingBoxCostTable as boxCostTable } from "../../schemas/coLoadingBoxCost.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { daySetToLeave } from "../../lib/coLoadingAccruals";

// The reads the Co-Loading money relies on since Review 1 (money minors 1, 6 and 8) and Review 2 (money M2, M3), against
// the shipments database: which Master Jobs are a live sailing's own, how many counted shipments each box holds, the
// sailings that left with no departure date, the earlier departures a month's list looks back into (Review money M3), their
// record's stage changes, and a manager's "All invoices are in" of a box cost (migration 0119). Every row belongs to the test's own company. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const newSailing = async (companyId: string, more: Partial<typeof sailings.$inferInsert> = {}) => {
  const [row] = await db
    .insert(sailings)
    .values({ companyId, serviceId: randomUUID(), vessel: "WEEK 51", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", ...more })
    .returning();
  return row!;
};
const newShipment = async (companyId: string, more: Partial<typeof shipmentTable.$inferInsert> = {}) => {
  const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber: `CZLCL${randomUUID().slice(0, 8)}`, tradeDirection: "Import", ...more }).returning();
  return row!;
};
// Links written as they are stored, so these reads are tested by themselves: a removed one has its deleted_at set.
const link = (companyId: string, sailingId: string, shipmentIds: string[], removed = false) =>
  db.insert(links).values(shipmentIds.map((shipmentId) => ({ companyId, sailingId, shipmentId, deletedAt: removed ? new Date() : null })));

describe("the reads of the money of Co-Loading boxes (Review money minors 1, 6, 8)", () => {
  it("names the Master Jobs that are a live sailing's own: not a removed sailing's, nor another company's (minor 1)", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const [owned, freed, foreign, loose] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await newSailing(companyId, { masterJobId: owned });
    const removed = await newSailing(companyId, { masterJobId: freed });
    await db.update(sailings).set({ deletedAt: new Date() }).where(eq(sailings.id, removed.id));
    await newSailing(other, { masterJobId: foreign });
    expect([...(await repo.masterJobsOfSailings([owned, freed, foreign, loose], companyId))]).toEqual([owned]);
    expect(await repo.masterJobsOfSailings([], companyId)).toEqual(new Set());
  });

  it("counts each box's live links to live shipments that are not cancelled, by sailing, leaving out a box with none (minor 6)", async () => {
    const companyId = randomUUID();
    const [full, blank, gone] = [await newSailing(companyId), await newSailing(companyId), await newSailing(companyId)];
    const [a, b, cancelled, deleted, takenOff] = [
      await newShipment(companyId),
      await newShipment(companyId),
      await newShipment(companyId, { status: CANCELLED_STATUS }),
      await newShipment(companyId),
      await newShipment(companyId),
    ];
    await link(companyId, full.id, [a.id, b.id, cancelled.id, deleted.id]);
    await link(companyId, gone.id, [takenOff.id], true);
    await db.update(shipmentTable).set({ deletedAt: new Date() }).where(eq(shipmentTable.id, deleted.id));
    const counted = await repo.countedShipmentsOf([full.id, blank.id, gone.id], companyId, CANCELLED_STATUS);
    expect([...counted.entries()]).toEqual([[full.id, 2]]);
    // Another company sees none of them.
    expect((await repo.countedShipmentsOf([full.id], randomUUID(), CANCELLED_STATUS)).size).toBe(0);
    expect((await repo.countedShipmentsOf([], companyId, CANCELLED_STATUS)).size).toBe(0);
  });

  it("finds the sailings that left with no departure date: Departed, Arrived or Devanned, live, the company's own only (minor 8)", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const departed = await newSailing(companyId, { stage: "departed", departureDate: null });
    const arrived = await newSailing(companyId, { stage: "arrived", departureDate: null });
    const devanned = await newSailing(companyId, { stage: "devanned", departureDate: null });
    await newSailing(companyId, { stage: "departed", departureDate: "2026-11-03" });
    await newSailing(companyId, { stage: "closed", departureDate: null });
    await newSailing(companyId, { stage: "open", departureDate: null });
    await newSailing(other, { stage: "departed", departureDate: null });
    const removed = await newSailing(companyId, { stage: "departed", departureDate: null });
    await db.update(sailings).set({ deletedAt: new Date() }).where(eq(sailings.id, removed.id));
    expect((await repo.leftWithoutDate(companyId)).map((r) => r.id).sort()).toEqual([departed.id, arrived.id, devanned.id].sort());
  });

  it("finds the sailings with box costs, no departure date and never set to leave, whose live shipments carry a date in the month, the company's own only (CO31-2322)", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    // A sailing with an ocean freight cost and one shipment linked to it.
    const box = async (company: string, dates: Partial<typeof shipmentTable.$inferInsert>, more: Partial<typeof sailings.$inferInsert> = {}, cost: { amount: string | null; containerNo?: number } = { amount: "2000.00" }) => {
      const s = await newSailing(company, { departureDate: null, ...more });
      await link(company, s.id, [(await newShipment(company, dates)).id]);
      await db.insert(boxCostTable).values({ companyId: company, sailingId: s.id, containerNo: 1, kind: "ocean", ...cost });
      return s;
    };
    const ata = await box(companyId, { actualArrival: "2026-11-01" });
    const atd = await box(companyId, { actualDeparture: "2026-11-30" }, { stage: "closed" });
    const eta = await box(companyId, { estimatedArrival: "2026-11-15" });
    // Another month's date, a stage that has left, a departure date, a cost not set or of a container it has not, a cancelled shipment, another company's.
    await box(companyId, { actualArrival: "2026-12-01", estimatedArrival: "2026-10-31" });
    await box(companyId, { actualArrival: "2026-11-05" }, { stage: "departed" });
    await box(companyId, { actualArrival: "2026-11-05" }, { departureDate: "2026-10-05" });
    await box(companyId, { actualArrival: "2026-11-05" }, {}, { amount: null });
    await box(companyId, { actualArrival: "2026-11-05" }, {}, { amount: "2000.00", containerNo: 2 });
    await box(companyId, { actualArrival: "2026-11-05", status: CANCELLED_STATUS });
    await box(other, { actualArrival: "2026-11-05" });
    // Its only shipment taken off again.
    const emptied = await box(companyId, { actualArrival: "2026-11-05" });
    await db.update(links).set({ deletedAt: new Date() }).where(eq(links.sailingId, emptied.id));
    expect((await repo.notDepartedWithDates(companyId, "2026-11-01", "2026-11-30", CANCELLED_STATUS)).map((r) => r.id).sort()).toEqual([ata.id, atd.id, eta.id].sort());
  });

  it("reads the earlier departures a month's list looks back into, the newest first and at most as many as asked, and counts the older ones (Review money M3)", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const june = await newSailing(companyId, { stage: "arrived", departureDate: "2026-06-02" });
    const may = await newSailing(companyId, { stage: "arrived", departureDate: "2026-05-04" });
    const firstDay = await newSailing(companyId, { stage: "arrived", departureDate: "2024-10-01" });
    // The day the window of the month itself begins is not read here; nor what is older, removed or another company's.
    await newSailing(companyId, { stage: "arrived", departureDate: "2026-06-03" });
    await newSailing(companyId, { stage: "arrived", departureDate: "2024-09-30" });
    await newSailing(companyId, { stage: "departed", departureDate: null });
    const removed = await newSailing(companyId, { stage: "arrived", departureDate: "2026-05-05" });
    await db.update(sailings).set({ deletedAt: new Date() }).where(eq(sailings.id, removed.id));
    await newSailing(other, { stage: "arrived", departureDate: "2026-05-04" });
    expect((await repo.departedBefore(companyId, "2024-10-01", "2026-06-03", 2000)).map((r) => r.id)).toEqual([june.id, may.id, firstDay.id]);
    expect((await repo.departedBefore(companyId, "2024-10-01", "2026-06-03", 2)).map((r) => r.id)).toEqual([june.id, may.id]);
    // Older than the day looked back to: the one of 30 September 2024 (one with no date, or removed, is not counted).
    expect(await repo.countDepartedBefore(companyId, "2024-10-01")).toBe(1);
    expect(await repo.countDepartedBefore(companyId, "2026-06-03")).toBe(4);
    expect(await repo.countDepartedBefore(other, "2026-06-03")).toBe(1);
  });

  it("reads these sailings' stage changes from their record, the oldest first, the company's own only (Review 2 money M3)", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const [week44, week45] = [await newSailing(companyId, { stage: "departed", departureDate: null }), await newSailing(companyId, { stage: "departed", departureDate: null })];
    const record = (sailingId: string, kind: string, oldNote: string, newNote: string, at: string, company = companyId) =>
      db.insert(changes).values({ companyId: company, sailingId, containerNo: 0, kind, oldNote, newNote, changedById: null, changedByName: "Jana Nová", changedAt: new Date(at) });
    await record(week44.id, "stage", "Closed for cargo", "Departed", "2026-11-20T09:00:00Z");
    await record(week44.id, "stage", "Open", "Closed for cargo", "2026-11-13T15:00:00Z");
    // Another kind of change, another company's change of the same sailing id, and a sailing not asked about: not read.
    await record(week44.id, "note", "", "Hand-over", "2026-11-14T08:00:00Z");
    await record(week44.id, "stage", "Closed for cargo", "Departed", "2026-11-21T09:00:00Z", other);
    await record(week45.id, "stage", "Closed for cargo", "Departed", "2026-11-22T09:00:00Z");
    const read = await repo.stageChangesOf([week44.id], companyId);
    expect(read.map((c) => [c.sailingId, c.kind, c.oldNote, c.newNote, c.changedAt.toISOString()])).toEqual([
      [week44.id, "stage", "Open", "Closed for cargo", "2026-11-13T15:00:00.000Z"],
      [week44.id, "stage", "Closed for cargo", "Departed", "2026-11-20T09:00:00.000Z"],
    ]);
    // As the list reads it: the day it was set to Departed.
    expect(daySetToLeave(read)).toBe("2026-11-20");
    expect(await repo.stageChangesOf([], companyId)).toEqual([]);
  });

  it("keeps one live \"All invoices are in\" per sailing and cost, each in the record of changes; Undo, then tick it again (Review 2 money M2)", async () => {
    const [companyId, other] = [randomUUID(), randomUUID()];
    const week48 = await newSailing(companyId, { stage: "departed", departureDate: "2026-11-03" });
    const jana = { id: randomUUID(), name: "Jana Nová" };
    const allowed = () => undefined;
    expect(await boxCosts.setInvoicesIn(week48.id, companyId, "ocean", [{ currency: "USD", amount: 1850 }], jana, allowed)).toBe(true);
    // Ticked again over invoices that changed: it replaces the live one.
    expect(await boxCosts.setInvoicesIn(week48.id, companyId, "ocean", [{ currency: "USD", amount: 3700 }], jana, allowed)).toBe(true);
    expect((await boxCosts.invoicesInOf([week48.id], companyId)).map((t) => [t.costKind, t.invoiced, t.confirmedByName, t.confirmedById])).toEqual([["ocean", [{ currency: "USD", amount: 3700 }], "Jana Nová", jana.id]]);
    // Another cost of the sailing is a tick of its own.
    await boxCosts.setInvoicesIn(week48.id, companyId, "destination", [{ currency: "CZK", amount: 1250 }], jana, allowed);
    // Undo: no live tick of the cost; then ticked again.
    expect(await boxCosts.setInvoicesIn(week48.id, companyId, "ocean", null, jana, allowed)).toBe(true);
    expect((await boxCosts.invoicesInOf([week48.id], companyId)).map((t) => t.costKind)).toEqual(["destination"]);
    await boxCosts.setInvoicesIn(week48.id, companyId, "ocean", [{ currency: "USD", amount: 3700 }], jana, allowed);
    expect((await boxCosts.invoicesInOf([week48.id], companyId)).map((t) => t.costKind).sort()).toEqual(["destination", "ocean"]);
    // The database holds one live tick per sailing and cost.
    const second = await db.insert(ticks).values({ companyId, sailingId: week48.id, costKind: "ocean", invoiced: [], confirmedByName: "Eva" }).catch((err: unknown) => err);
    expect(isUniqueViolation(second)).toBe(true);
    expect(constraintOf(second)).toBe("co_loading_invoices_in_one_live");
    // Each tick and Undo is kept in the sailing's record of changes, with who and the invoices in words.
    const kept = (await db.select().from(changes).where(and(eq(changes.companyId, companyId), eq(changes.sailingId, week48.id), eq(changes.kind, "invoices_in")))).sort(
      (a, b) => a.changedAt.getTime() - b.changedAt.getTime(),
    );
    expect(kept.map((c) => [c.containerNo, c.oldNote, c.newNote, c.changedByName])).toEqual([
      [0, "", "Ocean Freight: invoices 1,850.00 USD", "Jana Nová"],
      [0, "Ocean Freight: invoices 1,850.00 USD", "Ocean Freight: invoices 3,700.00 USD", "Jana Nová"],
      [0, "", "Destination Costs: invoices 1,250.00 CZK", "Jana Nová"],
      [0, "Ocean Freight: invoices 3,700.00 USD", "", "Jana Nová"],
      [0, "", "Ocean Freight: invoices 3,700.00 USD", "Jana Nová"],
    ]);
    // A refusal under the lock writes nothing; the sailing of another company is not found.
    await expect(boxCosts.setInvoicesIn(week48.id, companyId, "origin", [{ currency: "CZK", amount: 0 }], jana, () => { throw new Error("refused"); })).rejects.toThrow("refused");
    expect((await boxCosts.invoicesInOf([week48.id], companyId)).map((t) => t.costKind).sort()).toEqual(["destination", "ocean"]);
    expect(await boxCosts.setInvoicesIn(week48.id, other, "ocean", [{ currency: "USD", amount: 1 }], jana, allowed)).toBe(false);
    expect(await boxCosts.invoicesInOf([week48.id], other)).toEqual([]);
    // Lapsed for good, by its company only and once; ticked again, a new one that holds (owner's decision, 29 Dec 2026).
    const ocean = async () => (await boxCosts.invoicesInOf([week48.id], companyId)).find((t) => t.costKind === "ocean")!;
    const before = await ocean();
    await boxCosts.lapseInvoicesIn([before.id], other);
    await boxCosts.lapseInvoicesIn([], companyId);
    expect((await ocean()).lapsedAt).toBeNull();
    await boxCosts.lapseInvoicesIn([before.id], companyId);
    const lapsedAt = (await ocean()).lapsedAt;
    expect(lapsedAt).toBeInstanceOf(Date);
    await boxCosts.lapseInvoicesIn([before.id], companyId);
    expect((await ocean()).lapsedAt).toEqual(lapsedAt);
    await boxCosts.setInvoicesIn(week48.id, companyId, "ocean", [{ currency: "USD", amount: 3700 }], jana, allowed);
    expect(await ocean()).toMatchObject({ lapsedAt: null });
  });
});

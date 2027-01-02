import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "../../db/db";
import { coLoadingLogRepository as repo, NoteChangedMeanwhile } from "../../repositories/coLoadingLog.repository";
import { coLoadingSailingRepository } from "../../repositories/coLoadingSailing.repository";
import { coLoadingTodoRepository as todos } from "../../repositories/coLoadingTodo.repository";
import { shipmentCustomerNoticeRepository as notices } from "../../repositories/shipmentCustomerNotice.repository";
import { coLoadingBoxCostChangeTable as changes } from "../../schemas/coLoadingBoxCost.schema";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { masterJobChangeTable } from "../../schemas/masterJobChange.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { TAKEN_OFF } from "../../lib/coLoadingNotices";

// The SQL a sailing's checklist, hand-over note and history rely on (migration 0105), against the
// shipments database (Council Outlay 14, C5, C6): a tick matched whatever its case, written with its
// line in the record or not at all; a note not written over a colleague's unseen; and the links the
// customer notices and the history are read from. Every row belongs to the test's own company. Runs
// only under `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const NOBODY = { id: null, name: "" };
const JANA = { id: randomUUID(), name: "Jana Nová" };
const EVA = { id: randomUUID(), name: "Eva Malá" };

const newSailing = async (companyId: string, more: Partial<typeof sailings.$inferInsert> = {}) => {
  const [row] = await db
    .insert(sailings)
    .values({ companyId, serviceId: randomUUID(), vessel: "WEEK 51", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC", ...more })
    .returning();
  return row!;
};
const newShipment = async (companyId: string, jobNumber: string, customer = "") => {
  const [row] = await db.insert(shipmentTable).values({ companyId, jobNumber, customer, tradeDirection: "Import" }).returning();
  return row!;
};
const sailingRow = async (id: string) => (await db.select().from(sailings).where(eq(sailings.id, id)))[0]!;
const open = () => "";

describe("a sailing's checklist", () => {
  it("ticks a step once whatever its case, and unticks it by the words a manager re-cased it to", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    expect(await repo.setTick(s.id, companyId, "B/L received", true, JANA)).toBe(true);
    // Ticked already, in another case: no second tick.
    expect(await repo.setTick(s.id, companyId, "b/l RECEIVED", true, EVA)).toBe(false);
    expect((await repo.ticks(s.id, companyId)).map((t) => [t.step, t.doneByName])).toEqual([["B/L received", "Jana Nová"]]);
    // The company's list now says "B/L Received".
    expect(await repo.setTick(s.id, companyId, "B/L Received", false, EVA)).toBe(true);
    expect(await repo.ticks(s.id, companyId)).toEqual([]);
    expect(await repo.setTick(s.id, companyId, "B/L Received", false, EVA)).toBe(false);
    expect((await repo.sailingChanges(s.id, companyId)).map((c) => [c.kind, c.oldNote, c.newNote, c.changedByName]).sort()).toEqual([
      ["check", "", "B/L received", "Jana Nová"],
      ["check", "B/L Received", "", "Eva Malá"],
    ]);
  });

  it("of two ticks of one step in two casings at one moment keeps one", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    const both = await Promise.all([repo.setTick(s.id, companyId, "Pre-alert", true, JANA), repo.setTick(s.id, companyId, "PRE-ALERT", true, EVA)]);
    expect(both.sort()).toEqual([false, true]);
    expect(await repo.ticks(s.id, companyId)).toHaveLength(1);
    expect(await repo.sailingChanges(s.id, companyId)).toHaveLength(1);
  });

  it("ticks nothing on another company's sailing, nor on one removed", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    expect(await repo.setTick(s.id, randomUUID(), "Pre-alert", true, JANA)).toBe(false);
    await repo.setTick(s.id, companyId, "Pre-alert", true, JANA);
    expect(await repo.setTick(s.id, randomUUID(), "Pre-alert", false, JANA)).toBe(false);
    expect(await repo.ticks(s.id, companyId)).toHaveLength(1);
    // Several sailings' in one read, as the board counts them: the company's own only.
    const other = await newSailing(companyId);
    await repo.setTick(other.id, companyId, "B/L received", true, EVA);
    expect((await repo.ticksOf([s.id, other.id], companyId)).map((t) => [t.sailingId, t.step])).toEqual([[s.id, "Pre-alert"], [other.id, "B/L received"]]);
    expect([await repo.ticksOf([s.id], randomUUID()), await repo.ticksOf([], companyId)]).toEqual([[], []]);
    await coLoadingSailingRepository.removeJudged(s.id, companyId, NOBODY, () => undefined);
    expect(await repo.setTick(s.id, companyId, "Booking confirmed", true, JANA)).toBe(false);
  });
});

describe("a sailing's hand-over note", () => {
  it("is written with its line in the record, and a note that is the same writes nothing", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    expect(await repo.setNote(s.id, companyId, "Call the warehouse", null, JANA)).toMatchObject({ note: "Call the warehouse", noteByName: "Jana Nová" });
    expect(await repo.setNote(s.id, companyId, "Call the warehouse", "something else", EVA)).toMatchObject({ noteByName: "Jana Nová" });
    expect((await repo.sailingChanges(s.id, companyId)).map((c) => [c.kind, c.oldNote, c.newNote])).toEqual([["note", "", "Call the warehouse"]]);
    expect(await repo.setNote(s.id, randomUUID(), "x", null, EVA)).toBeNull();
  });

  it("is in the history of the sailing's master job too, and in no other", async () => {
    const companyId = randomUUID();
    const masterJobId = randomUUID();
    const [s, alone] = [await newSailing(companyId, { masterJobId }), await newSailing(companyId)];
    for (const id of [s.id, alone.id]) await repo.setNote(id, companyId, "Call the warehouse", "", JANA);
    const lines = await db.select().from(masterJobChangeTable).where(eq(masterJobChangeTable.companyId, companyId));
    expect(lines.map((l) => [l.masterJobId, l.userId, l.field, l.oldValue, l.newValue])).toEqual([[masterJobId, JANA.id, "note", null, "Call the warehouse"]]);
  });

  it("is not written over a note a colleague changed since the screen read it: who changed it is named, nothing is written", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    await repo.setNote(s.id, companyId, "First", "", JANA);
    await repo.setNote(s.id, companyId, "Second", "First", EVA);
    const stale = repo.setNote(s.id, companyId, "Mine", "First", JANA);
    await expect(stale).rejects.toBeInstanceOf(NoteChangedMeanwhile);
    await expect(stale).rejects.toMatchObject({ by: "Eva Malá" });
    expect((await sailingRow(s.id)).note).toBe("Second");
    expect(await repo.sailingChanges(s.id, companyId)).toHaveLength(2);
  });

  it("of two saves at one moment over the same note writes one: the second waits for the lock and sees the first", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    const both = await Promise.allSettled([repo.setNote(s.id, companyId, "Jana's", "", JANA), repo.setNote(s.id, companyId, "Eva's", "", EVA)]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(both.find((r) => r.status === "rejected")).toMatchObject({ reason: expect.any(NoteChangedMeanwhile) });
    expect(await repo.sailingChanges(s.id, companyId)).toHaveLength(1);
  });
});

describe("what a sailing's customer notices and history are read from", () => {
  it("gives the notices the shipments on it and those moved on, with where they went - never a deleted shipment - and the history every link", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId, { vessel: "MSC Anna", voyage: "445W" })];
    const [a, b, c] = [await newShipment(companyId, "CZLCL1", "Alfa"), await newShipment(companyId, "CZLCL2", "Beta"), await newShipment(companyId, "CZLCL3", "Gama")];
    await coLoadingSailingRepository.link(x.id, [a.id, b.id, c.id], companyId, JANA, open);
    await coLoadingSailingRepository.move(x.id, y.id, b.id, companyId, EVA, "Box full", open);
    await db.update(shipmentTable).set({ deletedAt: new Date() }).where(eq(shipmentTable.id, c.id));
    await coLoadingSailingRepository.dropDeletedShipment(c.id, companyId, { id: JANA.id, name: JANA.name });

    const notices = await repo.noticeLinks(x.id, companyId);
    expect(notices.map((n) => [n.jobNumber, n.customer, n.removedReason, n.removedNote, n.movedToVessel])).toEqual([
      ["CZLCL1", "Alfa", "", "", null],
      ["CZLCL2", "Beta", "moved", "Box full", "MSC Anna"],
    ]);
    expect(await repo.noticeLinks(x.id, randomUUID())).toEqual([]);

    const history = await repo.historyLinks(x.id, companyId);
    expect(history.map((h) => [h.jobNumber, h.removedReason, h.removedByName]).sort()).toEqual([
      ["CZLCL1", "", ""],
      ["CZLCL2", "moved", "Eva Malá"],
      ["CZLCL3", "shipment_deleted", "Jana Nová"],
    ]);
    expect(await repo.historyLinks(x.id, randomUUID())).toEqual([]);
  });

  it("gives a shipment moved on again the sailing it is on now, on both sailings it left, and none once it is taken off (system-31 no. 199)", async () => {
    const companyId = randomUUID();
    const [x, y, z] = [await newSailing(companyId), await newSailing(companyId, { vessel: "WEEK 53" }), await newSailing(companyId, { vessel: "WEEK 1" })];
    const a = await newShipment(companyId, "CZLCL1");
    await coLoadingSailingRepository.link(x.id, [a.id], companyId, JANA, open);
    await coLoadingSailingRepository.move(x.id, y.id, a.id, companyId, EVA, "Box full", open);
    expect((await repo.noticeLinks(x.id, companyId))[0]!.onNow?.name).toBe("WEEK 53");
    await coLoadingSailingRepository.move(y.id, z.id, a.id, companyId, EVA, "Box full", open);
    const [first] = await repo.noticeLinks(x.id, companyId);
    const [second] = await repo.noticeLinks(y.id, companyId);
    expect(first).toMatchObject({ movedToVessel: "WEEK 53", onNow: { name: "WEEK 1", since: second!.removedAt } });
    expect((await repo.noticeLinksOf([x.id, y.id, z.id], companyId)).map((l) => l.onNow?.name).sort()).toEqual(["WEEK 1", "WEEK 1", undefined]);
    expect(await repo.standingLinks([a.id], companyId)).toHaveLength(3);
    expect(await repo.standingLinks([a.id], randomUUID())).toEqual([]);
    await db.update(links).set({ deletedAt: new Date(), removedReason: "removed" }).where(eq(links.sailingId, z.id));
    expect((await repo.noticeLinks(x.id, companyId))[0]).not.toHaveProperty("onNow");
  });

  it("gives one taken off by hand the sailing it is on since, and keeps the removal among where it stood", async () => {
    const companyId = randomUUID();
    const [x, y] = [await newSailing(companyId), await newSailing(companyId, { vessel: "WEEK 53" })];
    const a = await newShipment(companyId, "CZLCL1");
    await coLoadingSailingRepository.link(x.id, [a.id], companyId, JANA, open);
    await coLoadingSailingRepository.unlink(x.id, a.id, companyId, EVA);
    expect((await repo.noticeLinks(x.id, companyId))[0]).toMatchObject({ removedReason: TAKEN_OFF });
    expect((await repo.noticeLinks(x.id, companyId))[0]).not.toHaveProperty("onNow");
    expect(await repo.standingLinks([a.id], companyId)).toMatchObject([{ sailingId: x.id, removedReason: TAKEN_OFF, movedToSailingId: null }]);
    await coLoadingSailingRepository.link(y.id, [a.id], companyId, JANA, open);
    expect((await repo.noticeLinksOf([x.id], companyId))[0]!.onNow).toMatchObject({ name: "WEEK 53", booked: true });
  });

  it("gives the history the changes of the sailing itself, never a container's box costs", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    await db.insert(changes).values([
      { companyId, sailingId: s.id, containerNo: 0, kind: "stage", oldNote: "Open", newNote: "Departed", changedByName: "Eva Malá" },
      { companyId, sailingId: s.id, containerNo: 1, kind: "ocean", oldAmount: null, newAmount: "1000.00", changedByName: "Eva Malá" },
    ]);
    expect((await repo.sailingChanges(s.id, companyId)).map((c) => [c.containerNo, c.kind])).toEqual([[0, "stage"]]);
    expect(await repo.sailingChanges(s.id, randomUUID())).toEqual([]);
  });
});

describe("what is to be put right by hand (Council Outlay 19, T2)", () => {
  it("is kept once while it is open, counted, ticked with who and when, and kept anew when it comes again", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    await Promise.all([todos.add(s.id, companyId, ["CZ1: not written", "CZ2: not written"], JANA), todos.add(s.id, companyId, ["CZ1: not written"], EVA)]);
    expect(await todos.openOf([s.id], companyId)).toEqual(new Map([[s.id, 2]]));
    const first = (await todos.list(s.id, companyId, 20)).find((t) => t.text === "CZ1: not written")!;
    expect(await todos.setDone(first.id, s.id, companyId, true, EVA)).toBe(true);
    // A second tick keeps who was first.
    expect(await todos.setDone(first.id, s.id, companyId, true, JANA)).toBe(true);
    expect((await todos.list(s.id, companyId, 20)).map((t) => [t.text, t.doneByName])).toEqual([
      ["CZ2: not written", ""],
      ["CZ1: not written", "Eva Malá"],
    ]);
    await todos.add(s.id, companyId, ["CZ1: not written"], JANA);
    expect((await todos.openOf([s.id], companyId)).get(s.id)).toBe(2);
  });

  it("is nobody else's: another company reads, counts, keeps and ticks nothing", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    await todos.add(s.id, companyId, ["CZ1: not written"], JANA);
    const [one] = await todos.list(s.id, companyId, 20);
    const other = randomUUID();
    await todos.add(s.id, other, ["x"], EVA);
    expect(await todos.list(s.id, other, 20)).toEqual([]);
    expect((await todos.openOf([s.id], other)).size).toBe(0);
    expect(await todos.setDone(one!.id, s.id, other, true, EVA)).toBe(false);
    expect((await todos.openOf([s.id], companyId)).get(s.id)).toBe(1);
  });
});

describe("the notices of a sailing that moved or left cargo behind (Council Outlay 19, S1, S2)", () => {
  it("are kinds the database takes, read together; the departure's changes come in order, the company's own only", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    const shipment = await newShipment(companyId, "CZLCL1");
    const notice = (kind: string) => ({ shipmentId: shipment.id, kind, channel: "email", toldTo: "", subject: kind, note: "", toldById: JANA.id });
    for (const kind of ["left_behind", "dates_changed"]) expect(await notices.createForShipments(companyId, [notice(kind)], new Map())).toHaveLength(1);
    expect((await notices.ofKinds([shipment.id], ["left_behind", "dates_changed", "sailed"], companyId)).map((n) => n.kind).sort()).toEqual(["dates_changed", "left_behind"]);
    const change = (oldNote: string, newNote: string, changedAt: string) => ({ companyId, sailingId: s.id, containerNo: 0, kind: "departure", oldNote, newNote, changedByName: "", changedAt: new Date(changedAt) });
    await db.insert(changes).values([change("2026-12-08", "2026-12-12", "2026-11-25T08:00:00Z"), change("2026-12-05", "2026-12-08", "2026-11-22T08:00:00Z")]);
    expect((await repo.departureChangesOf([s.id], companyId)).map((c) => [c.from, c.to])).toEqual([["2026-12-05", "2026-12-08"], ["2026-12-08", "2026-12-12"]]);
    expect(await repo.departureChangesOf([s.id], randomUUID())).toEqual([]);
  });
});

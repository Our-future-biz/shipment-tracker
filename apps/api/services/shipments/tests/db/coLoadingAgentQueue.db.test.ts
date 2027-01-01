import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "../../db/db";
import { NO_MORE, type BookingFields } from "../../lib/coLoadingBooking";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { coLoadingAgentQueueRepository as repo, askedByAgent, QUEUE_MAX, queueWaiting } from "../../repositories/coLoadingAgentQueue.repository";
import { coLoadingAgentRecordRepository as record, type Hearer, type NewAct } from "../../repositories/coLoadingAgentRecord.repository";
import { coLoadingSailingRepository, type SaidOfMark } from "../../repositories/coLoadingSailing.repository";
import { coLoadingServiceRepository } from "../../repositories/coLoadingService.repository";
import { coLoadingAgentBookingTable as agentBookings } from "../../schemas/coLoadingAgentBooking.schema";
import { coLoadingAgentCargoTable as cargo } from "../../schemas/coLoadingAgentCargo.schema";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { coLoadingServiceTable as services } from "../../schemas/coLoadingService.schema";
import { coLoadingBoxCostChangeTable as changes } from "../../schemas/coLoadingBoxCost.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { shipmentAuditTable } from "../../schemas/shipmentAudit.schema";

// The queue of a handling agent who runs the consolidation, against the shipments database. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const BY = { id: randomUUID(), name: "Jana" };
const WANG = { id: randomUUID(), name: "Agent Wang" };
/** From when an account's requests count for its daily limit. */
const DAY = new Date(0);
const fields: BookingFields = { shipper: "Tools", consignee: "Trade", reference: "", cargoDescription: "", colli: 4, weightKg: 1200.5, volumeCbm: 5.125, dangerous: false, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "", charges: [], more: NO_MORE };
const pass = () => undefined;
/** Who reads the bell. */
const person = (userId: string): Hearer => ({ userId, manager: false, unheard: [] });
const manager: Hearer = { ...person(randomUUID()), manager: true };
const long = new Date("2020-01-01");

async function world() {
  const [companyId, agent] = [randomUUID(), randomUUID()];
  const newService = async (serviceName = "ISHA") => (await db.insert(services).values({ companyId, name: `S${randomUUID()}`, serviceName, mode: "sea_lcl", direction: "import", origin: "Shanghai", destination: "Praha", frequency: "weekly", handlingAgentId: agent, createdById: BY.id } as typeof services.$inferInsert).returning())[0]!;
  const service = await newService();
  const newSailing = async (serviceId = service.id, stage = "open") => (await db.insert(sailings).values({ companyId, serviceId, vessel: "WEEK 2", pol: "A", pod: "B", hub: "C", containerType: "40' HC", stage }).returning())[0]!;
  const newShipment = async (more: Partial<typeof shipmentTable.$inferInsert> = {}) =>
    (await db.insert(shipmentTable).values({ companyId, jobNumber: `T${randomUUID().slice(0, 8)}`, tradeDirection: "Import", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "LCL", agentId: agent, ...more }).returning())[0]!;
  const offered = async () => (await repo.toConfirm(service, agent, companyId)).rows.map((s) => s.id);
  const listed = async () => (await repo.shipmentsOf([service.id], agent, companyId)).rows;
  const confirm = (...ids: string[]) => repo.confirm(service.id, agent, ids, companyId, BY, pass);
  return { companyId, agent, service, newService, newSailing, newShipment, offered, listed, confirm };
}

describe("shipments confirmed to the agent", () => {
  it("are offered while they name it, are the service's own and in no box; confirmed, they are in its queue", async () => {
    const w = await world();
    const s = await w.newShipment();
    const inBox = await w.newShipment();
    await w.newShipment({ agentId: randomUUID() });
    await w.newShipment({ status: CANCELLED_STATUS });
    await w.newShipment({ serviceName: "OTHER" });
    await w.newShipment({ tradeDirection: "Export" });
    await w.newShipment({ actualDeparture: "2026-12-01" });
    await db.insert(links).values({ companyId: w.companyId, sailingId: (await w.newSailing()).id, shipmentId: inBox.id });
    expect(await w.offered()).toEqual([s.id]);
    // Put in a box by our people, it is the agent's to work with though never confirmed.
    expect((await w.listed()).map((r) => [r.id, r.confirmedAt])).toEqual([[inBox.id, null]]);
    await w.confirm(s.id);
    expect(await w.offered()).toEqual([]);
    expect((await w.listed()).map((r) => r.id).sort()).toEqual([s.id, inBox.id].sort());
    // Another company, and another agent, see none of it.
    expect((await repo.shipmentsOf([w.service.id], w.agent, randomUUID())).rows).toEqual([]);
    expect((await repo.shipmentsOf([w.service.id], randomUUID(), w.companyId)).rows).toEqual([]);
  });

  it("are confirmed once, all or none, when two of us press it together", async () => {
    const w = await world();
    const [a, b] = [await w.newShipment(), await w.newShipment()];
    const both = await Promise.allSettled([w.confirm(a.id, b.id), w.confirm(b.id)]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const kept = await db.select().from(cargo).where(eq(cargo.companyId, w.companyId));
    expect(kept.filter((r) => r.shipmentId === b.id && !r.deletedAt)).toHaveLength(1);
  });

  it("leave the queue once they name another agent, are cancelled while waiting, or their box is devanned", async () => {
    const w = await world();
    const [changed, cancelled, done] = [await w.newShipment(), await w.newShipment(), await w.newShipment()];
    await w.confirm(changed.id, cancelled.id, done.id);
    const box = await w.newSailing();
    await db.insert(links).values({ companyId: w.companyId, sailingId: box.id, shipmentId: done.id });
    expect((await w.listed()).find((r) => r.id === done.id)).toMatchObject({ sailingId: box.id, stage: "open", loadState: "booked" });
    const next = randomUUID();
    await db.update(shipmentTable).set({ agentId: next }).where(eq(shipmentTable.id, changed.id));
    await db.update(shipmentTable).set({ status: CANCELLED_STATUS }).where(eq(shipmentTable.id, cancelled.id));
    await db.update(sailings).set({ stage: "devanned" }).where(eq(sailings.id, box.id));
    expect(await w.listed()).toEqual([]);
    // Confirmed to the new agent, the old one's row goes.
    await repo.confirm(w.service.id, next, [changed.id], w.companyId, BY, pass);
    const kept = (await db.select().from(cargo).where(eq(cargo.shipmentId, changed.id))).filter((r) => !r.deletedAt);
    expect(kept).toMatchObject([{ agentCustomerId: next }]);
  });

  it("stay in the queue when they were left behind, though their box is devanned, until they are cancelled or sail another way", async () => {
    const w = await world();
    const [left, sailed, cancelled] = [await w.newShipment(), await w.newShipment({ actualDeparture: "2026-12-01" }), await w.newShipment({ status: CANCELLED_STATUS })];
    const box = await w.newSailing(w.service.id, "devanned");
    for (const s of [left, sailed, cancelled]) await db.insert(links).values({ companyId: w.companyId, sailingId: box.id, shipmentId: s.id, loadState: "short_shipped" });
    expect((await w.listed()).map((r) => [r.id, r.loadState])).toEqual([[left.id, "short_shipped"]]);
  });

  it("are listed by what is still to be done, what has sailed last", async () => {
    const w = await world();
    const [waiting, inBox, sailed] = [await w.newShipment(), await w.newShipment(), await w.newShipment()];
    await w.confirm(waiting.id);
    for (const [s, stage] of [[inBox, "closed"], [sailed, "departed"]] as const) await db.insert(links).values({ companyId: w.companyId, sailingId: (await w.newSailing(w.service.id, stage)).id, shipmentId: s.id });
    expect((await w.listed()).map((r) => r.id)).toEqual([waiting.id, inBox.id, sailed.id]);
  });

  it("are listed up to the most a page shows, and said to be more; the counts are of all of them", async () => {
    const w = await world();
    const many = await db.insert(shipmentTable).values(Array.from({ length: QUEUE_MAX + 1 }, (_, i) => ({ companyId: w.companyId, jobNumber: `M${i}`, tradeDirection: "Import", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "LCL", agentId: w.agent }))).returning({ id: shipmentTable.id });
    expect(await repo.toConfirm(w.service, w.agent, w.companyId)).toMatchObject({ more: true });
    await db.insert(cargo).values(many.map((s) => ({ companyId: w.companyId, serviceId: w.service.id, agentCustomerId: w.agent, shipmentId: s.id, status: "confirmed" }) as typeof cargo.$inferInsert));
    const { rows, more } = await repo.shipmentsOf([w.service.id], w.agent, w.companyId);
    expect([rows.length, more]).toEqual([QUEUE_MAX, true]);
    expect((await repo.standing([w.service.id], w.agent, w.companyId)).reduce((n, g) => n + g.n, 0)).toBe(QUEUE_MAX + 1);
  });

  it("are counted by where they stand as the list has them, and hold the service while they are with the agent", async () => {
    const w = await world();
    const [waiting, open, sailed, cancelled, left] = [await w.newShipment(), await w.newShipment(), await w.newShipment(), await w.newShipment({ status: CANCELLED_STATUS }), await w.newShipment()];
    await w.confirm(waiting.id);
    const [box, gone] = [await w.newSailing(), await w.newSailing(w.service.id, "departed")];
    await db.insert(links).values([
      { companyId: w.companyId, sailingId: box.id, shipmentId: open.id },
      { companyId: w.companyId, sailingId: box.id, shipmentId: cancelled.id },
      { companyId: w.companyId, sailingId: gone.id, shipmentId: sailed.id },
      { companyId: w.companyId, sailingId: gone.id, shipmentId: left.id, loadState: "short_shipped" },
    ]);
    const standing = await repo.standing([w.service.id], w.agent, w.companyId);
    expect(standing.map((g) => [g.stage, g.loadState, g.cancelled, g.n]).sort()).toEqual([[null, null, false, 1], ["departed", "booked", false, 1], ["departed", "short_shipped", false, 1], ["open", "booked", false, 1], ["open", "booked", true, 1]].sort());
    expect(standing.reduce((n, g) => n + g.n, 0)).toBe((await w.listed()).length);
    expect(await repo.standing([w.service.id], w.agent, randomUUID())).toEqual([]);

    const held: string[][] = [];
    const refuse = (jobs: string[]) => {
      held.push(jobs);
      throw new Error("still with it");
    };
    const give = (judgeCargo?: (jobs: string[]) => void) => coLoadingServiceRepository.setHandlingAgent(w.service.id, w.companyId, randomUUID(), () => "", w.agent, BY, pass, judgeCargo);
    await expect(give(refuse)).rejects.toThrow("still with it");
    expect(held).toEqual([[waiting, open, left].map((s) => s.jobNumber).sort()]);
    expect(await coLoadingServiceRepository.get(w.service.id, w.companyId)).toMatchObject({ handlingAgentId: w.agent });
    // Agreed to: it is given, and no shipment is changed.
    expect((await give())?.handlingAgentId).not.toBe(w.agent);
    const [still] = await db.select().from(shipmentTable).where(eq(shipmentTable.id, waiting.id));
    expect(still!.agentId).toBe(w.agent);
  });

  it("keep the day they came in on another service of the same agent, not with another agent", async () => {
    const w = await world();
    const [s, other, next] = [await w.newShipment(), await w.newService("Domestic"), randomUUID()];
    await w.confirm(s.id);
    await repo.setReceived(w.agent, [s.id], "2026-12-20", w.companyId, WANG);
    const last = async () => (await db.select().from(cargo).where(eq(cargo.shipmentId, s.id))).find((r) => !r.deletedAt);
    await repo.confirm(other.id, w.agent, [s.id], w.companyId, BY, pass);
    expect(await last()).toMatchObject({ serviceId: other.id, receivedOn: "2026-12-20", receivedByName: "Agent Wang" });
    await repo.confirm(other.id, next, [s.id], w.companyId, BY, pass);
    expect(await last()).toMatchObject({ agentCustomerId: next, receivedOn: null, receivedByName: "" });
    await repo.confirm(other.id, w.agent, [s.id], w.companyId, BY, pass);
    expect(await last()).toMatchObject({ agentCustomerId: w.agent, receivedOn: null });
  });

  it("are measured where they came in: accepted as shown, counted by it in the box, and kept by the same agent only", async () => {
    const w = await world();
    const s = await w.newShipment({ pcs: "10", totalWeightTons: "1.2", totalVolumeCbm: "8" });
    await w.confirm(s.id);
    const figures = { colli: 9, weightKg: 1250.5, volumeCbm: null };
    const said = (more: object = {}) => ({ figures, damage: "Wet", words: "Measured 9 colli", ...more });
    const words = () => "Measured 9 colli";
    const accept = async (at?: string) => repo.acceptMeasured(w.agent, s.id, at ?? (await row()).measuredAt!.toISOString(), w.companyId, BY, words);
    const row = async () => (await w.listed())[0]!;
    const counted = async () => (await coLoadingSailingRepository.cargoOfShipments([s.id], w.companyId)).get(s.id)!.accepted;
    expect(await repo.acceptMeasured(w.agent, s.id, "x", w.companyId, BY, words)).toBe("gone");
    await repo.setReceived(w.agent, [s.id], "2026-12-20", w.companyId, WANG, said());
    expect(await row()).toMatchObject({ receivedOn: "2026-12-20", measured: figures, accepted: null, damage: "Wet" });
    expect(await counted()).toBeNull();
    // The same again changes nothing, and the day alone leaves what was measured.
    expect(await repo.setReceived(w.agent, [s.id], "2026-12-20", w.companyId, WANG, said())).toEqual([]);
    await repo.setReceived(w.agent, [s.id], "2026-12-21", w.companyId, WANG);
    expect(await row()).toMatchObject({ receivedOn: "2026-12-21", measured: figures });
    expect(await accept(new Date(0).toISOString())).toBe("changed");
    expect(await repo.acceptMeasured(w.agent, s.id, (await row()).measuredAt!.toISOString(), randomUUID(), BY, words)).toBe("gone");
    expect(await accept()).toMatchObject({ measured: figures, told: { shipmentId: s.id } });
    expect(await accept()).toBe("same");
    expect(await counted()).toEqual(figures);
    expect((await coLoadingSailingRepository.cargoOfShipments([s.id], randomUUID())).size).toBe(0);
    // Measured again, what was accepted counts until the new one is.
    await repo.setReceived(w.agent, [s.id], "2026-12-21", w.companyId, WANG, said({ figures: { ...figures, colli: 8 } }));
    expect(await counted()).toEqual(figures);
    // On another service of the same agent it is in the same warehouse.
    await repo.takeBack(w.service.id, [s.id], w.companyId);
    await w.confirm(s.id);
    expect(await row()).toMatchObject({ damage: "Wet", measured: { colli: 8 }, accepted: figures });
    // Its row stays, but it names another agent now.
    await db.update(shipmentTable).set({ agentId: randomUUID() }).where(eq(shipmentTable.id, s.id));
    expect(await counted()).toBeNull();
    await db.update(shipmentTable).set({ agentId: w.agent }).where(eq(shipmentTable.id, s.id));
    // Not received after all: nothing was measured either.
    await repo.setReceived(w.agent, [s.id], null, w.companyId, WANG);
    expect(await row()).toMatchObject({ receivedOn: null, measured: null, accepted: null, damage: "" });
    const lines = await db.select().from(shipmentAuditTable).where(eq(shipmentAuditTable.shipmentId, s.id));
    expect(lines.map((l) => l.field).filter((f) => f.startsWith("agentMeasured")).sort()).toEqual(["agentMeasured", "agentMeasured", "agentMeasuredAccepted"]);
  });

  it("are taken back while in no box, and never at the moment the agent puts them in one", async () => {
    const w = await world();
    const s = await w.newShipment();
    const box = await w.newSailing();
    await w.confirm(s.id);
    const put = coLoadingSailingRepository.link(box.id, [s.id], w.companyId, WANG, () => "", async (tx, now) => {
      await repo.holdBox(tx, now, w.companyId);
      if ((await repo.holdConfirmed(tx, w.agent, [s.id], w.companyId)) !== 1) throw new Error("gone");
      await new Promise((r) => setTimeout(r, 150));
    });
    await new Promise((r) => setTimeout(r, 50));
    const back = await repo.takeBack(w.service.id, [s.id], w.companyId);
    await put;
    expect(back).toBe("in_box");
    await coLoadingSailingRepository.unlinkMany(box.id, [s.id], w.companyId, WANG, () => "");
    expect(await repo.takeBack(w.service.id, [s.id], randomUUID())).toBe("gone");
    expect(await repo.takeBack(w.service.id, [s.id], w.companyId)).toBe("done");
    expect(await w.listed()).toEqual([]);
    expect(await w.offered()).toEqual([s.id]);
  });

  it("take turns in one box: the second sees what the first put in, and a refusal puts in nothing", async () => {
    const w = await world();
    const [a, b] = [await w.newShipment(), await w.newShipment()];
    const box = await w.newSailing();
    await w.confirm(a.id, b.id);
    const put = (id: string) =>
      coLoadingSailingRepository.link(box.id, [id], w.companyId, WANG, () => "", async (tx, now) => {
        const { service, inBox } = await repo.holdBox(tx, now, w.companyId);
        expect(service).toMatchObject({ id: w.service.id });
        if (inBox.length > 0) throw new Error("something was put in meanwhile");
      });
    const both = await Promise.allSettled([put(a.id), put(b.id)]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await w.listed()).filter((r) => r.sailingId)).toHaveLength(1);
  });

  it("fill the box only while they are in it: not Short-shipped, and not deleted; a refused mark changes nothing", async () => {
    const w = await world();
    const [a, b, gone] = [await w.newShipment(), await w.newShipment(), await w.newShipment({ deletedAt: new Date() })];
    const box = await w.newSailing();
    for (const s of [a, b, gone]) await db.insert(links).values({ companyId: w.companyId, sailingId: box.id, shipmentId: s.id });
    const inBox = () => db.transaction(async (tx) => (await repo.holdBox(tx, box, w.companyId)).inBox);
    expect((await inBox()).sort()).toEqual([a.id, b.id].sort());
    expect(await coLoadingSailingRepository.setLoadStates(box.id, [a.id], w.companyId, "short_shipped", WANG)).toBe(true);
    expect(await inBox()).toEqual([b.id]);
    const full = async () => {
      throw new Error("full");
    };
    await expect(coLoadingSailingRepository.setLoadStates(box.id, [a.id], w.companyId, "loaded", WANG, undefined, full)).rejects.toThrow("full");
    expect(await inBox()).toEqual([b.id]);
  });

  it("keep the day they came in, once they have a row", async () => {
    const w = await world();
    const s = await w.newShipment();
    await db.insert(links).values({ companyId: w.companyId, sailingId: (await w.newSailing()).id, shipmentId: s.id });
    expect(await repo.setReceived(w.agent, [s.id], "2026-12-30", w.companyId, WANG)).toBeNull();
    await repo.ensureConfirmed(w.service.id, w.agent, [s.id], w.companyId);
    await repo.ensureConfirmed(w.service.id, w.agent, [s.id], w.companyId);
    expect(await repo.setReceived(w.agent, [s.id], "2026-12-30", w.companyId, WANG)).toMatchObject([{ shipmentId: s.id, serviceId: w.service.id }]);
    expect((await w.listed())[0]).toMatchObject({ receivedOn: "2026-12-30" });
    expect(await repo.setReceived(randomUUID(), [s.id], null, w.companyId, WANG)).toBeNull();
    expect(await repo.ownInBox((await w.listed())[0]!.sailingId!, w.agent, [s.id], w.companyId)).toMatchObject([{ id: s.id, loadState: "booked" }]);
  });
});

describe("what the agent asks", () => {
  it("is booked once per form, changed as it was shown, and confirmed as a shipment", async () => {
    const w = await world();
    const requestId = randomUUID();
    const ask = () => repo.ask({ serviceId: w.service.id, agentCustomerId: w.agent, kind: "nominated", fields, requestId }, w.companyId, WANG, pass, DAY);
    const sent = await Promise.all([ask(), ask()]);
    expect(sent.filter((r) => "earlier" in r)).toHaveLength(1);
    const row = sent.find((r) => !("earlier" in r)) as typeof cargo.$inferSelect;
    expect(await askedByAgent(w.agent, w.companyId)).toBe(1);
    expect(await repo.change(row.id, { ...fields, colli: 9 }, w.companyId, "old", "Wang")).toBe("changed");
    expect(await repo.change(row.id, { ...fields, colli: 9 }, w.companyId, row.updatedAt.toISOString(), "Wang")).toBe("done");
    expect(await repo.change(row.id, null, randomUUID(), row.updatedAt.toISOString(), "Wang")).toBe("decided");
    const [now] = await repo.askedOf([w.service.id], w.agent, w.companyId, long);
    expect(now).toMatchObject({ colli: 9, status: "asked" });
    const s = await w.newShipment();
    await db.transaction(async (tx) => {
      const held = await repo.holdAsked(tx, row.id, w.companyId, now!.updatedAt.toISOString());
      await repo.confirmAsked(tx, held as typeof cargo.$inferSelect, s.id, BY);
    });
    // Its own reference stays beside the shipment, and what was asked stays listed with our job number for a while; what we confirmed ourselves was never asked.
    expect(await w.listed()).toMatchObject([{ id: s.id, reference: fields.reference }]);
    const ours = await w.newShipment();
    await repo.confirm(w.service.id, w.agent, [ours.id], w.companyId, BY, pass);
    expect(await repo.askedOf([w.service.id], w.agent, w.companyId, long)).toMatchObject([{ id: row.id, status: "confirmed", jobNumber: s.jobNumber }]);
    expect(await repo.askedOf([w.service.id], w.agent, w.companyId, new Date(Date.now() + 60_000))).toEqual([]);
    expect(await db.transaction((tx) => repo.refuseAsked(tx, row.id, w.companyId, now!.updatedAt.toISOString(), "late", BY))).toBe("decided");
    // Taken back before Invoicing was reached: the shipment is owed the agent's charges all the same.
    expect(await repo.takeBack(w.service.id, [s.id], w.companyId)).toBe("done");
    expect(await repo.cargoOf(row.id, w.companyId)).toBeNull();
    expect(await repo.chargesOf(row.id, w.companyId)).toEqual({ id: row.id, shipmentId: s.id, agentCustomerId: w.agent, charges: fields.charges });
    expect(await repo.chargesOf(row.id, randomUUID())).toBeNull();
  });

  it("holds the closing of its service, and is counted for the bell of whoever it is for", async () => {
    const w = await world();
    const row = await repo.ask({ serviceId: w.service.id, agentCustomerId: w.agent, kind: "nominated", fields, requestId: null }, w.companyId, WANG, pass, DAY);
    const box = { vessel: "WEEK 3", voyage: "", pol: "A", pod: "B", hub: "C", containerType: "40' HC", containerCount: 1, cutoffDate: null, departureDate: null };
    const proposal = { serviceId: w.service.id, agentCustomerId: w.agent, note: "", requestId: randomUUID(), ...box };
    // Two sends of one form at once: one box.
    const sent = await Promise.all([1, 2].map(() => repo.propose(proposal, w.companyId, WANG, pass, DAY)));
    expect(sent.filter((s) => "earlier" in s)).toHaveLength(1);
    const { id } = sent.find((s) => "id" in s) as { id: string };
    expect(await db.transaction((tx) => queueWaiting(tx, w.service.id, w.companyId))).toBe(2);
    expect(await repo.waitingForUs(w.companyId, manager)).toMatchObject([{ serviceId: w.service.id, asked: 1, proposals: 1 }]);
    // The board counts the same, with the bookings on its sailings (Council Outlay 19, K4); another company's are not among them.
    expect([...(await repo.waitingByService(w.companyId))]).toEqual([[w.service.id, 2]]);
    const { more: _more, charges: _charges, ...booked } = fields;
    await db.insert(agentBookings).values({ ...booked, companyId: w.companyId, sailingId: (await w.newSailing()).id, agentCustomerId: w.agent, kind: "nominated", weightKg: "1200", volumeCbm: "5", status: "waiting", createdById: WANG.id, createdByName: WANG.name } as typeof agentBookings.$inferInsert);
    expect([...(await repo.waitingByService(w.companyId))]).toEqual([[w.service.id, 3]]);
    expect((await repo.waitingByService(randomUUID())).size).toBe(0);
    await db.update(agentBookings).set({ status: "refused" }).where(eq(agentBookings.companyId, w.companyId));
    // Nor is the service turned to export meanwhile: it would have no queue to answer them in. Its other fields are free.
    const { name, serviceName, frequency, mode, origin, destination, note } = w.service;
    const values = { name, serviceName, frequency, direction: "import", mode, origin, destination, note } as Parameters<typeof coLoadingServiceRepository.update>[2];
    const judge = (waiting: number) => {
      if (waiting) throw new Error(`${waiting} wait`);
    };
    await expect(coLoadingServiceRepository.update(w.service.id, w.companyId, { ...values, direction: "export" }, { judge })).rejects.toThrow("2 wait");
    expect(await coLoadingServiceRepository.update(w.service.id, w.companyId, { ...values, note: "New" }, { judge })).toMatchObject({ direction: "import", note: "New" });
    expect(await repo.waitingForUs(w.companyId, person(BY.id))).toHaveLength(1);
    expect(await repo.waitingForUs(w.companyId, person(randomUUID()))).toEqual([]);
    expect(await repo.waitingForUs(randomUUID(), manager)).toEqual([]);
    // Approved once: the second answer finds it settled, and a sailing whose approval fails is not made.
    const made = await coLoadingSailingRepository.create({ companyId: w.companyId, serviceId: w.service.id, ...box }, async (tx, s) => void (await repo.settleProposal(id, w.companyId, { status: "approved", sailingId: s.id }, BY, tx)));
    expect(await repo.proposal(id, w.companyId)).toMatchObject({ status: "approved", sailingId: made.id });
    await expect(
      coLoadingSailingRepository.create({ companyId: w.companyId, serviceId: w.service.id, ...box }, async (tx) => {
        if (!(await repo.settleProposal(id, w.companyId, { status: "refused", refusedReason: "x" }, BY, tx))) throw new Error("settled");
      }),
    ).rejects.toThrow("settled");
    expect(await db.select().from(sailings).where(eq(sailings.serviceId, w.service.id))).toHaveLength(2);
    expect(await db.transaction((tx) => repo.refuseAsked(tx, (row as { id: string }).id, w.companyId, (row as { updatedAt: Date }).updatedAt.toISOString(), "Full", BY))).toBe("done");
    expect(await repo.askedOf([w.service.id], w.agent, w.companyId, long)).toMatchObject([{ status: "refused", refusedReason: "Full" }]);
    expect(await db.transaction((tx) => queueWaiting(tx, w.service.id, w.companyId))).toBe(0);
  });
});

describe("the record between us and the agent", () => {
  const act = (w: { companyId: string; agent: string; service: { id: string } }, more: Partial<NewAct>): NewAct => ({ companyId: w.companyId, serviceId: w.service.id, sailingId: null, agentCustomerId: w.agent, side: "agent", did: "put", text: "Put in the box: T1", agentText: "Put in the box: T1", shipmentIds: [], byId: WANG.id, byName: "Wang", ...more });

  it("is told to who hears of the service, and of a shipment to its person in charge and cover, until each takes it off", async () => {
    const w = await world();
    const [charge, cover, coordinator, confirmer, stranger] = Array.from({ length: 5 }, () => randomUUID()) as [string, string, string, string, string];
    const [s, box] = [await w.newShipment({ personInChargeUserId: charge, holidayCoverUserId: cover }), await w.newSailing()];
    await repo.confirm(w.service.id, w.agent, [s.id], w.companyId, { id: confirmer, name: "K" }, pass);
    await record.add(act(w, { sailingId: box.id, shipmentIds: [s.id] }));
    await record.add(act(w, { did: "received", text: "Received", shipmentIds: [] }));
    // Said elsewhere already, or ours: never in our bell.
    await record.add(act(w, { did: "booked", sailingId: box.id, text: "Booked" }));
    await record.add(act(w, { side: "ours", did: "confirmed", text: "Confirmed", shipmentIds: [s.id] }));
    const heard = async (who: Hearer) => (await record.bellFor(w.companyId, who, long)).map((a) => a.text).sort();
    const both = ["Put in the box: T1", "Received"];
    expect(await heard(manager)).toEqual(both);
    expect(await heard(person(BY.id))).toEqual(both);
    for (const who of [charge, cover, confirmer]) expect(await heard(person(who)), who).toEqual(["Put in the box: T1"]);
    expect(await heard(person(stranger))).toEqual([]);
    // With a coordinator named: they hear it, no longer the managers or its maker - but for the shipment's own people.
    await coLoadingServiceRepository.setCoordinators(w.service.id, w.companyId, [coordinator], (ids) => ids.join());
    expect(await heard(person(coordinator))).toEqual(both);
    for (const who of [manager, person(BY.id), person(confirmer)]) expect(await heard(who)).toEqual([]);
    expect(await heard(person(charge))).toEqual(["Put in the box: T1"]);
    expect(await heard({ ...manager, unheard: [w.service.id] })).toEqual(both);
    const [line] = await record.bellFor(w.companyId, person(charge), long);
    await record.seen([line!.id], randomUUID(), charge, { side: "agent" });
    await record.seen([line!.id], w.companyId, charge, { side: "ours", agentCustomerId: w.agent });
    expect(await heard(person(charge))).toHaveLength(1);
    await record.seen([line!.id], w.companyId, charge, { side: "agent" });
    expect(await heard(person(charge))).toEqual([]);
    expect(await heard(person(coordinator))).toEqual(both);
  });

  it("gives the agent only what it was told, and each sailing its own lines with those of its shipments", async () => {
    const w = await world();
    const [a, b, box, other, me] = [await w.newShipment(), await w.newShipment(), await w.newSailing(), await w.newSailing(), randomUUID()];
    await db.insert(links).values({ companyId: w.companyId, sailingId: box.id, shipmentId: a.id });
    await record.add(act(w, { side: "ours", did: "confirmed", text: "Confirmed A", agentText: "A for you", shipmentIds: [a.id] }));
    await record.add(act(w, { side: "ours", did: "confirmed", text: "Confirmed B", agentText: "B for you", shipmentIds: [b.id] }));
    await record.add(act(w, { did: "moved", text: "Moved here", agentText: "Moved here", sailingId: other.id, toSailingId: box.id }));
    await record.add(act(w, { side: "ours", did: "marked", text: "Ours alone", agentText: "", sailingId: box.id }));
    const texts = async (agent: string | null, company = w.companyId) => (await record.ofSailing(box.id, company, agent)).map((l) => l.text).sort();
    expect(await texts(null)).toEqual(["Confirmed A", "Moved here", "Ours alone"]);
    expect(await texts(w.agent)).toEqual(["Confirmed A", "Moved here"]);
    expect(await texts(randomUUID())).toEqual([]);
    expect(await texts(null, randomUUID())).toEqual([]);
    const news = async (agent = w.agent, user: string | null = me) => (await record.newsOf([w.service.id], agent, w.companyId, user, long)).map((n) => n.agentText).sort();
    expect(await news()).toEqual(["A for you", "B for you"]);
    expect(await news(randomUUID())).toEqual([]);
    const ids = (await record.newsOf([w.service.id], w.agent, w.companyId, me, long)).map((n) => n.id);
    await record.seen(ids, w.companyId, me, { side: "ours", agentCustomerId: randomUUID() });
    expect(await news()).toHaveLength(2);
    await record.seen(ids, w.companyId, me, { side: "ours", agentCustomerId: w.agent });
    expect(await news()).toEqual([]);
    expect(await news(w.agent, null)).toHaveLength(2);
  });
});

describe("the one note of each side", () => {
  it("is kept on the shipment's row, all or none; a hold ends when the cargo comes in or goes in a box", async () => {
    const w = await world();
    const [a, b] = [await w.newShipment(), await w.newShipment()];
    await repo.confirm(w.service.id, w.agent, [a.id, b.id], w.companyId, BY, pass, "By the 5th");
    const of = async (id: string) => (await w.listed()).find((r) => r.id === id);
    expect(await of(a.id)).toMatchObject({ ourNote: "By the 5th", holdReason: "" });
    expect(await repo.setOurNote(w.agent, [a.id, b.id], "By the 6th", w.companyId)).toHaveLength(2);
    expect(await repo.setOurNote(w.agent, [a.id, b.id], "By the 6th", w.companyId)).toEqual([]);
    expect(await repo.setOurNote(w.agent, [a.id, randomUUID()], "x", w.companyId)).toBeNull();
    expect(await repo.setHold(randomUUID(), [a.id], "shipper", "", w.companyId)).toBeNull();
    await repo.setHold(w.agent, [a.id], "shipper", "called", w.companyId);
    await repo.setHold(w.agent, [b.id], "customs", "", w.companyId);
    expect(await of(a.id)).toMatchObject({ ourNote: "By the 6th", holdReason: "shipper", holdNote: "called", holdAt: expect.any(Date) });
    await repo.setReceived(w.agent, [a.id, b.id], "2026-12-30", w.companyId, WANG);
    expect(await of(a.id)).toMatchObject({ holdReason: "", holdNote: "", holdAt: null });
    expect(await of(b.id)).toMatchObject({ holdReason: "customs" });
    await db.transaction((tx) => repo.endHold(tx, [b.id], w.companyId));
    expect(await of(b.id)).toMatchObject({ holdReason: "", ourNote: "By the 6th" });
    // The day is in each shipment's history, once.
    await repo.setReceived(w.agent, [a.id], "2026-12-30", w.companyId, WANG);
    expect(await db.select().from(shipmentAuditTable).where(eq(shipmentAuditTable.shipmentId, a.id))).toMatchObject([{ field: "agentReceivedOn", oldValue: null, newValue: "2026-12-30", userId: WANG.id }]);
  });

  it("keeps why cargo was left behind until its next mark, and says it in the sailing's changes", async () => {
    const w = await world();
    const [s, box] = [await w.newShipment(), await w.newSailing()];
    await db.insert(links).values({ companyId: w.companyId, sailingId: box.id, shipmentId: s.id });
    const mark = (state: string, more?: Partial<SaidOfMark>) => coLoadingSailingRepository.setLoadStates(box.id, [s.id], w.companyId, state, WANG, undefined, undefined, more && { shortReason: "", shortNote: "", loadedColli: null, words: "", ...more });
    const now = async () => (await db.select().from(links).where(eq(links.shipmentId, s.id)))[0];
    await mark("short_shipped", { shortReason: "no_space", shortNote: "high", words: "No space: high" });
    expect(await now()).toMatchObject({ loadState: "short_shipped", shortReason: "no_space", shortNote: "high" });
    await mark("short_shipped", { shortReason: "customs", words: "Customs" });
    expect(await now()).toMatchObject({ shortReason: "customs", shortNote: "" });
    await mark("loaded", { loadedColli: 6, words: "6 of 10 colli" });
    expect(await now()).toMatchObject({ loadState: "loaded", shortReason: "", loadedColli: 6 });
    // The same mark once more, said of all of it: the remark goes.
    await mark("loaded", {});
    expect(await now()).toMatchObject({ loadState: "loaded", loadedColli: null });
    const kept = await db.select().from(changes).where(eq(changes.sailingId, box.id));
    expect(kept.map((c) => c.reason).sort()).toEqual(["", "6 of 10 colli", "Customs", "No space: high"]);
  });
});

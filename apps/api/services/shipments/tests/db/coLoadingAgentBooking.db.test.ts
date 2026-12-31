import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "../../db/db";
import { bookingClosed, NO_MORE, type BookingFields } from "../../lib/coLoadingBooking";
import { CANCELLED_STATUS } from "../../lib/fieldDefaults";
import { coLoadingAgentBookingRepository as repo, SHIPMENTS_TO_BOOK_MAX } from "../../repositories/coLoadingAgentBooking.repository";
import { coLoadingSailingRepository } from "../../repositories/coLoadingSailing.repository";
import { coLoadingAgentBookingTable as bookings } from "../../schemas/coLoadingAgentBooking.schema";
import { coLoadingBoxCostChangeTable as changes } from "../../schemas/coLoadingBoxCost.schema";
import { coLoadingServiceTable as services } from "../../schemas/coLoadingService.schema";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingSailingShipmentTable as links } from "../../schemas/coLoadingSailingShipment.schema";
import { shipmentTable } from "../../schemas/shipment.schema";
import { waitingInBoxes, waitingOn } from "../../services/coLoadingWaiting";

// A handling agent's bookings against the shipments database. Runs only under `encore test`
// (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const BY = { id: randomUUID(), name: "Agent Wang" };
const BOSS = { id: randomUUID(), name: "Boss" };
/** From when an account's requests count for its daily limit. */
const DAY = new Date(0);
const fields: BookingFields = { shipper: "Tools", consignee: "Trade", reference: "R1", cargoDescription: "", colli: 4, weightKg: 1200.5, volumeCbm: 5.125, dangerous: false, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "", charges: [{ type: "revenue", what: "Freight", amount: 100.25, currency: "EUR" }], more: NO_MORE };
const openOnly = (s: { stage: string; departureDate: string | null }) => {
  const closed = bookingClosed(s, "2026-12-31");
  if (closed) throw new Error(closed);
};
const newSailing = async (companyId: string, stage = "open") => (await db.insert(sailings).values({ companyId, serviceId: randomUUID(), vessel: "WEEK 2", pol: "A", pod: "B", hub: "C", containerType: "40' HC", stage }).returning())[0]!;
/** What a service of this lane takes: newShipment's own Service Name, direction and mode. */
const LANE = { serviceName: "ISHA", mode: "sea_lcl", direction: "import" };
const newShipment = async (companyId: string, agentId: string, more: Partial<typeof shipmentTable.$inferInsert> = {}) =>
  (await db.insert(shipmentTable).values({ companyId, jobNumber: `T${randomUUID().slice(0, 8)}`, tradeDirection: "Import", serviceName: "ISHA", freightMode: "Sea Freight", loadType: "LCL", agentId, ...more }).returning())[0]!;
const send = (sailingId: string, companyId: string, agent: string, shipmentId: string | null = null, kind = shipmentId ? "nominated" : "routed", requestId?: string) =>
  repo.create({ sailingId, agentCustomerId: agent, kind, shipmentId, jobNumber: "", fields, requestId }, companyId, BY, openOnly, DAY);
/** One that is no second send. */
const book = async (...of: Parameters<typeof send>) => {
  const made = await send(...of);
  if (typeof made !== "string" && "earlier" in made) throw new Error("booked before");
  return made;
};
const offered = async (agent: string, companyId: string) => (await repo.shipmentsToBook(agent, companyId, LANE)).shipments.map((x) => x.id);

describe("a handling agent's booking", () => {
  it("is kept with its figures and money, waits on its sailing, and stands in the history without the money", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const s = await newSailing(companyId);
    const made = await book(s.id, companyId, agent);
    expect(made).toMatchObject({ status: "waiting", weightKg: "1200.5", volumeCbm: "5.125", charges: fields.charges, createdByName: "Agent Wang" });
    expect((await repo.waitingOf([s.id], companyId)).get(s.id)).toMatchObject([{ jobNumber: "", shipmentGone: false, onSailingId: null }]);
    expect((await repo.waitingOf([s.id], randomUUID())).size).toBe(0);
    const [kept] = await db.select().from(changes).where(and(eq(changes.sailingId, s.id), eq(changes.kind, "agent_booking")));
    expect(kept).toMatchObject({ changedByName: "Agent Wang", newNote: "Agent booking made: routed, Tools, 4 colli, 1,200.5 kg, 5.125 cbm" });
  });

  it("takes room in the box, but no second room beside the shipment it names when that is put in", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const [s, own] = [await newSailing(companyId), await newShipment(companyId, agent)];
    const [named, loose] = [await book(s.id, companyId, agent, own.id), await book(s.id, companyId, agent)] as { id: string }[];
    const held = async (but?: string[]) => (await waitingInBoxes([s], companyId, but)).get(s.id)!.map((b) => b.id);
    expect((await held()).sort()).toEqual([named!.id, loose!.id].sort());
    expect(await held([own.id])).toEqual([loose!.id]);
    // Once the sailing has left they take no room, and are still to be answered.
    expect((await waitingOn([{ ...s, stage: "departed" }], companyId)).get(s.id)).toEqual({ inBox: [], toAnswer: 2 });
  });

  it("is judged beside what all bookings waiting on the sailing come to, whoever's they are", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const s = await newSailing(companyId);
    const first = await book(s.id, companyId, agent);
    if (typeof first === "string") throw new Error("not booked");
    await book(s.id, companyId, randomUUID());
    const seen: unknown[] = [];
    await repo.create({ sailingId: s.id, agentCustomerId: agent, kind: "routed", shipmentId: null, jobNumber: "", fields }, companyId, BY, (_s, waiting, _l, sum) => void seen.push([waiting, sum]), DAY);
    expect(seen).toEqual([[1, { weightKg: 2401, volumeCbm: 10.25 }]]);
    await repo.change(first, { ...fields, colli: 5 }, first.updatedAt.toISOString(), "", BY, (_s, sum) => void seen.push(sum));
    expect(seen[1]).toEqual({ weightKg: 3601.5, volumeCbm: 15.375 });
  });

  it("is not made on a closed sailing or in another company", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, "closed");
    await expect(book(s.id, companyId, randomUUID())).rejects.toThrow(/closed for cargo/);
    expect(await book(s.id, randomUUID(), randomUUID())).toBe("gone");
    expect((await repo.waitingOf([s.id], companyId)).size).toBe(0);
  });

  it("holds its shipment once, and says when it went on a sailing or was cancelled", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const [s, other] = [await newSailing(companyId), await newSailing(companyId)];
    const [mine, rival, linked] = [await newShipment(companyId, agent), await newShipment(companyId, randomUUID()), await newShipment(companyId, agent)];
    await newShipment(companyId, agent, { status: CANCELLED_STATUS });
    await db.insert(links).values({ companyId, sailingId: other.id, shipmentId: linked.id });
    expect(await offered(agent, companyId)).toEqual([mine.id]);
    expect(await repo.shipmentToBook(mine.id.toUpperCase(), agent, companyId)).toMatchObject({ id: mine.id });
    for (const id of [rival.id, linked.id, "abc"]) expect(await repo.shipmentToBook(id, agent, companyId)).toBeNull();
    const twice = await Promise.all([book(s.id, companyId, agent, mine.id), book(other.id, companyId, agent, mine.id)]);
    expect(twice.filter((r) => r === "taken")).toHaveLength(1);
    expect(await offered(agent, companyId)).toEqual([]);
    expect(await repo.shipmentToBook(mine.id, agent, companyId)).toBeNull();
    const at = (twice[0] === "taken" ? other : s).id;
    const now = async () => (await repo.waitingOf([at], companyId)).get(at)![0]!;
    await db.insert(links).values({ companyId, sailingId: other.id, shipmentId: mine.id });
    expect(await now()).toMatchObject({ jobNumber: mine.jobNumber, onSailingId: other.id });
    await db.update(shipmentTable).set({ status: CANCELLED_STATUS }).where(eq(shipmentTable.id, mine.id));
    expect((await now()).shipmentGone).toBe(true);
  });

  it("offers the shipments of the service's own lane before it stops at the newest, says when older ones are left out, and books one of those by its id", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const old = await newShipment(companyId, agent, { serviceName: " isha ", createdAt: new Date("2026-01-01T08:00:00Z") });
    // As many newer ones of another lane as the list holds: they do not push it out.
    const many = (serviceName: string, n: number) =>
      db.insert(shipmentTable).values(Array.from({ length: n }, () => ({ companyId, jobNumber: `T${randomUUID().slice(0, 13)}`, tradeDirection: "Import", serviceName, freightMode: "Sea Freight", loadType: "LCL", agentId: agent })));
    await many("OTHER", SHIPMENTS_TO_BOOK_MAX);
    await newShipment(companyId, agent, { tradeDirection: "Export" });
    await newShipment(companyId, agent, { loadType: "Full Load" });
    expect(await repo.shipmentsToBook(agent, companyId, LANE)).toEqual({ shipments: [expect.objectContaining({ id: old.id })], more: false });
    await many("ISHA", SHIPMENTS_TO_BOOK_MAX);
    const { shipments, more } = await repo.shipmentsToBook(agent, companyId, LANE);
    expect([shipments.length, more, shipments.some((x) => x.id === old.id)]).toEqual([SHIPMENTS_TO_BOOK_MAX, true, false]);
    expect(await repo.shipmentToBook(old.id, agent, companyId)).toMatchObject({ id: old.id });
  });

  it("is made once for one request id, also by two sends at one moment, and a send without one is a booking of its own", async () => {
    const [companyId, agent, request] = [randomUUID(), randomUUID(), randomUUID()];
    const s = await newSailing(companyId);
    const form = (who = agent, sailing = s) => send(sailing.id, companyId, who, null, "routed", request);
    const both = (await Promise.all([form(), form()])).map((made) => (typeof made === "string" ? { gone: made } : "earlier" in made ? { earlier: made.earlier } : { made }));
    const one = both.find((b) => b.made)!.made!;
    // The other gets the first one's, and is told so.
    expect(both.find((b) => !b.made)).toMatchObject({ earlier: { id: one.id } });
    const other = await newSailing(companyId);
    expect(await form(agent, other)).toMatchObject({ earlier: { id: one.id, sailingId: s.id } });
    expect(await repo.byRequest(request, agent, companyId)).toMatchObject({ id: one.id });
    expect(await db.select().from(changes).where(and(eq(changes.sailingId, s.id), eq(changes.kind, "agent_booking")))).toHaveLength(1);
    // Withdrawn since: a late second send does not book it again.
    await repo.change(one, null, one.updatedAt.toISOString(), "", BY, () => undefined);
    expect(await form()).toMatchObject({ earlier: { id: one.id, status: "withdrawn" } });
    // Another agent's or company's request id says nothing here.
    for (const [who, company] of [[randomUUID(), companyId], [agent, randomUUID()]] as const) expect(await repo.byRequest(request, who, company)).toBeNull();
    expect(await form(randomUUID())).toMatchObject({ status: "waiting" });
    // An older page sends none: each is kept.
    await repo.create({ sailingId: s.id, agentCustomerId: agent, kind: "routed", shipmentId: null, jobNumber: "", fields }, companyId, BY, openOnly, DAY);
    await repo.create({ sailingId: s.id, agentCustomerId: agent, kind: "routed", shipmentId: null, jobNumber: "", fields }, companyId, BY, openOnly, DAY);
    expect((await repo.waitingOf([s.id], companyId)).get(s.id)).toHaveLength(3);
  });

  it("holds the limit of those that wait for bookings sent at one moment", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const s = await newSailing(companyId);
    const sent = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        repo.create({ sailingId: s.id, agentCustomerId: agent, kind: "routed", shipmentId: null, jobNumber: "", fields }, companyId, BY, (_sailing, waiting) => {
          if (waiting >= 2) throw new Error("too many");
        }, DAY),
      ),
    );
    expect(sent.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect((await repo.waitingOf([s.id], companyId)).get(s.id)).toHaveLength(2);
  });

  it("is told to whoever sets its sailing's stage, until it is answered", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    const made = await book(s.id, companyId, randomUUID());
    if (typeof made === "string") throw new Error(made);
    const told = async () => {
      let n = -1;
      await coLoadingSailingRepository.setStageRecorded(s.id, companyId, "departed", BOSS, (_now, _unmarked, _row, waiting) => ((n = waiting), null), { cancelledStatus: CANCELLED_STATUS, markLoaded: () => false });
      return n;
    };
    expect(await told()).toBe(1);
    await repo.refuse(made, made.updatedAt.toISOString(), "Full", "", BOSS);
    expect(await told()).toBe(0);
  });

  it("is changed only as it was shown, by one of two saves at one moment, and only while it waits", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const s = await newSailing(companyId);
    const made = await book(s.id, companyId, agent);
    if (typeof made === "string") throw new Error(made);
    const expected = made.updatedAt.toISOString();
    const save = (colli: number) => repo.change(made, { ...fields, colli }, expected, "", BY, openOnly);
    const both = await Promise.all([save(5), save(6)]);
    expect(both.filter((r) => r === "changed")).toHaveLength(1);
    const now = (await repo.get(made.id, agent, companyId))!;
    expect(await repo.get(made.id, randomUUID(), companyId)).toBeNull();
    // Closed for cargo: no change any more, but it is still withdrawn, and then it no longer waits.
    await db.update(sailings).set({ stage: "closed" }).where(eq(sailings.id, s.id));
    await expect(repo.change(now, fields, now.updatedAt.toISOString(), "", BY, openOnly)).rejects.toThrow(/closed for cargo/);
    expect(await repo.change(now, null, now.updatedAt.toISOString(), "", BY, () => undefined)).toMatchObject({ status: "withdrawn" });
    expect(await repo.change(now, null, now.updatedAt.toISOString(), "", BY, () => undefined)).toBe("decided");
    expect((await repo.waitingOf([s.id], companyId)).size).toBe(0);
  });

  it("is told to whoever removes its sailing", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId);
    await book(s.id, companyId, randomUUID());
    let told = 0;
    await expect(
      coLoadingSailingRepository.removeJudged(s.id, companyId, BY, (_l, _c, _m, _x, waiting) => {
        told = waiting;
        throw new Error("kept");
      }),
    ).rejects.toThrow("kept");
    expect(told).toBe(1);
    expect(await db.select().from(bookings).where(eq(bookings.sailingId, s.id))).toHaveLength(1);
  });

  it("is accepted as a shipment in the box, once, and only as it was shown", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const s = await newSailing(companyId);
    const made = await book(s.id, companyId, agent);
    if (typeof made === "string") throw new Error(made);
    const expected = made.updatedAt.toISOString();
    const accept = (shipment: { id: string; jobNumber: string }, shown = expected) =>
      db.transaction(async (tx) => {
        const held = await repo.hold(tx, made, shown);
        return typeof held === "string" ? held : repo.accept(tx, held, shipment, "", BOSS);
      });
    const [one, two] = [await newShipment(companyId, agent), await newShipment(companyId, agent)];
    expect(await accept(one, new Date(0).toISOString())).toBe("changed");
    // Two people at one moment, and the agent withdrawing it: one of them wins.
    const three = await Promise.all([accept(one), accept(two), repo.change(made, null, expected, "", BY, () => undefined)]);
    expect(three.filter((r) => r === "decided")).toHaveLength(2);
    const now = (await repo.getOfCompany(made.id, companyId))!;
    expect(await repo.getOfCompany(made.id, randomUUID())).toBeNull();
    const linked = await db.select().from(links).where(eq(links.sailingId, s.id));
    if (now.status === "withdrawn") return expect(linked).toEqual([]);
    expect(now).toMatchObject({ status: "accepted", decidedById: BOSS.id, decidedByName: "Boss", decisionReason: "" });
    expect(linked.map((l) => l.shipmentId)).toEqual([now.shipmentId]);
    expect((await repo.waitingOf([s.id], companyId)).size).toBe(0);
  });

  it("is not accepted for a shipment on a sailing already: nothing is kept", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const [s, other] = [await newSailing(companyId), await newSailing(companyId)];
    const made = await book(s.id, companyId, agent);
    if (typeof made === "string") throw new Error(made);
    const mine = await newShipment(companyId, agent);
    await db.insert(links).values({ companyId, sailingId: other.id, shipmentId: mine.id });
    const accept = db.transaction(async (tx) => {
      const held = await repo.hold(tx, made, made.updatedAt.toISOString());
      if (typeof held === "string") throw new Error(held);
      if (!(await repo.accept(tx, held, mine, "", BOSS))) throw new Error("taken");
    });
    await expect(accept).rejects.toThrow("taken");
    expect(await repo.getOfCompany(made.id, companyId)).toMatchObject({ status: "waiting", shipmentId: null });
  });

  it("is only answered when its shipment is in this box already, once, and not when it was taken off", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const [s, other] = [await newSailing(companyId), await newSailing(companyId)];
    const mine = await newShipment(companyId, agent);
    const made = await book(s.id, companyId, agent, mine.id);
    if (typeof made === "string") throw new Error(made);
    const answer = () =>
      db.transaction(async (tx) => {
        const held = await repo.hold(tx, made, made.updatedAt.toISOString());
        return typeof held === "string" ? held : repo.acceptInBox(tx, held, { id: mine.id, jobNumber: mine.jobNumber }, BOSS);
      });
    const [elsewhere] = await db.insert(links).values({ companyId, sailingId: other.id, shipmentId: mine.id }).returning();
    expect(await answer()).toBe(false);
    expect(await repo.getOfCompany(made.id, companyId)).toMatchObject({ status: "waiting" });
    // Moved here by one of our people, and the sailing has left since.
    await db.update(links).set({ sailingId: s.id, loadState: "loaded" }).where(eq(links.id, elsewhere!.id));
    await db.update(sailings).set({ stage: "departed" }).where(eq(sailings.id, s.id));
    expect(await answer()).toBe(true);
    expect(await answer()).toBe("decided");
    expect(await repo.getOfCompany(made.id, companyId)).toMatchObject({ status: "accepted", shipmentId: mine.id, decidedByName: "Boss" });
    // Its link is as it was: one, with its mark.
    expect(await db.select().from(links).where(eq(links.shipmentId, mine.id))).toMatchObject([{ id: elsewhere!.id, sailingId: s.id, loadState: "loaded" }]);
    const [kept] = await db.select().from(changes).where(and(eq(changes.sailingId, s.id), eq(changes.changedByName, "Boss")));
    expect(kept!.newNote).toMatch(/^Agent booking accepted: nominated/);
  });

  it("counts what of Co-Loading rests on an agent's company: its live services and its waiting bookings", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const service = (more = {}) => ({ companyId, name: `S${randomUUID().slice(0, 6)}`, serviceName: `L${randomUUID().slice(0, 6)}`, mode: "sea_lcl", direction: "import", pol: "A", pod: "B", hub: "C", handlingAgentId: agent, ...more }) as typeof services.$inferInsert;
    await db.insert(services).values([service(), service({ deletedAt: new Date() }), service({ handlingAgentId: randomUUID() }), service({ companyId: randomUUID() })]);
    const s = await newSailing(companyId);
    const refused = await book(s.id, companyId, agent);
    await book(s.id, companyId, agent);
    await book(s.id, companyId, randomUUID());
    if (typeof refused === "string") throw new Error(refused);
    expect(await repo.agentUseOf(agent, companyId)).toEqual({ services: 1, bookings: 2 });
    await repo.refuse(refused, refused.updatedAt.toISOString(), "Full", "", BOSS);
    expect(await repo.agentUseOf(agent, companyId)).toEqual({ services: 1, bookings: 1 });
    expect(await repo.agentUseOf(agent, randomUUID())).toEqual({ services: 0, bookings: 0 });
  });

  it("knows a shipment marked Short-shipped on its live sailing, of its own company", async () => {
    const companyId = randomUUID();
    const s = await newSailing(companyId, "departed");
    const mine = await newShipment(companyId, randomUUID());
    const [link] = await db.insert(links).values({ companyId, sailingId: s.id, shipmentId: mine.id, loadState: "short_shipped" }).returning();
    const short = (company = companyId) => coLoadingSailingRepository.isShortShipped(mine.id, company);
    expect([await short(), await short(randomUUID())]).toEqual([true, false]);
    await db.update(links).set({ loadState: "loaded" }).where(eq(links.id, link!.id));
    expect(await short()).toBe(false);
    await db.update(links).set({ loadState: "short_shipped", deletedAt: new Date() }).where(eq(links.id, link!.id));
    expect(await short()).toBe(false);
  });

  it("is refused with its reason, on a sailing that left too, and stands so in the history", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const s = await newSailing(companyId);
    const mine = await newShipment(companyId, agent);
    const made = await book(s.id, companyId, agent, mine.id);
    if (typeof made === "string") throw new Error(made);
    await db.update(sailings).set({ stage: "departed" }).where(eq(sailings.id, s.id));
    const expected = made.updatedAt.toISOString();
    expect(await repo.refuse(made, expected, "Too late", mine.jobNumber, BOSS)).toBe("refused");
    expect(await repo.refuse(made, expected, "Again", mine.jobNumber, BOSS)).toBe("decided");
    expect(await repo.getOfCompany(made.id, companyId)).toMatchObject({ status: "refused", shipmentId: mine.id, decisionReason: "Too late" });
    const kept = await db.select().from(changes).where(and(eq(changes.sailingId, s.id), eq(changes.changedByName, "Boss")));
    expect(kept.map((k) => k.newNote)).toEqual([`Agent booking refused: nominated, ${mine.jobNumber}, 4 colli, 1,200.5 kg, 5.125 cbm. Reason: Too late`]);
    // The shipment is free to be booked again.
    expect(await offered(agent, companyId)).toEqual([mine.id]);
  });

  it("is told on the bell to the maker of its sailing or service, and to a manager for every sailing", async () => {
    const [companyId, maker, owner] = [randomUUID(), randomUUID(), randomUUID()];
    const hears = (userId: string, manager = false) => ({ userId, manager, unheard: [] });
    const [service] = await db.insert(services).values({ companyId, name: "Shanghai", serviceName: "CNSHA", mode: "sea_lcl", direction: "import", pol: "A", pod: "B", hub: "C", createdById: owner } as typeof services.$inferInsert).returning();
    const s = await newSailing(companyId);
    await db.update(sailings).set({ serviceId: service!.id, createdById: maker }).where(eq(sailings.id, s.id));
    await book(s.id, companyId, randomUUID());
    await book(s.id, companyId, randomUUID());
    for (const who of [hears(randomUUID(), true), hears(maker), hears(owner)]) expect(await repo.waitingSailings(companyId, who)).toMatchObject([{ sailingId: s.id, serviceId: service!.id, service: "Shanghai", vessel: "WEEK 2", waiting: 2, since: expect.any(Date) }]);
    expect(await repo.waitingSailings(companyId, hears(randomUUID()))).toEqual([]);
    expect(await repo.waitingSailings(randomUUID(), hears(maker, true))).toEqual([]);
  });

  it("is answered to its own agent only, with where its shipment stands now", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const s = await newSailing(companyId);
    const mine = await newShipment(companyId, agent);
    const [named, refused, waits] = [await book(s.id, companyId, agent, mine.id), await book(s.id, companyId, agent), await book(s.id, companyId, agent)];
    if (typeof named === "string" || typeof refused === "string" || typeof waits === "string") throw new Error("not booked");
    await db.transaction(async (tx) => {
      const held = await repo.hold(tx, named, named.updatedAt.toISOString());
      if (typeof held === "string") throw new Error(held);
      await repo.accept(tx, held, mine, "", BOSS);
    });
    await repo.refuse(refused, refused.updatedAt.toISOString(), "Full", "", BOSS);
    const read = () => repo.answeredOf(s.id, agent, companyId);
    expect((await read()).map((b) => [b.status, b.jobNumber, b.onSailingId])).toEqual([["refused", "", null], ["accepted", mine.jobNumber, s.id]]);
    expect(await repo.refusedCounts([s.id], agent, companyId)).toEqual(new Map([[s.id, 1]]));
    for (const [a, c] of [[randomUUID(), companyId], [agent, randomUUID()]] as const) {
      expect(await repo.answeredOf(s.id, a, c)).toEqual([]);
      expect((await repo.refusedCounts([s.id], a, c)).size).toBe(0);
    }
    // The list across sailings: what waits first, then the answers since a day; of the named services, this agent and this company only.
    const home = async (service = s.serviceId, a = agent, c = companyId, since = new Date(0)) => (await repo.homeOf([randomUUID(), service], a, c, since)).rows;
    expect((await home()).map((b) => [b.status, b.jobNumber, b.serviceId, b.vessel])).toEqual([["waiting", "", s.serviceId, "WEEK 2"], ["refused", "", s.serviceId, "WEEK 2"], ["accepted", mine.jobNumber, s.serviceId, "WEEK 2"]]);
    expect((await home(s.serviceId, agent, companyId, new Date(Date.now() + 60_000))).map((b) => b.id)).toEqual([waits.id]);
    for (const none of [await home(randomUUID()), await home(s.serviceId, randomUUID()), await home(s.serviceId, agent, randomUUID())]) expect(none).toEqual([]);
    expect(await repo.homeOf([], agent, companyId, new Date(0))).toEqual({ rows: [], more: false });
    // Taken off the sailing, then cancelled.
    await db.update(links).set({ deletedAt: new Date() }).where(eq(links.shipmentId, mine.id));
    await db.update(shipmentTable).set({ status: CANCELLED_STATUS }).where(eq(shipmentTable.id, mine.id));
    expect((await read())[1]).toMatchObject({ onSailingId: null, shipmentCancelled: true });
  });
});

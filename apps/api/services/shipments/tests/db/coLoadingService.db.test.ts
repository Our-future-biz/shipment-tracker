import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "../../db/db";
import { NO_MORE } from "../../lib/coLoadingBooking";
import { ChangedMeanwhile } from "../../lib/coLoadingMeanwhile";
import { coLoadingAgentBookingRepository as bookings } from "../../repositories/coLoadingAgentBooking.repository";
import { coLoadingChangeRepository } from "../../repositories/coLoadingChange.repository";
import { coLoadingServiceRepository as repo } from "../../repositories/coLoadingService.repository";
import { coLoadingSailingTable as sailings } from "../../schemas/coLoadingSailing.schema";
import { coLoadingServiceTable as services } from "../../schemas/coLoadingService.schema";

// The SQL a service's money settings rely on (migration 0109), against the shipments database
// (Council Outlay 14, B4): the default box costs kept as they were given, the minimum earning per
// W/M to the cent, both cleared with null, and one company's service kept from another's. Runs only
// under `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const newService = async (companyId: string, more: Partial<typeof services.$inferInsert> = {}) => {
  const [row] = await db
    .insert(services)
    .values({ companyId, name: `Import ${randomUUID().slice(0, 8)}`, serviceName: "ISHA", direction: "import", mode: "sea_lcl", ...more })
    .returning();
  return row!;
};
const defaults = [
  { kind: "origin", amount: null, currency: "EUR", note: "" },
  { kind: "ocean", amount: 2100, currency: "USD", note: "carrier's tariff" },
  { kind: "destination", amount: 300.5, currency: "EUR", note: "" },
];

describe("a service's money settings", () => {
  it("keep the default box costs as given and the minimum to the cent, and are cleared with null", async () => {
    const companyId = randomUUID();
    const s = await newService(companyId);
    expect(await repo.setMoney(s.id, companyId, { defaultBoxCosts: defaults, minEarningPerWm: 85.5 })).toMatchObject({ defaultBoxCosts: defaults, minEarningPerWm: "85.50" });
    expect(await repo.get(s.id, companyId)).toMatchObject({ defaultBoxCosts: defaults, minEarningPerWm: "85.50" });
    expect(await repo.setMoney(s.id, companyId, { defaultBoxCosts: null, minEarningPerWm: null })).toMatchObject({ defaultBoxCosts: null, minEarningPerWm: null });
  });

  it("are written on no service of another company, nor on one deleted", async () => {
    const companyId = randomUUID();
    const s = await newService(companyId);
    expect(await repo.setMoney(s.id, randomUUID(), { defaultBoxCosts: defaults, minEarningPerWm: 10 })).toBeNull();
    expect((await repo.get(s.id, companyId))?.minEarningPerWm).toBeNull();
    await db.update(services).set({ deletedAt: new Date() }).where(eq(services.id, s.id));
    expect(await repo.setMoney(s.id, companyId, { defaultBoxCosts: null, minEarningPerWm: 10 })).toBeNull();
  });
});

// Owl Council 2, S7 (migration 0114): a service's days at sea and days to the hub.
describe("a service's transit days", () => {
  it("are kept, cleared with null, and written on no service of another company", async () => {
    const companyId = randomUUID();
    const s = await newService(companyId);
    expect(await repo.setTransit(s.id, companyId, 18, 3)).toMatchObject({ transitDays: 18, hubDays: 3 });
    expect(await repo.get(s.id, companyId)).toMatchObject({ transitDays: 18, hubDays: 3 });
    expect(await repo.setTransit(s.id, randomUUID(), 1, 1)).toBeNull();
    expect(await repo.setTransit(s.id, companyId, null, null)).toMatchObject({ transitDays: null, hubDays: null });
  });
});

// A service's Service Name, direction and mode change only while it has no sailing (lib serviceEditProblem), checked
// in the UPDATE itself: a sailing made after the service counted them stops the write.
describe("a service's edit that changes its Service Name, direction or mode", () => {
  const values = (s: typeof services.$inferSelect, more: Partial<typeof services.$inferInsert> = {}) => ({
    name: s.name,
    serviceName: s.serviceName,
    frequency: s.frequency,
    direction: s.direction,
    mode: s.mode,
    origin: s.origin,
    destination: s.destination,
    note: s.note,
    ...more,
  });
  const newSailing = async (companyId: string, serviceId: string) => {
    const [row] = await db
      .insert(sailings)
      .values({ companyId, serviceId, vessel: "WEEK 51", voyage: "", pol: "Shanghai (CNSHA)", pod: "Hamburg (DEHAM)", hub: "Praha (CZPRG)", containerType: "40' HC" })
      .returning();
    return row!;
  };

  it("is written while the service has no live sailing, and changes nothing once it has one", async () => {
    const companyId = randomUUID();
    const s = await newService(companyId);
    expect(await repo.update(s.id, companyId, values(s, { serviceName: "Domestic" }), { withoutSailings: true })).toMatchObject({ serviceName: "Domestic" });
    const sailing = await newSailing(companyId, s.id);
    expect(await repo.update(s.id, companyId, values(s, { serviceName: "ISHA" }), { withoutSailings: true })).toBeNull();
    expect((await repo.get(s.id, companyId))?.serviceName).toBe("Domestic");
    // An edit that keeps the lane is not held to the sailings.
    expect(await repo.update(s.id, companyId, values(s, { serviceName: "Domestic", note: "weekly" }))).toMatchObject({ note: "weekly" });
    // A deleted sailing does not count, nor one of another company's service of the same id.
    await db.update(sailings).set({ deletedAt: new Date() }).where(eq(sailings.id, sailing.id));
    await newSailing(randomUUID(), s.id);
    expect(await repo.update(s.id, companyId, values(s, { serviceName: "ISHA" }), { withoutSailings: true })).toMatchObject({ serviceName: "ISHA" });
  });
});

describe("one open service per Service Name, direction and kind of freight", () => {
  it("lets an import and an export service stand open together, and stops a second one of either (owner's decision, 29 Dec 2026)", async () => {
    const companyId = randomUUID();
    await newService(companyId);
    await newService(companyId, { direction: "export" });
    for (const direction of ["import", "export"] as const) await expect(newService(companyId, { direction, mode: "sea_fcl", serviceName: " isha " })).rejects.toThrow();
    await newService(companyId, { closedAt: new Date() });
  });
});

// Migration 0011: the handling agent of a service, whose accounts will get its sailings.
describe("a service's handling agent", () => {
  const nameOf = (id: string | null) => (id ? `Agency ${id.slice(0, 4)}` : "");

  it("is kept and taken off, each change in the service's history once, by whom", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const by = { id: randomUUID(), name: "Jana Nová" };
    const s = await newService(companyId);
    expect(s.handlingAgentId).toBeNull();
    expect(await repo.setHandlingAgent(s.id, companyId, agent, nameOf, null, by)).toMatchObject({ handlingAgentId: agent });
    await repo.setHandlingAgent(s.id, companyId, agent, nameOf, agent, by);
    expect(await repo.setHandlingAgent(s.id, companyId, null, nameOf, agent, by)).toMatchObject({ handlingAgentId: null });
    expect((await coLoadingChangeRepository.list(companyId, s.id)).map((c) => [c.kind, c.oldValue, c.newValue, c.changedByName])).toEqual([
      ["handling_agent", nameOf(agent), "", "Jana Nová"],
      ["handling_agent", "", nameOf(agent), "Jana Nová"],
    ]);
  });

  it("is written on no service of another company, nor over one a colleague named meanwhile", async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const s = await newService(companyId, { handlingAgentId: agent });
    expect(await repo.setHandlingAgent(s.id, randomUUID(), null, nameOf)).toBeNull();
    await expect(repo.setHandlingAgent(s.id, companyId, randomUUID(), nameOf, null)).rejects.toBeInstanceOf(ChangedMeanwhile);
    expect((await repo.get(s.id, companyId))?.handlingAgentId).toBe(agent);
  });
});

// A booking of the agent that waits takes room in the box and is answered by our people: it holds the service open and its agent.
describe("a service with bookings of its handling agent waiting", () => {
  const BY = { id: randomUUID(), name: "Jana Nová" };
  const fields = { shipper: "Tools", consignee: "Trade", reference: "", cargoDescription: "", colli: 1, weightKg: 100, volumeCbm: 1, dangerous: false, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "", charges: [], more: NO_MORE };
  const none = (waiting: number) => {
    if (waiting > 0) throw new Error(`${waiting} waiting`);
  };
  const setUp = async () => {
    const [companyId, agent] = [randomUUID(), randomUUID()];
    const service = await newService(companyId, { handlingAgentId: agent });
    const [sailing] = await db.insert(sailings).values({ companyId, serviceId: service.id, vessel: "WEEK 2", pol: "A", pod: "B", hub: "C", containerType: "40' HC", stage: "open" }).returning();
    const book = (agentCustomerId = agent) =>
      bookings.create({ sailingId: sailing!.id, agentCustomerId, kind: "routed", shipmentId: null, jobNumber: "", fields }, companyId, BY, (_sailing, _waiting, now) => {
        if (!now || now.closedAt || now.handlingAgentId !== agentCustomerId) throw new Error("not the agent's");
      }, new Date(0));
    return { companyId, agent, service, sailing: sailing!, book };
  };
  const nameOf = () => "";

  it("is neither closed nor given another agent until they are answered", async () => {
    const { companyId, agent, service, book } = await setUp();
    const made = await book();
    if (typeof made === "string" || "earlier" in made) throw new Error("not booked");
    const other = randomUUID();
    expect([await repo.waitingOn(service.id, companyId), await repo.waitingOn(service.id, randomUUID())]).toEqual([1, 0]);
    await expect(repo.setHandlingAgent(service.id, companyId, other, nameOf, agent, BY, none)).rejects.toThrow("1 waiting");
    await expect(repo.setHandlingAgent(service.id, companyId, null, nameOf, agent, BY, none)).rejects.toThrow("1 waiting");
    await expect(repo.setClosed(service.id, companyId, true, BY, none)).rejects.toThrow("1 waiting");
    expect(await repo.get(service.id, companyId)).toMatchObject({ handlingAgentId: agent, closedAt: null });
    expect(await coLoadingChangeRepository.list(companyId, service.id)).toEqual([]);
    // The same agent saved again changes nothing, so nothing is asked.
    expect(await repo.setHandlingAgent(service.id, companyId, agent, nameOf, agent, BY, none)).toMatchObject({ handlingAgentId: agent });
    await bookings.refuse(made, made.updatedAt.toISOString(), "Full", "", BY);
    expect(await repo.setHandlingAgent(service.id, companyId, other, nameOf, agent, BY, none)).toMatchObject({ handlingAgentId: other });
    expect((await repo.setClosed(service.id, companyId, true, BY, none))?.closedAt).toBeInstanceOf(Date);
  });

  it("does not count those of a removed sailing or of another service", async () => {
    const { companyId, agent, service, sailing, book } = await setUp();
    await book();
    await db.update(sailings).set({ serviceId: randomUUID() }).where(eq(sailings.id, sailing.id));
    expect(await repo.setHandlingAgent(service.id, companyId, null, nameOf, agent, BY, none)).toMatchObject({ handlingAgentId: null });
    await db.update(sailings).set({ serviceId: service.id, deletedAt: new Date() }).where(eq(sailings.id, sailing.id));
    expect((await repo.setClosed(service.id, companyId, true, BY, none))?.closedAt).toBeInstanceOf(Date);
  });

  it("lets either the booking or the change of agent through at one moment, never both", async () => {
    for (const write of ["agent", "close"] as const) {
      const { companyId, agent, service, book } = await setUp();
      const results = await Promise.allSettled([book(), write === "agent" ? repo.setHandlingAgent(service.id, companyId, randomUUID(), nameOf, agent, BY, none) : repo.setClosed(service.id, companyId, true, BY, none)]);
      expect(results.map((r) => r.status).sort(), write).toEqual(["fulfilled", "rejected"]);
    }
  });
});

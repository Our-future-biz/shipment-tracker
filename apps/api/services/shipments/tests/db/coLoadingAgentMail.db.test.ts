import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { coLoadingAgentMailRepository as repo } from "../../repositories/coLoadingAgentMail.repository";
import { coLoadingAgentRecordRepository as record, type NewAct } from "../../repositories/coLoadingAgentRecord.repository";
import { coLoadingAgentActTable as acts } from "../../schemas/coLoadingAgentAct.schema";
import { coLoadingServiceTable as services } from "../../schemas/coLoadingService.schema";

// What goes to a handling agent by e-mail, against the shipments database (SHIPMENTS_DB_TESTS=1 encore test).

const LONG = new Date("2020-01-01");
const BY = { id: randomUUID(), name: "Jana" };

async function world() {
  const [companyId, agent, wei] = [randomUUID(), randomUUID(), randomUUID()];
  const [service] = await db.insert(services).values({ companyId, name: `S${randomUUID()}`, serviceName: "ISHA", mode: "sea_lcl", direction: "import", origin: "Shanghai", destination: "Praha", frequency: "weekly", handlingAgentId: agent, createdById: BY.id } as typeof services.$inferInsert).returning();
  const add = async (text: string, mail: "" | "now" | "daily", more: Partial<NewAct> = {}) => {
    await record.add({ companyId, serviceId: service!.id, agentCustomerId: agent, sailingId: null, toSailingId: null, side: "ours", did: "answered", text, agentText: text, shipmentIds: [], byId: BY.id, byName: BY.name, mail, ...more });
    return (await db.select().from(acts).where(and(eq(acts.companyId, companyId), eq(acts.text, text))))[0]!.id;
  };
  const atOnce = async () => (await repo.atOnce(LONG)).filter((a) => a.companyId === companyId).map((a) => a.text);
  const daily = async (since = LONG, user = wei) => (await repo.dailyFor(agent, user, companyId, since, 100)).map((a) => a.text);
  return { companyId, agent, wei, service: service!, add, atOnce, daily };
}

describe("a line of the record by e-mail", () => {
  it("waits only when it was written for e-mail, on a service that is still the agent's, and is taken once", async () => {
    const w = await world();
    const id = await w.add("refused", "now");
    await w.add("before", "");
    await w.add("confirmed", "daily");
    await w.add("not for them", "daily", { agentText: "" });
    expect(await w.atOnce()).toEqual(["refused"]);
    expect(await w.daily()).toEqual(["confirmed"]);
    expect((await repo.withDaily(LONG)).filter((a) => a.companyId === w.companyId)).toEqual([{ companyId: w.companyId, agentCustomerId: w.agent }]);
    expect(await repo.moveOn(id, randomUUID(), "now", "sent")).toBe(false);
    expect((await Promise.all([repo.moveOn(id, w.companyId, "now", "sent"), repo.moveOn(id, w.companyId, "now", "sent")])).sort()).toEqual([false, true]);
    expect(await w.atOnce()).toEqual([]);
    await repo.moveOn(id, w.companyId, "sent", "daily");
    expect(await w.daily()).toEqual(["refused", "confirmed"]);
    expect(await repo.dailyFor(w.agent, w.wei, randomUUID(), LONG, 100)).toEqual([]);
    await db.update(services).set({ handlingAgentId: randomUUID() }).where(eq(services.id, w.service.id));
    expect(await w.daily()).toEqual([]);
  });

  it("goes with the daily e-mail when it did not go at once in time", async () => {
    const w = await world();
    await w.add("refused", "now");
    await repo.tooLateForNow(LONG);
    expect(await w.atOnce()).toEqual(["refused"]);
    await repo.tooLateForNow(new Date(Date.now() + 60_000));
    expect([await w.atOnce(), await w.daily()]).toEqual([[], ["refused"]]);
  });

  it("is left out for who took it off their news, not for their colleague", async () => {
    const w = await world();
    const id = await w.add("confirmed", "daily");
    await record.seen([id], w.companyId, w.wei, { side: "ours", agentCustomerId: w.agent });
    expect(await w.daily()).toEqual([]);
    expect(await w.daily(LONG, randomUUID())).toEqual(["confirmed"]);
  });
});

describe("a person's daily e-mail", () => {
  it("is taken once a day, also by two runs at once, and not once switched off", async () => {
    const [user, company] = [randomUUID(), randomUUID()];
    const take = (day: string) => repo.takeDay(user, company, day, new Date());
    expect((await Promise.all([take("2027-01-05"), take("2027-01-05")])).sort()).toEqual([false, true]);
    expect(await take("2027-01-06")).toBe(true);
    await repo.setOff(user, company, true, new Date());
    expect(await take("2027-01-07")).toBe(false);
    expect((await repo.person(user, company))?.off).toBe(true);
    expect(await repo.person(user, randomUUID())).toBeNull();
  });

  it("switched on again starts from that moment; saved as it was, it skips nothing", async () => {
    const [user, company] = [randomUUID(), randomUUID()];
    const [first, back] = [new Date("2027-01-05T06:00:00Z"), new Date("2027-01-09T10:00:00Z")];
    await repo.takeDay(user, company, "2027-01-05", first);
    await repo.setOff(user, company, false, back);
    expect((await repo.person(user, company))?.digestUntil).toEqual(first);
    await repo.setOff(user, company, true, back);
    await repo.setOff(user, company, false, back);
    expect(await repo.person(user, company)).toMatchObject({ off: false, digestUntil: back });
    await repo.putBack(user, company, null);
    expect((await repo.person(user, company))?.digestUntil).toBeNull();
  });
});

describe("our reminders", () => {
  it("are read for the service and its agent, the latest first, and are no news of the agent", async () => {
    const w = await world();
    const [x, y] = [randomUUID(), randomUUID()];
    await w.add("first", "", { did: "reminded", agentText: "", shipmentIds: [x] });
    await w.add("second", "", { did: "reminded", agentText: "", shipmentIds: [x, y] });
    expect((await repo.reminders(w.service.id, w.agent, w.companyId, LONG)).map((r) => r.shipmentIds)).toEqual([[x, y], [x]]);
    expect(await repo.reminders(w.service.id, w.agent, randomUUID(), LONG)).toEqual([]);
    expect(await repo.reminders(w.service.id, randomUUID(), w.companyId, LONG)).toEqual([]);
    expect(await record.newsOf([w.service.id], w.agent, w.companyId, w.wei, LONG)).toEqual([]);
  });
});

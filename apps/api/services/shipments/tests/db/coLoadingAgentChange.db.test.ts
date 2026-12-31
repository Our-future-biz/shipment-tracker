import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "../../db/db";
import { NO_MORE } from "../../lib/coLoadingBooking";
import { coLoadingAgentChangeRepository as repo } from "../../repositories/coLoadingAgentChange.repository";
import { coLoadingAgentQueueRepository as queue, queueWaiting } from "../../repositories/coLoadingAgentQueue.repository";
import { coLoadingAgentCargoTable as cargo } from "../../schemas/coLoadingAgentCargo.schema";
import { coLoadingServiceTable as services } from "../../schemas/coLoadingService.schema";
import { shipmentTable } from "../../schemas/shipment.schema";

// What a handling agent asks to change on accepted bookings, and its account's daily limit, against the shipments database. Runs only
// under `encore test` (SHIPMENTS_DB_TESTS=1 encore test services/shipments/tests/db).

const freight = { type: "revenue" as const, what: "Freight", amount: 100, currency: "EUR" };
const was = { colli: 4, weightKg: 1200, volumeCbm: 5, packages: [], charges: [freight] };
const packages = [{ pieces: 6, packageType: "Carton(s)", lengthCm: null, widthCm: null, heightCm: null, notStackable: false }];
const asked = { ...was, colli: 6, packages };
const pass = () => undefined;
const DAY = new Date(0);

async function world() {
  const [companyId, agent] = [randomUUID(), randomUUID()];
  const by = { id: randomUUID(), name: "Agent Wang" };
  const [service] = await db.insert(services).values({ companyId, name: `S${randomUUID()}`, serviceName: "ISHA", mode: "sea_lcl", direction: "import", origin: "Shanghai", destination: "Praha", frequency: "weekly", handlingAgentId: agent, createdById: by.id } as typeof services.$inferInsert).returning();
  const [shipment] = await db.insert(shipmentTable).values({ companyId, jobNumber: `T${randomUUID().slice(0, 8)}`, tradeDirection: "Import", agentId: agent, shipper: "Tools", consignee: "Trade" }).returning();
  const [source] = await db.insert(cargo).values({ companyId, serviceId: service!.id, agentCustomerId: agent, shipmentId: shipment!.id, status: "confirmed", kind: "routed", colli: 4, weightKg: "1200", volumeCbm: "5", charges: [freight], askedById: by.id, askedByName: by.name } as typeof cargo.$inferInsert).returning();
  const ask = (judge: (n: number) => void = pass, since = DAY) => repo.ask({ serviceId: service!.id, agentCustomerId: agent, source: "cargo", sourceId: source!.id, shipmentId: shipment!.id, kind: "change", was, asked, note: "" }, companyId, by, since, judge);
  return { companyId, agent, by, service: service!, shipment: shipment!, source: source!, ask };
}

describe("a change the agent asks for", () => {
  it("waits once for a shipment, two sent at one moment too, and is counted among what waits for us", async () => {
    const w = await world();
    const before = await queueWaiting(db as never, w.service.id, w.companyId);
    const both = await Promise.all([w.ask(), w.ask()]);
    expect(both.filter((r) => r === "waiting")).toHaveLength(1);
    expect(await queueWaiting(db as never, w.service.id, w.companyId)).toBe(before + 1);
    expect((await repo.waitingOn(w.service.id, w.companyId)).map((c) => [c.jobNumber, c.shipper])).toEqual([[w.shipment.jobNumber, "Tools"]]);
    const [waits] = await queue.waitingForUs(w.companyId, { userId: randomUUID(), manager: true, unheard: [] });
    expect(waits).toMatchObject({ serviceId: w.service.id, changes: 1 });
    // Another company, and another agent, read none of it.
    expect(await repo.waitingOn(w.service.id, randomUUID())).toEqual([]);
    expect(await repo.ofAgent(randomUUID(), w.companyId, DAY)).toEqual([]);
    expect(await repo.get(both.find((r) => r !== "waiting")!, randomUUID())).toBeNull();
  });

  it("is settled once and as it was shown; withdrawn, it is gone from the agent's list and another may be asked", async () => {
    const w = await world();
    const row = (await repo.get(await w.ask(), w.companyId))!;
    const settle = (set: Parameters<typeof repo.settle>[3], expected = row.updatedAt.toISOString()) => repo.settle(row.id, w.companyId, expected, set, w.by);
    expect(await settle({ status: "accepted" }, "2020-01-01T00:00:00.000Z")).toBe(false);
    expect(await repo.settle(row.id, randomUUID(), row.updatedAt.toISOString(), { status: "accepted" }, w.by)).toBe(false);
    const both = await Promise.all([settle({ status: "accepted" }), settle({ status: "withdrawn" })]);
    expect(both.filter(Boolean)).toHaveLength(1);
    const next = (await repo.get(await w.ask(), w.companyId))!;
    expect(await repo.settle(next.id, w.companyId, next.updatedAt.toISOString(), { status: "withdrawn" }, w.by)).toBe(true);
    expect((await repo.ofAgent(w.agent, w.companyId, DAY)).map((c) => c.id)).not.toContain(next.id);
  });

  it("is written to the booking with its packages beside what else was said, also where nothing was", async () => {
    const w = await world();
    const write = () => db.transaction((tx) => repo.writeToSource(tx, { source: "cargo", sourceId: w.source.id, companyId: w.companyId, was: asked, askedByName: "Wang" }, asked));
    const read = async () => (await db.select().from(cargo).where(eq(cargo.id, w.source.id)))[0]!;
    await write();
    expect(await read()).toMatchObject({ colli: 6, more: { ...NO_MORE, packages } });
    await db.update(cargo).set({ more: { ...NO_MORE, remark: "Fragile" } }).where(eq(cargo.id, w.source.id));
    await write();
    expect((await read()).more).toEqual({ ...NO_MORE, remark: "Fragile", packages });
  });
});

it("an account's requests of the day are counted together, one at a time, and none of another day or account", async () => {
  const w = await world();
  const seen: number[] = [];
  await w.ask((n) => void seen.push(n));
  await w.ask((n) => void seen.push(n));
  await w.ask((n) => void seen.push(n), new Date(Date.now() + 60_000));
  // The cargo it asked for is one of them; the second change was not taken, as one waited.
  expect(seen).toEqual([1, 2, 0]);
  const other = await world();
  await other.ask((n) => void seen.push(n));
  expect(seen.at(-1)).toBe(1);
  // Sent together, no more than the limit are taken.
  const box = { vessel: "V", voyage: "1", pol: "A", pod: "B", hub: "C", containerType: "40' HC", containerCount: 1, cutoffDate: null, departureDate: null };
  const sent = await Promise.allSettled(Array.from({ length: 5 }, () => queue.propose({ serviceId: other.service.id, agentCustomerId: other.agent, note: "", requestId: null, ...box }, other.companyId, other.by, (_s, _w, requests) => { if (requests >= 4) throw new Error("limit"); }, DAY)));
  expect(sent.filter((r) => r.status === "fulfilled")).toHaveLength(2);
});

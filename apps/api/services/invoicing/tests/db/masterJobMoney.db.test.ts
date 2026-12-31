import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, isNull } from "drizzle-orm";

// Shipments answers with the master jobs a test sets up; a job's rates are 25 CZK for a euro, today's 24.
const fake = vi.hoisted(() => ({ masters: new Map<string, { shipmentId: string; jobNumber: string; freightTon: number; cancelled?: boolean; containers?: { containerNumber: string; freightTon: number }[] }[]>() }));
vi.mock("~encore/clients", () => {
  const job = (id: string) => ({ id, mczNumber: `MCZ-${id.slice(0, 4)}`, tradeDirection: "Import", estimatedDeparture: null, actualDeparture: null, estimatedArrival: null, actualArrival: "2026-11-20", houses: fake.masters.get(id)! });
  return {
    quotes: {}, trucking: {}, customers: {}, auth: { userLookup: async () => ({ users: [] }) },
    shipments: {
      _internalMasterJobHouses: async ({ masterJobId }: { masterJobId: string }) => ({ houses: fake.masters.get(masterJobId) ?? [] }),
      _internalMasterJobsForCosts: async ({ masterJobIds }: { masterJobIds: string[] }) => ({ masterJobs: masterJobIds.filter((id) => fake.masters.has(id)).map(job) }),
      _internalShipmentBasics: async () => ({ shipments: [] }),
      _internalJobDates: async ({ ids }: { ids: string[] }) => ({ jobs: ids.map((shipmentId) => ({ shipmentId, tradeDirection: "Import", estimatedDeparture: null, estimatedArrival: null, actualDeparture: null, actualArrival: "2026-11-20", department: null, plannedDeliveryDate: null, actualDeliveryDate: null, salesPerson: "" })) }),
    },
    fx: {
      fxRatesOn: async () => ({ rates: [{ currency: "EUR", rate: 24 }] }),
      _internalFxJobRatesRead: async ({ jobs }: { jobs: { shipmentId: string }[] }) => ({ jobs: jobs.map((j) => ({ shipmentId: j.shipmentId, rates: [{ currency: "EUR", rate: 25 }] })), unreadable: [], notFixed: [] }),
    },
  };
});
vi.mock("../../../../lib/shipmentRefs", () => ({ assertShipmentExists: vi.fn(async () => ({ jobNumber: "CZ00000001" })) }));

import { db } from "../../db/db";
import { invoiceCostTable as c } from "../../schemas/invoiceCost.schema";
import { invoiceSellingCostTable as s } from "../../schemas/invoiceSellingCost.schema";
import { invoiceTable as inv } from "../../schemas/invoice.schema";
import { masterJobCostTable as m } from "../../schemas/masterJobCost.schema";
import { masterJobCostRepository } from "../../repositories/masterJobCost.repository";
import { masterJobCostService } from "../../services/masterJobCost.service";
import { moneyOfMasterJobs } from "../../services/masterJobCostStates.service";
import { masterJobResultService } from "../../services/masterJobResult.service";

// The money of a master job (Council Outlay 17, step 9) against the invoicing database: how far its costs are, what no
// shipment carries and what it earned. Each test works in a company of its own. Runs only under `encore test`
// (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

const setUp = (tons = [2, 1]) => {
  const [companyId, masterJobId] = [randomUUID(), randomUUID()];
  const houses = tons.map((freightTon, i) => ({ shipmentId: randomUUID(), jobNumber: `CZ0000000${i + 1}`, freightTon, cancelled: false }));
  fake.masters.set(masterJobId, houses);
  return { companyId, masterJobId, houses };
};
const add = async (companyId: string, masterJobId: string, over: Partial<typeof m.$inferInsert> = {}) =>
  (await db.insert(m).values({ companyId, masterJobId, category: "ocean_freight", estAmount: "300.00", estCurrency: "EUR", realCurrency: "EUR", ...over }).returning())[0]!;
const bill = (companyId: string, shipmentId: string) =>
  db.insert(inv).values({
    companyId, shipmentId, kind: "invoice", status: "issued", number: `INV-${randomUUID()}`, customerId: randomUUID(), issueDate: "2026-11-05", duzp: "2026-11-04", dueDate: "2026-11-19", currency: "EUR",
    fxRate: "25.000000", net: "100.00", vat: "0.00", gross: "100.00", netCzk: "2500.00", vatCzk: "0.00", grossCzk: "2500.00", vatSummary: [], supplier: {} as never, customer: {} as never, shipment: {} as never, issuedBy: randomUUID(),
  });
const manager = (companyID: string, role = "manager") => ({ companyID, userID: randomUUID(), role }) as Parameters<typeof masterJobResultService.get>[0];

beforeEach(() => fake.masters.clear());

describe("how far the costs of many master jobs are (M1)", () => {
  it("is what each one's own page says, at every stage, and another company's lines never count", async () => {
    const jobs = [setUp(), setUp(), setUp(), setUp()];
    const companyId = jobs[0]!.companyId;
    const ids = jobs.map((j) => j.masterJobId);
    await add(companyId, ids[1]!);
    await add(companyId, ids[2]!, { realAmount: "300.00", invoiceNumber: "A-1" });
    await masterJobCostService.process(companyId, ids[2]!);
    const changed = await add(companyId, ids[3]!);
    await masterJobCostService.process(companyId, ids[3]!);
    await db.update(m).set({ estAmount: "360.00" }).where(eq(m.id, changed.id));
    await add(randomUUID(), ids[0]!);
    await bill(companyId, jobs[2]!.houses[0]!.shipmentId);

    const all = await moneyOfMasterJobs(companyId, [...ids, ids[0]!.toUpperCase(), randomUUID()]);
    expect(all.map(({ state }) => [state.costs, state.invoicesMissing, state.split, state.billed, state.shipments])).toEqual([
      [0, 0, "none", 0, 2],
      [1, 1, "not_processed", 0, 2],
      [1, 0, "processed", 1, 2],
      [1, 1, "out_of_date", 0, 2],
    ]);
    for (const { state } of all) expect((await masterJobCostService.splitStanding(companyId, state.masterJobId)).standing).toBe(state.split);
    expect(all.map((j) => j.leftOver.map((l) => [l.amount, l.why]))).toEqual([[], [["300.00", "not_processed"]], [], [["60.00", "not_processed"]]]);
  });
});

describe("what a master job earned (M2, M3)", () => {
  it("is each shipment's selling less its own costs and its share, less what no shipment carries", async () => {
    const { companyId, masterJobId, houses } = setUp();
    const [a, b] = houses.map((h) => h.shipmentId) as [string, string];
    await add(companyId, masterJobId, { realAmount: "300.00" });
    await add(companyId, masterJobId, { estAmount: "50.00", inSplit: false, category: "handling" });
    await masterJobCostService.process(companyId, masterJobId);
    await db.insert(c).values({ companyId, shipmentId: a, category: "customs", realAmount: "1000.00", realCurrency: "CZK" });
    await db.insert(s).values([{ companyId, shipmentId: a, category: "ocean_freight", amount: "400.00", currency: "EUR" }, { companyId, shipmentId: b, category: "ocean_freight", amount: "90.00", currency: "EUR" }]);

    const result = await masterJobResultService.get(manager(companyId), masterJobId);
    expect(result.houses.map((h) => [h.shipmentId, h.sellingCzk, h.ownCostsCzk, h.shareCzk, h.profitCzk])).toEqual([[a, 10000, 1000, 5000, 4000], [b, 2250, 0, 2500, -250]]);
    expect(result.leftOver).toEqual([expect.objectContaining({ amount: "50.00", currency: "EUR", czk: 1200, estimate: true, why: "not_in_split" })]);
    expect(result.profitCzk).toBe(2550);
  });

  it("shows the real cost that came after every shipment was billed", async () => {
    const { companyId, masterJobId, houses } = setUp([1, 1]);
    const l = await add(companyId, masterJobId, { realAmount: "300.00" });
    await masterJobCostService.process(companyId, masterJobId);
    for (const h of houses) await bill(companyId, h.shipmentId);
    await db.update(m).set({ realAmount: "340.00" }).where(eq(m.id, l.id));
    const { leftOver, houses: rows } = await masterJobResultService.get(manager(companyId), masterJobId);
    expect(leftOver).toEqual([expect.objectContaining({ lineId: l.id, amount: "40.00", why: "nobody", czk: 960 })]);
    expect(rows.every((h) => h.billed)).toBe(true);
  });

  it("is a manager's to see, of a master job of the company's own", async () => {
    const { companyId, masterJobId } = setUp();
    for (const role of ["user", "warehouse"]) await expect(masterJobResultService.get(manager(companyId, role), masterJobId)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(masterJobResultService.get(manager(companyId, "admin"), masterJobId)).resolves.toMatchObject({ houses: expect.any(Array), profitCzk: 0 });
    await expect(masterJobResultService.get(manager(companyId), randomUUID())).rejects.toMatchObject({ code: "not_found" });
  });
});

// The figures of the check of 30 Dec 2026: a cost is in the result once, whole, wherever it stands.
describe("a master job whose shipments are priced from quotes", () => {
  const quoted = (companyId: string, shipmentId: string, estAmount: string) => db.insert(c).values({ companyId, shipmentId, category: "ocean_freight", estAmount, estCurrency: "EUR", realCurrency: "EUR", sourceQuoteNumber: "Q-1" });
  const costsOf = async (companyId: string, masterJobId: string) => {
    const { houses, leftOver } = await masterJobResultService.get(manager(companyId), masterJobId);
    const onHouses = houses.reduce((sum, h) => sum + h.ownCostsCzk! + h.shareCzk!, 0) / 25;
    return { onHouses, left: leftOver.map((l) => [l.amount, l.why]) };
  };

  it("counts the carrier's invoice once, before the split and when every one is billed", async () => {
    for (const billed of [false, true]) {
      const { companyId, masterJobId, houses } = setUp([1, 1]);
      for (const h of houses) await quoted(companyId, h.shipmentId, "500.00");
      if (billed) for (const h of houses) await bill(companyId, h.shipmentId);
      const l = await add(companyId, masterJobId, { estAmount: "1000.00", realAmount: "1000.00", invoiceNumber: "MSC-1" });
      expect(await costsOf(companyId, masterJobId), String(billed)).toEqual({ onHouses: 1000, left: [] });
      await db.update(m).set({ realAmount: "1100.00" }).where(eq(m.id, l.id));
      expect(await costsOf(companyId, masterJobId), String(billed)).toEqual({ onHouses: 1000, left: [["100.00", billed ? "nobody" : "not_processed"]] });
      await masterJobCostService.process(companyId, masterJobId);
      expect(await costsOf(companyId, masterJobId), String(billed)).toEqual(billed ? { onHouses: 1000, left: [["100.00", "nobody"]] } : { onHouses: 1100, left: [] });
    }
  });

  it("gives the one not billed the rest of it", async () => {
    const { companyId, masterJobId, houses } = setUp([1, 1]);
    for (const h of houses) await quoted(companyId, h.shipmentId, "500.00");
    await bill(companyId, houses[0]!.shipmentId);
    await add(companyId, masterJobId, { estAmount: "1000.00", realAmount: "1200.00", invoiceNumber: "MSC-1" });
    await masterJobCostService.process(companyId, masterJobId);
    expect(await costsOf(companyId, masterJobId)).toEqual({ onHouses: 1200, left: [] });
  });

  it("keeps the whole cost while only the first of two invoices of a charge is in", async () => {
    for (const billed of [false, true]) {
      const { companyId, masterJobId, houses } = setUp([1, 1]);
      for (const h of houses) await quoted(companyId, h.shipmentId, "2500.00");
      if (billed) for (const h of houses) await bill(companyId, h.shipmentId);
      await add(companyId, masterJobId, { estAmount: "2000.00", realAmount: "2000.00", invoiceNumber: "MSC-1" });
      const second = await add(companyId, masterJobId, { estAmount: "3000.00" });
      const whole = { onHouses: 5000, left: [] };
      expect(await costsOf(companyId, masterJobId), String(billed)).toEqual(whole);
      await masterJobCostService.process(companyId, masterJobId);
      expect(await costsOf(companyId, masterJobId), String(billed)).toEqual(whole);
      expect((await masterJobCostService.splitStanding(companyId, masterJobId)).standing).toBe(billed ? "none" : "processed");
      await db.update(m).set({ realAmount: "3000.00", invoiceNumber: "MSC-2" }).where(eq(m.id, second.id));
      await masterJobCostService.process(companyId, masterJobId);
      expect(await costsOf(companyId, masterJobId), String(billed)).toEqual(whole);
    }
  });

  it("keeps the part of a shipment cancelled after it was billed", async () => {
    const { companyId, masterJobId, houses } = setUp([1, 1]);
    const l = await add(companyId, masterJobId, { estAmount: "1000.00" });
    await masterJobCostService.process(companyId, masterJobId);
    for (const h of houses) await bill(companyId, h.shipmentId);
    houses[1]!.cancelled = true;
    await db.update(m).set({ realAmount: "1000.00", invoiceNumber: "MSC-1" }).where(eq(m.id, l.id));
    expect(await costsOf(companyId, masterJobId)).toEqual({ onHouses: 500, left: [["500.00", "nobody"]] });
    expect((await moneyOfMasterJobs(companyId, [masterJobId]))[0]!.state).toMatchObject({ split: "processed", invoicesMissing: 0, notShared: true });
  });
});

describe("a cost charged on to the customers (M5)", () => {
  it("is taken off their billing by a manager only, once the split has put it there", async () => {
    const { companyId, masterJobId, houses } = setUp();
    const l = await add(companyId, masterJobId, { category: "container_demurrage", realAmount: "30.00", chargeOn: true });
    const change = (input: object, role: string) => masterJobCostService.update(companyId, masterJobId, l.id, input, randomUUID(), role);
    await change({ chargeOn: false }, "user");
    await change({ chargeOn: true }, "user");
    await masterJobCostService.process(companyId, masterJobId);
    for (const input of [{ chargeOn: false }, { inSplit: false }, { excludedShipmentIds: [houses[0]!.shipmentId] }]) {
      await expect(change(input, "user"), JSON.stringify(input)).rejects.toMatchObject({ code: "permission_denied" });
    }
    await expect(masterJobCostService.remove(companyId, masterJobId, l.id, randomUUID(), {}, "user")).rejects.toMatchObject({ code: "permission_denied" });
    await change({ description: "Demurrage of 5 days" }, "user");
    // The amount changed, and split another way: both shipments still carry it.
    await change({ realAmount: "45.00", splitMethod: "shipment" }, "user");
    // Another container, none of its amount left, or a weightless shipment split by W/M: some of them carry it no more.
    const both = fake.masters.get(masterJobId)!;
    fake.masters.set(masterJobId, [{ ...both[0]!, containers: [{ containerNumber: "MSKU1234565", freightTon: 2 }] }, { ...both[1]!, freightTon: 0 }]);
    for (const input of [{ containerNumber: "MSKU1234565" }, { realAmount: "0", estAmount: "0" }, { splitMethod: "wm" }]) {
      await expect(change(input, "user"), JSON.stringify(input)).rejects.toMatchObject({ code: "permission_denied" });
    }
    await change({ splitMethod: "wm" }, "manager");
    await change({ chargeOn: false }, "manager");
  });

  it("can't be taken off the one shipment not billed by an amount the billed one carries whole", async () => {
    const { companyId, masterJobId, houses } = setUp();
    const l = await add(companyId, masterJobId, { category: "seal_fee", estAmount: null, realAmount: "450.00", chargeOn: true });
    const change = (input: object, role: string) => masterJobCostService.update(companyId, masterJobId, l.id, input, randomUUID(), role);
    const selling = async () => (await masterJobCostRepository.soldAtCost(db, companyId, masterJobId)).map((r) => r.shipmentId).sort();
    await masterJobCostService.process(companyId, masterJobId);
    await bill(companyId, houses[0]!.shipmentId);
    await expect(change({ realAmount: "300.00" }, "user")).rejects.toMatchObject({ code: "permission_denied" });
    await masterJobCostService.process(companyId, masterJobId);
    expect(await selling()).toEqual(houses.map((h) => h.shipmentId).sort());
    await change({ realAmount: "300.00" }, "manager");
    await masterJobCostService.process(companyId, masterJobId);
    expect(await selling()).toEqual([houses[0]!.shipmentId]);
  });

  it("of a container no shipment is in stops the split only once a shipment has a part of it", async () => {
    const { companyId, masterJobId } = setUp();
    await add(companyId, masterJobId, { realAmount: "300.00" });
    await add(companyId, masterJobId, { category: "container_demurrage", realAmount: "30.00", chargeOn: true, containerNumber: "MSKU1234566" });
    await masterJobCostService.process(companyId, masterJobId);
    const rows = await db.select().from(c).where(and(eq(c.companyId, companyId), isNull(c.deletedAt)));
    expect(rows.map((r) => [r.category, r.realAmount]).sort()).toEqual([["ocean_freight", "100.00"], ["ocean_freight", "200.00"]]);
  });

  it("stays with its shipments and on their billing when its container's number is corrected", async () => {
    const [wrong, right] = ["MSKU1234566", "MSKU1234565"];
    const { companyId, masterJobId, houses } = setUp();
    const inBox = (containerNumber: string) => fake.masters.set(masterJobId, houses.map((h) => ({ ...h, containers: [{ containerNumber, freightTon: h.freightTon }] })));
    inBox(wrong);
    const l = await add(companyId, masterJobId, { category: "container_demurrage", realAmount: "30.00", chargeOn: true, containerNumber: wrong });
    await masterJobCostService.process(companyId, masterJobId);
    const rows = async () => ({
      shares: (await db.select().from(c).where(and(eq(c.companyId, companyId), isNull(c.deletedAt)))).map((r) => [r.id, r.realAmount]).sort(),
      selling: (await db.select().from(s).where(and(eq(s.companyId, companyId), isNull(s.deletedAt)))).map((r) => [r.id, r.amount]).sort(),
    });
    const before = await rows();
    expect([before.shares.length, before.selling.length]).toEqual([2, 2]);
    inBox(right);
    // The new number has not reached the costs yet: nothing is taken off for it.
    await expect(masterJobCostService.process(companyId, masterJobId)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining(wrong) });
    expect(await rows()).toEqual(before);
    await masterJobCostService.renameContainers(companyId, masterJobId, "change-1", new Date().toISOString(), [{ from: wrong, to: "msku 123456-5" }]);
    expect((await masterJobCostRepository.get(l.id, companyId, masterJobId))!.containerNumber).toBe(right);
    await masterJobCostService.process(companyId, masterJobId);
    expect(await rows()).toEqual(before);
  });

  it("is written once: the split processed again with nothing changed writes nothing", async () => {
    const { companyId, masterJobId } = setUp();
    const l = await add(companyId, masterJobId, { category: "seal_fee", realAmount: "30.00", chargeOn: true });
    const wrote = vi.spyOn(masterJobCostRepository, "replaceSplitRows");
    const process = async () => {
      await masterJobCostService.process(companyId, masterJobId);
      return wrote.mock.results.at(-1)!.value as Promise<boolean>;
    };
    try {
      expect(await process()).toBe(true);
      expect(await process()).toBe(false);
      await db.update(m).set({ realAmount: "60.00" }).where(eq(m.id, l.id));
      expect(await process()).toBe(true);
    } finally {
      wrote.mockRestore();
    }
  });

  it("has a selling line at cost on each shipment, and none once it is no longer charged on", async () => {
    const { companyId, masterJobId, houses } = setUp();
    const l = await add(companyId, masterJobId, { category: "seal_fee", realAmount: "30.00", chargeOn: true });
    const selling = async () => (await db.select().from(s).where(and(eq(s.companyId, companyId), isNull(s.deletedAt)))).map((r) => [r.shipmentId, r.category, r.amount]).sort();
    await masterJobCostService.process(companyId, masterJobId);
    expect(await selling()).toEqual(houses.map((h, i) => [h.shipmentId, "seal_fee", ["20.00", "10.00"][i]]).sort());
    expect(await masterJobCostRepository.chargedOn(companyId, [l.id])).toEqual(new Set([l.id]));
    expect(await masterJobCostRepository.chargedOn(randomUUID(), [l.id])).toEqual(new Set());
    await db.update(m).set({ chargeOn: false }).where(eq(m.id, l.id));
    expect((await masterJobCostService.splitStanding(companyId, masterJobId)).standing).toBe("out_of_date");
    await masterJobCostService.process(companyId, masterJobId);
    expect(await selling()).toEqual([]);
  });
});

describe("the master jobs with costs (Job Profit)", () => {
  it("are those with a live line or a share still carried, of the company", async () => {
    const [one, two, three] = [setUp(), setUp(), setUp()];
    const { companyId } = one;
    await add(companyId, one.masterJobId);
    await add(companyId, two.masterJobId, { deletedAt: new Date() });
    await db.insert(c).values({ companyId, shipmentId: randomUUID(), category: "ocean_freight", estAmount: "10.00", sourceMasterJobRef: `master:${three.masterJobId}:${randomUUID()}` });
    await add(randomUUID(), two.masterJobId);
    expect([...(await masterJobCostRepository.masterJobsWithCosts(companyId))].sort()).toEqual([one.masterJobId, three.masterJobId].sort());
  });
});

describe("the lines of a tariff's offer (M4)", () => {
  const line = (over: object = {}) => ({ lineId: randomUUID(), category: "ocean_freight", description: "Ocean freight Hamburg → Shanghai, 40' HC", vendor: "Some Line", supplierCustomerId: "", estQty: "2", estAmount: "1200.5", estCurrency: "USD", splitMethod: "wm" as const, ...over });

  it("go below the lines there are, all of them once however often they are sent, as estimates only", async () => {
    const { companyId, masterJobId } = setUp();
    await add(companyId, masterJobId, { category: "handling", sortOrder: 4 });
    const lines = [line(), line({ category: "fcl_baf", estQty: "4", estAmount: "100", estCurrency: "EUR" }), line({ category: "container_demurrage", splitMethod: "shipment" as const })];
    const view = await masterJobCostService.addEstimates(companyId, masterJobId, lines);
    expect(view.lines.map((l) => [l.category, l.estQty, l.estAmount, l.estCurrency, l.realAmount, l.inSplit, l.chargeOn, l.splitMethod])).toEqual([
      ["handling", null, "300.00", "EUR", null, true, false, "wm"],
      ["ocean_freight", "2.00", "1200.50", "USD", null, true, false, "wm"],
      ["fcl_baf", "4.00", "100.00", "EUR", null, true, false, "wm"],
      ["container_demurrage", "2.00", "1200.50", "USD", null, true, true, "shipment"],
    ]);
    await masterJobCostService.addEstimates(companyId, masterJobId, lines);
    const [again, twice] = [[line()], [line()]];
    twice[0]!.lineId = again[0]!.lineId;
    await Promise.all([masterJobCostService.addEstimates(companyId, masterJobId, again), masterJobCostService.addEstimates(companyId, masterJobId, twice)]);
    expect((await masterJobCostService.view(companyId, masterJobId)).lines).toHaveLength(5);
  });

  it("are none at all when one of them can't be added", async () => {
    const { companyId, masterJobId } = setUp();
    const there = await add(companyId, masterJobId);
    const same = line();
    for (const lines of [[], [line(), line({ estAmount: "" })], [line(), line({ lineId: "1" })], [same, same], [line(), line({ estQty: "9999999999", estAmount: "999999999" })], [line(), line({ lineId: there.id })]]) {
      await expect(masterJobCostService.addEstimates(companyId, masterJobId, lines)).rejects.toThrow();
    }
    expect((await masterJobCostService.view(companyId, masterJobId)).lines).toHaveLength(1);
  });
});

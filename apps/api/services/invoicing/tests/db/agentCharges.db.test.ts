import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

// An accepted agent booking's charges on the job's Selling, against the invoicing database: once, however often Shipments'
// outbox sends them. Runs only under `encore test` (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).
vi.mock("../../../../lib/shipmentRefs", () => ({ assertShipmentExists: async () => undefined }));
vi.mock("../../services/costHistory.service", () => ({ tellCostHistory: async () => undefined }));
vi.mock("../../services/sellingStatusFollow", async () => {
  const { agentLineRepository } = await import("../../repositories/agentLine.repository");
  return { statusesFollow: (_c: string, _s: string, name: string) => ({ after: async (tx: never, before: never, now: never) => void (await agentLineRepository.follow(tx, before, now, name || "Agent Co")), afterSet: async () => undefined, deliver: async () => undefined }) };
});

import { sellingCostRepository } from "../../repositories/sellingCost.repository";
import { and, eq } from "drizzle-orm";
import { db } from "../../db/db";
import { agentLineRepository } from "../../repositories/agentLine.repository";
import { invoiceCostRepository } from "../../repositories/invoiceCost.repository";
import { invoiceRepository } from "../../repositories/invoice.repository";
import { invoiceLineTable, invoiceTable } from "../../schemas/invoice.schema";
import { invoiceCostTable as costs } from "../../schemas/invoiceCost.schema";
import { invoiceSellingCostTable as selling } from "../../schemas/invoiceSellingCost.schema";
import { agentChargesService } from "../../services/agentCharges.service";

const AGENT = randomUUID();
const charges = [
  { type: "revenue" as const, what: "Ocean freight", amount: 1250.5, currency: "EUR" },
  { type: "collectable" as const, what: "Origin charges", amount: 80, currency: "USD" },
];

describe("an agent booking's charges", () => {
  it("are added once, by two sends at one moment too, and a line deleted since does not come back", async () => {
    const [companyId, shipmentId, bookingId] = [randomUUID(), randomUUID(), randomUUID()];
    const sent = await Promise.all([agentChargesService.add(companyId, shipmentId, bookingId, AGENT, charges), agentChargesService.add(companyId, shipmentId, bookingId, AGENT, charges)]);
    expect(sent.map((s) => s.added).sort()).toEqual([0, 2]);
    const rows = await sellingCostRepository.listByShipmentId(shipmentId, companyId);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => !r.collect)).toMatchObject({ category: "ocean_freight", description: "Ocean freight", amount: "1250.50", currency: "EUR" });
    expect(rows.find((r) => r.collect)).toMatchObject({ description: "Collect for agent: Origin charges", amount: "80.00", currency: "USD", invoice: true, collectFor: AGENT });
    for (const r of rows) await sellingCostRepository.writeUnlessInvoiced(r.id, companyId, shipmentId, { delete: true }, {});
    expect(await agentChargesService.add(companyId, shipmentId, bookingId, AGENT, charges)).toEqual({ added: 0 });
    expect(await sellingCostRepository.listByShipmentId(shipmentId, companyId)).toEqual([]);
    // Another booking, and the same one in another company, are their own.
    expect(await agentChargesService.add(companyId, shipmentId, randomUUID(), AGENT, charges)).toEqual({ added: 2 });
    expect(await sellingCostRepository.listByShipmentId(shipmentId, randomUUID())).toEqual([]);
  });

  it("follow an accepted change once, with a check that writes nothing, and before they were added too", async () => {
    const [companyId, shipmentId, bookingId, changeId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const now = [{ ...charges[0]!, amount: 1300 }, { type: "revenue" as const, what: "THC", amount: 40, currency: "EUR" }];
    const change = (check = false, id = changeId, of = bookingId, job = shipmentId) => agentChargesService.change(companyId, job, { bookingId: of, changeId: id, agentId: AGENT }, charges, now, check);
    const amounts = async (job = shipmentId) => (await sellingCostRepository.listByShipmentId(job, companyId)).map((r) => [r.description, r.amount]).sort();
    await agentChargesService.add(companyId, shipmentId, bookingId, AGENT, charges);
    expect(await change(true)).toEqual({ outcome: "written" });
    expect(await amounts()).toHaveLength(2);
    expect((await amounts())[1]).toEqual(["Ocean freight", "1250.50"]);
    await change();
    expect(await amounts()).toEqual([["Ocean freight", "1300.00"], ["THC", "40.00"]]);
    // Sent again by the outbox, or the booking's own charges late: nothing more is written.
    expect(await change()).toEqual({ outcome: "same" });
    expect(await agentChargesService.add(companyId, shipmentId, bookingId, AGENT, charges)).toEqual({ added: 0 });
    expect(await amounts()).toHaveLength(2);
    // Another change of what no longer stands there is ours to enter.
    expect(await change(false, randomUUID())).toEqual({ outcome: "by_hand" });
    const [job, booked] = [randomUUID(), randomUUID()];
    await change(false, randomUUID(), booked, job);
    expect(await agentChargesService.add(companyId, job, booked, AGENT, charges)).toEqual({ added: 0 });
    expect(await amounts(job)).toEqual([["Ocean freight", "1300.00"], ["THC", "40.00"]]);
  });
});

describe("what we collect for the agent", () => {
  const world = async () => {
    const [companyId, shipmentId, bookingId] = [randomUUID(), randomUUID(), randomUUID()];
    await agentChargesService.add(companyId, shipmentId, bookingId, AGENT, charges);
    const line = async () => (await db.select().from(selling).where(and(eq(selling.companyId, companyId), eq(selling.collect, true))))[0]!;
    const owed = async () => db.select().from(costs).where(eq(costs.companyId, companyId));
    const write = async (set: Parameters<typeof sellingCostRepository.writeUnlessInvoiced>[3]) =>
      sellingCostRepository.writeUnlessInvoiced((await line()).id, companyId, shipmentId, set, { after: async (tx, before, now) => void (await agentLineRepository.follow(tx, before, now, "Agent Co")) });
    return { companyId, shipmentId, bookingId, line, owed, write };
  };

  it("is owed on to it as one cost line, which follows the collectable until the agent's invoice has come", async () => {
    const w = await world();
    expect(await w.owed()).toMatchObject([{ collectedSellingId: (await w.line()).id, estAmount: "80.00", estCurrency: "USD", realAmount: null, supplierCustomerId: AGENT, description: "Collected for agent: Origin charges", deletedAt: null }]);
    await w.write({ data: { amount: "90.00" } });
    expect(await w.owed()).toMatchObject([{ estAmount: "90.00" }]);
    // The agent reads what was agreed beside it.
    expect(await agentChargesService.changed(w.companyId, [w.bookingId])).toMatchObject([{ bookingId: w.bookingId, changes: [{ what: "Origin charges", amount: 80, now: 90, nowCurrency: "USD" }] }]);
    expect(await agentChargesService.changed(randomUUID(), [w.bookingId])).toEqual([]);
    await w.write({ delete: true });
    expect((await w.owed())[0]!.deletedAt).not.toBeNull();
    expect((await agentChargesService.changed(w.companyId, [w.bookingId]))[0]!.changes).toMatchObject([{ now: null }]);
    const line = await w.line();
    await sellingCostRepository.restoreLine(line.id, w.companyId, w.shipmentId, undefined, async (tx, before, now) => void (await agentLineRepository.follow(tx, before, now, "")));
    const [owed] = await w.owed();
    expect(owed!.deletedAt).toBeNull();
    await db.update(costs).set({ realAmount: "85.00" }).where(eq(costs.id, owed!.id));
    await w.write({ data: { amount: "10.00" } });
    expect(await w.owed()).toMatchObject([{ estAmount: "90.00", realAmount: "85.00" }]);
    // A cost of ours is never put on it.
    expect(await invoiceCostRepository.findByCategory(w.shipmentId, w.companyId, owed!.category)).toBeNull();
  });

  it("from before it was kept is owed on once when the booking is sent again", async () => {
    const w = await world();
    await db.delete(costs).where(eq(costs.companyId, w.companyId));
    await db.update(selling).set({ collectFor: null }).where(eq(selling.companyId, w.companyId));
    await agentChargesService.add(w.companyId, w.shipmentId, w.bookingId, AGENT, charges);
    await agentChargesService.add(w.companyId, w.shipmentId, w.bookingId, AGENT, charges);
    expect(await w.owed()).toMatchObject([{ estAmount: "80.00", supplierCustomerId: AGENT }]);
    expect((await w.line()).collectFor).toBe(AGENT);
  });
});

it("a charge of the agent's own is an estimated cost of the job, once", async () => {
  const [companyId, shipmentId, chargeId] = [randomUUID(), randomUUID(), randomUUID()];
  const send = (check = false) => agentChargesService.cost(companyId, shipmentId, chargeId, AGENT, { code: "cfs_origin", what: "CFS", amount: 60, currency: "USD" }, check);
  expect(await send(true)).toEqual({ outcome: "written" });
  expect(await db.select().from(costs).where(eq(costs.companyId, companyId))).toHaveLength(0);
  expect((await Promise.all([send(), send()])).map((r) => r.outcome).sort()).toEqual(["same", "written"]);
  expect(await db.select().from(costs).where(eq(costs.companyId, companyId))).toMatchObject([{ category: "cfs_origin", estAmount: "60.00", realAmount: null, supplierCustomerId: AGENT, sourceAgentRef: `agent-charge:${chargeId}` }]);
});

it("a job is billed by an invoice of our own money, not by one that only collects for the agent", async () => {
  const [companyId, shipmentId, bookingId, customerId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await agentChargesService.add(companyId, shipmentId, bookingId, AGENT, charges);
  const rows = await db.select().from(selling).where(eq(selling.companyId, companyId));
  const issue = async (lines: typeof rows) => {
    const [invoice] = await db
    .insert(invoiceTable)
    .values({
      companyId,
      shipmentId,
      kind: "invoice",
      status: "issued",
      number: `INV-${randomUUID()}`,
      customerId,
      issueDate: "2026-11-02",
      duzp: "2026-11-01",
      dueDate: "2026-11-16",
      currency: "CZK",
      fxRate: "1.000000",
      net: "10000.00",
      vat: "0.00",
      gross: "10000.00",
      netCzk: "10000.00",
      vatCzk: "0.00",
      grossCzk: "10000.00",
      vatSummary: [],
      supplier: {} as never,
      customer: { customerId, companyName: "Gama Elektro a.s.", address: "", city: "", country: "CZ", ico: "", dic: "", paymentTerms: "14 days" },
      shipment: { jobNumber: "CZ00000031", jobYear: 2026, tradeDirection: "", shipper: "", consignee: "", bookingNumber: "", containerNumber: "", personalReference: "" },
      issuedBy: randomUUID(),
    })
    .returning();
    await db.insert(invoiceLineTable).values(lines.map((r, i) => ({ companyId, invoiceId: invoice!.id, seq: i + 1, description: r.description, qty: "1.00", unitPrice: r.amount!, unitCurrency: r.currency, net: r.amount!, vatCode: "OUT" as const, vatRate: "0.00", sourceSellingCostId: r.id })));
    return invoice!.id;
  };
  const read = async () => ({
    own: await invoiceRepository.countOpenInvoices(shipmentId, companyId, true),
    any: await invoiceRepository.countOpenInvoices(shipmentId, companyId),
    billed: (await invoiceRepository.billedShipmentIds([shipmentId], companyId)).size,
    open: (await invoiceRepository.openInvoiceShipmentIds([shipmentId], companyId)).size,
    at: !!(await invoiceRepository.firstBilledAt(shipmentId, companyId)),
    on: (await invoiceRepository.firstBilledOn(companyId, [shipmentId])).size,
  });
  await issue(rows.filter((r) => r.collect));
  expect(await read()).toEqual({ own: 0, any: 1, billed: 0, open: 1, at: false, on: 0 });
  // The agent's own charge still goes on it.
  expect(await agentChargesService.cost(companyId, shipmentId, randomUUID(), AGENT, { code: "cfs_origin", what: "CFS", amount: 60, currency: "USD" }, false)).toEqual({ outcome: "written" });
  // One from before collectables had an invoice of their own bills both.
  const mixed = await issue(rows);
  expect(await read()).toEqual({ own: 1, any: 2, billed: 1, open: 1, at: true, on: 1 });
  // Billed, another charge of the agent's is only what a manager agreed after the invoicing, once (Council Outlay 19, F2).
  const late = randomUUID();
  const charge = (check: boolean, agreed: boolean) => agentChargesService.cost(companyId, shipmentId, late, AGENT, { code: "cfs_origin", what: "CFS", amount: 75, currency: "USD" }, check, agreed);
  expect(await charge(true, false)).toEqual({ outcome: "billed" });
  expect(await charge(true, true)).toEqual({ outcome: "late" });
  const lines = () => db.select().from(costs).where(and(eq(costs.companyId, companyId), eq(costs.sourceAgentRef, `agent-charge:${late}`)));
  expect(await lines()).toHaveLength(0);
  expect((await Promise.all([charge(false, true), charge(false, true)])).map((r) => r.outcome)).toEqual(["late", "late"]);
  expect(await lines()).toMatchObject([{ afterInvoicing: true, estAmount: "75.00", realAmount: null, supplierCustomerId: AGENT }]);
  await db.update(invoiceTable).set({ status: "credited" }).where(eq(invoiceTable.id, mixed));
  await issue(rows.filter((r) => !r.collect));
  expect(await read()).toEqual({ own: 1, any: 2, billed: 1, open: 1, at: true, on: 1 });
});

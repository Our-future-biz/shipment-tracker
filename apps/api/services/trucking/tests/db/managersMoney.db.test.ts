import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db, inTx } from "../../db/db";
import { appendEvent, priceChangesAfterOrder } from "../../repositories/event.repository";
import { exceptionRepository } from "../../repositories/exception.repository";
import { haulierInvoiceRepository } from "../../repositories/haulierInvoice.repository";
import type { NewTruckingHaulierInvoiceRecord } from "../../schemas/haulierInvoice.schema";
import { truckingExceptionTable } from "../../schemas/avizace.schema";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable, type NewTruckingConsignmentRecord } from "../../schemas/truckingConsignment.schema";

// What only the database proves of Trucking → Managers → Money (Council Outlay 16, step 5). Runs only under
// `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/managersMoney.db.test.ts).

const TODAY = "2099-06-15";
const LONG_AGO = new Date("2026-01-01T00:00:00Z");
let seq = 0;
const invoice = async (companyId: string, over: Partial<NewTruckingHaulierInvoiceRecord> = {}, targets: string[] = []) => {
  const n = ++seq;
  const stored = await inTx((tx) =>
    haulierInvoiceRepository.insert(
      tx,
      {
        companyId, haulierCustomerId: randomUUID(), invoiceNumber: `FM ${n}`, invoiceNumberKey: `FM${n}`, issueDate: "2099-05-01", dueDate: "2099-06-30", currency: "CZK", totalNet: 1000, vatAmount: 210, totalGross: 1210,
        bankAccount: "19-2000145399/0800", status: "APPROVED", approvedAt: new Date("2099-05-02T08:00:00Z"), approvedBy: "Eva", ...over,
      },
      targets.map((id) => ({ targetKind: "PARTNER_LEG" as const, targetId: id, targetRef: "", expected: 1000, invoiced: 1000, currency: "CZK" as const, live: true })),
    ),
  );
  return stored.invoice;
};
const filed = { pohodaExportedAt: new Date("2099-05-03T08:00:00Z") };
const ids = (...list: { id: string }[]) => list.map((i) => i.id).sort();
const listed = (list: { invoice: { id: string } }[]) => ids(...list.map((s) => s.invoice));

describe("the views of the haulier invoices", () => {
  it("count what they list: to pay, overdue from the day after the due date, not in Pohoda", async () => {
    const company = randomUUID();
    const late = await invoice(company, { dueDate: "2099-06-14" });
    const dueToday = await invoice(company, { dueDate: TODAY, ...filed });
    const paid = await invoice(company, { paidOn: "2099-06-01" });
    const credit = await invoice(company, { kind: "CREDIT_NOTE", creditsInvoiceId: paid.id, dueDate: "2099-06-01" });
    await invoice(company, { status: "NEEDS_APPROVAL", approvedAt: null, approvedBy: null });
    await invoice(randomUUID());
    const list = async (view: "toPay" | "overdue" | "notInPohoda") => listed(await haulierInvoiceRepository.list(company, { statuses: ["APPROVED"], view, today: TODAY }));
    expect(await list("toPay")).toEqual(ids(late, dueToday));
    expect(await list("overdue")).toEqual(ids(late));
    expect(await list("notInPohoda")).toEqual(ids(late, paid, credit));
    expect(await haulierInvoiceRepository.viewCounts(company, TODAY)).toEqual({ toPay: 2, overdue: 1, notInPohoda: 3 });
  });
});

describe("the invoices of the Money tab", () => {
  it("hold everything not settled and the settled ones approved since; a cut leaves out settled ones first", async () => {
    const company = randomUUID();
    const settled = await invoice(company, { issueDate: "2099-06-01", paidOn: "2099-06-01", ...filed });
    await invoice(company, { paidOn: "2026-02-01", approvedAt: new Date("2026-01-15T08:00:00Z"), ...filed });
    const oldUnpaid = await invoice(company, { issueDate: "2026-01-10", approvedAt: new Date("2026-01-15T08:00:00Z"), ...filed });
    const open = await invoice(company, { status: "NEEDS_APPROVAL", approvedAt: null, approvedBy: null });
    await invoice(company, { status: "REJECTED", approvedAt: null, approvedBy: null, rejectedAt: new Date() });
    const since = new Date("2099-01-01T00:00:00Z");
    expect(listed(await haulierInvoiceRepository.forMoney(company, since, 10))).toEqual(ids(settled, oldUnpaid, open));
    expect(listed(await haulierInvoiceRepository.forMoney(company, since, 2))).toEqual(ids(oldUnpaid, open));
  });
});

describe("the haulier invoices of a job", () => {
  it("are those of its trips and partner deliveries, of its own company, not once paid", async () => {
    const [company, shipment] = [randomUUID(), randomUUID()];
    const stop = { name: "A", street: "S", postcode: "1", city: "C", country: "CZ" } as unknown as NewTruckingConsignmentRecord["pickup"];
    const [booking] = await db
      .insert(truckingConsignmentTable)
      .values({ companyId: company, ref: `TCZ2097${String(++seq).padStart(6, "0")}`, shipmentId: shipment, customerId: randomUUID(), customerName: "Alfa", pickupDate: "2026-12-14", pickup: stop, delivery: stop, load: { pieces: 1 } as NewTruckingConsignmentRecord["load"], scope: "LTL", status: "BOOKED" })
      .returning();
    const [leg] = await db.insert(truckingLegTable).values({ companyId: company, consignmentId: booking!.id, kind: "DELIVERY", seq: 3, status: "PLANNED", haulierCustomerId: randomUUID() }).returning();
    const targets = await haulierInvoiceRepository.targetsOfJobs(company, [shipment]);
    expect(targets).toEqual([{ shipmentId: shipment, targetId: leg!.id }]);
    expect(await haulierInvoiceRepository.targetsOfJobs(randomUUID(), [shipment])).toEqual([]);
    const unpaid = await invoice(company, {}, [leg!.id]);
    expect(listed(await haulierInvoiceRepository.unsettledOfTargets(company, [leg!.id]))).toEqual(ids(unpaid));
    expect(await haulierInvoiceRepository.unsettledOfTargets(randomUUID(), [leg!.id])).toEqual([]);
    expect(await haulierInvoiceRepository.unsettledOfTargets(company, [randomUUID()])).toEqual([]);
  });
});

describe("the trucks of a job", () => {
  it("are its own full truck, a run it shares with another job, and a cancelled truck charged to it", async () => {
    const company = randomUUID();
    const stop = { name: "A", street: "S", postcode: "1", city: "C", country: "CZ" } as unknown as NewTruckingConsignmentRecord["pickup"];
    const truck = async (over: object = {}) =>
      (await db.insert(truckingTripTable).values({ companyId: company, ref: `LCZ2097${String(++seq).padStart(6, "0")}`, haulierCustomerId: randomUUID(), haulierName: "Bravo", plannedPickupDate: "2026-12-14", ...over }).returning())[0]!.id;
    const job = async (over: Partial<NewTruckingConsignmentRecord>) => {
      const shipmentId = randomUUID();
      const [row] = await db
        .insert(truckingConsignmentTable)
        .values({ companyId: company, ref: `TCZ2097${String(++seq).padStart(6, "0")}`, shipmentId, customerId: randomUUID(), customerName: "Alfa", pickupDate: "2026-12-14", pickup: stop, delivery: stop, load: { pieces: 1 } as NewTruckingConsignmentRecord["load"], status: "BOOKED", scope: "LTL", ...over })
        .returning();
      return { shipmentId, id: row!.id };
    };
    const [own, shared] = [await truck(), await truck()];
    const full = await job({ scope: "FTL", tripId: own });
    const cancelled = await truck({ status: "CANCELLED", cancelledAt: new Date(), charges: { kind: "CANCELLED", consignmentId: full.id } });
    const [x, y] = [await job({}), await job({})];
    for (const c of [x, y]) await db.insert(truckingLegTable).values({ companyId: company, consignmentId: c.id, kind: "PICKUP", seq: 1, status: "PLANNED", tripId: shared });
    const found = await haulierInvoiceRepository.targetsOfJobs(company, [full.shipmentId, x.shipmentId, y.shipmentId]);
    const of = (shipmentId: string) => found.filter((t) => t.shipmentId === shipmentId).map((t) => t.targetId).sort();
    expect([of(full.shipmentId), of(x.shipmentId), of(y.shipmentId)]).toEqual([[own, cancelled].sort(), [shared], [shared]]);
  });
});

describe("the exceptions of the Money tab", () => {
  it("are those charged to the customer and not closed, and the hauliers' extras absorbed since a moment", async () => {
    const company = randomUUID();
    const stop = { name: "A", street: "S", postcode: "1", city: "C", country: "CZ" } as unknown as NewTruckingConsignmentRecord["pickup"];
    const [booking] = await db
      .insert(truckingConsignmentTable)
      .values({ companyId: company, ref: `TCZ2097${String(++seq).padStart(6, "0")}`, shipmentId: randomUUID(), customerId: randomUUID(), customerName: "Alfa", pickupDate: "2026-12-14", pickup: stop, delivery: stop, load: { pieces: 1 } as NewTruckingConsignmentRecord["load"], scope: "LTL", status: "BOOKED" })
      .returning();
    const add = async (over: object) => (await db.insert(truckingExceptionTable).values({ companyId: company, consignmentId: booking!.id, kind: "DAMAGE", pieces: 1, decidedAt: new Date("2026-12-10T08:00:00Z"), ...over }).returning())[0]!;
    const since = new Date("2026-12-01T00:00:00Z");
    const charged = await add({ decision: "CHARGE_CUSTOMER", amount: 500 });
    await add({ decision: "CHARGE_CUSTOMER", amount: 500, closedAt: new Date() });
    const extra = { decision: "ABSORB", haulierExtra: 300, haulierExtraCurrency: "CZK", closedAt: new Date() };
    const absorbed = await add(extra);
    await add({ ...extra, decidedAt: new Date("2026-11-30T08:00:00Z") });
    await add({ decision: "ABSORB", closedAt: new Date() });
    expect(ids(...(await exceptionRepository.forMoney(company, since)))).toEqual(ids(charged, absorbed));
    expect(await exceptionRepository.forMoney(randomUUID(), since)).toEqual([]);
  });
});

describe("the prices changed after the order", () => {
  it("are those events alone, newest first, since a moment", async () => {
    const company = randomUUID();
    const event = (kind: "trip_repriced" | "partner_delivery_set" | "trip_updated", afterOrder: boolean) => appendEvent(db, company, { kind: kind as never, tripId: randomUUID(), payload: { changes: {}, facts: { afterOrder } } as never });
    await event("trip_repriced", true);
    await event("trip_repriced", false);
    await event("partner_delivery_set", true);
    await appendEvent(db, randomUUID(), { kind: "trip_repriced", tripId: randomUUID(), payload: { changes: {}, facts: { afterOrder: true } } as never });
    expect((await priceChangesAfterOrder(company, LONG_AGO)).map((e) => e.kind).sort()).toEqual(["partner_delivery_set", "trip_repriced"]);
    expect(await priceChangesAfterOrder(company, new Date(Date.now() + 60_000))).toEqual([]);
  });
});

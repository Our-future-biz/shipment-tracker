import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db, inTx } from "../../db/db";
import { haulierInvoiceRepository } from "../../repositories/haulierInvoice.repository";
import { haulierOpenWorkRepository } from "../../repositories/haulierOpenWork.repository";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable, type NewTruckingConsignmentRecord, type NewTruckingTripRecord } from "../../schemas/truckingConsignment.schema";
import type { NewTruckingHaulierInvoiceRecord } from "../../schemas/haulierInvoice.schema";

// What a haulier still has in Trucking, which the Customer Database's delete waits for: its open trips, its unpaid
// invoices and, since the review of system-28, its work done but on no invoice yet - a deleted haulier's invoice can
// never be entered. Runs only under `encore test` (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/haulierOpenWork.db.test.ts).

let seq = 970_000;
const BUY = { source: "TARIFF", currency: "CZK", total: 9_000, totalCzk: 9_000, lines: [] } as unknown as NewTruckingTripRecord["buy"];
const stopOf = (kind: "PICKUP" | "DELIVERY") =>
  ({ id: kind, kind, siteId: null, name: "Alfa", street: "", postcode: "11000", city: "Praha", country: "CZ", contactName: "", contactPhone: "" }) as unknown as NewTruckingConsignmentRecord["pickup"];

async function trip(companyId: string, haulierCustomerId: string, over: Partial<NewTruckingTripRecord> = {}) {
  const [row] = await db
    .insert(truckingTripTable)
    .values({ companyId, ref: `LCZ2096${String(++seq).padStart(6, "0")}`, haulierCustomerId, haulierName: "Bravo", plannedPickupDate: "2026-12-14", status: "DONE", buy: BUY, ...over })
    .returning();
  return row!;
}

async function consignment(companyId: string, over: Partial<NewTruckingConsignmentRecord> = {}) {
  const [row] = await db
    .insert(truckingConsignmentTable)
    .values({
      companyId,
      ref: `TCZ2096${String(++seq).padStart(6, "0")}`,
      shipmentId: randomUUID(),
      customerId: randomUUID(),
      customerName: "Alfa",
      pickupDate: "2026-12-14",
      pickup: stopOf("PICKUP"),
      delivery: stopOf("DELIVERY"),
      load: { pieces: 1 } as NewTruckingConsignmentRecord["load"],
      scope: "LTL",
      status: "DELIVERED",
      pickedUpAt: new Date("2026-12-14T08:00:00Z"),
      deliveredAt: new Date("2026-12-15T14:00:00Z"),
      ...over,
    })
    .returning();
  return row!;
}

/** A partner delivery of the haulier (a DELIVERY leg with no trip) on a booking, done unless said otherwise; `seq` its place among the booking's legs. */
async function partnerLeg(companyId: string, haulierCustomerId: string, booking: { id: string }, status: "PLANNED" | "DONE" = "DONE", seq = 3) {
  const [row] = await db
    .insert(truckingLegTable)
    .values({ companyId, consignmentId: booking.id, kind: "DELIVERY", seq, status, haulierCustomerId, buy: BUY as never })
    .returning();
  return row!;
}

/** An invoice of the haulier naming these trips or partner deliveries. */
async function invoice(companyId: string, haulierCustomerId: string, targets: { kind: "TRIP" | "PARTNER_LEG"; id: string }[], over: Partial<NewTruckingHaulierInvoiceRecord> = {}) {
  const n = ++seq;
  await inTx((tx) =>
    haulierInvoiceRepository.insert(
      tx,
      {
        companyId,
        haulierCustomerId,
        invoiceNumber: `FV ${n}`,
        invoiceNumberKey: `FV${n}`,
        issueDate: "2026-12-15",
        currency: "CZK",
        totalNet: 9_000,
        vatAmount: 1_890,
        totalGross: 10_890,
        bankAccount: "19-2000145399/0800",
        status: "NEEDS_APPROVAL",
        ...over,
      },
      targets.map((x) => ({ targetKind: x.kind, targetId: x.id, targetRef: "", expected: 9_000, invoiced: 9_000, currency: "CZK" as const, live: over.status !== "REJECTED" })),
    ),
  );
}

const cancelCharge = (haulier: number | null, booking: { id: string; ref: string }) =>
  ({
    kind: "CANCELLED",
    haulier: haulier === null ? null : { amount: haulier, currency: "CZK", amountCzk: haulier },
    customer: null,
    reason: "late",
    by: "J",
    at: "",
    consignmentId: booking.id,
    consignmentRef: booking.ref,
  }) as unknown as NewTruckingTripRecord["charges"];

describe("a haulier's open work in Trucking, which its delete in the Customer Database waits for", () => {
  it("counts a trip done and a partner delivery delivered that no invoice names yet", async () => {
    const company = randomUUID();
    const haulier = randomUUID();
    await trip(company, haulier);
    await partnerLeg(company, haulier, await consignment(company));
    expect(await haulierOpenWorkRepository.openWork(company, haulier)).toEqual({ openTrips: 0, openLegs: 0, unpaidInvoices: 0, notInvoiced: 2 });
  });

  it("counts a full truck cancelled with a haulier cancellation charge, not one cancelled with none", async () => {
    const company = randomUUID();
    const haulier = randomUUID();
    const booking = await consignment(company, { scope: "FTL" });
    await trip(company, haulier, { status: "CANCELLED", cancelledAt: new Date(), charges: cancelCharge(1_500, booking) });
    await trip(company, haulier, { status: "CANCELLED", cancelledAt: new Date(), charges: cancelCharge(null, booking) });
    await trip(company, haulier, { status: "CANCELLED", cancelledAt: new Date() });
    expect((await haulierOpenWorkRepository.openWork(company, haulier)).notInvoiced).toBe(1);
  });

  it("leaves work on an invoice to the invoices: unpaid while it is not paid, nothing once paid; a rejected one names nothing", async () => {
    const company = randomUUID();
    const haulier = randomUUID();
    const entered = await trip(company, haulier);
    const paid = await trip(company, haulier);
    const rejected = await trip(company, haulier);
    await invoice(company, haulier, [{ kind: "TRIP", id: entered.id }]);
    await invoice(company, haulier, [{ kind: "TRIP", id: paid.id }], { status: "APPROVED", approvedAt: new Date(), approvedBy: "Jana", paidOn: "2026-12-16" });
    await invoice(company, haulier, [{ kind: "TRIP", id: rejected.id }], { status: "REJECTED", rejectedAt: new Date() });
    expect(await haulierOpenWorkRepository.openWork(company, haulier)).toEqual({ openTrips: 0, openLegs: 0, unpaidInvoices: 1, notInvoiced: 1 });
  });

  it("counts an open trip as open, and never a cancelled booking's partner delivery", async () => {
    const company = randomUUID();
    const haulier = randomUUID();
    await trip(company, haulier, { status: "ORDERED" });
    const cancelled = await consignment(company, { status: "CANCELLED", deliveredAt: null, cancelledAt: new Date() });
    await partnerLeg(company, haulier, cancelled);
    await partnerLeg(company, haulier, cancelled, "PLANNED", 4);
    expect(await haulierOpenWorkRepository.openWork(company, haulier)).toEqual({ openTrips: 1, openLegs: 0, unpaidInvoices: 0, notInvoiced: 0 });
  });

  it("does not count work made before payments were noted here, nor another company's", async () => {
    const company = randomUUID();
    const haulier = randomUUID();
    const since = await haulierInvoiceRepository.paymentTrackingSince();
    expect(since).not.toBeNull();
    await trip(company, haulier, { createdAt: new Date(since!.getTime() - 86_400_000) });
    await trip(randomUUID(), haulier);
    expect((await haulierOpenWorkRepository.openWork(company, haulier)).notInvoiced).toBe(0);
  });
});

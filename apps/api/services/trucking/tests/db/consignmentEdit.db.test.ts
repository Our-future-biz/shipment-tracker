import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";

// Test Council S8-01: an edit of a consignment against the real trucking database. The loading and
// unloading places, the load and the price sit in jsonb columns, and Postgres reads a jsonb object back
// with its keys in its own order - so a comparison of stored and typed as text said "changed" on every
// save: a sent order lost the haulier's confirmation, and after the pick-up every edit was refused. The
// unit fakes keep JavaScript's key order and cannot see it; this test can. The other services are stood
// in as the scripted FTL run stands them in (ftlPilotRun.db.test.ts). Runs only under `encore test`
// (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/consignmentEdit.db.test.ts).

// ---- the other services, stood in -------------------------------------------------------------------

const others = vi.hoisted(() => {
  const users = new Map<string, { name: string; email: string; role: string }>();
  const companies = new Map<string, { companyName: string; ico: string; dic: string; city: string; country: string }>();
  const jobs = new Map<string, { id: string; jobNumber: string; customerId: string; department: string; createdAt: string }>();
  const quotes = new Map<string, unknown>();
  let jobNo = 0;
  const SERVICE_USER = "00000000-0000-4000-8000-0000000005e1";
  const userOf = (id: string) => ({ id, ...(users.get(id) ?? { name: "Trucking (system)", email: "", role: "user" }) });
  const ok = <T>(v: T) => vi.fn(async (..._args: unknown[]) => v);
  return {
    users,
    companies,
    jobs,
    quotes,
    SERVICE_USER,
    clients: {
      auth: {
        userLookup: vi.fn(async ({ ids }: { ids: string[] }) => ({ users: ids.map(userOf) })),
        usersList: vi.fn(async () => ({ users: [...users.keys()].map((id) => ({ ...userOf(id), displayName: users.get(id)!.name })) })),
        _internalServiceUser: vi.fn(async () => ({ userId: SERVICE_USER })),
      },
      customers: {
        customerGet: vi.fn(async ({ id }: { id: string }) => {
          const c = companies.get(id);
          if (!c) throw Object.assign(new Error("Customer not found"), { code: "not_found" });
          return { customer: { id, companyName: c.companyName, registeredAddress: `Hlavní 1, ${c.city}`, country: c.country } };
        }),
        contactList: vi.fn(async () => ({ data: [{ isMain: true, name: "Dispečink", phone: "+421 905 111 222", email: "dispo@bravo.example" }] })),
        _internalScreeningOf: vi.fn(async ({ customerIds }: { customerIds: string[] }) => ({
          parties: customerIds.map((id) => ({ id, companyName: companies.get(id)?.companyName ?? "", result: "clear", screenedAt: new Date().toISOString() })),
        })),
        _internalHaulierList: vi.fn(async ({ ids }: { ids?: string[] }) => ({
          hauliers: (ids ?? [...companies.keys()])
            .filter((id) => companies.get(id)?.dic)
            .map((id) => ({ id, ...companies.get(id)!, rating: null, ratingReason: "", inUse: true })),
        })),
        // The Czech VAT register is never asked: the haulier is Slovak, and the read is stood in too.
        _internalVatRegisterCheck: ok({}),
      },
      shipments: {
        // The Road / Domestic job a booking makes, as Shipments answers it.
        _internalShipmentCreateRoad: vi.fn(async ({ customerId }: { customerId: string }) => {
          const id = crypto.randomUUID();
          const jobNumber = `CZROAD${String(++jobNo).padStart(8, "0")}`;
          jobs.set(id, { id, jobNumber, customerId, department: "Road Department", createdAt: new Date().toISOString() });
          return { shipmentId: id, jobNumber };
        }),
        _internalShipmentRoadRetire: ok({}),
        _internalShipmentBasics: vi.fn(async ({ ids }: { ids: string[] }) => ({ shipments: ids.flatMap((id) => (jobs.has(id) ? [jobs.get(id)!] : [])) })),
        shipmentUpdate: ok({ shipment: { warehouseReleasedDate: null } }),
        _internalShipmentMarkBilling: ok({}),
        _internalTrackingFact: ok({}),
        _internalTrackingFactVoid: ok({}),
        _internalModuleDocument: ok({}),
        _internalModuleDocumentReplaced: ok({}),
        _internalTruckingClaimStates: ok({ claims: [] }),
        _internalTruckingClaimFile: ok({}),
        _internalTruckingExceptionNotice: ok({ claimId: null, claimOpened: false }),
      },
      invoicing: {
        invoiceProfileGet: ok({
          profile: { companyName: "Forwarder Test s.r.o.", street: "Dlouhá 1", city: "Praha", postalCode: "11000", country: "CZ", ico: "12345678", dic: "CZ12345678", email: "", phone: "" },
        }),
        _internalInvoicingTruckingLines: ok({ differences: [] }),
        _internalInvoicingTruckingReal: ok({}),
      },
      sales: { prefGet: ok({ value: {} }) },
      quotes: {
        salesQuoteGet: vi.fn(async ({ quoteNumber }: { quoteNumber: string }) => {
          const quote = quotes.get(quoteNumber);
          if (!quote) throw Object.assign(new Error("Quote not found"), { code: "not_found" });
          return { quote };
        }),
      },
      holidays: { _internalHolidaysCzNational: ok({ dates: [] }) },
      fx: { fxResolve: ok({ rate: 25, date: "2026-11-27" }) },
      warehouseConcept: {
        _internalWarehouseExceptionsForShipments: ok({ exceptions: [] }),
        _internalWarehouseSwitchState: ok({ mode: "concept", cutoverDay: "", switched: true }),
      },
      warehouse: {},
    },
  };
});
vi.mock("~encore/clients", () => others.clients);

import { db } from "../../db/db";
import { truckingConsignmentTable, truckingTripTable } from "../../schemas/truckingConsignment.schema";
import { truckingEventTable } from "../../schemas/truckingEvent.schema";
import { consignmentService, type ConsignmentCreateInput, type ConsignmentUpdateInput } from "../../services/consignment.service";
import { tripService } from "../../services/trip.service";
import { transportOrderService } from "../../services/transportOrder.service";
import { publicOrderService } from "../../services/publicOrder.service";
import { haulierService } from "../../services/haulier.service";
import { addDays, businessDay } from "../../../../lib/businessDate";
import type { Actor } from "../../../../lib/rbac";
import type { StopInput } from "../../interfaces/interfaces";
import { load, stop } from "../truckingFakes";

// ---- the people and the order -----------------------------------------------------------------------

const c = truckingConsignmentTable;
const t = truckingTripTable;
const e = truckingEventTable;

/** A Slovak haulier's IBAN (a valid checksum): its account is not in the Czech VAT register's rules. */
const IBAN = "SK3112000000198742637541";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n").toString("base64");
const today = () => businessDay(new Date());

interface World {
  companyId: string;
  dispatcher: Actor;
  manager: Actor;
  customerId: string;
}

/** A fresh company with a dispatcher, a manager and a customer. */
function world(): World {
  const companyId = randomUUID();
  const as = (role: string, name: string): Actor => {
    const userID = randomUUID();
    others.users.set(userID, { name, email: `${userID.slice(0, 8)}@forwarder.example`, role });
    return { userID, companyID: companyId, role };
  };
  const customerId = randomUUID();
  others.companies.set(customerId, { companyName: "Alfa Machinery s.r.o.", ico: "27000001", dic: "CZ27000001", city: "Praha", country: "CZ" });
  return { companyId, dispatcher: as("user", "Jana Dispečerová"), manager: as("manager", "Martin Vedoucí"), customerId };
}

/** A haulier approved the way the pilot approves one (as in the scripted FTL run). */
async function approvedHaulier(w: World): Promise<string> {
  const id = randomUUID();
  others.companies.set(id, { companyName: "Bravo Trans s.r.o.", ico: "50000001", dic: "SK2020123456", city: "Bratislava", country: "SK" });
  const clerk = randomUUID();
  others.users.set(clerk, { name: "Eva Účetní", email: "eva@forwarder.example", role: "user" });
  await haulierService.setTermsFromCustomers(
    w.companyId,
    id,
    { paymentDays: 30, currency: "CZK", vatUnreliable: false, bankAccountPublished: true, vatCheckedAt: today(), bankAccounts: [IBAN] },
    { at: new Date(Date.now() - 2 * 86_400_000).toISOString(), byUserId: clerk, by: "Eva Účetní", how: "Called back on the number we had", confirmedBy: "Eva Účetní" },
    { userId: clerk, name: "Eva Účetní" },
  );
  const prepared = await haulierService.get(w.companyId, id);
  await haulierService.update(
    w.companyId,
    w.dispatcher.userID,
    id,
    {
      insurer: "Allianz",
      insurancePolicyNo: "CMR-77",
      insuranceLimit: 2_000_000,
      insuranceCurrency: "CZK",
      insuranceValidTo: addDays(today(), 365),
      licenceNo: "SK-LIC-1",
      licenceValidTo: null,
      licenceUnlimited: true,
      adrCapable: false,
      vehicleTypes: [],
      paymentDays: 30,
      currency: "CZK",
      vatUnreliable: false,
      bankAccountPublished: true,
      vatCheckedAt: today(),
      bankAccounts: [IBAN],
      costSplitBasis: "chargeable_weight",
      notes: "",
      preferredLanes: [],
    },
    prepared.profile.version,
  );
  await haulierService.addCertificate(w.companyId, w.dispatcher.userID, id, { kind: "INSURANCE", fileName: "insurance.pdf", fileBase64: PDF });
  const typed = await haulierService.addCertificate(w.companyId, w.dispatcher.userID, id, { kind: "LICENCE", fileName: "licence.pdf", fileBase64: PDF });
  const approved = await haulierService.approve(w.companyId, w.manager.userID, w.manager.role, id, typed.profile.version);
  expect(approved).toMatchObject({ status: "ok", issues: [] });
  return id;
}

const pickup = (): StopInput => stop();
const delivery = (over: Partial<StopInput> = {}): StopInput => stop({ name: "Beta Stavby a.s.", street: "Vídeňská 5", postcode: "602 00", city: "Brno", reference: "", ...over });
const cargo = (over: Parameters<typeof load>[0] = {}) => ({ ...load({ pieces: 12, palletPlaces: 12, weightKg: 9000, ...over }), goodsValue: 400_000, goodsValueCurrency: "CZK" as const });
const agreedSell = { source: "MANUAL" as const, total: 12_000, currency: "CZK" as const, reason: "Agreed with the customer by phone" };
const agreedBuy = { source: "MANUAL" as const, total: 9_000, currency: "CZK" as const, reason: "Agreed with Bravo Trans by phone" };

/** Praha → Brno, a full truck, at the price agreed with the customer. */
const booking = (w: World, pickupDate: string): ConsignmentCreateInput => ({
  shipmentId: null,
  customerId: w.customerId,
  quoteNumber: null,
  serviceLevel: "D1",
  pickupDate,
  pickupTime: null,
  pickup: pickup(),
  delivery: delivery(),
  load: cargo(),
  price: agreedSell,
});

/** What the Edit dialog sends when nothing was touched: the booking's own fields again. */
const edit = (pickupDate: string, version: number, over: Partial<ConsignmentUpdateInput> = {}): ConsignmentUpdateInput => ({
  quoteNumber: null,
  serviceLevel: "D1",
  pickupDate,
  pickupTime: null,
  pickup: pickup(),
  delivery: delivery(),
  load: cargo(),
  price: agreedSell,
  version,
  reprice: false,
  ...over,
});

const confirmOnLink = {
  action: "CONFIRM",
  name: "Peter Novák",
  reason: "",
  tractorPlate: "ba 123 xy",
  trailerPlate: "",
  driverName: "Peter Novák",
  driverPhone: "+421 905 123 456",
  acceptConditions: true,
};

const consignmentRow = async (id: string) => (await db.select().from(c).where(eq(c.id, id)))[0]!;
const tripRow = async (id: string) => (await db.select().from(t).where(eq(t.id, id)))[0]!;
const updatesOf = async (consignmentId: string) =>
  (await db.select().from(e).where(eq(e.consignmentId, consignmentId)).orderBy(asc(e.at), asc(e.id))).filter((x) => x.kind === "consignment_updated");

/** Booked, planned, ordered and confirmed by the haulier on its link. */
async function confirmedOrder(w: World, haulierId: string) {
  const pickupDate = today();
  const booked = await consignmentService.create(w.dispatcher, booking(w, pickupDate));
  const { trip } = await tripService.createFtl(w.dispatcher, { consignmentId: booked.id, haulierCustomerId: haulierId, vehicleTypeCode: null, price: agreedBuy });
  const sent = await transportOrderService.send(w.dispatcher, trip.id, { pickupPin: null, language: "both", to: [], note: "" });
  const token = sent.haulierLink!.split("/").pop()!;
  await publicOrderService.respond(token, confirmOnLink);
  const row = await consignmentRow(booked.id);
  expect(row).toMatchObject({ status: "CONFIRMED" });
  expect(row.confirmedAt).not.toBeNull();
  return { id: booked.id, tripId: trip.id, pickupDate, row, token };
}

// ---- the edits --------------------------------------------------------------------------------------

describe("an edit of a consignment whose order the haulier confirmed (Test Council S8-01)", () => {
  it("the premise: Postgres reads a stored stop back in another key order than the server writes it in", async () => {
    const w = world();
    const { row } = await confirmedOrder(w, await approvedHaulier(w));
    const written = Object.keys({ ...pickup(), id: "", kind: "", actualArrival: null, actualDeparture: null });
    expect(Object.keys(row.pickup)).not.toEqual(written);
    expect([...Object.keys(row.pickup)].sort()).toEqual([...written].sort());
  });

  it("Save with nothing changed writes nothing: the confirmation stands and the order is not to be sent again", async () => {
    const w = world();
    const { id, tripId, pickupDate, row } = await confirmedOrder(w, await approvedHaulier(w));

    const d = await consignmentService.update(w.dispatcher, id, edit(pickupDate, row.version));
    expect(d.status).toBe("CONFIRMED");
    const after = await consignmentRow(id);
    expect(after).toMatchObject({ status: "CONFIRMED", version: row.version, confirmedAt: row.confirmedAt });
    const trip = await tripRow(tripId);
    expect(trip.confirmedAt).not.toBeNull();
    expect(trip.orderChangedAt).toBeNull();
    expect(trip.status).toBe("CONFIRMED");
    expect(await updatesOf(id)).toHaveLength(0);
  });

  it("a new delivery reference is saved as a change of the unloading details only - the loading place and the load are not named", async () => {
    const w = world();
    const { id, tripId, pickupDate, row } = await confirmedOrder(w, await approvedHaulier(w));

    await consignmentService.update(w.dispatcher, id, edit(pickupDate, row.version, { delivery: delivery({ reference: "PO-4711" }) }));
    const after = await consignmentRow(id);
    expect(after.delivery).toMatchObject({ reference: "PO-4711", city: "Brno" });
    expect(after.version).toBe(row.version + 1);
    const updates = await updatesOf(id);
    expect(updates).toHaveLength(1);
    expect(Object.keys(updates[0]!.payload.changes as object)).toEqual(["delivery"]);
    // The order prints the reference: it is to be sent again for the unloading details (Test Council S8-07:
    // not "unloading place", which reads like a new address), and for nothing else
    expect((await tripRow(tripId)).orderChanges).toEqual(["unloading details"]);
  });

  it("after the pick-up the notes and references are saved; the load is still refused", async () => {
    const w = world();
    const { id, pickupDate } = await confirmedOrder(w, await approvedHaulier(w));
    await consignmentService.stamp(w.dispatcher, id, "pickedUp", null);
    const pickedUp = await consignmentRow(id);

    // Unchanged: let through, nothing written
    await consignmentService.update(w.dispatcher, id, edit(pickupDate, pickedUp.version));
    expect((await consignmentRow(id)).version).toBe(pickedUp.version);

    await consignmentService.update(w.dispatcher, id, edit(pickupDate, pickedUp.version, { delivery: delivery({ notes: "Gate 4, call 30 minutes ahead", reference: "PO-9" }) }));
    const noted = await consignmentRow(id);
    expect(noted.delivery).toMatchObject({ notes: "Gate 4, call 30 minutes ahead", reference: "PO-9" });
    expect(noted.status).toBe(pickedUp.status);

    await expect(
      consignmentService.update(w.dispatcher, id, edit(pickupDate, noted.version, { delivery: delivery({ notes: "Gate 4, call 30 minutes ahead", reference: "PO-9" }), load: cargo({ weightKg: 9500 }) })),
    ).rejects.toMatchObject({ code: "failed_precondition", message: "After the pick-up only notes and references can change" });
  });
});

// Test Council S10-01 · S10-14 (fix step 3): a change after the order went out. The cover is read from
// the haulier's stored profile here (2,000,000 CZK approved), which the unit tests stand in for.
describe("a sent order that changes is not confirmed or loaded until it goes out again", () => {
  it("a goods value within the haulier's cover is no change of the order; one above it holds the order at the new send", async () => {
    const w = world();
    const { id, tripId, pickupDate, row, token } = await confirmedOrder(w, await approvedHaulier(w));

    // 400,000 → 500,000 CZK: within the cover, the haulier's confirmation stands.
    await consignmentService.update(w.dispatcher, id, edit(pickupDate, row.version, { load: { ...cargo(), goodsValue: 500_000 } }));
    const valued = await consignmentRow(id);
    expect(valued.load.goodsValue).toBe(500_000);
    expect(valued.status).toBe("CONFIRMED");
    expect((await tripRow(tripId)).orderChangedAt).toBeNull();

    // 3,000,000 CZK: above the cover - the order is to go out again, and nothing moves it on until then.
    await consignmentService.update(w.dispatcher, id, edit(pickupDate, valued.version, { load: { ...cargo(), goodsValue: 3_000_000 } }));
    const trip = await tripRow(tripId);
    expect(trip.orderChanges).toEqual(["goods value above the haulier's cover"]);
    expect(trip.confirmedAt).toBeNull();
    expect((await consignmentRow(id)).status).toBe("ORDERED");
    await expect(publicOrderService.respond(token, confirmOnLink)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("This order was changed") });
    await expect(consignmentService.stamp(w.dispatcher, id, "pickedUp", null)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("record it as sent again first") });
    await expect(consignmentService.stamp(w.manager, id, "confirmed", null)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(transportOrderService.confirm(w.dispatcher, tripId, "Called")).rejects.toMatchObject({ code: "failed_precondition" });
    // The new send runs the cover check the first one could not: held until a manager releases it.
    await expect(transportOrderService.send(w.dispatcher, tripId, { pickupPin: null, language: "both", to: [], note: "" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringContaining("worth more than"),
    });
    expect((await consignmentRow(id)).pickedUpAt).toBeNull();
  });
});

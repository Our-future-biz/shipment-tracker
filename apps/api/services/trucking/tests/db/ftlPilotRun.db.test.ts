import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { and, asc, eq } from "drizzle-orm";

// The scripted FTL run before Trucking goes live (Owl Council 3, step 8, T7): one full-truck
// day end to end through Trucking's own services and the trucking database - booked at an agreed price,
// planned on an approved haulier, the order sent, confirmed on the haulier's link, picked up, delivered,
// the POD uploaded on the link and checked, the haulier's invoice entered, approved and paid - and what was
// never tried for real: the TCZ / LCZ numbering under load, a link stamp and an app stamp at the same
// moment, and one consignment per quote. Each run is a fresh company. The other services (Shipments,
// Invoicing, the Customer Database, Sales, auth, holidays, the ČNB rates) are stood in below; the trucking
// repositories, the database and the documents bucket are the real ones. Runs only under `encore test`
// (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/ftlPilotRun.db.test.ts).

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
            .map((id) => ({ id, ...companies.get(id)!, rating: null, ratingReason: "", inUse: true, approvalStatus: "" })),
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
        _internalTruckingCargoClaims: ok({ claims: [] }),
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
      holidays: { _internalHolidaysCzNational: ok({ dates: [] }), _internalHolidaysNational: ok({ dates: [] }) },
      fx: { fxResolve: ok({ rate: 25, date: "2026-11-27" }) },
      warehouse: {
        _internalWarehouseExceptionsForShipments: ok({ exceptions: [] }),
      },
    },
  };
});
vi.mock("~encore/clients", () => others.clients);
// The races below run several rounds each.
vi.setConfig({ testTimeout: 30_000 });

// The day the run is played on, pinned (Test Council review 26, B9): the booking's day, the link's 30 days and the
// TCZ / LCZ year were each read from the clock at another moment, so a run across midnight - or New Year's Eve -
// failed for no fault of the code. The clock runs on from here; the database's own clock is not moved. The one
// place below that compares the two is the haulier's delivery time, never before the booking (Council Outlay 16, D32):
// ordered() books on the run's clock. What the outbox has due is the database's own question.
const RUN_AT = new Date("2026-12-02T09:00:00.000Z");
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(RUN_AT);
});
afterAll(() => vi.useRealTimers());

import { db, SAME_MOMENT } from "../../db/db";
import {
  truckingConsignmentTable,
  truckingDocumentTable,
  truckingHaulierLinkTable,
  truckingRefCounterTable,
  truckingTripTable,
} from "../../schemas/truckingConsignment.schema";
import { truckingEventTable } from "../../schemas/truckingEvent.schema";
import { truckingOutboxTable } from "../../schemas/truckingOutbox.schema";
import { truckingHaulierInvoiceLineTable, truckingHaulierInvoiceTable } from "../../schemas/haulierInvoice.schema";
import { consignmentService, type ConsignmentCreateInput, type ConsignmentUpdateInput } from "../../services/consignment.service";
import { consignmentRepository } from "../../repositories/consignment.repository";
import { tripService } from "../../services/trip.service";
import { transportOrderService } from "../../services/transportOrder.service";
import { publicOrderService } from "../../services/publicOrder.service";
import { haulierInvoiceService } from "../../services/haulierInvoice.service";
import { haulierService } from "../../services/haulier.service";
import { settingsService } from "../../services/settings.service";
import { exceptionService } from "../../services/exception.service";
import { haulierInvoiceRepository } from "../../repositories/haulierInvoice.repository";
import { formatTruckingRef, ORDER_CHANGED_SEND_FIRST, truckingRefYear } from "../../lib/consignmentRules";
import { printedUnloadBy } from "../../lib/truckingDocs";
import { hashToken } from "../../lib/haulierToken";
import { addDays, businessDay } from "../../../../lib/businessDate";
import type { Actor } from "../../../../lib/rbac";
import { load, stop } from "../truckingFakes";

// ---- the day's people and papers --------------------------------------------------------------------

const c = truckingConsignmentTable;
const t = truckingTripTable;
const e = truckingEventTable;
const o = truckingOutboxTable;

/** A Slovak haulier's IBAN (a valid checksum): its account is not in the Czech VAT register's rules. */
const IBAN = "SK3112000000198742637541";
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n").toString("base64");
const CONDITIONS = "Carrier conditions of Forwarder Test s.r.o.: CMR applies, no subcontracting without our consent.";

const today = () => businessDay(new Date());
const ref = (sequence: "TCZ" | "LCZ", n: number) => formatTruckingRef(sequence, truckingRefYear(new Date()), n);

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

/**
 * A haulier approved the way a manager approves one: its terms from the Customer Database (VAT checked
 * today, its account published - added two days ago, so its first invoice waits for a manager), its
 * insurance and licence typed by a dispatcher, both certificates attached, and a manager's approval.
 */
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
  // Never approved, it is kept off trips.
  expect(typed.status).toBe("blocked");
  const approved = await haulierService.approve(w.companyId, w.manager.userID, w.manager.role, id, typed.profile.version);
  expect(approved).toMatchObject({ status: "ok", issues: [] });
  return id;
}

/** Praha → Brno, a full truck, at the price agreed with the customer. */
const booking = (w: World, over: Partial<ConsignmentCreateInput> = {}): ConsignmentCreateInput => ({
  shipmentId: null,
  customerId: w.customerId,
  quoteNumber: null,
  serviceLevel: "D1",
  pickupDate: today(),
  pickupTime: null,
  pickup: stop(),
  delivery: stop({ name: "Beta Stavby a.s.", street: "Vídeňská 5", postcode: "602 00", city: "Brno", reference: "" }),
  load: { ...load({ pieces: 12, palletPlaces: 12, weightKg: 9000 }), goodsValue: 400_000, goodsValueCurrency: "CZK" },
  price: { source: "MANUAL", total: 12_000, currency: "CZK", reason: "Agreed with the customer by phone" },
  ...over,
});

const agreedBuy = { source: "MANUAL" as const, total: 9_000, currency: "CZK" as const, reason: "Agreed with Bravo Trans by phone" };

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

/** A delivery window on `day` (Prague 09:00 - 13:00 in winter): what an edit of the unloading window sends. */
const windowOn = (day: string) => stop({ name: "Beta Stavby a.s.", street: "Vídeňská 5", postcode: "602 00", city: "Brno", reference: "", windowFrom: `${day}T08:00:00.000Z`, windowTo: `${day}T12:00:00.000Z` });
/** A change of the trip's truck that names no driver or plates (TripUpdateInput without the vehicle and version). */
const noDriver = { tractorPlate: "", trailerPlate: "", driverName: "", driverPhone: "" };

/** The haulier's link token, as the order prints it (only its hash is kept). */
const tokenOf = (link: string | null) => link!.split("/").pop()!;

const consignmentRow = async (id: string) => (await db.select().from(c).where(eq(c.id, id)))[0]!;
const tripRow = async (id: string) => (await db.select().from(t).where(eq(t.id, id)))[0]!;
// Oldest first. Rows written in one transaction share their time (now() is the transaction's start), so
// among them the order is the random id's: such rows are compared as a set (`sameTx`).
const eventsOf = (consignmentId: string) => db.select().from(e).where(eq(e.consignmentId, consignmentId)).orderBy(asc(e.at), asc(e.id));
const outboxOf = (consignmentId: string) => db.select().from(o).where(eq(o.consignmentId, consignmentId)).orderBy(asc(o.createdAt), asc(o.id));
const sameTx = <T extends string[]>(rows: T[]) => [...rows].sort((a, b) => a.join().localeCompare(b.join()));
/** Runs `work` after `ms` milliseconds: the second of two calls "at the same moment", a little behind. */
const after = <T>(ms: number, work: () => Promise<T>) => new Promise((r) => setTimeout(r, ms)).then(work);
/** How far the dispatcher's call starts behind the haulier's, run by run: every interleaving gets its turn. */
const STAGGER_MS = [0, 0, 2, 5, 10, 20, 40];
const stampsOf = async (consignmentId: string, kind: string) =>
  (await eventsOf(consignmentId)).filter((x) => x.kind === "stamp_set" && (x.payload.facts as { kind?: string } | undefined)?.kind === kind);

/** Booked, planned and ordered: the consignment, its trip and the haulier's link token. */
async function ordered(w: World, haulierId: string) {
  const booked = await consignmentService.create(w.dispatcher, booking(w));
  await db.update(truckingConsignmentTable).set({ createdAt: new Date() }).where(eq(truckingConsignmentTable.id, booked.id));
  const { trip } = await tripService.createFtl(w.dispatcher, { consignmentId: booked.id, haulierCustomerId: haulierId, vehicleTypeCode: null, price: agreedBuy });
  const sent = await transportOrderService.send(w.dispatcher, trip.id, { pickupPin: null, language: "both", to: [], note: "" });
  return { consignmentId: booked.id, tripId: trip.id, token: tokenOf(sent.haulierLink) };
}

// ---- the day ----------------------------------------------------------------------------------------

describe("the scripted FTL day, end to end", () => {
  const w = world();
  let haulierId = "";
  let consignmentId = "";
  let shipmentId = "";
  let tripId = "";
  let token = "";

  it("1. a dispatcher books a full truck at an agreed price: a new Road job and the first TCZ reference", async () => {
    // Our carrier conditions are set, so the haulier accepts them at Confirm (step 4).
    const defaults = await settingsService.get(w.companyId);
    const saved = await settingsService.update(w.companyId, w.manager.userID, w.manager.role, { ...defaults, carrierConditionsText: CONDITIONS }, 0);
    expect(saved.carrierConditions).toMatchObject({ version: 1, text: CONDITIONS });

    const d = await consignmentService.create(w.dispatcher, booking(w));
    expect(d.ref).toBe(ref("TCZ", 1));
    consignmentId = d.id;

    const row = await consignmentRow(d.id);
    shipmentId = row.shipmentId;
    const job = others.jobs.get(shipmentId)!;
    expect(others.clients.shipments._internalShipmentCreateRoad).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: w.customerId, customerName: "Alfa Machinery s.r.o.", pickupPostcode: "11000", deliveryPostcode: "60200", loadType: "Full Load" }),
    );
    expect(row).toMatchObject({
      companyId: w.companyId,
      ref: ref("TCZ", 1),
      jobNumber: job.jobNumber,
      customerName: "Alfa Machinery s.r.o.",
      scope: "FTL",
      status: "BOOKED",
      serviceLevel: "D1",
      sellCzk: 12_000,
      department: "Road Department",
      internal: false,
      tripId: null,
      createdByUserId: w.dispatcher.userID,
      version: 1,
    });
    expect(row.sell).toMatchObject({ source: "MANUAL", total: 12_000, currency: "CZK", overrideReason: "Agreed with the customer by phone" });
    // The first promise is kept from the booking (D11).
    expect(row.promisedDate).not.toBeNull();
    expect(row.firstPromisedDate).toBe(row.promisedDate);

    const [counter] = await db.select().from(truckingRefCounterTable).where(and(eq(truckingRefCounterTable.companyId, w.companyId), eq(truckingRefCounterTable.sequence, "TCZ")));
    expect(counter).toMatchObject({ year: truckingRefYear(new Date()), last: 1 });
    expect((await eventsOf(d.id)).map((x) => x.kind)).toEqual(["consignment_created"]);
    // The customer's selling lines went to the job's Costs at once (the outbox row was delivered).
    const owed = await outboxOf(d.id);
    expect(owed.map((x) => [x.kind, x.status])).toEqual([["costs", "sent"]]);
    expect(owed[0]).toMatchObject({ shipmentId, actingUserId: w.dispatcher.userID, actingRole: "user" });
    expect(others.clients.invoicing._internalInvoicingTruckingLines).toHaveBeenCalledWith(
      expect.objectContaining({ shipmentId, sourceRef: `trucking:consignment:${d.id}` }),
      expect.objectContaining({ authData: expect.objectContaining({ userID: w.dispatcher.userID }) }),
    );
  });

  it("2. it is planned on an approved haulier at an agreed buy price: the first LCZ reference", async () => {
    haulierId = await approvedHaulier(w);
    const { trip, consignment } = await tripService.createFtl(w.dispatcher, { consignmentId, haulierCustomerId: haulierId, vehicleTypeCode: null, price: agreedBuy });
    expect(trip.ref).toBe(ref("LCZ", 1));
    expect(consignment.status).toBe("PLANNED");
    tripId = trip.id;

    expect(await tripRow(tripId)).toMatchObject({
      ref: ref("LCZ", 1),
      kind: "FTL",
      status: "DRAFT",
      haulierCustomerId: haulierId,
      haulierName: "Bravo Trans s.r.o.",
      buyCzk: 9_000,
      orderSentAt: null,
      createdByUserId: w.dispatcher.userID,
    });
    expect((await tripRow(tripId)).buy).toMatchObject({ source: "MANUAL", total: 9_000, currency: "CZK" });
    expect(await consignmentRow(consignmentId)).toMatchObject({ tripId, status: "PLANNED", belowFloor: false, version: 2 });
    expect((await eventsOf(consignmentId)).map((x) => x.kind)).toEqual(["consignment_created", "trip_created"]);
    // The job learns the planned dates and the haulier's buying line.
    const owed = (await outboxOf(consignmentId)).map((x) => [x.kind, x.status]);
    expect(owed).toHaveLength(3);
    expect(sameTx(owed.slice(1))).toEqual([
      ["costs", "sent"],
      ["planned", "sent"],
    ]);
  });

  it("3. the transport order is sent - recorded only, as no e-mail is set up - with a new haulier link", async () => {
    const sent = await transportOrderService.send(w.dispatcher, tripId, { pickupPin: "4711", language: "both", to: [], note: "" });
    expect(sent.recordedOnly).toBe(true);
    expect(sent.file).toMatchObject({ fileName: `${ref("LCZ", 1)}.pdf`, contentType: "application/pdf" });
    expect(sent.haulierLink).toMatch(/\/haulier\/order\/[A-Za-z0-9_-]{43}$/);
    token = tokenOf(sent.haulierLink);

    const trip = await tripRow(tripId);
    expect(trip).toMatchObject({ status: "ORDERED", orderRecordedOnly: true, orderSentBy: "Jana Dispečerová", orderSentByUserId: w.dispatcher.userID, pinPrinted: true, ourCompanyName: "Forwarder Test s.r.o." });
    expect(trip.orderSentAt).not.toBeNull();
    // A copy of the order as sent is kept (T8); the PIN goes nowhere but the PDF.
    expect(trip.orderCopies).toHaveLength(1);
    // Ids and file hashes are random hex and may hold these four digits by chance: they are taken out first, and the
    // PIN is looked for as a number of its own, not as part of a longer one (a time, an amount).
    const stored = JSON.stringify(trip)
      .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi, "<id>")
      .replace(/\b[0-9a-f]{32,}\b/gi, "<hash>");
    expect(stored).not.toMatch(/(?<!\d)4711(?!\d)/);
    // Only the token's hash is stored, valid 30 days after the planned pick-up.
    const links = await db.select().from(truckingHaulierLinkTable).where(eq(truckingHaulierLinkTable.tripId, tripId));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ tokenHash: hashToken(token), revokedAt: null });
    expect(links[0]!.expiresAt.toISOString().slice(0, 10)).toBe(addDays(today(), 30));
    expect(JSON.stringify(links[0])).not.toContain(token);
    expect(await consignmentRow(consignmentId)).toMatchObject({ status: "ORDERED" });
    const sentEvent = (await eventsOf(consignmentId)).find((x) => x.kind === "transport_order_sent")!;
    expect(sentEvent.payload.facts).toMatchObject({ recordedOnly: true, pinPrinted: true });
    expect(JSON.stringify(sentEvent)).not.toContain(token);
  });

  it("4. the haulier opens the link and confirms with the truck, the driver and our carrier conditions", async () => {
    const page = await publicOrderService.get(token);
    expect(page).toMatchObject({ orderNumber: ref("LCZ", 1), status: "AWAITING_CONFIRMATION", agreedPrice: { total: 9_000, currency: "CZK" }, conditions: { version: 1, text: CONDITIONS } });
    // The haulier never sees what the customer pays.
    expect(JSON.stringify(page)).not.toContain("12000");
    // Our conditions must be accepted to confirm (D27).
    await expect(publicOrderService.respond(token, { ...confirmOnLink, acceptConditions: false })).rejects.toMatchObject({ code: "invalid_argument" });

    const confirmed = await publicOrderService.respond(token, confirmOnLink);
    expect(confirmed.status).toBe("CONFIRMED");
    const trip = await tripRow(tripId);
    expect(trip).toMatchObject({ status: "CONFIRMED", confirmedVia: "LINK", confirmedBy: "Peter Novák (haulier)", tractorPlate: "BA123XY", driverName: "Peter Novák", driverPhone: "+421 905 123 456" });
    expect(trip.conditionsAccepted).toMatchObject({ version: 1, by: "Peter Novák (haulier)" });
    expect(await consignmentRow(consignmentId)).toMatchObject({ status: "CONFIRMED", confirmedBy: "Peter Novák (haulier)" });
    // A second answer is refused.
    await expect(publicOrderService.respond(token, confirmOnLink)).rejects.toMatchObject({ code: "failed_precondition" });
    const answer = (await eventsOf(consignmentId)).filter((x) => x.kind === "transport_order_confirmed");
    expect(answer).toHaveLength(1);
    expect(answer[0]).toMatchObject({ byUserId: null, byName: "Peter Novák (haulier)" });
    // The driver's name and phone stay out of the history (C9).
    expect(JSON.stringify(answer[0])).not.toContain("905 123 456");
    // The job's timeline and plate are owed as the service identity, and sent straight after the answer, as a
    // stamp in the app is (Test Council review 26, B5: they used to wait for the outbox timer).
    const owed = (await outboxOf(consignmentId)).slice(3);
    expect(sameTx(owed.map((x) => [x.kind, x.status, x.actingUserId]))).toEqual([
      ["plate", "sent", others.SERVICE_USER],
      ["stamp", "sent", others.SERVICE_USER],
    ]);
    expect(owed.find((x) => x.kind === "plate")!.payload).toEqual({ plateNumber: "BA123XY" });
    expect(owed.find((x) => x.kind === "stamp")!.payload).toMatchObject({ stamp: "confirmed" });
  });

  it("5. picked up and delivered, the haulier's POD on the link, our check: ready to bill, the job goes to Billing", async () => {
    await consignmentService.stamp(w.dispatcher, consignmentId, "pickedUp", null);
    await consignmentService.stamp(w.dispatcher, consignmentId, "delivered", null);
    expect(await tripRow(tripId)).toMatchObject({ status: "DONE" });

    const page = await publicOrderService.pod(token, { fileName: "cmr-signed.pdf", fileBase64: PDF, deliveredAt: null, receiverName: "Karel Příjemce", condition: "CLEAN", remarks: "" });
    expect(page).toMatchObject({ status: "DELIVERED", podUploaded: true });
    // A second POD through the link is refused (a manager replaces one in the app).
    await expect(publicOrderService.pod(token, { fileName: "again.pdf", fileBase64: PDF, deliveredAt: null, receiverName: "", condition: "CLEAN", remarks: "" })).rejects.toMatchObject({
      code: "failed_precondition",
    });
    const docs = await db.select().from(truckingDocumentTable).where(eq(truckingDocumentTable.consignmentId, consignmentId));
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ kind: "POD", source: "HAULIER", uploadedByUserId: null, haulierCondition: "CLEAN", contentType: "application/pdf" });
    expect(docs[0]!.uploadedBy).toContain("received by Karel Příjemce");
    // The haulier's POD waits for our check before Billing (R9 · C2).
    expect(await consignmentRow(consignmentId)).toMatchObject({ status: "POD_RECEIVED", podSource: "HAULIER", podCheckedAt: null, readyToBillAt: null });

    const checked = await consignmentService.checkPod(w.dispatcher, consignmentId, { condition: "CLEAN" });
    expect(checked.status).toBe("READY_TO_BILL");
    const row = await consignmentRow(consignmentId);
    expect(row).toMatchObject({ status: "READY_TO_BILL", podCondition: "CLEAN", podCheckedBy: "Jana Dispečerová", podCheckedByUserId: w.dispatcher.userID, pickedUpBy: "Jana Dispečerová", deliveredBy: "Jana Dispečerová" });
    expect(row.readyToBillAt).not.toBeNull();
    // Checked once.
    await expect(consignmentService.checkPod(w.dispatcher, consignmentId, { condition: "CLEAN" })).rejects.toMatchObject({ code: "failed_precondition" });

    const events = await eventsOf(consignmentId);
    expect(events.filter((x) => x.kind === "stamp_set").map((x) => [(x.payload.facts as { kind: string }).kind, (x.payload.facts as { source: string }).source])).toEqual([
      ["pickedUp", "USER"],
      ["delivered", "USER"],
      ["podReceived", "HAULIER"],
    ]);
    // The upload (with its stamp), then our check (with Billing, in one transaction).
    const kinds = events.map((x) => x.kind);
    expect(kinds.filter((k) => k === "document_uploaded")).toHaveLength(1);
    expect(kinds.indexOf("document_uploaded")).toBeLessThan(kinds.indexOf("pod_checked"));
    expect(sameTx(events.filter((x) => x.kind === "pod_checked" || x.kind === "ready_to_bill").map((x) => [x.kind]))).toEqual([["pod_checked"], ["ready_to_bill"]]);
    // Every update the job is owed went out, the Billing step once.
    const owed = await outboxOf(consignmentId);
    expect(owed.slice(5).map((x) => x.kind)).toEqual(["stamp", "delivered", "pod", "billing"]);
    expect(owed.every((x) => x.status === "sent")).toBe(true);
    expect(owed.filter((x) => x.kind === "billing")).toHaveLength(1);
    expect(others.clients.shipments._internalShipmentMarkBilling).toHaveBeenCalledWith({ shipmentId }, expect.anything());
    // The POD file reached the job's Documents from the bucket.
    expect(others.clients.shipments._internalModuleDocument).toHaveBeenCalledWith(
      expect.objectContaining({ shipmentId, fileName: "cmr-signed.pdf", documentType: "CMR / POD", contentBase64: PDF }),
      expect.anything(),
    );
  });

  it("6. the haulier's invoice: entered with its copy at the trip's price, approved by a manager, paid", async () => {
    const entered = await haulierInvoiceService.create(w.dispatcher, {
      haulierCustomerId: haulierId,
      invoiceNumber: "FV 2026/0042",
      issueDate: today(),
      dueDate: null,
      receivedOn: today(),
      duzp: today(),
      // A Slovak VAT payer invoices under reverse charge: no VAT.
      currency: "CZK",
      totalNet: 9_000,
      vatAmount: 0,
      totalGross: 9_000,
      bankAccount: IBAN,
      fileName: "FV-2026-0042.pdf",
      fileBase64: PDF,
      lines: [{ targetKind: "TRIP", targetId: tripId, invoiced: 9_000, note: "" }],
    });
    // An exact match under 50,000 CZK with its papers would approve itself; the haulier's account was
    // added two days ago, so a manager approves the first payment (owner decision 6).
    expect(entered).toMatchObject({ status: "NEEDS_APPROVAL", difference: 0, blockReasons: [] });
    expect(entered.holdReasons).toEqual([expect.stringContaining("bank accounts were changed by Eva Účetní")]);
    const [stored] = await db.select().from(truckingHaulierInvoiceTable).where(eq(truckingHaulierInvoiceTable.id, entered.id));
    expect(stored).toMatchObject({
      companyId: w.companyId,
      kind: "INVOICE",
      status: "NEEDS_APPROVAL",
      invoiceNumberKey: "FV2026/0042",
      totalNet: 9_000,
      haulierVatId: "SK2020123456",
      haulierCountry: "SK",
      bankAccountPublished: true,
      fileName: "FV-2026-0042.pdf",
      dueDate: addDays(today(), 30),
      createdByUserId: w.dispatcher.userID,
      approvedAt: null,
    });
    expect(stored!.fileStorageKey).toMatch(new RegExp(`^${w.companyId}/haulier-invoices/`));
    const lines = await db.select().from(truckingHaulierInvoiceLineTable).where(eq(truckingHaulierInvoiceLineTable.invoiceId, entered.id));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ targetKind: "TRIP", targetId: tripId, targetRef: ref("LCZ", 1), expected: 9_000, invoiced: 9_000, claimed: 0 });
    // The trip is on one live invoice: entered again, it is refused.
    await expect(
      haulierInvoiceService.create(w.dispatcher, {
        haulierCustomerId: haulierId,
        invoiceNumber: "FV 2026/0043",
        issueDate: today(),
        dueDate: null,
        duzp: today(),
        currency: "CZK",
        totalNet: 9_000,
        vatAmount: 0,
        totalGross: 9_000,
        bankAccount: IBAN,
        fileName: "copy.pdf",
        fileBase64: PDF,
        lines: [{ targetKind: "TRIP", targetId: tripId, invoiced: 9_000, note: "" }],
      }),
    ).rejects.toMatchObject({ code: "already_exists" });

    // Only a manager approves the payment.
    await expect(haulierInvoiceService.approve(w.dispatcher, entered.id, "Looks right")).rejects.toMatchObject({ code: "permission_denied" });
    const approved = await haulierInvoiceService.approve(w.manager, entered.id, "Account confirmed by phone with the haulier");
    expect(approved).toMatchObject({ status: "APPROVED", approval: { byName: "Martin Vedoucí", reason: "Account confirmed by phone with the haulier" } });
    expect(others.clients.customers._internalVatRegisterCheck).toHaveBeenCalledWith({ customerIds: [haulierId] }, undefined);
    // The real cost reached the job.
    const real = (await outboxOf(consignmentId)).filter((x) => x.kind === "real_costs");
    expect(real.map((x) => [x.status, x.actingUserId])).toEqual([["sent", w.manager.userID]]);
    expect(others.clients.invoicing._internalInvoicingTruckingReal).toHaveBeenCalledWith(expect.objectContaining({ shipmentId }), expect.anything());

    const paid = await haulierInvoiceService.markPaid(w.manager, entered.id, today());
    expect(paid).toMatchObject({ status: "APPROVED", payment: { paidOn: today(), byName: "Martin Vedoucí" } });
    await expect(haulierInvoiceService.markPaid(w.manager, entered.id, today())).rejects.toMatchObject({ code: "failed_precondition" });
    const [after] = await db.select().from(truckingHaulierInvoiceTable).where(eq(truckingHaulierInvoiceTable.id, entered.id));
    expect(after).toMatchObject({ status: "APPROVED", approvedByUserId: w.manager.userID, approvalReason: "Account confirmed by phone with the haulier", paidOn: today(), paidByUserId: w.manager.userID, paidBy: "Martin Vedoucí" });
    const invoiceEvents = await db.select().from(e).where(and(eq(e.companyId, w.companyId), eq(e.customerId, haulierId))).orderBy(asc(e.at), asc(e.id));
    expect(invoiceEvents.map((x) => x.kind).filter((k) => k.startsWith("haulier_invoice_"))).toEqual(["haulier_invoice_entered", "haulier_invoice_approved", "haulier_invoice_paid"]);

    // The day as the database holds it at the end.
    expect(await consignmentRow(consignmentId)).toMatchObject({ status: "READY_TO_BILL", tripId });
    expect(await tripRow(tripId)).toMatchObject({ status: "DONE", cancelledAt: null });
    expect((await outboxOf(consignmentId)).every((x) => x.status === "sent")).toBe(true);
  });
});

// ---- what was never tried for real ------------------------------------------------------------------

describe("the TCZ / LCZ numbering under load", () => {
  it("gives two bookings at the same moment two consecutive TCZ references, and their two trips two consecutive LCZ ones", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    const booked = await Promise.all([consignmentService.create(w.dispatcher, booking(w)), consignmentService.create(w.dispatcher, booking(w))]);
    expect(booked.map((x) => x.ref).sort()).toEqual([ref("TCZ", 1), ref("TCZ", 2)]);
    // Each on its own job.
    const rows = await db.select().from(c).where(eq(c.companyId, w.companyId));
    expect(new Set(rows.map((r) => r.shipmentId)).size).toBe(2);

    const planned = await Promise.all(booked.map((b) => tripService.createFtl(w.dispatcher, { consignmentId: b.id, haulierCustomerId: haulierId, vehicleTypeCode: null, price: agreedBuy })));
    expect(planned.map((p) => p.trip.ref).sort()).toEqual([ref("LCZ", 1), ref("LCZ", 2)]);
    const trips = await db.select().from(t).where(eq(t.companyId, w.companyId));
    expect(trips).toHaveLength(2);
    const counters = await db.select().from(truckingRefCounterTable).where(eq(truckingRefCounterTable.companyId, w.companyId));
    expect(counters.map((x) => [x.sequence, x.last]).sort()).toEqual([
      ["LCZ", 2],
      ["TCZ", 2],
    ]);
  });
});

describe("a stamp on the haulier's link and one in the app at the same moment", () => {
  it("Delivered: the haulier's POD (which stamps the delivery) and the dispatcher's Delivered - the delivery is stamped once", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    for (const ms of STAGGER_MS) {
      const { consignmentId, token } = await ordered(w, haulierId);
      await publicOrderService.respond(token, confirmOnLink);
      await consignmentService.stamp(w.dispatcher, consignmentId, "pickedUp", null);

      const [link, app] = await Promise.allSettled([
        publicOrderService.pod(token, { fileName: "pod.pdf", fileBase64: PDF, deliveredAt: new Date().toISOString(), receiverName: "", condition: "CLEAN", remarks: "" }),
        after(ms, () => consignmentService.stamp(w.dispatcher, consignmentId, "delivered", null)),
      ]);
      // The POD itself always goes in; the dispatcher's stamp is refused when the link's came first.
      expect(link.status).toBe("fulfilled");
      if (app.status === "rejected") expect(app.reason).toMatchObject({ code: "already_exists", message: "Already stamped" });

      const delivered = await stampsOf(consignmentId, "delivered");
      expect(delivered).toHaveLength(1);
      expect((delivered[0]!.payload.facts as { source: string }).source).toBe(app.status === "fulfilled" ? "USER" : "HAULIER");
      expect(await stampsOf(consignmentId, "podReceived")).toHaveLength(1);
      const owed = await outboxOf(consignmentId);
      expect(owed.filter((x) => x.kind === "delivered")).toHaveLength(1);
      expect(owed.filter((x) => x.kind === "pod")).toHaveLength(1);
      expect(await consignmentRow(consignmentId)).toMatchObject({ status: "POD_RECEIVED", podSource: "HAULIER" });
    }
  });

  /**
   * One round of the haulier's Confirm on the link against a "confirmed" stamp sent through the API (the screen's
   * Confirmed button sends "Record confirmation…" instead: raced further down); answers how
   * the loser was refused. Exactly one confirmation stands, whoever wins, and the job is told of it once.
   */
  async function confirmRace(w: World, haulierId: string, ms: number): Promise<{ code?: string; cause?: { code?: string } }> {
    const { consignmentId, tripId, token } = await ordered(w, haulierId);
    const [link, app] = await Promise.allSettled([
      publicOrderService.respond(token, confirmOnLink),
      after(ms, () => consignmentService.stamp(w.dispatcher, consignmentId, "confirmed", null)),
    ]);
    expect([link.status, app.status].sort()).toEqual(["fulfilled", "rejected"]);
    const trip = await tripRow(tripId);
    expect(trip.confirmedVia).toBe(link.status === "fulfilled" ? "LINK" : "USER");
    expect(await consignmentRow(consignmentId)).toMatchObject({ status: "CONFIRMED" });
    const events = await eventsOf(consignmentId);
    expect(events.filter((x) => x.kind === "transport_order_confirmed" || (x.kind === "stamp_set" && (x.payload.facts as { kind?: string }).kind === "confirmed"))).toHaveLength(1);
    expect((await outboxOf(consignmentId)).filter((x) => x.kind === "stamp")).toHaveLength(1);
    return (link.status === "rejected" ? link.reason : (app as PromiseRejectedResult).reason) as { code?: string; cause?: { code?: string } };
  }

  // The link's answer and the app's stamp both take the job's consignments first, then the trip (publicOrder.service
  // recordAnswer, consignment.service stampInTx). Before they did so in one order, the two could deadlock: Postgres
  // rolled one back (40P01) and its caller got a database error instead of "already answered" / "Already stamped"
  // (found by this run, 27 Nov 2026). Nothing was ever written twice.
  const DEADLOCK = "40P01";

  it("Confirmed: the haulier's Confirm on the link and the dispatcher's Confirmed stamp - exactly one stands, the other is refused plainly, never by a database deadlock", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    for (const ms of [...STAGGER_MS, ...STAGGER_MS]) {
      const refused = await confirmRace(w, haulierId, ms);
      expect(refused.cause?.code).not.toBe(DEADLOCK);
      expect((refused as { message?: string }).message).not.toBe(SAME_MOMENT);
      expect(["failed_precondition", "already_exists"]).toContain(refused.code);
    }
  });

  // ---- the one lock order, through the screens' own paths (Test Council S13-01, S8-13) --------------------
  // Every Trucking transaction takes the job's consignments first, then the trip (services/lockOrder.ts). The
  // pairs below went trip-first on one side and job-first on the other: at the same moment Postgres killed one
  // of them (40P01) and that person saw a database error. Now they take turns and the second is refused plainly.
  type Refused = { code?: string; message?: string; cause?: { code?: string } };
  const refusalOf = (r: PromiseSettledResult<unknown>): Refused | null => (r.status === "rejected" ? (r.reason as Refused) : null);
  const never40P01 = (...results: PromiseSettledResult<unknown>[]) => {
    for (const r of results) {
      const refused = refusalOf(r);
      if (!refused) continue;
      expect(refused.cause?.code).not.toBe(DEADLOCK);
      // inTx answers a deadlock with SAME_MOMENT (the safety net): a pass must not lean on it.
      expect(refused.message).not.toBe(SAME_MOMENT);
      expect(String(refused.message ?? "")).not.toMatch(/deadlock/i);
      // "already answered" / "already confirmed" / "changed by someone else"; not_found = the link of a trip already swapped away.
      expect(["failed_precondition", "already_exists", "aborted", "not_found"]).toContain(refused.code);
    }
  };

  it("the haulier's Confirm on the link and the dispatcher's Record confirmation… (the Confirmed button): one confirmation stands, the other is refused plainly", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    for (const ms of [...STAGGER_MS, ...STAGGER_MS]) {
      const { consignmentId, tripId, token } = await ordered(w, haulierId);
      const [link, app] = await Promise.allSettled([
        publicOrderService.respond(token, confirmOnLink),
        after(ms, () => transportOrderService.confirm(w.dispatcher, tripId, "Confirmed by phone")),
      ]);
      never40P01(link, app);
      expect([link.status, app.status].sort()).toEqual(["fulfilled", "rejected"]);
      expect((await tripRow(tripId)).confirmedVia).toBe(link.status === "fulfilled" ? "LINK" : "USER");
      expect(await consignmentRow(consignmentId)).toMatchObject({ status: "CONFIRMED" });
      expect((await eventsOf(consignmentId)).filter((x) => x.kind === "transport_order_confirmed")).toHaveLength(1);
      expect((await outboxOf(consignmentId)).filter((x) => x.kind === "stamp")).toHaveLength(1);
    }
  });

  for (const action of ["CONFIRM", "REJECT"] as const) {
    it(`the haulier's ${action === "CONFIRM" ? "Confirm" : "Reject"} on the link and the dispatcher's Swap haulier: never a database deadlock, and the trip ends either answered or swapped`, async () => {
      const w = world();
      const haulierId = await approvedHaulier(w);
      const answer = action === "CONFIRM" ? confirmOnLink : { action: "REJECT", name: "Peter Novák", reason: "No truck free that day" };
      for (const ms of [...STAGGER_MS, ...STAGGER_MS]) {
        const { consignmentId, tripId, token } = await ordered(w, haulierId);
        const [link, swap] = await Promise.allSettled([
          publicOrderService.respond(token, answer),
          after(ms, () => tripService.cancel(w.dispatcher, tripId, "The haulier does not answer", "HAULIER", true)),
        ]);
        never40P01(link, swap);
        // At least one goes through; the swap after the answer is turned back to reload ("changed by someone else").
        expect([link.status, swap.status]).toContain("fulfilled");
        const trip = await tripRow(tripId);
        const row = await consignmentRow(consignmentId);
        if (swap.status === "fulfilled") {
          // Swapped: the trip is off, the consignment is back to be planned, and no confirmation was left on it.
          expect(trip.status).toBe("CANCELLED");
          expect(row).toMatchObject({ status: "BOOKED", tripId: null, confirmedAt: null });
        } else {
          expect(trip.cancelledAt).toBeNull();
          expect(action === "CONFIRM" ? trip.confirmedAt : trip.rejectedAt).not.toBeNull();
          expect(row.status).toBe(action === "CONFIRM" ? "CONFIRMED" : "ORDERED");
        }
      }
    });
  }

  it("the dispatcher's Record confirmation… and Picked up at the same moment: never a deadlock, and a pick-up that stands is never written over as Confirmed", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    for (const ms of [...STAGGER_MS, ...STAGGER_MS]) {
      const { consignmentId, tripId } = await ordered(w, haulierId);
      const [confirm, pickedUp] = await Promise.allSettled([
        transportOrderService.confirm(w.dispatcher, tripId, "Confirmed by phone"),
        after(ms, () => consignmentService.stamp(w.dispatcher, consignmentId, "pickedUp", null)),
      ]);
      never40P01(confirm, pickedUp);
      expect(confirm.status).toBe("fulfilled");
      const trip = await tripRow(tripId);
      const row = await consignmentRow(consignmentId);
      expect(trip.confirmedVia).toBe("USER");
      expect(row.confirmedAt).not.toBeNull();
      // The pick-up either stands (then both rows say so) or was turned back to reload.
      if (pickedUp.status === "fulfilled") {
        expect(row).toMatchObject({ status: "PICKED_UP" });
        expect(row.pickedUpAt).not.toBeNull();
        expect(trip.status).toBe("IN_TRANSIT");
      } else {
        expect(row).toMatchObject({ status: "CONFIRMED", pickedUpAt: null });
        expect(trip.status).toBe("CONFIRMED");
      }
    }
  });

  it("the dispatcher's Cancel consignment and Swap haulier at the same moment: never a deadlock", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    for (const ms of STAGGER_MS) {
      const { consignmentId, tripId } = await ordered(w, haulierId);
      const [cancel, swap] = await Promise.allSettled([
        consignmentService.cancel(w.dispatcher, consignmentId, "The customer cancelled"),
        after(ms, () => tripService.cancel(w.dispatcher, tripId, "No truck on Monday", "HAULIER", true)),
      ]);
      never40P01(cancel, swap);
      expect([cancel.status, swap.status]).toContain("fulfilled");
      expect((await tripRow(tripId)).status).toBe("CANCELLED");
    }
  });

  it("the dispatcher's Confirmed stamp and a change of the truck at the same moment: never a deadlock, and never a confirmation standing on an order to be sent again", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    for (const ms of [...STAGGER_MS, ...STAGGER_MS]) {
      const { consignmentId, tripId } = await ordered(w, haulierId);
      const { version } = await tripRow(tripId);
      const [stamp, truck] = await Promise.allSettled([
        consignmentService.stamp(w.dispatcher, consignmentId, "confirmed", null),
        after(ms, () => tripService.update(w.dispatcher, tripId, { ...noDriver, vehicleTypeCode: "tautliner_136", version })),
      ]);
      never40P01(stamp, truck);
      expect([stamp.status, truck.status]).toContain("fulfilled");
      const trip = await tripRow(tripId);
      if (trip.orderChangedAt) {
        expect(trip.confirmedAt).toBeNull();
        expect((await consignmentRow(consignmentId)).confirmedAt).toBeNull();
      }
    }
  });
});

// ---- decided from the rows the lock returns (Test Council review 26, B1 · B2) --------------------------------------
// services/lockOrder.ts: "work out the new status from the rows the lock returns, not from a copy read before the
// transaction". Each case lets the other change commit at the one moment that matters - after this transaction read
// its copy, before it takes its first lock - by running it to its end from inside that first lock call. On the
// database, as only the database shows what a waiting transaction sees once it has the lock.

/** Runs `other` to its commit the next time a job's consignments are locked (lockJob), then lets that lock go on. */
function landsBeforeJobLock(other: () => Promise<unknown>) {
  const real = consignmentRepository.forShipmentLocked.bind(consignmentRepository);
  return vi.spyOn(consignmentRepository, "forShipmentLocked").mockImplementationOnce(async (...args) => {
    await other();
    return real(...args);
  });
}

describe("decided from the rows the lock returns, not the copy read before (Test Council review 26)", () => {
  it("an edit that commits while the transport order is checked and printed turns the send back; sent again, the order prints the edit", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    const booked = await consignmentService.create(w.dispatcher, booking(w));
    const { trip } = await tripService.createFtl(w.dispatcher, { consignmentId: booked.id, haulierCustomerId: haulierId, vehicleTypeCode: null, price: agreedBuy });
    const before = await consignmentRow(booked.id);
    const day = before.promisedDate!;
    // What the Edit dialog sends with the unloading window given (Test Council S8-04: one agreed with the consignee).
    const { quoteNumber, serviceLevel, pickupDate, pickupTime, pickup, load: cargo, price } = booking(w);
    const edit: ConsignmentUpdateInput = { quoteNumber, serviceLevel, pickupDate, pickupTime, pickup, delivery: windowOn(day), load: cargo, price, version: before.version, reprice: false };
    const spy = landsBeforeJobLock(() => consignmentService.update(w.dispatcher, booked.id, edit));
    try {
      await expect(transportOrderService.send(w.dispatcher, trip.id, { pickupPin: null, language: "both", to: [], note: "" })).rejects.toMatchObject({
        code: "aborted",
        message: "The consignment was changed by someone else. Reload and try again.",
      });
    } finally {
      spy.mockRestore();
    }
    const edited = await consignmentRow(booked.id);
    expect(edited.delivery.windowTo).toBe(`${day}T12:00:00.000Z`);
    expect(await tripRow(trip.id)).toMatchObject({ orderSentAt: null, orderCopies: [] });
    expect((await eventsOf(booked.id)).filter((x) => x.kind === "transport_order_sent")).toEqual([]);
    expect(await db.select().from(truckingHaulierLinkTable).where(eq(truckingHaulierLinkTable.tripId, trip.id))).toEqual([]);

    // Reloaded and sent again: the order is the one the consignment now reads.
    await transportOrderService.send(w.dispatcher, trip.id, { pickupPin: null, language: "both", to: [], note: "" });
    expect((await tripRow(trip.id)).orderCopies.at(-1)).toMatchObject({ ...printedUnloadBy(edited.delivery, edited) });
  });

  it("a change of the truck that commits while the Confirmed stamp waits for the job: the stamp is refused, the order stays to be sent again", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    const { consignmentId, tripId } = await ordered(w, haulierId);
    const { version } = await tripRow(tripId);
    const spy = landsBeforeJobLock(() => tripService.update(w.dispatcher, tripId, { ...noDriver, vehicleTypeCode: "tautliner_136", version }));
    try {
      await expect(consignmentService.stamp(w.dispatcher, consignmentId, "confirmed", null)).rejects.toMatchObject({ code: "failed_precondition", message: ORDER_CHANGED_SEND_FIRST });
    } finally {
      spy.mockRestore();
    }
    const trip = await tripRow(tripId);
    expect(trip).toMatchObject({ vehicleTypeCode: "tautliner_136", confirmedAt: null, status: "ORDERED" });
    expect(trip.orderChangedAt).not.toBeNull();
    expect(await consignmentRow(consignmentId)).toMatchObject({ confirmedAt: null, status: "ORDERED" });
  });

  it("a POD stamped while the last exception's close waits for the job: the close finds it and the job goes to Billing", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    const { consignmentId } = await ordered(w, haulierId);
    await consignmentService.stamp(w.dispatcher, consignmentId, "pickedUp", null);
    await consignmentService.stamp(w.dispatcher, consignmentId, "delivered", null);
    const damage = await exceptionService.create(w.dispatcher, consignmentId, {
      kind: "DAMAGE",
      failedReason: null,
      cause: "HAULIER",
      description: "One pallet wrap torn",
      pieces: 1,
      waitingMinutes: null,
      amount: null,
      currency: null,
      legId: null,
    });
    await exceptionService.decide(w.manager, damage.id, { decision: "ABSORB", cause: null, amount: null, currency: null, reason: "Nothing broken inside" });
    const spy = landsBeforeJobLock(() =>
      consignmentService.stamp(w.manager, consignmentId, "podReceived", null, { condition: "CLEAN", reason: "Paper CMR kept in the office" }),
    );
    try {
      await exceptionService.close(w.dispatcher, damage.id, "");
    } finally {
      spy.mockRestore();
    }
    const row = await consignmentRow(consignmentId);
    expect(row.status).toBe("READY_TO_BILL");
    expect(row.readyToBillAt).not.toBeNull();
    expect((await outboxOf(consignmentId)).filter((x) => x.kind === "billing")).toHaveLength(1);
  });

  it("a haulier invoice entered for a cancelled trip after the charges' check, before their transaction: the haulier's charge stays what the invoice is matched against", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    const { tripId } = await ordered(w, haulierId);
    await tripService.cancel(w.dispatcher, tripId, "The customer called it off", "CUSTOMER");
    const charges = (amount: number) => ({ haulier: { amount, currency: "CZK" as const }, customer: { amount: 3_500, currency: "CZK" as const }, reason: "Cancelled the evening before loading" });
    await tripService.setCharges(w.manager, tripId, { ...charges(3_000), version: (await tripRow(tripId)).version });
    const invoice = () =>
      haulierInvoiceService.create(w.dispatcher, {
        haulierCustomerId: haulierId,
        invoiceNumber: "FV 2026/0077",
        issueDate: today(),
        dueDate: null,
        receivedOn: today(),
        duzp: today(),
        currency: "CZK",
        totalNet: 3_000,
        vatAmount: 0,
        totalGross: 3_000,
        bankAccount: IBAN,
        fileName: "FV-2026-0077.pdf",
        fileBase64: PDF,
        lines: [{ targetKind: "TRIP", targetId: tripId, invoiced: 3_000, note: "" }],
      });
    // The change's own check finds the trip on no invoice; the invoice commits right after it.
    const realUses = haulierInvoiceRepository.targetUses.bind(haulierInvoiceRepository);
    const spy = vi.spyOn(haulierInvoiceRepository, "targetUses").mockImplementationOnce(async (...args) => {
      const seen = await realUses(...args);
      await invoice();
      return seen;
    });
    try {
      await expect(tripService.setCharges(w.manager, tripId, { ...charges(2_000), version: (await tripRow(tripId)).version })).rejects.toMatchObject({
        code: "failed_precondition",
        message: "The trip is on haulier invoice FV 2026/0077: the haulier's charge can no longer change",
      });
    } finally {
      spy.mockRestore();
    }
    expect((await tripRow(tripId)).charges).toMatchObject({ haulier: { amount: 3_000 } });
    const [line] = await db.select().from(truckingHaulierInvoiceLineTable).where(eq(truckingHaulierInvoiceLineTable.targetId, tripId));
    expect(line).toMatchObject({ targetKind: "TRIP", expected: 3_000, invoiced: 3_000 });
  });
});

describe("the transport order recorded as sent again (group recheck TC-0771)", () => {
  it("without stopping the earlier link: both links stay live, no duplicate-key error", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    const { tripId, token } = await ordered(w, haulierId);
    const again = await transportOrderService.send(w.dispatcher, tripId, { pickupPin: null, language: "both", to: [], note: "" });
    const second = tokenOf(again.haulierLink);
    expect(second).not.toBe(token);
    const links = await db.select().from(truckingHaulierLinkTable).where(eq(truckingHaulierLinkTable.tripId, tripId));
    expect(links.map((l) => [l.tokenHash, l.revokedAt]).sort()).toEqual([[hashToken(token), null], [hashToken(second), null]].sort());
    expect((await tripRow(tripId)).orderCopies).toHaveLength(2);
  });

  it("stopping the earlier link: only the new one stays live", async () => {
    const w = world();
    const haulierId = await approvedHaulier(w);
    const { tripId, token } = await ordered(w, haulierId);
    const again = await transportOrderService.send(w.dispatcher, tripId, { pickupPin: null, language: "both", to: [], note: "", stopEarlierLinks: true });
    const links = await db.select().from(truckingHaulierLinkTable).where(eq(truckingHaulierLinkTable.tripId, tripId));
    const live = links.filter((l) => l.revokedAt === null).map((l) => l.tokenHash);
    expect(live).toEqual([hashToken(tokenOf(again.haulierLink))]);
    expect(links.find((l) => l.tokenHash === hashToken(token))!.revokedAt).not.toBeNull();
  });
});

describe("one consignment per quote", () => {
  it("of two bookings priced from the same won road quote at the same moment, one is refused", async () => {
    const w = world();
    const quoteNumber = `QCZROAD${Date.now()}`;
    others.quotes.set(quoteNumber, {
      quoteNumber,
      customerId: w.customerId,
      status: "won",
      effectiveStatus: "won",
      validUntil: addDays(today(), 30),
      roadMargin: null,
      data: {
        currency: "CZK",
        road: { fromPostcode: "110 00", toPostcode: "602 00", scope: "FTL", palletPlaces: 33, ldm: 13.6, weightKg: 24_000, cbm: 90, extras: {} },
        roadPricing: {
          ratedAt: new Date().toISOString(),
          serviceLevel: "D1",
          serviceLabel: "+1 day",
          promisedDate: null,
          promisedTime: null,
          promiseNote: "",
          sell: { tariffId: randomUUID(), tariffName: "Standard FTL", tariffVersionId: randomUUID(), versionNo: 1, currency: "CZK", total: 12_500, totalCzk: 12_500 },
          buy: null,
        },
        sellingLines: [{ tariffRef: "trucking:standard-ftl", chargeCode: "road_freight", description: "Road transport Praha → Brno", qty: 1, unit: "trip", unitPrice: 12_500, amount: 12_500, currency: "CZK" }],
      },
    });
    const fromQuote = booking(w, { quoteNumber, price: { source: "QUOTE" } });
    const retired = others.clients.shipments._internalShipmentRoadRetire.mock.calls.length;
    const made = others.jobs.size;

    const [a, b] = await Promise.allSettled([consignmentService.create(w.dispatcher, fromQuote), consignmentService.create(w.dispatcher, fromQuote)]);
    expect([a.status, b.status].sort()).toEqual(["fulfilled", "rejected"]);
    const won = (a.status === "fulfilled" ? a.value : (b as PromiseFulfilledResult<Awaited<ReturnType<typeof consignmentService.create>>>).value)!;
    const lost = (a.status === "rejected" ? a.reason : (b as PromiseRejectedResult).reason) as { code: string; message: string };
    expect(lost).toMatchObject({ code: "already_exists", message: expect.stringContaining("one consignment per quote") });
    expect(won).toMatchObject({ ref: ref("TCZ", 1), quoteNumber });
    expect(won.sell).toMatchObject({ source: "QUOTE", total: 12_500 });

    const rows = await db.select().from(c).where(eq(c.companyId, w.companyId));
    expect(rows).toHaveLength(1);
    // A job made for the refused booking was taken back: no empty job is left linked to the quote.
    const jobsMade = others.jobs.size - made;
    expect(others.clients.shipments._internalShipmentRoadRetire.mock.calls.length - retired).toBe(jobsMade - 1);
    // The refused booking's TCZ number was rolled back with it: the next booking takes number 2.
    const next = await consignmentService.create(w.dispatcher, booking(w));
    expect(next.ref).toBe(ref("TCZ", 2));
    // The quote stays taken while its consignment lives.
    await expect(consignmentService.create(w.dispatcher, fromQuote)).rejects.toMatchObject({ code: "already_exists" });
  });
});

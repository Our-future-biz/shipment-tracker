import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { db } from "../../db/db";
import { consignmentRepository } from "../../repositories/consignment.repository";
import { truckingConsignmentTable, truckingLegTable, truckingTripTable, type NewTruckingConsignmentRecord, type NewTruckingTripRecord } from "../../schemas/truckingConsignment.schema";
import { truckingExceptionTable } from "../../schemas/avizace.schema";
import { truckingOutboxTable, type NewTruckingOutboxRecord } from "../../schemas/truckingOutbox.schema";
import { STALE_PENDING_MINUTES } from "../../lib/managersLimits";

// The worklist's search and its "in work" read against the trucking database (Test Council S9-05, S9-06): the unit
// tests stand in for the repository, so only this proves the SQL - the accent folding, the job's digits, the LIKE
// escaping, the live trips' text, and which billed consignments stay in work. Runs only under `encore test`
// (TRUCKING_DB_TESTS=1 encore test services/trucking/tests/db/worklist.db.test.ts); a plain `vitest run` skips it.

let seq = 950_000;

const stopOf = (kind: "PICKUP" | "DELIVERY", city: string, postcode: string, reference = "") =>
  ({ id: kind, kind, siteId: null, name: "Sklad", street: "", postcode, city, country: "CZ", reference }) as unknown as NewTruckingConsignmentRecord["pickup"];

async function consignment(companyId: string, over: Partial<NewTruckingConsignmentRecord> = {}) {
  const [row] = await db
    .insert(truckingConsignmentTable)
    .values({
      companyId,
      ref: `TCZ2026${String(++seq).padStart(6, "0")}`,
      shipmentId: randomUUID(),
      customerId: randomUUID(),
      customerName: "Alfa s.r.o.",
      pickupDate: "2026-11-18",
      pickup: stopOf("PICKUP", "Praha", "11000"),
      delivery: stopOf("DELIVERY", "Brno", "60200"),
      load: { pieces: 1 } as NewTruckingConsignmentRecord["load"],
      ...over,
    })
    .returning();
  return row!;
}

async function trip(companyId: string, over: Partial<NewTruckingTripRecord> = {}) {
  const [row] = await db
    .insert(truckingTripTable)
    .values({ companyId, ref: `LCZ2026${String(++seq).padStart(6, "0")}`, haulierCustomerId: randomUUID(), haulierName: "Bravo Trans s.r.o.", plannedPickupDate: "2026-11-18", ...over })
    .returning();
  return row!;
}

const outbox = (companyId: string, consignmentId: string, over: Partial<NewTruckingOutboxRecord> = {}) =>
  db.insert(truckingOutboxTable).values({
    companyId,
    consignmentId,
    shipmentId: randomUUID(),
    kind: "billing",
    payload: {},
    actingUserId: randomUUID(),
    actingRole: "user",
    // Never due: no other test file's delivery run picks these rows up.
    nextAttemptAt: new Date(Date.now() + 365 * 86_400_000),
    ...over,
  });

const billed = { status: "READY_TO_BILL" as const, pickedUpAt: new Date(), deliveredAt: new Date(), podReceivedAt: new Date(), readyToBillAt: new Date() };
const notice = { key: "credit:1", code: "HAULIER_CREDIT" as const, text: "Credit from haulier: enter its credit note", at: new Date().toISOString() };
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

describe("the worklist's search in the database (Test Council S9-06)", () => {
  it("finds without accents and whatever the case, word by word", async () => {
    const company = randomUUID();
    const plzen = await consignment(company, { customerName: "Železárny Hrádek a.s.", delivery: stopOf("DELIVERY", "Plzeň", "30100") });
    const cb = await consignment(company, { customerName: "Řízek & Ďábel", delivery: stopOf("DELIVERY", "České Budějovice", "37001") });
    await consignment(company);
    const found = async (search: string) => (await consignmentRepository.page(company, { search }, 0, 50)).map((r) => r.id).sort();
    expect(await found("Plzen")).toEqual([plzen.id]);
    expect(await found("plzeň")).toEqual([plzen.id]);
    expect(await found("PLZEŇ")).toEqual([plzen.id]);
    expect(await found("zelezarny hradek")).toEqual([plzen.id]);
    expect(await found("Ceske Budejovice")).toEqual([cb.id]);
    expect(await found("RIZEK dabel")).toEqual([cb.id]);
    // Every word has to be found somewhere in the consignment's text.
    expect(await found("zelezarny budejovice")).toEqual([]);
    expect(await consignmentRepository.count(company, { search: "plzen" })).toBe(1);
    expect(await consignmentRepository.count(company, { search: "" })).toBe(3);
  });

  it("finds a job by its digits whatever its letters, a reference, a postcode, and takes % and _ literally", async () => {
    const company = randomUUID();
    const road = await consignment(company, { jobNumber: "CZROAD00000272", pickup: stopOf("PICKUP", "Praha", "11000", "PO 50%_A") });
    const other = await consignment(company, { jobNumber: "CZFCL00000273", pickup: stopOf("PICKUP", "Praha", "11000", "PO 50XYA") });
    const found = async (search: string) => (await consignmentRepository.page(company, { search }, 0, 50)).map((r) => r.id).sort();
    expect(await found("CZ00000272")).toEqual([road.id]);
    expect(await found("cz0000027")).toEqual([road.id, other.id].sort());
    expect(await found("50%_a")).toEqual([road.id]);
    expect(await found("60200")).toEqual([road.id, other.id].sort());
    expect(await found(road.ref.toLowerCase())).toEqual([road.id]);
  });

  it("finds by the ref and the haulier of a live trip: a full truck's by its trip, a groupage one's by its legs; never a cancelled trip's", async () => {
    const company = randomUUID();
    const live = await trip(company, { haulierName: "Šťastný Dopravce s.r.o." });
    const off = await trip(company, { haulierName: "Zrušený Kamion", status: "CANCELLED", cancelledAt: new Date() });
    const run = await trip(company, { kind: "PICKUP_RUN", haulierName: "Svozová Linka" });
    const ftl = await consignment(company, { tripId: live.id });
    const swapped = await consignment(company, { tripId: off.id });
    const ltl = await consignment(company, { scope: "LTL" });
    await db.insert(truckingLegTable).values({ companyId: company, consignmentId: ltl.id, tripId: run.id, kind: "PICKUP", status: "PLANNED" });
    const found = async (search: string) => (await consignmentRepository.page(company, { search }, 0, 50)).map((r) => r.id);
    expect(await found("stastny dopravce")).toEqual([ftl.id]);
    expect(await found(live.ref)).toEqual([ftl.id]);
    expect(await found("svozova")).toEqual([ltl.id]);
    expect(await found("zruseny")).toEqual([]);
    expect(swapped.id).not.toBe(ftl.id);
    // The same search narrows the "in work" read the tiles are counted over.
    expect((await consignmentRepository.inWork(company, { search: "stastny" }, STALE_PENDING_MINUTES)).map((r) => r.id)).toEqual([ftl.id]);
  });
});

describe("the consignments still in work (Test Council S9-05)", () => {
  it("everything not billed and not cancelled - and a billed or cancelled one while the desk still has something to do on it", async () => {
    const company = randomUUID();
    const open = await consignment(company);
    const done = await consignment(company, billed);
    const withNotice = await consignment(company, { ...billed, notices: [notice] });
    const failed = await consignment(company, billed);
    await outbox(company, failed.id, { status: "failed" });
    const waiting = await consignment(company, billed);
    await outbox(company, waiting.id, { createdAt: minutesAgo(STALE_PENDING_MINUTES + 5) });
    const fresh = await consignment(company, billed);
    await outbox(company, fresh.id, { createdAt: minutesAgo(1) });
    const sent = await consignment(company, billed);
    await outbox(company, sent.id, { status: "sent", createdAt: minutesAgo(60) });
    const withException = await consignment(company, billed);
    await db.insert(truckingExceptionTable).values({ companyId: company, consignmentId: withException.id, kind: "DAMAGE", pieces: 1 });
    const closedException = await consignment(company, billed);
    await db.insert(truckingExceptionTable).values({ companyId: company, consignmentId: closedException.id, kind: "DAMAGE", pieces: 1, decision: "ABSORB", decidedAt: new Date(), closedAt: new Date() });
    const cancelled = await consignment(company, { status: "CANCELLED", cancelledAt: new Date() });
    const cancelledWithNotice = await consignment(company, { status: "CANCELLED", cancelledAt: new Date(), notices: [notice] });
    // A cancelled one whose update to the job failed for good ("take its costs off the job") is the desk's too
    // (Review 4, B minor 7: it was on no Trucking list; this test pinned that before).
    const cancelledFailed = await consignment(company, { status: "CANCELLED", cancelledAt: new Date() });
    await outbox(company, cancelledFailed.id, { status: "failed" });
    // An open exception alone does not bring a cancelled one back.
    const cancelledException = await consignment(company, { status: "CANCELLED", cancelledAt: new Date() });
    await db.insert(truckingExceptionTable).values({ companyId: company, consignmentId: cancelledException.id, kind: "DAMAGE", pieces: 1 });
    // Another company's failed update on the same consignment id never counts.
    await outbox(randomUUID(), done.id, { status: "failed" });
    await consignment(company, { deletedAt: new Date() });

    const rows = (await consignmentRepository.inWork(company, {}, STALE_PENDING_MINUTES)).map((r) => r.id).sort();
    expect(rows).toEqual([open.id, withNotice.id, failed.id, waiting.id, withException.id, cancelledWithNotice.id, cancelledFailed.id].sort());
    for (const out of [done, fresh, sent, closedException, cancelled, cancelledException]) expect(rows).not.toContain(out.id);
    // Narrowed by the status filter like any other read.
    expect((await consignmentRepository.inWork(company, { status: "READY_TO_BILL" }, STALE_PENDING_MINUTES)).map((r) => r.id).sort()).toEqual(
      [withNotice.id, failed.id, waiting.id, withException.id].sort(),
    );
  });
});

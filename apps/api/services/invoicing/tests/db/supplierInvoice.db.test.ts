import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";

// Accounts Payable's repository against the invoicing database: how lines are matched to supplier invoices, the
// payment on the lines, a refusal taking them off and a supplier linked - the SQL the service tests stand in for.
// Each test works in a company of its own. Runs only under `encore test`
// (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

import { db } from "../../db/db";
import { supplierInvoiceRepository as repo } from "../../repositories/supplierInvoice.repository";
import { invoiceCostRepository } from "../../repositories/invoiceCost.repository";
import { invoiceCostTable as c } from "../../schemas/invoiceCost.schema";
import { masterJobCostTable as m } from "../../schemas/masterJobCost.schema";
import { supplierInvoiceEventTable as ev, supplierInvoiceTable as t } from "../../schemas/supplierInvoice.schema";

const ORIGIN = { source: "typed" as const, userId: null, userEmail: "" };
const RECEIVED = new Date("2026-11-03T09:00:00Z");
const EVENT = { action: "details_changed" as const };

const costLine = async (companyId: string, over: Partial<typeof c.$inferInsert> = {}) =>
  (
    await db
      .insert(c)
      .values({ companyId, shipmentId: randomUUID(), category: "ocean_freight", realAmount: "100.00", realCurrency: "EUR", vendor: "MSC", received: true, receivedAt: RECEIVED, ...over })
      .returning()
  )[0]!;
const masterLine = async (companyId: string, over: Partial<typeof m.$inferInsert> = {}) =>
  (await db.insert(m).values({ companyId, masterJobId: randomUUID(), category: "ocean_freight", realAmount: "100.00", realCurrency: "EUR", vendor: "MSC", ...over }).returning())[0]!;
const invoicesOf = (companyId: string) => db.select().from(t).where(and(eq(t.companyId, companyId), isNull(t.deletedAt)));
const invoice = async (id: string) => (await db.select().from(t).where(eq(t.id, id)))[0]!;
const line = async (id: string) => (await db.select().from(c).where(eq(c.id, id)))[0]!;
const master = async (id: string) => (await db.select().from(m).where(eq(m.id, id)))[0]!;
const eventsOf = async (id: string) => (await db.select().from(ev).where(eq(ev.invoiceId, id))).map((e) => e.action);
/** An invoice of the company decided as given (approved, paid), as a manager would. */
const decided = (id: string, values: Partial<typeof t.$inferInsert>) => db.update(t).set(values).where(eq(t.id, id));

describe("the open invoices of a supplier", () => {
  it("are those neither paid nor refused, of this company only", async () => {
    const [a, supplier] = [randomUUID(), randomUUID()];
    for (const invoiceNumber of ["O-1", "O-2", "O-3", "O-4"]) await costLine(a, { invoiceNumber });
    await repo.sync(a, { all: true }, ORIGIN);
    const [waiting, approved, refused, paid] = await invoicesOf(a);
    expect(await repo.openCountOfSupplier(a, supplier)).toBe(0);
    await decided(waiting!.id, { supplierCustomerId: supplier });
    await decided(approved!.id, { supplierCustomerId: supplier, status: "approved" });
    await decided(refused!.id, { supplierCustomerId: supplier, status: "refused", decisionReason: "not ours" });
    await decided(paid!.id, { supplierCustomerId: supplier, status: "approved", paidOn: "2026-11-10" });
    expect(await repo.openCountOfSupplier(a, supplier)).toBe(2);
    expect(await repo.openCountOfSupplier(randomUUID(), supplier)).toBe(0);
  });
});

describe("matching lines to supplier invoices (sync)", () => {
  it("books one invoice for a supplier's number on two jobs, and keeps another company's lines apart", async () => {
    const a = randomUUID();
    const b = randomUUID();
    const one = await costLine(a, { invoiceNumber: "FV 1", vendor: "MSC" });
    const two = await costLine(a, { invoiceNumber: "fv1", vendor: " msc " });
    const theirs = await costLine(b, { invoiceNumber: "FV1", vendor: "MSC" });

    const { gained } = await repo.sync(a, { all: true }, ORIGIN);

    const [booked, ...more] = await invoicesOf(a);
    expect(more).toEqual([]);
    expect(booked).toMatchObject({ status: "booked", numberKey: "FV1", source: "typed", receivedAt: RECEIVED });
    expect(gained).toEqual([booked!.id]);
    expect((await line(one.id)).supplierInvoiceId).toBe(booked!.id);
    expect((await line(two.id)).supplierInvoiceId).toBe(booked!.id);
    expect(await eventsOf(booked!.id)).toEqual(["booked"]);
    // The other company's line is not looked at, and has no invoice.
    expect(await invoicesOf(b)).toEqual([]);
    expect((await line(theirs.id)).supplierInvoiceId).toBeNull();
  });

  it("takes an invoice gathered from lines all paid before Accounts Payable existed as approved and paid on their last day", async () => {
    const a = randomUUID();
    await costLine(a, { invoiceNumber: "OLD-1", paidOn: "2026-10-01", paidAt: new Date("2026-10-01T10:00:00Z"), paidBy: "boss@test.cz" });
    await costLine(a, { invoiceNumber: "OLD-1", paidOn: "2026-10-05", paidAt: new Date("2026-10-05T10:00:00Z"), paidBy: "boss@test.cz" });
    // One unpaid line: the invoice still waits.
    await costLine(a, { invoiceNumber: "OLD-2", paidOn: "2026-10-01", paidAt: new Date("2026-10-01T10:00:00Z") });
    await costLine(a, { invoiceNumber: "OLD-2" });

    await repo.sync(a, { all: true }, { source: "backfill" });

    const byNumber = new Map((await invoicesOf(a)).map((h) => [h.numberKey, h]));
    expect(byNumber.get("OLD-1")).toMatchObject({ status: "approved", paidOn: "2026-10-05", decisionReason: "Paid before Accounts Payable existed", paidByUserId: null });
    expect(await eventsOf(byNumber.get("OLD-1")!.id)).toEqual(expect.arrayContaining(["booked", "paid"]));
    expect(byNumber.get("OLD-2")).toMatchObject({ status: "booked", paidOn: null });
  });

  // System-21 review: a line received and paid on the job with no amount, its number typed after, came to Accounts
  // Payable approved and paid with no amount - past approval, the manager's payment and the supplier's checks.
  it("books an invoice with a paid line of no real cost to wait for its amount, on a cost write as in the backfill (User Council A1)", async () => {
    const a = randomUUID();
    const paid = { paidOn: "2026-10-01", paidAt: new Date("2026-10-01T10:00:00Z"), paidBy: "jana@test.cz" };
    const noAmount = await costLine(a, { realAmount: null, ...paid });
    await repo.sync(a, { shipmentIds: [noAmount.shipmentId] }, ORIGIN);
    expect(await invoicesOf(a)).toEqual([]);
    await db.update(c).set({ invoiceNumber: "NOAMT-1" }).where(eq(c.id, noAmount.id));

    await repo.sync(a, { shipmentIds: [noAmount.shipmentId] }, ORIGIN);

    const [booked, ...more] = await invoicesOf(a);
    expect(more).toEqual([]);
    expect(booked).toMatchObject({ status: "booked", paidOn: null, numberKey: "NOAMT-1" });
    expect(await eventsOf(booked!.id)).toEqual(["booked"]);
    expect((await line(noAmount.id)).supplierInvoiceId).toBe(booked!.id);
    // In the backfill too: one line of the invoice with its amount, one without, both paid - it waits.
    await costLine(a, { invoiceNumber: "OLD-3", ...paid });
    await costLine(a, { invoiceNumber: "OLD-3", realAmount: null, ...paid });
    await repo.sync(a, { all: true }, { source: "backfill" });
    expect((await invoicesOf(a)).find((h) => h.numberKey === "OLD-3")).toMatchObject({ status: "booked", paidOn: null });
  });

  it("lets go of an invoice whose only line lost its number, but keeps one a manager decided", async () => {
    const a = randomUUID();
    const typo = await costLine(a, { invoiceNumber: "TYPO" });
    const kept = await costLine(a, { invoiceNumber: "KEPT" });
    await repo.sync(a, { all: true }, ORIGIN);
    const byNumber = new Map((await invoicesOf(a)).map((h) => [h.numberKey, h]));
    await decided(byNumber.get("KEPT")!.id, { status: "approved" });

    await db.update(c).set({ invoiceNumber: "" }).where(eq(c.id, typo.id));
    await db.update(c).set({ invoiceNumber: "" }).where(eq(c.id, kept.id));
    await repo.sync(a, { shipmentIds: [typo.shipmentId, kept.shipmentId] }, ORIGIN);

    expect((await line(typo.id)).supplierInvoiceId).toBeNull();
    expect((await invoicesOf(a)).map((h) => h.numberKey)).toEqual(["KEPT"]);
  });

  it("joins a new master-job line to the invoice its sibling is on once that invoice is linked to a supplier", async () => {
    const a = randomUUID();
    const masterJobId = randomUUID();
    const supplier = randomUUID();
    const freight = await masterLine(a, { masterJobId, invoiceNumber: "FV 9", vendor: "MSC" });
    await repo.sync(a, { masterJobIds: [masterJobId] }, { source: "master_job" });
    const booked = (await invoicesOf(a))[0]!;
    expect(booked).toMatchObject({ supplierKey: "n:msc", source: "master_job" });
    const linked = await repo.linkSupplier(a, booked, { id: supplier, name: "MSC Czech" }, EVENT);
    expect(linked).toMatchObject({ id: booked.id, supplierKey: `c:${supplier}` });

    const thc = await masterLine(a, { masterJobId, category: "thc", invoiceNumber: "fv9", vendor: "msc" });
    // The same supplier text and number on another master job is another bill.
    const elsewhere = await masterLine(a, { invoiceNumber: "FV9", vendor: "MSC" });
    expect(await repo.idOfMasterSibling(a, masterJobId, "msc", "FV9")).toBe(booked.id);
    expect(await repo.idOfMasterSibling(a, elsewhere.masterJobId, "MSC", "FV9")).toBeNull();
    await repo.sync(a, { masterJobIds: [masterJobId, elsewhere.masterJobId] }, { source: "master_job" });

    expect((await master(freight.id)).supplierInvoiceId).toBe(booked.id);
    expect((await master(thc.id)).supplierInvoiceId).toBe(booked.id);
    const other = (await master(elsewhere.id)).supplierInvoiceId;
    expect(other).not.toBe(booked.id);
    expect((await invoice(other!)).supplierKey).toBe("n:msc");
    expect(await invoicesOf(a)).toHaveLength(2);
  });
});

describe("an invoice and a credit note of one number", () => {
  const CREDIT = { postedFromLines: true, description: "Credit note: THC", realAmount: "-200.00" };

  it("are two records, and stay two when matched again", async () => {
    const a = randomUUID();
    const shipmentId = randomUUID();
    const billed = await costLine(a, { shipmentId, invoiceNumber: "FV 9", realAmount: "1250.00" });
    const credited = await costLine(a, { shipmentId, invoiceNumber: "FV9", ...CREDIT });
    await repo.sync(a, { shipmentIds: [shipmentId] }, ORIGIN);
    await repo.sync(a, { all: true }, { source: "backfill" });

    const records = await invoicesOf(a);
    expect(records.map((h) => [h.kind, h.numberKey]).sort()).toEqual([["credit_note", "FV9 CREDIT"], ["invoice", "FV9"]]);
    const idOf = (kind: string) => records.find((h) => h.kind === kind)!.id;
    expect((await line(billed.id)).supplierInvoiceId).toBe(idOf("invoice"));
    expect((await line(credited.id)).supplierInvoiceId).toBe(idOf("credit_note"));
    expect(await repo.idOf(a, "n:msc", "FV9")).toBe(idOf("invoice"));
    expect(await repo.idOf(a, "n:msc", "FV9", "credit_note")).toBe(idOf("credit_note"));
  });

  it("a credit note kept under its plain number makes room for the invoice", async () => {
    const a = randomUUID();
    const credited = await costLine(a, { invoiceNumber: "FV9", ...CREDIT });
    await repo.sync(a, { all: true }, ORIGIN);
    const id = (await invoicesOf(a))[0]!.id;
    await decided(id, { numberKey: "FV9", status: "approved", paidOn: "2026-11-10" });
    const billed = await costLine(a, { invoiceNumber: "FV9" });
    await repo.sync(a, { all: true }, ORIGIN);
    expect((await line(credited.id)).supplierInvoiceId).toBe(id);
    expect(await invoice(id)).toMatchObject({ numberKey: "FV9 CREDIT", paidOn: "2026-11-10" });
    expect(await invoice((await line(billed.id)).supplierInvoiceId!)).toMatchObject({ kind: "invoice", numberKey: "FV9", status: "booked" });
  });
});

describe("the lines that name an invoice number (linesOfNumber)", () => {
  it("are those on jobs and master jobs of the company, however the number is written", async () => {
    const a = randomUUID();
    const job = await costLine(a, { invoiceNumber: "fv 7" });
    const mj = await masterLine(a, { invoiceNumber: "FV7" });
    await costLine(a, { invoiceNumber: "FV7", sourceMasterJobRef: `master:${mj.masterJobId}:${mj.id}` });
    await costLine(randomUUID(), { invoiceNumber: "FV7" });
    const found = await repo.linesOfNumber(a, "FV 7");
    expect(found.map((l) => l.shipmentId ?? l.masterJobId).sort()).toEqual([job.shipmentId, mj.masterJobId].sort());
  });
});

describe("the document's totals (fillFromReading)", () => {
  it("bring the document's currency with the first totals, and neither is changed by matching the lines again", async () => {
    const a = randomUUID();
    await costLine(a, { invoiceNumber: "V-1", realCurrency: "EUR" });
    await repo.sync(a, { all: true }, ORIGIN);
    const id = (await invoicesOf(a))[0]!.id;
    await repo.fillFromReading(a, id, { totalNet: "2500.00", vatAmount: "525.00", totalGross: "3025.00", currency: "CZK" });
    await repo.sync(a, { all: true }, ORIGIN);
    expect(await invoice(id)).toMatchObject({ totalNet: "2500.00", totalGross: "3025.00", currency: "CZK" });
    await repo.fillFromReading(a, id, { totalGross: "1.00", currency: "USD" });
    expect(await invoice(id)).toMatchObject({ totalGross: "3025.00", currency: "CZK" });
  });
});

describe("linking a supplier (linkSupplier)", () => {
  it("merges into the supplier's own invoice of that number: the lines move, this one goes, an approved one waits again", async () => {
    const a = randomUUID();
    const supplier = randomUUID();
    const byText = await costLine(a, { invoiceNumber: "M-1", vendor: "MSC" });
    const ofSupplier = await costLine(a, { invoiceNumber: "M-1", vendor: "MSC", supplierCustomerId: supplier });
    await repo.sync(a, { all: true }, ORIGIN);
    const from = (await line(byText.id)).supplierInvoiceId!;
    const into = (await line(ofSupplier.id)).supplierInvoiceId!;
    expect(from).not.toBe(into);
    await decided(into, { status: "approved", decidedBy: "boss@test.cz" });
    // The full amount to pay, typed on the one that goes.
    await decided(from, { totalNet: "200.00", vatAmount: "42.00", totalGross: "242.00", currency: "EUR" });

    const merged = await repo.linkSupplier(a, await invoice(from), { id: supplier, name: "MSC Czech" }, EVENT);

    expect(merged).toMatchObject({ id: into, status: "booked", decidedBy: "", totalNet: "200.00", vatAmount: "42.00", totalGross: "242.00", currency: "EUR" });
    expect(await line(byText.id)).toMatchObject({ supplierInvoiceId: into, supplierCustomerId: supplier });
    expect((await invoice(from)).deletedAt).not.toBeNull();
    expect(await repo.liveIds(a, [from, into])).toEqual(new Set([into]));
  });

  it("writes nothing when the supplier's invoice of that number is paid already", async () => {
    const a = randomUUID();
    const supplier = randomUUID();
    const byText = await costLine(a, { invoiceNumber: "P-1", vendor: "MSC" });
    const ofSupplier = await costLine(a, { invoiceNumber: "P-1", supplierCustomerId: supplier });
    await repo.sync(a, { all: true }, ORIGIN);
    const from = (await line(byText.id)).supplierInvoiceId!;
    await decided((await line(ofSupplier.id)).supplierInvoiceId!, { status: "approved", paidOn: "2026-11-10" });

    expect(await repo.linkSupplier(a, await invoice(from), { id: supplier, name: "MSC Czech" }, EVENT)).toBe("paid");
    expect(await line(byText.id)).toMatchObject({ supplierInvoiceId: from, supplierCustomerId: null });
    expect((await invoice(from)).deletedAt).toBeNull();
  });
});

describe("the payment on the lines (setLinesPaid)", () => {
  it("stamps the lines not paid yet, and taking it back unstamps those only; one taken from the lines, all of them", async () => {
    const a = randomUUID();
    const before = await costLine(a, { invoiceNumber: "PAY-1", paidOn: "2026-10-01", paidAt: new Date("2026-10-01T10:00:00Z"), paidBy: "old@test.cz" });
    const open = await costLine(a, { invoiceNumber: "PAY-1", received: false, receivedAt: null });
    await repo.sync(a, { all: true }, ORIGIN);
    const id = (await line(open.id)).supplierInvoiceId!;
    const paidAt = new Date("2026-11-15T10:30:00.123Z");
    const userId = randomUUID();

    await db.transaction((tx) => repo.setLinesPaid(tx, a, id, { pay: { paidOn: "2026-11-15", paidAt, paidByUserId: userId, paidBy: "boss@test.cz" } }));
    expect(await line(open.id)).toMatchObject({ received: true, paidOn: "2026-11-15", paidAt, paidBy: "boss@test.cz" });
    expect((await line(open.id)).receivedAt).not.toBeNull();
    // Paid before Accounts Payable existed: its own day stays.
    expect(await line(before.id)).toMatchObject({ paidOn: "2026-10-01", paidBy: "old@test.cz" });

    await db.transaction((tx) => repo.setLinesPaid(tx, a, id, { takeBack: { paidOn: "2026-11-15", paidAt, fromLines: false } }));
    expect(await line(open.id)).toMatchObject({ paidOn: null, paidAt: null, paidBy: null });
    expect(await line(before.id)).toMatchObject({ paidOn: "2026-10-01" });

    await db.transaction((tx) => repo.setLinesPaid(tx, a, id, { takeBack: { paidOn: "2026-10-01", paidAt: null, fromLines: true } }));
    expect(await line(before.id)).toMatchObject({ paidOn: null, paidBy: null });
  });

  it("gives a master job's shares on the jobs the paid state of the line's invoice, and takes it back with it", async () => {
    const a = randomUUID();
    const ml = await masterLine(a, { invoiceNumber: "MJ-1" });
    await repo.sync(a, { masterJobIds: [ml.masterJobId] }, { source: "master_job" });
    const id = (await master(ml.id)).supplierInvoiceId!;
    const share = await costLine(a, { sourceMasterJobRef: `master:${ml.masterJobId}:${ml.id}`, received: false, receivedAt: null });

    await decided(id, { status: "approved", paidOn: "2026-11-12", paidAt: new Date("2026-11-12T09:00:00Z"), paidBy: "boss@test.cz" });
    await repo.sharesFollowPaid(null, a, { invoiceId: id });
    expect(await line(share.id)).toMatchObject({ received: true, paidOn: "2026-11-12", paidBy: "boss@test.cz" });
    expect(await repo.paidDays(a, [id])).toEqual(new Map([[id, "2026-11-12"]]));

    await decided(id, { paidOn: null, paidAt: null, paidBy: "" });
    await repo.sharesFollowPaid(null, a, { masterJobId: ml.masterJobId });
    expect(await line(share.id)).toMatchObject({ paidOn: null });
    expect(await repo.paidDays(a, [id])).toEqual(new Map());
  });
});

describe("a refusal taking the lines off (takeLinesOff)", () => {
  it("puts an estimated line back to its estimate, deletes any other, clears a master job's line, and answers them as they were", async () => {
    const a = randomUUID();
    const estimated = await costLine(a, { invoiceNumber: "R-1", estAmount: "90.00", estCurrency: "EUR" });
    const typed = await costLine(a, { invoiceNumber: "R-1", category: "thc", realAmount: "20.00" });
    await repo.sync(a, { all: true }, ORIGIN);
    const id = (await line(estimated.id)).supplierInvoiceId!;
    const ml = await masterLine(a, { invoiceNumber: "R-1", supplierInvoiceId: id });

    const kept = await db.transaction((tx) => repo.takeLinesOff(tx, a, id));

    expect(kept).toHaveLength(3);
    expect(kept).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ table: "invoice_cost", lineId: estimated.id, ownerId: estimated.shipmentId, realAmount: "100.00" }),
        expect.objectContaining({ table: "invoice_cost", lineId: typed.id, category: "thc", realAmount: "20.00" }),
        expect.objectContaining({ table: "master_job_cost", lineId: ml.id, ownerId: ml.masterJobId, realAmount: "100.00" }),
      ]),
    );
    expect(await line(estimated.id)).toMatchObject({ deletedAt: null, estAmount: "90.00", realAmount: null, invoiceNumber: "", received: false, supplierInvoiceId: null });
    expect((await line(typed.id)).deletedAt).not.toBeNull();
    expect(await master(ml.id)).toMatchObject({ realAmount: null, invoiceNumber: "", supplierInvoiceId: null });
  });
});

describe("a deleted shipment's cost lines (invoiceCostRepository.softDeleteForShipment)", () => {
  it("go with it, but not those of a supplier invoice marked paid, nor another shipment's", async () => {
    const a = randomUUID();
    const shipmentId = randomUUID();
    const onPaid = await costLine(a, { shipmentId, invoiceNumber: "PD-1" });
    const onOpen = await costLine(a, { shipmentId, invoiceNumber: "OP-1" });
    const plain = await costLine(a, { shipmentId });
    const elsewhere = await costLine(a, { invoiceNumber: "PD-1" });
    await repo.sync(a, { all: true }, ORIGIN);
    await decided((await line(onPaid.id)).supplierInvoiceId!, { status: "approved", paidOn: "2026-11-12" });

    expect(await invoiceCostRepository.softDeleteForShipment(shipmentId, a)).toBe(1);

    expect((await line(onPaid.id)).deletedAt).toBeNull();
    expect((await line(onOpen.id)).deletedAt).not.toBeNull();
    expect((await line(plain.id)).deletedAt).not.toBeNull();
    expect((await line(elsewhere.id)).deletedAt).toBeNull();
  });
});

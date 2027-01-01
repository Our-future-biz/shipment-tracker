import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { and, eq, isNull } from "drizzle-orm";

// Accounts Payable's repository against the invoicing database: how lines are matched to supplier invoices, the
// payment on the lines, a refusal taking them off and a supplier linked - the SQL the service tests stand in for.
// Each test works in a company of its own. Runs only under `encore test`
// (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

import { db } from "../../db/db";
import { supplierInvoiceRepository as repo } from "../../repositories/supplierInvoice.repository";
import { supplierInvoicesLock } from "../../repositories/billingCurrencyLock.repository";
import { supplierInvoiceService } from "../../services/supplierInvoice.service";
import { invoiceCostRepository } from "../../repositories/invoiceCost.repository";
import { masterJobCostRepository } from "../../repositories/masterJobCost.repository";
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

  it("matches a master-job line by the supplier it was picked with, a job's own line of it included (Council Outlay 17, M5)", async () => {
    const a = randomUUID();
    const supplier = randomUUID();
    const picked = await masterLine(a, { invoiceNumber: "FV 9", vendor: "MSC", supplierCustomerId: supplier });
    const own = await costLine(a, { invoiceNumber: "fv9", vendor: "MSC Czech", supplierCustomerId: supplier });
    await repo.sync(a, { all: true }, ORIGIN);
    const [one, ...more] = await invoicesOf(a);
    expect(more).toEqual([]);
    expect(one!.supplierKey).toBe(`c:${supplier}`);
    expect([(await master(picked.id)).supplierInvoiceId, (await line(own.id)).supplierInvoiceId]).toEqual([one!.id, one!.id]);
    expect((await repo.sync(a, { all: true }, ORIGIN)).gained).toEqual([]);
  });

  it("keeps one invoice when only one of a master job's lines of it is picked from the Customer Database", async () => {
    const a = randomUUID();
    const masterJobId = randomUUID();
    const supplier = randomUUID();
    const freight = await masterLine(a, { masterJobId, invoiceNumber: "FV 9", vendor: "MSC" });
    await repo.sync(a, { masterJobIds: [masterJobId] }, { source: "master_job" });
    const booked = (await invoicesOf(a))[0]!;
    await db.update(m).set({ supplierCustomerId: supplier }).where(eq(m.id, freight.id));
    await repo.sync(a, { masterJobIds: [masterJobId] }, { source: "master_job" });
    const now = await invoicesOf(a);
    expect(now).toHaveLength(1);
    expect(now[0]!.supplierKey).toBe(`c:${supplier}`);
    const thc = await masterLine(a, { masterJobId, category: "thc", invoiceNumber: "fv9", vendor: "msc" });
    await repo.sync(a, { masterJobIds: [masterJobId] }, { source: "master_job" });
    expect((await master(thc.id)).supplierInvoiceId).toBe((await master(freight.id)).supplierInvoiceId);
    expect(await invoicesOf(a)).toHaveLength(1);
    expect(booked.companyId).toBe(a);
  });

  it("puts the supplier an invoice is linked to on its master-job lines and their shares too, by its name", async () => {
    const a = randomUUID();
    const supplier = randomUUID();
    const l = await masterLine(a, { invoiceNumber: "L-1", vendor: "MSC" });
    const share = await costLine(a, { vendor: "MSC", invoiceNumber: "L-1", sourceMasterJobRef: `master:${l.masterJobId}:${l.id}` });
    await repo.sync(a, { all: true }, ORIGIN);
    const linked = await repo.linkSupplier(a, (await invoicesOf(a))[0]!, { id: supplier, name: "MSC Czech" }, EVENT);
    expect(await master(l.id)).toMatchObject({ vendor: "MSC Czech", supplierCustomerId: supplier, supplierInvoiceId: (linked as { id: string }).id });
    expect((await line(share.id)).vendor).toBe("MSC Czech");
    await repo.sync(a, { all: true }, ORIGIN);
    expect(await invoicesOf(a)).toHaveLength(1);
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

  it("marks the master job's line received with its shares, and leaves a share billed on its estimate alone (MJ30-2166, MJ30-2039)", async () => {
    const a = randomUUID();
    // 1,000.00 EUR, two shipments: 400.00 on one, and one billed before the invoice came that carries its estimate of 600.00.
    const ml = await masterLine(a, { invoiceNumber: "MJ-2", realAmount: "1000.00", received: false });
    await repo.sync(a, { masterJobIds: [ml.masterJobId] }, { source: "master_job" });
    const id = (await master(ml.id)).supplierInvoiceId!;
    const ref = `master:${ml.masterJobId}:${ml.id}`;
    const share = await costLine(a, { sourceMasterJobRef: ref, realAmount: "400.00", received: false, receivedAt: null });
    const billed = await costLine(a, { sourceMasterJobRef: ref, realAmount: null, estAmount: "600.00", estCurrency: "EUR", received: false, receivedAt: null });

    const payment = { paidOn: "2026-11-12", paidAt: new Date("2026-11-12T09:00:00Z"), paidByUserId: randomUUID(), paidBy: "boss@test.cz" };
    await decided(id, { status: "approved", ...payment });
    await db.transaction((tx) => repo.setLinesPaid(tx, a, id, { pay: payment }));

    expect(await master(ml.id)).toMatchObject({ received: true });
    expect(await line(share.id)).toMatchObject({ received: true, paidOn: "2026-11-12" });
    expect(await line(billed.id)).toMatchObject({ received: false, paidOn: null, realAmount: null });
    // Accounts Payable finds the invoice by either shipment, never for another company (MJ30-2093).
    expect(new Set((await repo.shareShipmentsOf(a, [ml])).get(ml.id))).toEqual(new Set([share.shipmentId, billed.shipmentId]));
    expect((await repo.shareShipmentsOf(randomUUID(), [ml])).size).toBe(0);
  });
});

describe("a refusal taking the lines off (takeLinesOff)", () => {
  it("puts an estimated line back to its estimate and deletes any other, on a job and on a master job, and answers them as they were", async () => {
    const a = randomUUID();
    const estimated = await costLine(a, { invoiceNumber: "R-1", estAmount: "90.00", estCurrency: "EUR" });
    const typed = await costLine(a, { invoiceNumber: "R-1", category: "thc", realAmount: "20.00" });
    await repo.sync(a, { all: true }, ORIGIN);
    const id = (await line(estimated.id)).supplierInvoiceId!;
    const ml = await masterLine(a, { invoiceNumber: "R-1", supplierInvoiceId: id, estAmount: "95.00", estCurrency: "EUR" });
    const mlTyped = await masterLine(a, { invoiceNumber: "R-1", supplierInvoiceId: id, category: "other", realAmount: "70.00" });

    const { kept, jobLines, masterLines } = await db.transaction((tx) => repo.takeLinesOff(tx, a, id));
    // The jobs' lines whole, before and after: their History tells them.
    expect(jobLines).toHaveLength(2);
    expect(jobLines.find((l) => l.before.id === estimated.id)).toMatchObject({ before: { realAmount: "100.00", invoiceNumber: "R-1" }, after: { id: estimated.id, estAmount: "90.00", realAmount: null, invoiceNumber: "" } });
    expect(jobLines.find((l) => l.before.id === typed.id)).toMatchObject({ before: { realAmount: "20.00" }, after: null });
    // The master jobs' lines whole, as they were: their history tells them.
    expect(masterLines.map((l) => [l.id, l.estAmount, l.realAmount]).sort()).toEqual([[ml.id, "95.00", "100.00"], [mlTyped.id, null, "70.00"]].sort());

    expect(kept).toHaveLength(4);
    expect(kept).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ table: "invoice_cost", lineId: estimated.id, ownerId: estimated.shipmentId, realAmount: "100.00" }),
        expect.objectContaining({ table: "invoice_cost", lineId: typed.id, category: "thc", realAmount: "20.00" }),
        expect.objectContaining({ table: "master_job_cost", lineId: ml.id, ownerId: ml.masterJobId, realAmount: "100.00" }),
        expect.objectContaining({ table: "master_job_cost", lineId: mlTyped.id, category: "other", realAmount: "70.00" }),
      ]),
    );
    expect(await line(estimated.id)).toMatchObject({ deletedAt: null, estAmount: "90.00", realAmount: null, invoiceNumber: "", received: false, supplierInvoiceId: null });
    expect((await line(typed.id)).deletedAt).not.toBeNull();
    expect(await master(ml.id)).toMatchObject({ deletedAt: null, estAmount: "95.00", realAmount: null, invoiceNumber: "", supplierInvoiceId: null });
    expect((await master(mlTyped.id)).deletedAt).not.toBeNull();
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

// Faults of the system-30 test run: a number or a supplier put right made a new record, and the old one went with its totals, dates and claims.
describe("an invoice put right on its lines", () => {
  const TOTALS = { totalNet: "100.00", vatAmount: "21.00", totalGross: "121.00", dueDate: "2027-01-15" };
  const booked = async (a: string, over: Partial<typeof c.$inferInsert> = {}) => {
    const l = await costLine(a, { invoiceNumber: "FV-1", ...over });
    await repo.sync(a, { shipmentIds: [l.shipmentId] }, ORIGIN);
    return { l, id: (await line(l.id)).supplierInvoiceId! };
  };
  const change = async (a: string, l: { id: string; shipmentId: string }, values: Partial<typeof c.$inferInsert>) => {
    await db.update(c).set(values).where(eq(c.id, l.id));
    await repo.sync(a, { shipmentIds: [l.shipmentId] }, ORIGIN);
    return (await line(l.id)).supplierInvoiceId;
  };

  it("keeps its record under the new number or supplier, a version higher, with the change in its history", async () => {
    const a = randomUUID();
    const supplier = randomUUID();
    const { l, id } = await booked(a);
    await decided(id, TOTALS);
    const before = (await invoice(id)).version;
    expect(await change(a, l, { invoiceNumber: "FV-2" })).toBe(id);
    expect(await invoice(id)).toMatchObject({ ...TOTALS, invoiceNumber: "FV-2", numberKey: "FV-2", deletedAt: null });
    expect((await invoice(id)).version).toBeGreaterThan(before);
    expect(await change(a, l, { supplierCustomerId: supplier })).toBe(id);
    expect(await invoice(id)).toMatchObject({ ...TOTALS, supplierKey: `c:${supplier}`, supplierCustomerId: supplier });
    expect(await eventsOf(id)).toEqual(["booked", "details_changed", "details_changed"]);
  });

  it("takes the supplier typed or corrected on a master job's line, unless it is linked to one or decided (MJ30-1625, MJ30-1626)", async () => {
    const a = randomUUID();
    const l = await masterLine(a, { invoiceNumber: "R-08", vendor: "" });
    const changeMaster = async (values: Partial<typeof m.$inferInsert>) => {
      await db.update(m).set(values).where(eq(m.id, l.id));
      await repo.sync(a, { masterJobIds: [l.masterJobId] }, { source: "master_job" });
      return (await master(l.id)).supplierInvoiceId;
    };
    const id = (await changeMaster({ vendor: "" }))!;
    expect((await invoice(id)).vendor).toBe("");
    await decided(id, TOTALS);
    expect(await changeMaster({ vendor: "TEST Redeerei" })).toBe(id);
    expect(await changeMaster({ vendor: "TEST Reederei GmbH" })).toBe(id);
    expect(await invoice(id)).toMatchObject({ ...TOTALS, vendor: "TEST Reederei GmbH", invoiceNumber: "R-08", deletedAt: null });
    // Paid under a name its line no longer has: the line stays on it, or the bill would be booked a second time.
    await decided(id, { status: "approved", paidOn: "2026-11-12" });
    expect(await changeMaster({ vendor: "Somebody else" })).toBe(id);
    await decided(id, { status: "booked", paidOn: null, supplierKey: `c:${randomUUID()}` });
    expect(await changeMaster({ vendor: "TEST Reederei" })).toBe(id);
    expect((await invoice(id)).vendor).toBe("TEST Reederei GmbH");
    expect(await invoicesOf(a)).toHaveLength(1);
  });

  it("is entered then by who put it right, so that manager does not approve alone what another entered (four eyes)", async () => {
    const a = randomUUID();
    const [clerk, manager] = [randomUUID(), randomUUID()];
    const by = (userId: string, userEmail: string) => ({ source: "typed" as const, userId, userEmail });
    const l = await costLine(a, { invoiceNumber: "FV-1" });
    await repo.sync(a, { shipmentIds: [l.shipmentId] }, by(clerk, "clerk@example.test"));
    const id = (await line(l.id)).supplierInvoiceId!;
    expect(await invoice(id)).toMatchObject({ enteredByUserId: clerk, enteredBy: "clerk@example.test" });
    // The number, then the supplier: each alone keeps the record.
    for (const [values, who] of [[{ invoiceNumber: "FV-9" }, manager], [{ vendor: "Maersk" }, clerk], [{ vendor: "Hapag" }, manager]] as const) {
      await db.update(c).set(values).where(eq(c.id, l.id));
      await repo.sync(a, { shipmentIds: [l.shipmentId] }, by(who, "who@example.test"));
      expect(await invoice(id)).toMatchObject({ ...values, enteredByUserId: who, enteredBy: "who@example.test", deletedAt: null });
    }
    // The app's own write names nobody: who entered it stays.
    await change(a, l, { invoiceNumber: "FV-10" });
    expect(await invoice(id)).toMatchObject({ invoiceNumber: "FV-10", enteredByUserId: manager });
  });

  it("gives its totals and its claims to the record its lines went to one by one", async () => {
    const a = randomUUID();
    const { l, id } = await booked(a);
    const second = await costLine(a, { invoiceNumber: "FV-1", shipmentId: l.shipmentId, category: "thc" });
    await repo.sync(a, { shipmentIds: [l.shipmentId] }, ORIGIN);
    await decided(id, TOTALS);
    const into = (await change(a, l, { invoiceNumber: "FV-2" }))!;
    expect(into).not.toBe(id);
    expect((await invoice(into)).totalGross).toBeNull();
    expect(await change(a, second, { invoiceNumber: "FV-2" })).toBe(into);
    expect(await invoice(into)).toMatchObject(TOTALS);
    expect((await invoice(id)).deletedAt).not.toBeNull();
    expect(await repo.successorsOf(a, [id])).toEqual(new Map([[id, into]]));
  });

  it("comes back with what it held when its deleted line does", async () => {
    const a = randomUUID();
    const { l, id } = await booked(a);
    await decided(id, TOTALS);
    await change(a, l, { deletedAt: new Date() });
    expect((await invoice(id)).deletedAt).not.toBeNull();
    expect(await change(a, l, { deletedAt: null, supplierInvoiceId: null })).toBe(id);
    expect(await invoice(id)).toMatchObject({ ...TOTALS, deletedAt: null });
  });

  it("follows its lines' currency until a total is known, and their writing of the number", async () => {
    const a = randomUUID();
    const { l, id } = await booked(a, { invoiceNumber: "FP074 ab" });
    await change(a, l, { invoiceNumber: "FP074AB", realCurrency: "CZK" });
    expect(await invoice(id)).toMatchObject({ invoiceNumber: "FP074AB", currency: "CZK" });
    await decided(id, TOTALS);
    await change(a, l, { realCurrency: "EUR" });
    expect((await invoice(id)).currency).toBe("CZK");
  });

  it("is found for a document just read by its supplier's legal form, and with no name as the last one without", async () => {
    const a = randomUUID();
    const [sro, as] = [await costLine(a, { invoiceNumber: "FY-9", vendor: "Jeřáb s.r.o." }), await costLine(a, { invoiceNumber: "FY-9", vendor: "Jeřáb a.s." })];
    for (const l of [sro, as]) await repo.sync(a, { shipmentIds: [l.shipmentId] }, ORIGIN);
    const read = (vendor: string) => repo.idOf(a, { supplierCustomerId: null, haulierId: null, vendor }, "FY-9");
    expect(await read("Jeřáb a.s.")).toBe((await line(as.id)).supplierInvoiceId);
    expect(await read("Jeřáb s.r.o.")).toBe((await line(sro.id)).supplierInvoiceId);
    expect(await read("")).toBeNull();
    const nobody = await costLine(a, { invoiceNumber: "FY-9", vendor: "" });
    await repo.sync(a, { shipmentIds: [nobody.shipmentId] }, ORIGIN);
    expect(await read("")).toBe((await line(nobody.id)).supplierInvoiceId);
  });

  it("keeps suppliers apart that are named by nobody on two jobs, or by another legal form", async () => {
    const a = randomUUID();
    for (const vendor of ["", "", "Jeřáb s.r.o.", "Jeřáb a.s."]) await costLine(a, { invoiceNumber: "X-1", vendor });
    await repo.sync(a, { all: true }, ORIGIN);
    await repo.sync(a, { all: true }, { source: "backfill" });
    expect(await invoicesOf(a)).toHaveLength(4);
    expect(await repo.withNumbers(a, ["X-1"])).toHaveLength(4);
  });

  it("raises the version only while it waits for approval, and knows its other lines", async () => {
    const a = randomUUID();
    const { l, id } = await booked(a);
    expect(await repo.touchBooked(a, id)).toBe(true);
    expect(await repo.touchBooked(randomUUID(), id)).toBe(false);
    // In a line's write that is not kept, it goes back with it.
    const versionOf = async () => (await repo.byId(a, id))!.version;
    const before = await versionOf();
    await db.transaction(async (tx) => {
      expect(await repo.touchBooked(a, id, tx)).toBe(true);
      throw new Error("not written");
    }).catch(() => undefined);
    expect(await versionOf()).toBe(before);
    await decided(id, { status: "approved" });
    expect(await repo.touchBooked(a, id)).toBe(false);
    expect(await repo.otherLines(a, id, l.id)).toBe(false);
    await masterLine(a, { invoiceNumber: "FV-1", supplierInvoiceId: id });
    expect(await repo.otherLines(a, id, l.id)).toBe(true);
  });
});

describe("an approved invoice whose approval only a line change undid (owner's decision, 23 Dec 2026)", () => {
  const actor = (companyID: string) => ({ companyID, userID: "", email: "" });
  /** An invoice with `n` lines on one job, approved, then waiting again for a line change. */
  const undone = async (n: number) => {
    const a = randomUUID();
    const shipmentId = randomUUID();
    const lines = [];
    for (let i = 0; i < n; i++) lines.push(await costLine(a, { shipmentId, invoiceNumber: "UD-1" }));
    await repo.sync(a, { shipmentIds: [shipmentId] }, ORIGIN);
    const id = (await line(lines[0]!.id)).supplierInvoiceId!;
    expect(await repo.approvalUndone(a, id)).toBe(false);
    await repo.decide(a, await invoice(id), { status: "approved" }, { action: "approved", fromStatus: "booked", toStatus: "approved" });
    await repo.decide(a, await invoice(id), { status: "booked" }, { action: "line_changed", fromStatus: "approved", toStatus: "booked" });
    expect(await repo.approvalUndone(a, id)).toBe(true);
    expect(await repo.approvalUndone(randomUUID(), id)).toBe(false);
    return { a, shipmentId, id, lines };
  };
  const gone = (l: { id: string }) => db.update(c).set({ deletedAt: new Date() }).where(eq(c.id, l.id));

  it("refuses to let its last line go, deleted or with its number cleared or changed", async () => {
    const { a, id, lines } = await undone(1);
    const l = (await line(lines[0]!.id)) as unknown as Parameters<typeof supplierInvoiceService.beforeLineChange>[1];
    for (const change of ["delete", { invoiceNumber: "" }, { invoiceNumber: "UD-2" }] as const) {
      await expect(supplierInvoiceService.beforeLineChange(actor(a), l, change)).rejects.toThrow(/only cost line of supplier invoice UD-1/);
    }
    expect((await invoice(id)).deletedAt).toBeNull();
  });

  it("stays with no line when two went at once, and through the sweep of the whole company", async () => {
    const { a, shipmentId, id, lines } = await undone(2);
    for (const l of lines) await gone(l);
    await repo.sync(a, { shipmentIds: [shipmentId] }, ORIGIN);
    await repo.sync(a, { all: true }, { source: "backfill" });
    expect(await invoice(id)).toMatchObject({ status: "booked", deletedAt: null });
    // A line brought back is on it again.
    await db.update(c).set({ deletedAt: null }).where(eq(c.id, lines[0]!.id));
    await repo.sync(a, { shipmentIds: [shipmentId] }, ORIGIN);
    expect((await line(lines[0]!.id)).supplierInvoiceId).toBe(id);
  });

  it("keeps its number when one line went while the other was renumbered at the same moment", async () => {
    const { a, shipmentId, id, lines } = await undone(2);
    await gone(lines[0]!);
    await db.update(c).set({ invoiceNumber: "UD-1-R" }).where(eq(c.id, lines[1]!.id));
    await repo.sync(a, { shipmentIds: [shipmentId] }, ORIGIN);
    expect(await invoice(id)).toMatchObject({ status: "booked", deletedAt: null, invoiceNumber: "UD-1" });
    const other = (await line(lines[1]!.id)).supplierInvoiceId!;
    expect(other).not.toBe(id);
    expect(await invoice(other)).toMatchObject({ status: "booked", invoiceNumber: "UD-1-R" });
  });

  it("goes with its last line once a manager took the approval back, and with its deleted job as before", async () => {
    const taken = await undone(1);
    await repo.decide(taken.a, await invoice(taken.id), {}, { action: "approval_taken_back", fromStatus: "approved", toStatus: "booked" });
    await gone(taken.lines[0]!);
    await repo.sync(taken.a, { shipmentIds: [taken.shipmentId] }, ORIGIN);
    expect((await invoice(taken.id)).deletedAt).not.toBeNull();

    const job = await undone(1);
    await gone(job.lines[0]!);
    await repo.sync(job.a, { shipmentIds: [job.shipmentId] }, { ...ORIGIN, jobDeleted: true });
    expect((await invoice(job.id)).deletedAt).not.toBeNull();
  });
});

describe("a line of an approved invoice saved (its approval taken back in the line's own write)", () => {
  const actor = (companyID: string) => ({ companyID, userID: "", email: "" });
  type Line = Parameters<typeof supplierInvoiceService.beforeLineChange>[1];

  it("keeps the approval when a job's line is refused as changed meanwhile, and waits again once it is written", async () => {
    const a = randomUUID();
    const l = await costLine(a, { invoiceNumber: "AW-1" });
    await repo.sync(a, { shipmentIds: [l.shipmentId] }, ORIGIN);
    const id = (await line(l.id)).supplierInvoiceId!;
    await decided(id, { status: "approved", decidedBy: "boss@test.cz", decidedAt: new Date() });
    const read = (await line(l.id)) as unknown as Line;
    const save = (was: string) =>
      invoiceCostRepository.updateLineAfter(l.id, a, l.shipmentId, { realAmount: "120.00" }, undefined, { realAmount: was }, (tx) =>
        supplierInvoiceService.beforeLineChange(actor(a), read, { realAmount: "120.00" }, {}, tx),
      );
    // Someone else's amount lands after the page read 100.00: refused, and the approval stands.
    await db.update(c).set({ realAmount: "110.00" }).where(eq(c.id, l.id));
    expect(await save("100.00")).toBeNull();
    expect(await invoice(id)).toMatchObject({ status: "approved", decidedBy: "boss@test.cz" });
    expect(await eventsOf(id)).not.toContain("line_changed");
    // Saved over the line as it is: written, and the invoice waits for approval again.
    expect(await save("110.00")).toMatchObject({ realAmount: "120.00" });
    expect(await invoice(id)).toMatchObject({ status: "booked", decidedBy: "" });
    expect(await eventsOf(id)).toContain("line_changed");
  });

  it("keeps the approval when a master job's line is refused as changed meanwhile, and waits again once it is written", async () => {
    const a = randomUUID();
    const l = await masterLine(a, { invoiceNumber: "AW-2" });
    await repo.sync(a, { masterJobIds: [l.masterJobId] }, ORIGIN);
    const id = (await master(l.id)).supplierInvoiceId!;
    await decided(id, { status: "approved", decidedBy: "boss@test.cz", decidedAt: new Date() });
    const read = (await master(l.id)) as unknown as Line;
    const save = (was: string) =>
      masterJobCostRepository.update(l.id, a, l.masterJobId, { realAmount: "120.00" }, { realAmount: was }, (tx) =>
        supplierInvoiceService.beforeLineChange(actor(a), read, { realAmount: "120.00" }, {}, tx),
      );
    await db.update(m).set({ realAmount: "110.00" }).where(eq(m.id, l.id));
    expect(await save("100.00")).toBeNull();
    expect(await invoice(id)).toMatchObject({ status: "approved" });
    expect(await eventsOf(id)).not.toContain("line_changed");
    expect(await save("110.00")).toMatchObject({ realAmount: "120.00" });
    expect(await invoice(id)).toMatchObject({ status: "booked" });
  });
});

describe("a line's write while its invoice is decided on another connection", () => {
  const actor = (companyID: string) => ({ companyID, userID: "", email: "" });
  type Line = Parameters<typeof supplierInvoiceService.beforeLineChange>[1];
  type Tx = Parameters<typeof supplierInvoicesLock>[0];
  const approvedWith = async (count: number) => {
    const a = randomUUID();
    const shipmentId = randomUUID();
    const lines = [];
    for (let i = 0; i < count; i++) lines.push(await costLine(a, { shipmentId, invoiceNumber: "AT-1" }));
    await repo.sync(a, { shipmentIds: [shipmentId] }, ORIGIN);
    const read = await Promise.all(lines.map((l) => line(l.id)));
    const id = read[0]!.supplierInvoiceId!;
    await decided(id, { status: "approved", decidedBy: "boss@test.cz", decidedAt: new Date() });
    return { a, id, read };
  };
  /** The writes are started while the company's supplier invoices are held, and end once `first` is committed. */
  const startedDuring = async <T,>(a: string, first: (tx: Tx) => Promise<unknown>, writes: () => Promise<T>[]) => {
    let ended = false;
    const { started } = await db.transaction(async (tx) => {
      await supplierInvoicesLock(tx, a);
      const all = Promise.allSettled(writes()).finally(() => (ended = true));
      await first(tx);
      await new Promise((done) => setTimeout(done, 300));
      expect(ended).toBe(false);
      return { started: all };
    });
    return started;
  };
  const asReadOf = (l: Awaited<ReturnType<typeof line>>) => ({ supplierInvoiceId: l.supplierInvoiceId, invoiceNumber: l.invoiceNumber });

  it("does not take the payment off a line whose invoice was marked paid meanwhile", async () => {
    const { a, id, read } = await approvedWith(1);
    const l = read[0]!;
    const pay = async (tx: Tx) => {
      await tx.update(t).set({ paidOn: "2026-11-15" }).where(eq(t.id, id));
      await tx.update(c).set({ paidOn: "2026-11-15" }).where(eq(c.id, l.id));
    };
    const [unticked] = await startedDuring(a, pay, () => [
      invoiceCostRepository.updateLineAfter(l.id, a, l.shipmentId, { received: false, paidOn: null }, undefined, asReadOf(l), (tx) =>
        supplierInvoiceService.beforeLineChange(actor(a), l as unknown as Line, { received: false }, {}, tx),
      ),
    ]);
    expect(unticked).toMatchObject({ status: "rejected", reason: { code: "failed_precondition", message: expect.stringContaining("is marked paid") } });
    expect(await line(l.id)).toMatchObject({ received: true, paidOn: "2026-11-15" });
  });

  it("does not leave an approved invoice without a line when its last two are deleted at once", async () => {
    const { a, id, read } = await approvedWith(2);
    const results = await startedDuring(a, async () => undefined, () =>
      read.map((l) => invoiceCostRepository.softDeleteLineAfter(l.id, a, l.shipmentId, asReadOf(l), (tx) => supplierInvoiceService.beforeLineChange(actor(a), l as unknown as Line, "delete", {}, tx))),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toEqual([{ status: "fulfilled", value: true }]);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "failed_precondition", message: expect.stringContaining("the only cost line") } });
    expect((await Promise.all(read.map((l) => line(l.id)))).filter((l) => !l.deletedAt)).toHaveLength(1);
    expect(await invoice(id)).toMatchObject({ status: "booked" });
  });
});

describe("a line that came to another invoice between its read and its write", () => {
  const actor = (companyID: string) => ({ companyID, userID: "", email: "" });
  type Line = Parameters<typeof supplierInvoiceService.beforeLineChange>[1];

  it("is neither deleted nor changed on a job, and the approval of the one it was read on stays", async () => {
    const a = randomUUID();
    const l = await costLine(a, { invoiceNumber: "JB-1" });
    const beside = await costLine(a, { shipmentId: l.shipmentId, invoiceNumber: "JB-1" });
    const paid = await costLine(a, { shipmentId: l.shipmentId, invoiceNumber: "JB-2" });
    await repo.sync(a, { shipmentIds: [l.shipmentId] }, ORIGIN);
    const [id, paidId] = [(await line(l.id)).supplierInvoiceId!, (await line(paid.id)).supplierInvoiceId!];
    await decided(id, { status: "approved", decidedBy: "boss@test.cz", decidedAt: new Date() });
    const read = await line(l.id);
    const asRead = { supplierInvoiceId: read.supplierInvoiceId, invoiceNumber: read.invoiceNumber };
    const remove = () => invoiceCostRepository.softDeleteLineAfter(l.id, a, l.shipmentId, asRead, (tx) => supplierInvoiceService.beforeLineChange(actor(a), read as unknown as Line, "delete", {}, tx));
    const save = () =>
      invoiceCostRepository.updateLineAfter(l.id, a, l.shipmentId, { realAmount: "120.00" }, undefined, asRead, (tx) =>
        supplierInvoiceService.beforeLineChange(actor(a), read as unknown as Line, { realAmount: "120.00" }, {}, tx),
      );
    await db.update(c).set({ invoiceNumber: "JB-2", supplierInvoiceId: paidId }).where(eq(c.id, l.id));
    expect(await remove()).toBe(false);
    expect(await save()).toBeNull();
    expect(await line(l.id)).toMatchObject({ deletedAt: null, realAmount: read.realAmount, supplierInvoiceId: paidId });
    expect(await invoice(id)).toMatchObject({ status: "approved", decidedBy: "boss@test.cz" });
    expect(await eventsOf(id)).not.toContain("line_changed");
    // As it was read, it goes, and the invoice waits for approval again for the line beside it.
    await db.update(c).set({ invoiceNumber: "JB-1", supplierInvoiceId: id }).where(eq(c.id, l.id));
    expect(await remove()).toBe(true);
    expect((await line(beside.id)).deletedAt).toBeNull();
    expect(await invoice(id)).toMatchObject({ status: "booked" });
    // On none when read (NULL compared as a value): a line that came to one since is not deleted either.
    const free = await costLine(a, { shipmentId: l.shipmentId, invoiceNumber: "" });
    const none = { supplierInvoiceId: null, invoiceNumber: "" };
    await db.update(c).set({ supplierInvoiceId: paidId }).where(eq(c.id, free.id));
    expect(await invoiceCostRepository.softDeleteLineAfter(free.id, a, l.shipmentId, none, async () => undefined)).toBe(false);
    await db.update(c).set({ supplierInvoiceId: null }).where(eq(c.id, free.id));
    expect(await invoiceCostRepository.softDeleteLineAfter(free.id, a, l.shipmentId, none, async () => undefined)).toBe(true);
  });

  it("is neither deleted nor changed on a master job", async () => {
    const a = randomUUID();
    const l = await masterLine(a, { invoiceNumber: "JB-3" });
    const paid = await masterLine(a, { masterJobId: l.masterJobId, invoiceNumber: "JB-4" });
    await repo.sync(a, { masterJobIds: [l.masterJobId] }, ORIGIN);
    const read = await master(l.id);
    const asRead = { supplierInvoiceId: read.supplierInvoiceId, invoiceNumber: read.invoiceNumber };
    const paidId = (await master(paid.id)).supplierInvoiceId!;
    await db.update(m).set({ invoiceNumber: "JB-4", supplierInvoiceId: paidId }).where(eq(m.id, l.id));
    expect(await masterJobCostRepository.softDelete(l.id, a, l.masterJobId, asRead)).toBe(false);
    expect(await masterJobCostRepository.update(l.id, a, l.masterJobId, { realAmount: "120.00" }, asRead)).toBeNull();
    expect(await master(l.id)).toMatchObject({ deletedAt: null, realAmount: read.realAmount });
  });
});

describe("a line coming to an approved invoice (its approval taken back in the line's own write)", () => {
  const actor = (companyID: string) => ({ companyID, userID: "", email: "" });
  type Line = Parameters<typeof supplierInvoiceService.beforeLineChange>[1];
  /** An invoice of one job's line, approved by a manager. */
  const approved = async (a: string, invoiceNumber: string) => {
    const l = await costLine(a, { invoiceNumber });
    await repo.sync(a, { shipmentIds: [l.shipmentId] }, ORIGIN);
    const id = (await line(l.id)).supplierInvoiceId!;
    await decided(id, { status: "approved", decidedBy: "boss@test.cz", decidedAt: new Date() });
    return { l, id };
  };

  it("keeps it when the line is not added (sent again for a line deleted since), and waits again once one is", async () => {
    const a = randomUUID();
    const { l, id } = await approved(a, "AW-3");
    const values = { shipmentId: l.shipmentId, category: "thc", realAmount: "20.00", realCurrency: "EUR", vendor: "MSC", invoiceNumber: "AW-3" };
    const add = (lineId?: string) =>
      invoiceCostRepository.addLine(a, { ...values, ...(lineId ? { id: lineId } : {}) }, (tx) =>
        supplierInvoiceService.beforeLineChange(actor(a), { supplierInvoiceId: null, shipmentId: l.shipmentId } as Line, values, undefined, tx),
      );
    const gone = await costLine(a, { shipmentId: l.shipmentId, category: "thc", deletedAt: new Date() });
    expect(await add(gone.id)).toBeNull();
    expect(await invoice(id)).toMatchObject({ status: "approved", decidedBy: "boss@test.cz" });
    expect(await eventsOf(id)).not.toContain("line_changed");
    expect(await add()).toMatchObject({ invoiceNumber: "AW-3" });
    expect(await invoice(id)).toMatchObject({ status: "booked" });
    expect(await eventsOf(id)).toContain("line_changed");
  });

  it("keeps it when the line is not brought back (it is back already), and waits again once one is", async () => {
    const a = randomUUID();
    const { l, id } = await approved(a, "AW-4");
    const back = await costLine(a, { shipmentId: l.shipmentId, category: "thc", realAmount: "20.00", invoiceNumber: "AW-4", deletedAt: new Date() });
    const restore = async (lineId: string) => {
      const was = { ...(await db.select().from(c).where(eq(c.id, lineId)))[0]!, supplierInvoiceId: null };
      return invoiceCostRepository.restoreLine(lineId, a, l.shipmentId, undefined, (tx) =>
        supplierInvoiceService.beforeLineChange(actor(a), { supplierInvoiceId: null, shipmentId: l.shipmentId } as Line, was, undefined, tx),
      );
    };
    // The invoice's own live line, brought back again: nothing to bring back, so its approval stands.
    expect(await restore(l.id)).toBeNull();
    expect(await invoice(id)).toMatchObject({ status: "approved" });
    expect(await restore(back.id)).toMatchObject({ id: back.id, deletedAt: null });
    expect(await invoice(id)).toMatchObject({ status: "booked" });
  });
});

describe("the read document kept with an invoice (setDocument)", () => {
  it("is written only while the invoice has the status and the file it was read with", async () => {
    const a = randomUUID();
    const l = await costLine(a, { invoiceNumber: "DOC-1" });
    await repo.sync(a, { shipmentIds: [l.shipmentId] }, ORIGIN);
    const id = (await line(l.id)).supplierInvoiceId!;
    const [first, second] = [randomUUID(), randomUUID()];
    const doc = (attachmentId: string) => ({ documentShipmentId: l.shipmentId, documentAttachmentId: attachmentId, documentName: `${attachmentId}.pdf` });
    expect(await repo.setDocument(a, id, doc(first), { status: "booked", documentAttachmentId: null })).toBe(true);
    // Read with no file, or while it waited: another file came, or it was approved, meanwhile.
    expect(await repo.setDocument(a, id, doc(second), { status: "booked", documentAttachmentId: null })).toBe(false);
    await decided(id, { status: "approved" });
    expect(await repo.setDocument(a, id, doc(second), { status: "booked", documentAttachmentId: first })).toBe(false);
    expect(await invoice(id)).toMatchObject({ documentAttachmentId: first });
    // Read as it is: written.
    expect(await repo.setDocument(a, id, doc(second), { status: "approved", documentAttachmentId: first })).toBe(true);
    expect(await invoice(id)).toMatchObject({ documentAttachmentId: second });
    // Never once paid.
    await decided(id, { paidOn: "2026-11-20" });
    expect(await repo.setDocument(a, id, doc(first), { status: "approved", documentAttachmentId: second })).toBe(false);
  });
});

describe("the numbers an invoice had before (earlierNumbers)", () => {
  it("are those corrected on its line, and those of a record its lines came from, of this company only", async () => {
    const a = randomUUID();
    const one = await costLine(a, { invoiceNumber: "SH-3A" });
    const two = await costLine(a, { invoiceNumber: "SH-3A" });
    const alone = await costLine(a, { invoiceNumber: "AL-1" });
    const renumber = async (l: { id: string; shipmentId: string }, invoiceNumber: string) => {
      await db.update(c).set({ invoiceNumber }).where(eq(c.id, l.id));
      await repo.sync(a, { shipmentIds: [l.shipmentId] }, ORIGIN);
      return (await line(l.id)).supplierInvoiceId!;
    };
    await repo.sync(a, { all: true }, ORIGIN);
    const moved = await renumber(alone, "AL-2");
    await renumber(one, "SH-3");
    const merged = await renumber(two, "SH-3");
    const until = expect.stringMatching(/^\d{4}-\d\d-\d\dT/);
    expect(await repo.earlierNumbers(a, [moved, merged])).toEqual(new Map([[moved, [{ number: "AL-1", until }]], [merged, [{ number: "SH-3A", until }]]]));
    expect(await repo.earlierNumbers(randomUUID(), [moved])).toEqual(new Map());
    expect(await repo.earlierNumbers(a, [])).toEqual(new Map());
  });
});

describe("an old record of no supplier's name", () => {
  it("takes a new line of its number on a job it has a line on, not one of another job", async () => {
    const a = randomUUID();
    const first = await costLine(a, { invoiceNumber: "FY-4", vendor: "" });
    await repo.sync(a, { all: true }, ORIGIN);
    const old = (await line(first.id)).supplierInvoiceId!;
    // Shared by every job, as it was before a job told such lines apart.
    await decided(old, { supplierKey: "n:" });
    const nobody = (ownerId: string) => ({ supplierCustomerId: null, haulierId: null, vendor: "", ownerId });
    expect(await repo.idOf(a, nobody(first.shipmentId), "FY-4")).toBe(old);
    expect(await repo.idOf(a, nobody(randomUUID()), "FY-4")).toBeNull();

    const same = await costLine(a, { invoiceNumber: "fy-4", vendor: "", shipmentId: first.shipmentId, category: "thc" });
    const other = await costLine(a, { invoiceNumber: "FY-4", vendor: "" });
    await repo.sync(a, { shipmentIds: [same.shipmentId, other.shipmentId] }, ORIGIN);
    expect((await line(same.id)).supplierInvoiceId).toBe(old);
    expect((await line(other.id)).supplierInvoiceId).not.toBe(old);
    expect(await invoicesOf(a)).toHaveLength(2);
  });
});

describe("the Expected tab's lines and their totals", () => {
  it("are estimates and real costs with no invoice number, on jobs and master jobs, added up over all of them", async () => {
    const a = randomUUID();
    const shipmentId = randomUUID();
    const none = { realAmount: null, received: false, receivedAt: null };
    await costLine(a, { shipmentId, ...none, estAmount: "10.00", estQty: "2", estCurrency: "EUR" });
    await costLine(a, { shipmentId, realAmount: "7.00" });
    await costLine(a, { shipmentId, realAmount: "9.00", paidOn: "2026-10-01" }); // paid already
    await costLine(a, { shipmentId, invoiceNumber: "E-1" });
    const ml = await masterLine(a, { realAmount: null, estAmount: "5000.00", estCurrency: "EUR" });
    expect(await repo.expectedLines(a, 10)).toHaveLength(2);
    expect((await repo.expectedMasterLines(a, 10)).map((l) => l.id)).toEqual([ml.id]);
    expect(await repo.expectedGroups(a)).toEqual({
      jobs: [{ ownerId: shipmentId, currency: "EUR", fromTrucking: false, amount: "27.00", lines: 2 }],
      masters: [{ ownerId: ml.masterJobId, currency: "EUR", fromTrucking: false, amount: "5000.00", lines: 1 }],
    });
  });
});

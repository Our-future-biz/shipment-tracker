import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, asc, eq, isNull } from "drizzle-orm";

const houses = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({
  quotes: {},
  customers: { customerGet: vi.fn(async () => ({ customer: { roles: ["carrier"] } })) },
  auth: { userLookup: vi.fn(async () => ({ users: [] })) },
  shipments: { _internalMasterJobHouses: houses, _internalShipmentBasics: vi.fn(async () => ({ shipments: [] })) },
  trucking: {},
  fx: { fxRatesOn: vi.fn(async () => ({ rates: [{ currency: "EUR", rate: 25 }] })) },
}));
vi.mock("../../../../lib/shipmentRefs", () => ({ assertShipmentExists: vi.fn(async () => ({ jobNumber: "CZ00000001" })) }));

import { db } from "../../db/db";
import { masterJobCostService } from "../../services/masterJobCost.service";
import { masterJobInvoiceService } from "../../services/masterJobInvoice.service";
import { supplierInvoiceRepository } from "../../repositories/supplierInvoice.repository";
import { truckingLinesRepository } from "../../repositories/truckingLines.repository";
import { invoiceCostTable as c } from "../../schemas/invoiceCost.schema";
import { masterJobCostTable as m } from "../../schemas/masterJobCost.schema";
import { supplierInvoiceTable as si } from "../../schemas/supplierInvoice.schema";
import type { MasterJobInvoiceInput } from "../../interfaces/interfaces";

// A supplier's invoice read for a master job (Council Outlay 17, R1): its real cost goes onto the master job's own line,
// is one invoice of the supplier on Accounts Payable, and reaches the shipments once, with the split.
// Each test works in a company of its own. Runs only under `encore test`
// (INVOICING_DB_TESTS=1 encore test services/invoicing/tests/db).

const MSC = "5b1c9c1e-7f0e-4a7e-9d6c-0f3a1b2c3d4e";
let company = "";
let mj = "";
let [a, b] = ["", ""];

beforeEach(() => {
  [company, mj, a, b] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  houses.mockReset().mockResolvedValue({
    houses: [
      { shipmentId: a, jobNumber: "CZ00000001", freightTon: 1 },
      { shipmentId: b, jobNumber: "CZ00000002", freightTon: 1 },
    ],
    byChargeableWeight: false,
  });
});

const input = (over: Partial<MasterJobInvoiceInput> = {}): MasterJobInvoiceInput => ({
  category: "ocean_freight", total: "1200.00", currency: "EUR", invoiceNumber: "MSC-77", vendor: "MSC", splitMethod: "wm", supplierCustomerId: MSC, requireSupplier: true, ...over,
});
const post = (over: Partial<MasterJobInvoiceInput> = {}, on = mj, role?: string) => masterJobInvoiceService.post(company, on, input(over), "", role);
const addLine = async (over: Partial<typeof m.$inferInsert> = {}) =>
  (await db.insert(m).values({ companyId: company, masterJobId: mj, category: "ocean_freight", vendor: "MSC", estAmount: "1000.00", estCurrency: "EUR", realCurrency: "EUR", ...over }).returning())[0]!;
const lines = async () =>
  (await db.select().from(m).where(and(eq(m.companyId, company), isNull(m.deletedAt))).orderBy(asc(m.sortOrder), asc(m.createdAt))).map((l) => [l.estAmount, l.realAmount, l.invoiceNumber]);
const rowsOf = async (shipmentId: string) =>
  (await db.select().from(c).where(and(eq(c.companyId, company), eq(c.shipmentId, shipmentId), isNull(c.deletedAt)))).map((r) => [r.estAmount, r.realAmount, r.invoiceNumber]);
const invoices = async () => db.select().from(si).where(and(eq(si.companyId, company), isNull(si.deletedAt)));

describe("an invoice read for a master job", () => {
  it("goes onto the estimate's own line and reaches each shipment once, with the split", async () => {
    const line = await addLine({ estQty: "2.00", estAmount: "500.00" });
    await masterJobCostService.process(company, mj);
    expect(await rowsOf(a)).toEqual([["500.00", null, ""]]);
    const done = await post({ totalNet: "1200.00", vatAmount: "0", totalGross: "1200.00", issueDate: "2026-12-20" });
    expect(done).toMatchObject({ ontoLineId: line.id, choose: false });
    expect(done.parts.map((p) => p.amount)).toEqual(["600.00", "600.00"]);
    expect(await lines()).toEqual([["500.00", "1200.00", "MSC-77"]]);
    // Nothing reaches the shipments before the split is processed.
    expect(await rowsOf(a)).toEqual([["500.00", null, ""]]);
    await masterJobCostService.process(company, mj);
    // One row each: its real part is what counts. It used to be 500 of the estimate and 600 more beside it.
    expect(await rowsOf(a)).toEqual([["500.00", "600.00", "MSC-77"]]);
    expect(await rowsOf(b)).toEqual([["500.00", "600.00", "MSC-77"]]);
    const [invoice, ...more] = await invoices();
    expect(more).toEqual([]);
    expect(invoice).toMatchObject({ id: done.supplierInvoiceId, supplierCustomerId: MSC, supplierKey: `c:${MSC}`, invoiceNumber: "MSC-77", kind: "invoice", totalNet: "1200.00", totalGross: "1200.00", issueDate: "2026-12-20", status: "booked" });
  });

  it("comes as a new line where the charge has none, and a second invoice of the charge beside the first", async () => {
    expect((await post()).ontoLineId).toBeTruthy();
    expect(await lines()).toEqual([[null, "1200.00", "MSC-77"]]);
    await post({ invoiceNumber: "MSC-78", total: "50.00" });
    expect(await lines()).toEqual([[null, "1200.00", "MSC-77"], [null, "50.00", "MSC-78"]]);
    expect(await invoices()).toHaveLength(2);
  });

  it("joins the invoice its supplier has of the number already, with the line it is on", async () => {
    const own = randomUUID();
    await db.insert(c).values({ companyId: company, shipmentId: own, category: "customs", vendor: "MSC", supplierCustomerId: MSC, realAmount: "10.00", realCurrency: "EUR", invoiceNumber: "MSC-77" });
    await supplierInvoiceRepository.sync(company, { shipmentIds: [own] }, { source: "typed" });
    const [first] = await invoices();
    await expect(post()).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("booked already on another job") });
    expect(await lines()).toEqual([]);
    const done = await post({ allowRepeat: true });
    expect(done.supplierInvoiceId).toBe(first!.id);
    expect(await invoices()).toHaveLength(1);
  });

  it("is refused onto a paid invoice of its supplier, and sends an approved one back to be approved", async () => {
    const own = randomUUID();
    await db.insert(c).values({ companyId: company, shipmentId: own, category: "customs", vendor: "MSC", supplierCustomerId: MSC, realAmount: "10.00", realCurrency: "EUR", invoiceNumber: "MSC-77" });
    await supplierInvoiceRepository.sync(company, { shipmentIds: [own] }, { source: "typed" });
    const [first] = await invoices();
    await db.update(si).set({ status: "approved", decidedAt: new Date(), paidOn: "2026-12-29" }).where(eq(si.id, first!.id));
    await expect(post({ allowRepeat: true })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("marked paid already") });
    expect(await lines()).toEqual([]);
    await db.update(si).set({ paidOn: null }).where(eq(si.id, first!.id));
    await post({ allowRepeat: true });
    expect(await invoices()).toEqual([expect.objectContaining({ id: first!.id, status: "booked" })]);
  });

  it("read twice is refused the second time, one after the other or at the same moment", async () => {
    for (let i = 0; i < 4; i++) {
      mj = randomUUID();
      const invoiceNumber = `TWICE-${i}`;
      const done = await Promise.allSettled([post({ invoiceNumber }), post({ invoiceNumber })]);
      expect(done.map((d) => d.status).sort()).toEqual(["fulfilled", "rejected"]);
      await expect(post({ invoiceNumber })).rejects.toMatchObject({ message: expect.stringContaining("booked already on this master job under the same charge") });
      // Two people posting it to two master jobs at once: one of them.
      const other = `BOTH-${i}`;
      const both = await Promise.allSettled([post({ invoiceNumber: other }), post({ invoiceNumber: other }, randomUUID())]);
      expect(both.map((d) => d.status).sort()).toEqual(["fulfilled", "rejected"]);
    }
  });

  it("onto a real cost typed without its number is asked, then replaces it or comes beside it as said", async () => {
    const typed = await addLine({ realAmount: "1180.00" });
    expect(await post({ dryRun: true })).toMatchObject({ choose: true, ontoLineId: null, lines: [expect.objectContaining({ id: typed.id, real: "1180.00" })] });
    await expect(post()).rejects.toMatchObject({ code: "failed_precondition" });
    expect(await lines()).toEqual([["1000.00", "1180.00", ""]]);
    await post({ ontoLineId: typed.id });
    expect(await lines()).toEqual([["1000.00", "1200.00", "MSC-77"]]);
    // The line has its invoice now: nothing more goes onto it.
    await expect(post({ ontoLineId: typed.id, invoiceNumber: "MSC-78" })).rejects.toMatchObject({ code: "aborted" });
  });

  it("says what it comes to before it is posted, and writes nothing", async () => {
    await addLine();
    await db.insert(c).values({ companyId: company, shipmentId: a, category: "ocean_freight", realAmount: "300.00", realQty: "2.00", realCurrency: "EUR", invoiceNumber: "MSC-77", vendor: "MSC" });
    const dry = await post({ dryRun: true, excludedShipmentIds: [b], requireSupplier: true, supplierCustomerId: undefined });
    expect(dry).toMatchObject({ repeated: false, bookedElsewhere: true, supplierInvoiceId: null });
    expect(dry.parts).toEqual([
      { shipmentId: a, amount: "1200.00", billed: false, byTrucking: false, own: [{ realAmount: "600.00", realCurrency: "EUR", invoiceNumber: "MSC-77" }] },
      { shipmentId: b, amount: null, billed: false, byTrucking: false, own: [] },
    ]);
    expect(await lines()).toEqual([["1000.00", null, ""]]);
    expect(await invoices()).toEqual([]);
  });

  it("gives a Short-shipped shipment no part, and leaves it on the line as it was for when it is back in the box", async () => {
    const box = (leftBehind: boolean) => ({ houses: [{ shipmentId: a, jobNumber: "CZ00000001", freightTon: 1 }, { shipmentId: b, jobNumber: "CZ00000002", freightTon: 1, leftBehind }], byChargeableWeight: false });
    const out = async () => (await db.select().from(m).where(eq(m.masterJobId, mj))).map((l) => l.excludedShipmentIds);
    houses.mockResolvedValue(box(true));
    await addLine();
    expect((await post()).parts.map((p) => p.amount)).toEqual(["1200.00", null]);
    expect(await out()).toEqual([[]]);
    // Back in the box, the split shares the invoice with it.
    houses.mockResolvedValue(box(false));
    await masterJobCostService.process(company, mj);
    expect((await rowsOf(b)).map((r) => r[1])).toEqual(["600.00"]);
  });

  it("keeps a Short-shipped shipment out of the line it was taken out of by hand", async () => {
    houses.mockResolvedValue({ houses: [{ shipmentId: a, jobNumber: "CZ00000001", freightTon: 1 }, { shipmentId: b, jobNumber: "CZ00000002", freightTon: 1, leftBehind: true }], byChargeableWeight: false });
    await addLine({ excludedShipmentIds: [b] });
    await post();
    expect((await db.select().from(m).where(eq(m.masterJobId, mj))).map((l) => l.excludedShipmentIds)).toEqual([[b]]);
  });

  it("stays on the master job when all its shipments are cancelled, and is shared once one is back", async () => {
    const of = (cancelled: boolean) => ({ houses: [{ shipmentId: a, jobNumber: "CZ00000001", freightTon: 1, cancelled }, { shipmentId: b, jobNumber: "CZ00000002", freightTon: 1, cancelled: true }], byChargeableWeight: false });
    houses.mockResolvedValue(of(true));
    await addLine({ excludedShipmentIds: [b] });
    const asked = await post({ dryRun: true });
    expect(asked.parts.map((p) => [p.amount, p.billed])).toEqual([[null, false], [null, false]]);
    const done = await post();
    expect(done.supplierInvoiceId).toBeTruthy();
    expect(await lines()).toEqual([["1000.00", "1200.00", "MSC-77"]]);
    // The one taken out by hand stays out, for when it is not cancelled any more.
    expect((await db.select().from(m).where(eq(m.masterJobId, mj))).map((l) => l.excludedShipmentIds)).toEqual([[b]]);
    await masterJobCostService.process(company, mj).catch(() => undefined);
    expect([await rowsOf(a), await rowsOf(b)]).toEqual([[], []]);
    houses.mockResolvedValue(of(false));
    await masterJobCostService.process(company, mj);
    expect((await rowsOf(a)).map((r) => r[1])).toEqual(["1200.00"]);
    expect(await rowsOf(b)).toEqual([]);
  });

  it("says Trucking keeps the cost only when it is this invoice's own, not another line's", async () => {
    await addLine();
    await addLine({ category: "road_freight", vendor: "Haulier", realAmount: "90.00" });
    vi.spyOn(truckingLinesRepository, "keptBuyingCodes").mockResolvedValueOnce(new Set([`${a} road_freight`]));
    const dry = await post({ dryRun: true });
    expect(dry.parts.map((p) => [p.amount, p.byTrucking])).toEqual([["600.00", false], ["600.00", false]]);
  });

  it("takes a charged-on cost off a customer's billing by a manager only", async () => {
    await addLine({ category: "container_demurrage", chargeOn: true });
    await masterJobCostService.process(company, mj);
    const onto = (over: Partial<MasterJobInvoiceInput>, role: string) => post({ category: "container_demurrage", ...over }, mj, role);
    await expect(onto({ excludedShipmentIds: [b] }, "user")).rejects.toMatchObject({ code: "permission_denied" });
    expect(await lines()).toEqual([["1000.00", null, ""]]);
    expect(await invoices()).toEqual([]);
    await onto({ excludedShipmentIds: [b] }, "manager");
    expect(await lines()).toEqual([["1000.00", "1200.00", "MSC-77"]]);
  });

  it("goes onto a charged-on cost by anybody when the shipments left out never carried it", async () => {
    const box = { containerNumber: "MSKU1234565", freightTon: 1 };
    houses.mockResolvedValue({ houses: [{ shipmentId: a, jobNumber: "CZ00000001", freightTon: 1, containers: [box] }, { shipmentId: b, jobNumber: "CZ00000002", freightTon: 1, containers: [] }], byChargeableWeight: false });
    await addLine({ category: "container_demurrage", chargeOn: true, containerNumber: box.containerNumber });
    await masterJobCostService.process(company, mj);
    await post({ category: "container_demurrage", excludedShipmentIds: [b] }, mj, "user");
    expect(await lines()).toEqual([["1000.00", "1200.00", "MSC-77"]]);
  });

  it("keeps a line taken out of the split on the master job", async () => {
    await addLine({ inSplit: false });
    const done = await post();
    expect(done.parts.map((p) => p.amount)).toEqual([null, null]);
    await masterJobCostService.process(company, mj);
    expect(await rowsOf(a)).toEqual([]);
  });

  it("is refused without a supplier, a number, an amount above 0, or with every shipment left out", async () => {
    await expect(post({ supplierCustomerId: undefined })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(post({ invoiceNumber: " " })).rejects.toMatchObject({ code: "invalid_argument" });
    for (const total of ["0", "-5.00", "x"]) await expect(post({ total })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(post({ excludedShipmentIds: [a, b] })).rejects.toMatchObject({ code: "failed_precondition" });
    expect(await lines()).toEqual([]);
  });

  it("onto the line of one container goes to its shipments, at least one of them", async () => {
    const box = { containerNumber: "MSKU1234565", freightTon: 1 };
    houses.mockResolvedValue({ houses: [{ shipmentId: a, jobNumber: "CZ00000001", freightTon: 1, containers: [box] }, { shipmentId: b, jobNumber: "CZ00000002", freightTon: 1, containers: [] }], byChargeableWeight: false });
    await addLine({ containerNumber: box.containerNumber });
    const seen = await post({ dryRun: true });
    expect(seen.lines).toMatchObject([{ containerNumber: box.containerNumber }]);
    expect(seen.parts.map((p) => p.amount)).toEqual(["1200.00", null]);
    for (const dryRun of [true, false]) await expect(post({ excludedShipmentIds: [a], dryRun })).rejects.toMatchObject({ code: "failed_precondition" });
    await post({ excludedShipmentIds: [b] });
    expect(await lines()).toEqual([["1000.00", "1200.00", "MSC-77"]]);
  });

  it("leaves no line on a master job deleted while it was posted", async () => {
    houses.mockResolvedValueOnce({ houses: [{ shipmentId: a, jobNumber: "CZ00000001", freightTon: 1 }], byChargeableWeight: false });
    const { APIError } = await import("encore.dev/api");
    houses.mockRejectedValueOnce(APIError.notFound("Master job not found"));
    await expect(post()).rejects.toMatchObject({ code: "not_found" });
    expect(await lines()).toEqual([]);
  });
});

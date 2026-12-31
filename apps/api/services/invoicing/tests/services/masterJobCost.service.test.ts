import { beforeEach, describe, expect, it, vi } from "vitest";

// A master job's Costs Breakdown run for real - the split, which shipment carries what, and the
// rows handed to the write - against stand-ins for the shipments service and the repositories.
// Accounts Payable's record is matched after each cost write (services/supplierInvoice): stood in for here.
vi.mock("../../services/supplierInvoice.service", () => ({ supplierInvoiceService: { beforeLineChange: vi.fn(async () => undefined), afterLineWrite: vi.fn(async () => []) } }));
vi.mock("../../repositories/supplierInvoice.repository", () => ({
  supplierInvoiceRepository: { byId: vi.fn(async () => null), withNumbers: vi.fn(async () => []), costLinesOf: vi.fn(async () => []), masterLinesOf: vi.fn(async () => []), linesOfNumber: vi.fn(async () => []), idOf: vi.fn(async () => null), fillFromReading: vi.fn(async () => undefined), sharesFollowPaid: vi.fn(async () => undefined), paidDays: vi.fn(async () => new Map<string, string>()) },
}));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("../../repositories/invoice.repository", () => ({ invoiceRepository: {} }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const houses = vi.hoisted(() => vi.fn());
const basics = vi.hoisted(() => vi.fn());
const masterBasics = vi.hoisted(() => vi.fn());
const ratesOn = vi.hoisted(() => vi.fn());
const userLookup = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({ shipments: { _internalMasterJobHouses: houses, _internalShipmentBasics: basics, _internalMasterJobBasics: masterBasics }, fx: { fxRatesOn: ratesOn }, auth: { userLookup } }));
const costs = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), createAfter: vi.fn(), addedLine: vi.fn(), masterJobsCarriedBy: vi.fn(), get: vi.fn(), update: vi.fn(), softDelete: vi.fn(), replaceSplitRows: vi.fn(), splitState: vi.fn(), dropSplitRowsOutside: vi.fn(), billedStanding: vi.fn(), createFirst: vi.fn(), getHeld: vi.fn(), soldAtCost: vi.fn(), carriedRefs: vi.fn() }));
const told = vi.hoisted(() => vi.fn());
vi.mock("../../services/costHistory.service", () => ({ tellMasterJobCostHistory: told }));
vi.mock("../../repositories/masterJobCost.repository", () => ({ masterJobCostRepository: costs }));
const lines = vi.hoisted(() => ({ quoteStandingOf: vi.fn() }));
/** The shipments priced from a quote, no charge of theirs brought by a share yet. */
const pricedFromQuote = (...ids: string[]) => lines.quoteStandingOf.mockResolvedValue({ priced: new Set(ids), estimates: [], brought: new Set() });
vi.mock("../../repositories/invoiceCost.repository", () => ({ invoiceCostRepository: lines }));
const trucking = vi.hoisted(() => ({ keptBuyingCodes: vi.fn() }));
vi.mock("../../repositories/truckingLines.repository", () => ({ truckingLinesRepository: trucking }));
const keptByTrucking = vi.hoisted(() => vi.fn());
// What a shipment's selling rows taken away owe its statuses (services/sellingStatusFollow): a hook per shipment, sent after the write.
const follow = vi.hoisted(() => ({ steps: [] as string[], afterSet: vi.fn(async () => undefined) }));
vi.mock("../../services/sellingStatusFollow", () => ({
  statusesFollow: (_companyId: string, shipmentId: string) => {
    follow.steps.push(`hook for ${shipmentId}`);
    return { after: vi.fn(), afterSet: follow.afterSet, deliver: async () => void follow.steps.push(`deliver ${shipmentId}`) };
  },
}));
const supplier = vi.hoisted(() => ({ check: vi.fn(), live: vi.fn() }));
// The cleaning of a buying line is the shipment's own (tested there); here it passes the fields on.
vi.mock("../../services/invoicing.service", () => ({
  assertNotKeptByTrucking: keptByTrucking,
  buyingChanges: (input: Record<string, unknown>) => ({ ...input }),
  assertSupplierCompany: supplier.check,
  unlinkOnVendorChange: (current: { vendor: string }, changes: { vendor?: string; supplierCustomerId?: string | null }) =>
    changes.vendor !== undefined && changes.supplierCustomerId === undefined && changes.vendor !== current.vendor ? { supplierCustomerId: null } : {},
  withLiveSuppliers: supplier.live,
}));

import { APIError } from "../../../../lib/tests/encoreApi.stub";
import type { SplitRowValues } from "../../repositories/masterJobCost.repository";
import { masterJobCostService } from "../../services/masterJobCost.service";
import { supplierInvoiceService } from "../../services/supplierInvoice.service";
import { supplierInvoiceRepository } from "../../repositories/supplierInvoice.repository";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const MASTER = "3d55a500-d6f8-4def-8e95-82e77493cabb";
const LINE = "9a1c6f8e-2b7d-4c1e-8f3a-5d6b7c8e9f01";

const HOUSES = [
  { shipmentId: "s1", jobNumber: "CZ00000021", freightTon: 2 },
  { shipmentId: "s2", jobNumber: "CZ00000022", freightTon: 1 },
];
const line = (over: Record<string, unknown> = {}) => ({
  id: LINE, masterJobId: MASTER, category: "ocean_freight", description: "", vendor: "Maersk", estQty: null, estAmount: "300.00",
  estCurrency: "EUR", realQty: null, realAmount: "330.00", realCurrency: "EUR", invoiceNumber: "", received: false, splitMethod: "wm",
  inSplit: true, excludedShipmentIds: [], supplierCustomerId: null, supplierInvoiceId: null, containerNumber: "", chargeOn: false, sortOrder: 0, ...over,
});

/** The supplier invoice every write of a line is held to, as line() has it. */
const ON_NO_INVOICE = { supplierInvoiceId: null, invoiceNumber: "" };

// The rows the re-split writes: worked out by the callback the repository runs under its lock.
let written: SplitRowValues[] = [];
// The shipments it takes the locks of first.
let locked: string[] = [];

beforeEach(() => {
  vi.resetAllMocks();
  supplier.live.mockImplementation(async (rows: unknown[]) => rows);
  written = [];
  houses.mockResolvedValue({ houses: HOUSES });
  costs.list.mockResolvedValue([line()]);
  costs.create.mockResolvedValue(line({ id: "new" }));
  costs.replaceSplitRows.mockImplementation(async (_company: string, _master: string, prepare: () => Promise<{ shipmentIds: string[]; rows: (tx: unknown) => Promise<SplitRowValues[]> }>, after?: (tx: unknown) => Promise<void>) => {
    const { shipmentIds, rows } = await prepare();
    locked = shipmentIds;
    written = await rows("tx");
    await after?.("tx");
    return true;
  });
  costs.splitState.mockResolvedValue({ written: 0, inSync: false });
  costs.billedStanding.mockResolvedValue({ carried: [], billed: new Set() });
  costs.soldAtCost.mockResolvedValue([]);
  costs.carriedRefs.mockResolvedValue([]);
  pricedFromQuote();
  trucking.keptBuyingCodes.mockResolvedValue(new Set());
  ratesOn.mockResolvedValue({ rates: [{ currency: "EUR", rate: 25 }] });
  userLookup.mockResolvedValue({ users: [{ id: "u1", email: "clerk@test.cz" }] });
  vi.mocked(supplierInvoiceRepository.paidDays).mockResolvedValue(new Map());
});

describe("processing a master job's split", () => {
  it("writes each shipment's share of every line by W/M, tagged with the line, after the shipment's own lines", async () => {
    const view = await masterJobCostService.process(COMPANY, MASTER);
    expect(written).toEqual([
      expect.objectContaining({ shipmentId: "s1", estAmount: "200.00", realAmount: "220.00", sourceMasterJobRef: `master:${MASTER}:${LINE}`, lineSort: 0 }),
      expect.objectContaining({ shipmentId: "s2", estAmount: "100.00", realAmount: "110.00", sourceMasterJobRef: `master:${MASTER}:${LINE}`, lineSort: 0 }),
    ]);
    // The view answers the shares exactly as they were written.
    expect(view.shares).toEqual([
      { lineId: LINE, shipmentId: "s1", est: "200.00", real: "220.00" },
      { lineId: LINE, shipmentId: "s2", est: "100.00", real: "110.00" },
    ]);
  });

  it("gives a shipment priced from a quote the real part only, and nothing of a line that has only an estimate", async () => {
    pricedFromQuote("s2");
    costs.list.mockResolvedValue([line(), line({ id: "estimate-only", category: "seal_fee", realAmount: null, sortOrder: 1 })]);
    await masterJobCostService.process(COMPANY, MASTER);
    expect(written.map((r) => [r.shipmentId, r.sourceMasterJobRef?.endsWith(LINE) ? "line" : "estimate-only", r.estAmount, r.realAmount])).toEqual([
      ["s1", "line", "200.00", "220.00"],
      ["s2", "line", null, "110.00"],
      ["s1", "estimate-only", "200.00", null],
    ]);
  });

  // The quote's estimate no longer counts once a part of its charge is real, so the rest of the charge is the master job's.
  it("gives it the lines of a charge still estimated too, once one of them has its real cost", async () => {
    pricedFromQuote("s2");
    costs.list.mockResolvedValue([line(), line({ id: "second-box", realAmount: null, sortOrder: 1 })]);
    await masterJobCostService.process(COMPANY, MASTER);
    expect(written.filter((r) => r.shipmentId === "s2").map((r) => [r.estAmount, r.realAmount])).toEqual([[null, "110.00"], ["100.00", null]]);
  });

  it("leaves out the share of a shipment whose cost of that code Trucking keeps (the haulier's cost would count twice)", async () => {
    costs.list.mockResolvedValue([line({ category: "road_freight" })]);
    // A "pickup" Trucking keeps is the same haulier cost as "road_freight".
    trucking.keptBuyingCodes.mockResolvedValue(new Set(["s1 pickup"]));
    await masterJobCostService.process(COMPANY, MASTER);
    expect(written.map((r) => r.shipmentId)).toEqual(["s2"]);
  });

  it("writes no rows when there is nothing to split by, so the shares that were there go", async () => {
    houses.mockResolvedValue({ houses: [{ ...HOUSES[0]!, freightTon: 0 }] });
    await masterJobCostService.process(COMPANY, MASTER);
    expect(costs.replaceSplitRows).toHaveBeenCalledTimes(1);
    expect(written).toEqual([]);
  });

  // It holds the master job's locks on one connection: a second one asked for under them can be waited for by all.
  it("reads all it works the split out of in the write's own transaction", async () => {
    await masterJobCostService.process(COMPANY, MASTER);
    for (const read of [costs.list, costs.billedStanding, lines.quoteStandingOf, trucking.keptBuyingCodes, vi.mocked(supplierInvoiceRepository.paidDays)]) {
      expect(read.mock.calls[0]!.at(-1)).toBe("tx");
    }
  });

  it("is told in the history once it wrote something, not when processed again with nothing changed", async () => {
    await masterJobCostService.process(COMPANY, MASTER);
    expect(told).toHaveBeenCalledExactlyOnceWith(COMPANY, MASTER, [{ what: "split", before: "", after: "Carried by 2 shipments" }]);
    told.mockClear();
    costs.replaceSplitRows.mockResolvedValue(false);
    await masterJobCostService.process(COMPANY, MASTER);
    expect(told).not.toHaveBeenCalled();
  });

  it("is refused while a shipment has a part of a cost whose container no shipment is in, so none is deleted for a number that does not match", async () => {
    houses.mockResolvedValue({ houses: [{ ...HOUSES[0]!, containers: [{ containerNumber: "MSKU1234565", freightTon: 2 }] }, HOUSES[1]!] });
    const lost = { category: "container_demurrage", containerNumber: "MSKU1234566" };
    costs.list.mockResolvedValue([line(), line({ id: "lost", ...lost })]);
    costs.carriedRefs.mockResolvedValue([{ shipmentId: "s1", ref: `master:${MASTER}:lost` }]);
    await expect(masterJobCostService.process(COMPANY, MASTER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/^Container demurrage .*is a cost of container MSKU1234566, which no shipment/i) });
    expect(written).toEqual([]);
    // No shipment has a part of it, or only one that is billed and keeps it, or one that left: the other costs are processed.
    for (const [parts, billed] of [[[LINE], []], [["lost"], ["s1"]], [[], []]] as const) {
      costs.carriedRefs.mockResolvedValue([...parts.map((id) => ({ shipmentId: "s1", ref: `master:${MASTER}:${id}` })), { shipmentId: "gone", ref: `master:${MASTER}:lost` }]);
      costs.billedStanding.mockResolvedValue({ carried: [], billed: new Set(billed) });
      await masterJobCostService.process(COMPANY, MASTER);
      expect([...new Set(written.map((r) => r.sourceMasterJobRef))]).toEqual([`master:${MASTER}:${LINE}`]);
    }
    costs.billedStanding.mockResolvedValue({ carried: [], billed: new Set() });
    costs.carriedRefs.mockResolvedValue([{ shipmentId: "s1", ref: `master:${MASTER}:lost` }]);
    // Nothing of it goes to a shipment anyway: out of the split, or without an amount.
    for (const over of [{ inSplit: false }, { estAmount: null, realAmount: null }]) {
      costs.list.mockResolvedValue([line(), line({ id: "lost", ...lost, ...over })]);
      await masterJobCostService.process(COMPANY, MASTER);
      expect(written.map((r) => r.shipmentId)).toEqual(["s1", "s2"]);
    }
    // Only a cancelled shipment is in it: the container is there, and nobody carries the cost.
    houses.mockResolvedValue({ houses: [{ ...HOUSES[0]!, cancelled: true, containers: [{ containerNumber: "MSKU1234566", freightTon: 2 }] }, HOUSES[1]!] });
    costs.list.mockResolvedValue([line(lost)]);
    await masterJobCostService.process(COMPANY, MASTER);
    expect(written).toEqual([]);
    // The last shipment left: there is nothing to match, and nothing to write.
    houses.mockResolvedValue({ houses: [] });
    await masterJobCostService.process(COMPANY, MASTER);
    expect(written).toEqual([]);
  });
});

describe("an air master job's costs (Council Outlay 17, R3)", () => {
  it("say they are split by chargeable weight, and are split by what each shipment weighs", async () => {
    houses.mockResolvedValue({ houses: [{ ...HOUSES[0]!, freightTon: 1.6667 }, { ...HOUSES[1]!, freightTon: 2 }], byChargeableWeight: true });
    costs.list.mockResolvedValue([line({ estAmount: null, realAmount: "4000.00" })]);
    const view = await masterJobCostService.view(COMPANY, MASTER);
    expect(view.byChargeableWeight).toBe(true);
    expect(view.shares.map((s) => s.real)).toEqual(["1818.20", "2181.80"]);
    houses.mockResolvedValue({ houses: HOUSES, byChargeableWeight: false });
    expect((await masterJobCostService.view(COMPANY, MASTER)).byChargeableWeight).toBe(false);
  });
});

describe("a billed shipment that left the master job (fault 91)", () => {
  const gone = { lineId: LINE, shipmentId: "gone", est: "100.00", estCurrency: "EUR", real: "30.00", realCurrency: "EUR" };
  beforeEach(() => {
    costs.billedStanding.mockResolvedValue({ carried: [gone], billed: new Set(["gone"]) });
    basics.mockResolvedValue({ shipments: [{ id: "gone", jobNumber: "CZ00000025" }] });
    costs.splitState.mockResolvedValue({ written: 3, inSync: true, sellingOnInvoices: 0, billedKept: ["gone", "s1"] });
  });

  it("keeps its part, and the others get the rest: written as shown", async () => {
    const view = await masterJobCostService.process(COMPANY, MASTER);
    expect(costs.billedStanding).toHaveBeenCalledWith(COMPANY, MASTER, ["s1", "s2"], "tx");
    expect(written.map((r) => [r.shipmentId, r.estAmount, r.realAmount])).toEqual([["s1", "133.33", "200.00"], ["s2", "66.67", "100.00"]]);
    expect(view.shares.map((s) => [s.shipmentId, s.est, s.real])).toEqual(written.map((r) => [r.shipmentId, r.estAmount, r.realAmount]));
  });

  it("is named by its job number with what it carries, apart from the billed ones still linked", async () => {
    costs.billedStanding.mockResolvedValue({ carried: [gone], billed: new Set(["gone", "s1"]) });
    const { split } = await masterJobCostService.view(COMPANY, MASTER);
    expect(split.stillCarried).toEqual([{ shipmentId: "gone", jobNumber: "CZ00000025", shares: [{ lineId: LINE, amount: "30.00", currency: "EUR" }] }]);
    expect(split.billedKept).toEqual(["s1"]);
  });

  it("is still shown when its job number can't be read", async () => {
    basics.mockRejectedValue(new Error("shipments is unreachable"));
    expect((await masterJobCostService.view(COMPANY, MASTER)).split.stillCarried).toEqual([expect.objectContaining({ shipmentId: "gone", jobNumber: "" })]);
  });
});

describe("a billed shipment still on the master job (W2)", () => {
  const HOUSES3 = [...HOUSES, { shipmentId: "s3", jobNumber: "CZ00000023", freightTon: 1 }].map((h) => ({ ...h, freightTon: 1 }));
  const kept = { lineId: LINE, shipmentId: "s1", est: "150.00", estCurrency: "EUR", real: "165.00", realCurrency: "EUR" };
  const inStep = { written: 2, inSync: true, sellingOnInvoices: 0, billedKept: ["s1"] };
  beforeEach(() => {
    houses.mockResolvedValue({ houses: HOUSES3 });
    costs.billedStanding.mockResolvedValue({ carried: [kept], billed: new Set(["s1"]) });
    costs.splitState.mockResolvedValue(inStep);
  });

  it("keeps its part when a third shipment comes, the others split the rest, and it is shown with its own part", async () => {
    const view = await masterJobCostService.process(COMPANY, MASTER);
    expect(locked).toEqual(["s1", "s2", "s3"]);
    expect(written.map((r) => [r.shipmentId, r.estAmount, r.realAmount])).toEqual([["s2", "75.00", "82.50"], ["s3", "75.00", "82.50"]]);
    expect(view.shares).toEqual([
      { lineId: LINE, shipmentId: "s2", est: "75.00", real: "82.50" },
      { lineId: LINE, shipmentId: "s3", est: "75.00", real: "82.50" },
      { lineId: LINE, shipmentId: "s1", est: "150.00", real: "165.00", estCurrency: "EUR", realCurrency: "EUR" },
    ]);
    expect(view.split).toMatchObject({ billed: ["s1"], billedKept: ["s1"], stillCarried: [], onNobody: [], over: [] });
    expect(supplierInvoiceRepository.sharesFollowPaid).toHaveBeenCalledWith("tx", COMPANY, { masterJobId: MASTER });
  });

  it("is compared with what it would get were it not billed, the others with what is written to them", async () => {
    await masterJobCostService.view(COMPANY, MASTER);
    const rows = costs.splitState.mock.calls[0]![2] as SplitRowValues[];
    expect(rows.map((r) => [r.shipmentId, r.realAmount])).toEqual([["s2", "82.50"], ["s3", "82.50"], ["s1", "110.00"]]);
  });

  it("is compared without what a cancelled billed one keeps: crediting its invoice would give it the same part", async () => {
    houses.mockResolvedValue({ houses: [HOUSES3[0], HOUSES3[1], { ...HOUSES3[2], cancelled: true }] });
    costs.billedStanding.mockResolvedValue({
      carried: ["s1", "s2", "s3"].map((shipmentId) => ({ ...kept, shipmentId, est: "100.00", real: "110.00" })),
      billed: new Set(["s1", "s2", "s3"]),
    });
    await masterJobCostService.view(COMPANY, MASTER);
    const rows = costs.splitState.mock.calls[0]![2] as SplitRowValues[];
    expect(rows.map((r) => [r.shipmentId, r.realAmount])).toEqual([["s1", "110.00"], ["s2", "110.00"]]);
  });

  it("tells what is on nobody once all are billed and the line is raised, and what a line lowered or deleted leaves over", async () => {
    houses.mockResolvedValue({ houses: [HOUSES3[0]] });
    expect((await masterJobCostService.view(COMPANY, MASTER)).split).toMatchObject({ onNobody: [{ lineId: LINE, amount: "165.00", currency: "EUR" }], over: [] });
    costs.list.mockResolvedValue([line({ realAmount: "100.00" })]);
    expect((await masterJobCostService.view(COMPANY, MASTER)).split).toMatchObject({ onNobody: [], over: [{ lineId: LINE, amount: "65.00", currency: "EUR" }] });
    costs.list.mockResolvedValue([]);
    expect((await masterJobCostService.view(COMPANY, MASTER)).split).toMatchObject({ onNobody: [], over: [{ lineId: LINE, amount: "165.00", currency: "EUR" }] });
  });

  it("adds up what several billed shipments carry of a deleted line, and calls over a share nothing compares with (W2b)", async () => {
    costs.billedStanding.mockResolvedValue({ carried: [kept, { ...kept, shipmentId: "gone", real: null }], billed: new Set(["s1"]) });
    costs.list.mockResolvedValue([]);
    expect((await masterJobCostService.view(COMPANY, MASTER)).split.over).toEqual([{ lineId: LINE, amount: "315.00", currency: "EUR" }]);

    costs.billedStanding.mockResolvedValue({ carried: [{ ...kept, est: "50.00", real: null }], billed: new Set(["s1"]) });
    costs.list.mockResolvedValue([line({ estAmount: null, realAmount: "2500.00", realCurrency: "CZK" })]);
    expect((await masterJobCostService.view(COMPANY, MASTER)).split.over).toEqual([{ lineId: LINE, amount: "50.00", currency: "EUR" }]);
    costs.list.mockResolvedValue([line({ estAmount: "100.00", realAmount: "2500.00", realCurrency: "CZK" })]);
    expect((await masterJobCostService.view(COMPANY, MASTER)).split.over).toEqual([]);
  });

  it("doesn't pass its quote's estimate on to the others by being billed", async () => {
    costs.billedStanding.mockResolvedValue({ carried: [], billed: new Set(["s1"]) });
    costs.list.mockResolvedValue([line({ realAmount: null })]);
    pricedFromQuote("s1");
    await masterJobCostService.process(COMPANY, MASTER);
    expect(written.map((r) => [r.shipmentId, r.estAmount])).toEqual([["s2", "100.00"], ["s3", "100.00"]]);
  });

  it("is told with all it carries of a line taken out of the split since (fault 137)", async () => {
    costs.list.mockResolvedValue([line({ inSplit: false })]);
    expect((await masterJobCostService.view(COMPANY, MASTER)).split.over).toEqual([{ lineId: LINE, amount: "165.00", currency: "EUR", outOfSplit: true }]);
  });

  it("is named in the order the shipments are listed in, not by its id (fault 138)", async () => {
    houses.mockResolvedValue({ houses: [{ ...HOUSES3[0], shipmentId: "z" }, { ...HOUSES3[1], shipmentId: "a" }] });
    costs.billedStanding.mockResolvedValue({ carried: [], billed: new Set(["a", "z"]) });
    costs.splitState.mockResolvedValue({ ...inStep, billedKept: ["a", "z"] });
    expect((await masterJobCostService.view(COMPANY, MASTER)).split.billedKept).toEqual(["z", "a"]);
  });

  it("is split again as any other once its invoice is credited", async () => {
    costs.billedStanding.mockResolvedValue({ carried: [], billed: new Set() });
    await masterJobCostService.process(COMPANY, MASTER);
    expect(written.map((r) => r.realAmount)).toEqual(["110.00", "110.00", "110.00"]);
  });
});

describe("a line on a supplier invoice (Finance → Accounts Payable)", () => {
  it("comes with its invoice and the day that invoice was paid, so the tab keeps a paid line as paid", async () => {
    const PAID = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6a";
    const OPEN = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6b";
    costs.list.mockResolvedValue([line({ supplierInvoiceId: PAID }), line({ id: "open", supplierInvoiceId: OPEN }), line({ id: "none", supplierInvoiceId: null })]);
    vi.mocked(supplierInvoiceRepository.paidDays).mockResolvedValue(new Map([[PAID, "2026-11-10"]]));
    const view = await masterJobCostService.view(COMPANY, MASTER);
    expect(supplierInvoiceRepository.paidDays).toHaveBeenCalledWith(COMPANY, [PAID, OPEN], undefined);
    expect(view.lines.map((l) => [l.id, l.supplierInvoiceId, l.invoicePaidOn])).toEqual([
      [LINE, PAID, "2026-11-10"],
      ["open", OPEN, null],
      ["none", null, null],
    ]);
  });
});

describe("a share of a line whose supplier invoice is paid (fault 143)", () => {
  const INVOICE = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6a";

  it("is written as received though the line is not ticked, and compared as such", async () => {
    costs.list.mockResolvedValue([line({ supplierInvoiceId: INVOICE }), line({ id: "open" })]);
    vi.mocked(supplierInvoiceRepository.paidDays).mockResolvedValue(new Map([[INVOICE, "2026-12-24"]]));
    await masterJobCostService.process(COMPANY, MASTER);
    expect(written.map((r) => [r.shipmentId, r.received])).toEqual([["s1", true], ["s2", true], ["s1", false], ["s2", false]]);
    expect(costs.splitState.mock.calls[0]![2]).toEqual(written);
  });

  it("follows the line while the invoice is not paid", async () => {
    costs.list.mockResolvedValue([line({ supplierInvoiceId: INVOICE })]);
    await masterJobCostService.process(COMPANY, MASTER);
    expect(written.map((r) => r.received)).toEqual([false, false]);
  });
});

describe("the master job's costs against their estimates", () => {
  it("come with the view, each line and the whole master job, at today's ČNB rates", async () => {
    costs.list.mockResolvedValue([line(), line({ id: "czk", estAmount: "1000.00", estCurrency: "CZK", realAmount: "900.00", realCurrency: "CZK" })]);
    const view = await masterJobCostService.view(COMPANY, MASTER);
    expect(view.vsEstimate).toEqual({ [LINE]: { delta: 30, currency: "EUR" }, czk: { delta: -100, currency: "CZK" } });
    // Two currencies: totalled in CZK (30 EUR at 25 = 750 CZK, less 100 CZK).
    expect(view.totalVsEstimate).toEqual({ delta: 650, currency: "CZK" });
  });

  it("compare lines in one currency only when today's rates can't be read", async () => {
    ratesOn.mockRejectedValue(new Error("fx is unreachable"));
    costs.list.mockResolvedValue([line({ realCurrency: "CZK" })]);
    const view = await masterJobCostService.view(COMPANY, MASTER);
    expect(view.vsEstimate).toEqual({});
    expect(view.totalVsEstimate).toBeNull();
  });
});

describe("a master job's cost lines", () => {
  it("are added only when Trucking keeps the line's code on none of the shipments that would carry a part", async () => {
    keptByTrucking.mockRejectedValueOnce(APIError.failedPrecondition("Job CZ00000021 has its road freight cost from Trucking"));
    await expect(masterJobCostService.add(COMPANY, MASTER, { category: "road_freight" })).rejects.toMatchObject({ code: "failed_precondition" });
    expect(keptByTrucking).toHaveBeenCalledWith(COMPANY, ["s1", "s2"], "road_freight");
    expect(costs.create).not.toHaveBeenCalled();

    await masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight", splitMethod: "shipment" });
    expect(costs.create).toHaveBeenCalledWith(COMPANY, MASTER, { category: "ocean_freight", splitMethod: "shipment", chargeOn: false }, expect.any(Function));
    expect(costs.replaceSplitRows).not.toHaveBeenCalled();
  });

  it("report a line that is not there, an id that is no id included, without writing", async () => {
    await expect(masterJobCostService.update(COMPANY, MASTER, "not-an-id", { vendor: "X" })).rejects.toMatchObject({ code: "not_found" });
    costs.get.mockResolvedValue(null);
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { vendor: "X" })).rejects.toMatchObject({ code: "not_found" });
    costs.softDelete.mockResolvedValue(false);
    await expect(masterJobCostService.remove(COMPANY, MASTER, LINE)).rejects.toMatchObject({ code: "not_found" });
    expect(costs.update).not.toHaveBeenCalled();
    expect(costs.replaceSplitRows).not.toHaveBeenCalled();
  });

  it("refuse a split method other than by W/M or per shipment", async () => {
    await expect(masterJobCostService.add(COMPANY, MASTER, { splitMethod: "weight" as never })).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("the history of a master job's costs (Council Outlay 17, S4)", () => {
  it("is told a line changed and deleted, with the names of the shipments left out of it", async () => {
    told.mockClear();
    const current = line({ excludedShipmentIds: ["s2"] });
    costs.get.mockResolvedValue(current);
    costs.update.mockResolvedValue({ ...current, vendor: "MSC" });
    await masterJobCostService.update(COMPANY, MASTER, LINE, { vendor: "MSC" });
    costs.softDelete.mockResolvedValue(true);
    await masterJobCostService.remove(COMPANY, MASTER, LINE);
    const [changed, deleted] = told.mock.calls.map((c) => c[2][0]);
    expect(changed).toEqual({ what: "line", before: expect.stringMatching(/Maersk.* without CZ00000022$/), after: expect.stringMatching(/MSC.* without CZ00000022$/) });
    expect(deleted).toEqual({ what: "line", before: expect.stringMatching(/ without CZ00000022$/), after: "" });
  });

  it("never stops the money write: a line is changed and told without the names when they can't be read", async () => {
    told.mockClear();
    const current = line({ excludedShipmentIds: ["s2"] });
    costs.get.mockResolvedValue(current);
    costs.update.mockResolvedValue({ ...current, vendor: "MSC" });
    houses.mockRejectedValueOnce(new Error("down"));
    await masterJobCostService.update(COMPANY, MASTER, LINE, { vendor: "MSC" });
    expect(costs.update).toHaveBeenCalledOnce();
    expect(told.mock.calls[0]![2][0].after).toMatch(/MSC.* without a shipment$/);
  });
});

describe("the estimated costs of a copied master job (Council Outlay 17, D22)", () => {
  const FROM = "7a1c6f8e-2b7d-4c1e-8f3a-5d6b7c8e9f01";

  it("are the estimates alone, with their supplier: no real cost, invoice, container or shipment left out", async () => {
    costs.list.mockResolvedValueOnce([line({ invoiceNumber: "F-1", excludedShipmentIds: ["s9"], containerNumber: "MSKU1234565", supplierCustomerId: "c1", chargeOn: true }), line({ estAmount: null })]);
    costs.createFirst.mockResolvedValue([line()]);
    await masterJobCostService.copyEstimates(COMPANY, MASTER, FROM);
    expect(costs.list.mock.calls[0]).toEqual([COMPANY, FROM]);
    expect(costs.createFirst).toHaveBeenCalledExactlyOnceWith(COMPANY, MASTER, [
      { category: "ocean_freight", description: "", vendor: "Maersk", supplierCustomerId: "c1", estQty: null, estAmount: "300.00", estCurrency: "EUR", realCurrency: "EUR", splitMethod: "wm", inSplit: true, chargeOn: true },
    ]);
  });

  it("are refused on a master job that has costs already", async () => {
    costs.list.mockResolvedValueOnce([line()]);
    costs.createFirst.mockResolvedValue(null);
    await expect(masterJobCostService.copyEstimates(COMPANY, MASTER, FROM)).rejects.toMatchObject({ code: "failed_precondition" });
  });
});

describe("choosing the shipments in a line's split", () => {
  beforeEach(() => {
    costs.get.mockResolvedValue(line());
    costs.update.mockResolvedValue(line());
  });

  it("gives a shipment taken out no part, and the others the whole line", async () => {
    costs.list.mockResolvedValue([line({ excludedShipmentIds: ["s1"] })]);
    const view = await masterJobCostService.process(COMPANY, MASTER);
    expect(written).toEqual([expect.objectContaining({ shipmentId: "s2", estAmount: "300.00", realAmount: "330.00" })]);
    expect(view.lines[0]!.excludedShipmentIds).toEqual(["s1"]);
  });

  it("saves the shipments left out, keeping only those linked, and writes nothing to the shipments", async () => {
    await masterJobCostService.update(COMPANY, MASTER, LINE, { excludedShipmentIds: ["s1", "s1", "gone"] });
    expect(costs.update).toHaveBeenCalledWith(LINE, COMPANY, MASTER, { excludedShipmentIds: ["s1"] }, ON_NO_INVOICE, expect.any(Function));
    expect(costs.replaceSplitRows).not.toHaveBeenCalled();
  });

  it("keeps at least one shipment in the split", async () => {
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { excludedShipmentIds: ["s1", "s2"] })).rejects.toMatchObject({ code: "failed_precondition" });
    expect(costs.update).not.toHaveBeenCalled();
  });

  it("keeps a shipment with a W/M in a line split by W/M: one with none would carry nothing", async () => {
    houses.mockResolvedValue({ houses: [HOUSES[0]!, { ...HOUSES[1]!, freightTon: 0 }] });
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { excludedShipmentIds: ["s1"] })).rejects.toMatchObject({ code: "failed_precondition" });
    expect(costs.update).not.toHaveBeenCalled();
    // split per shipment, the one without a W/M carries it
    costs.get.mockResolvedValue(line({ splitMethod: "shipment" }));
    await masterJobCostService.update(COMPANY, MASTER, LINE, { excludedShipmentIds: ["s1"] });
    expect(costs.update).toHaveBeenCalledWith(LINE, COMPANY, MASTER, { excludedShipmentIds: ["s1"] }, ON_NO_INVOICE, expect.any(Function));
  });

  it("doesn't count a cancelled (decision 7) or a Short-shipped shipment as the one that stays in", async () => {
    for (const out of [{ cancelled: true }, { leftBehind: true }]) {
      houses.mockResolvedValue({ houses: [HOUSES[0]!, { ...HOUSES[1]!, ...out }] });
      await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { excludedShipmentIds: ["s1"] })).rejects.toMatchObject({ code: "failed_precondition" });
    }
  });

  // The shipment left out before may be the only one in the container the line is of now.
  it("looks again at those left out before when the container or the way of splitting changes", async () => {
    houses.mockResolvedValue({ houses: [{ ...HOUSES[0]!, containers: [{ containerNumber: "MSKU1234565", freightTon: 2 }] }, { ...HOUSES[1]!, freightTon: 0 }] });
    for (const [excluded, input] of [["s1", { containerNumber: "MSKU1234565" }], ["s1", { splitMethod: "wm" as const }]] as const) {
      costs.get.mockResolvedValue(line({ splitMethod: "shipment", excludedShipmentIds: [excluded] }));
      await expect(masterJobCostService.update(COMPANY, MASTER, LINE, input)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("stays in the split") });
    }
    expect(costs.update).not.toHaveBeenCalled();
  });

  it("refuses a list that is no list", async () => {
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { excludedShipmentIds: "s1" as never })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(costs.update).not.toHaveBeenCalled();
  });

  it("takes a shipment out and puts it back though Trucking keeps its cost: it still gets no share", async () => {
    keptByTrucking.mockRejectedValue(APIError.failedPrecondition("Job CZ00000021 has its ocean freight cost from Trucking"));
    trucking.keptBuyingCodes.mockResolvedValue(new Set(["s1 ocean_freight"]));
    await masterJobCostService.update(COMPANY, MASTER, LINE, { excludedShipmentIds: ["s1"] });
    costs.get.mockResolvedValue(line({ excludedShipmentIds: ["s1"] }));
    const { shares, split } = await masterJobCostService.update(COMPANY, MASTER, LINE, { excludedShipmentIds: [] });
    expect(costs.update).toHaveBeenCalledTimes(2);
    expect(shares.map((s) => s.shipmentId)).toEqual(["s2"]);
    expect(split.elsewhere).toEqual([{ lineId: expect.anything(), shipmentId: "s1", by: "trucking" }]);
  });

  it("checks a new split method over the shipments left in only", async () => {
    costs.get.mockResolvedValue(line({ excludedShipmentIds: ["s1"] }));
    await masterJobCostService.update(COMPANY, MASTER, LINE, { splitMethod: "shipment" });
    expect(keptByTrucking).toHaveBeenCalledWith(COMPANY, ["s2"], "ocean_freight");
  });

  it("takes no shipments out when a line is added", async () => {
    await masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight" });
    expect(costs.create).toHaveBeenCalledWith(COMPANY, MASTER, { category: "ocean_freight", chargeOn: false }, expect.any(Function));
  });
});

describe("better cost lines (Council Outlay 17, M5)", () => {
  beforeEach(() => {
    costs.get.mockResolvedValue(line());
    costs.update.mockResolvedValue(line());
  });
  const written = () => costs.update.mock.lastCall![3];

  it("start charged on for demurrage and detention, unless said otherwise", async () => {
    for (const [input, chargeOn] of [[{ category: "container_detention" }, true], [{ category: "container_demurrage", chargeOn: false }, false], [{ category: "seal_fee", chargeOn: true }, true]] as const) {
      await masterJobCostService.add(COMPANY, MASTER, input);
      expect(costs.create.mock.lastCall![2]).toMatchObject({ chargeOn });
    }
    await masterJobCostService.update(COMPANY, MASTER, LINE, { category: "container_detention" });
    expect(written()).toMatchObject({ chargeOn: true });
    // Ticked by a person on another charge: a new charge leaves it.
    costs.get.mockResolvedValue(line({ chargeOn: true }));
    await masterJobCostService.update(COMPANY, MASTER, LINE, { category: "seal_fee" });
    expect(written()).not.toHaveProperty("chargeOn");
  });

  it("link a supplier of the Customer Database only, and lose the link when another one is typed", async () => {
    await masterJobCostService.update(COMPANY, MASTER, LINE, { vendor: "MSC", supplierCustomerId: "c1" });
    expect(supplier.check).toHaveBeenLastCalledWith("c1", null);
    supplier.check.mockRejectedValueOnce(APIError.invalidArgument("no supplier"));
    await expect(masterJobCostService.add(COMPANY, MASTER, { vendor: "X", supplierCustomerId: "c9" })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(costs.create).not.toHaveBeenCalled();
    costs.get.mockResolvedValue(line({ supplierCustomerId: "c1" }));
    await masterJobCostService.update(COMPANY, MASTER, LINE, { vendor: "Somebody else" });
    expect(written()).toMatchObject({ vendor: "Somebody else", supplierCustomerId: null });
  });

  it("are shared by the shipments in their container, the last of which stays in", async () => {
    houses.mockResolvedValue({ houses: [{ ...HOUSES[0]!, containers: [{ containerNumber: "MSKU1234565", freightTon: 2 }] }, HOUSES[1]!] });
    await masterJobCostService.update(COMPANY, MASTER, LINE, { containerNumber: "msku 123456-5" });
    expect(written()).toMatchObject({ containerNumber: "MSKU1234565" });
    costs.get.mockResolvedValue(line({ containerNumber: "MSKU1234565" }));
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { excludedShipmentIds: ["s1"] })).rejects.toMatchObject({ code: "failed_precondition" });
    costs.list.mockResolvedValue([line({ containerNumber: "MSKU1234565" })]);
    expect((await masterJobCostService.view(COMPANY, MASTER)).shares.map((s) => [s.shipmentId, s.real])).toEqual([["s1", "330.00"]]);
  });
});

describe("a cost charged on to the customers, changed by somebody who is no manager", () => {
  const BOX = "MSKU1234565";
  const charged = (over: Record<string, unknown> = {}) => line({ category: "container_demurrage", chargeOn: true, ...over });
  /** A line's selling row on a shipment, as the split left it. */
  const sold = (shipmentId: string, lineId = LINE) => ({
    id: `${lineId} ${shipmentId}`, shipmentId, category: "container_demurrage", description: "", amount: "110.00", currency: "EUR", sourceMasterJobRef: `master:${MASTER}:${lineId}`, amountOverrideCost: null,
  });
  const inBox = (...ids: string[]) => houses.mockResolvedValue({ houses: HOUSES.map((h) => ({ ...h, containers: ids.includes(h.shipmentId) ? [{ containerNumber: BOX, freightTon: h.freightTon }] : [] })) });
  beforeEach(() => {
    // s1 is in the container, s2 weighs nothing.
    houses.mockResolvedValue({ houses: [{ ...HOUSES[0]!, containers: [{ containerNumber: BOX, freightTon: 2 }] }, { ...HOUSES[1]!, freightTon: 0 }] });
    costs.soldAtCost.mockResolvedValue([sold("s1"), sold("s2")]);
    costs.update.mockImplementation(async (...args: unknown[]) => {
      await (args.at(-1) as (tx: unknown) => Promise<void>)("tx");
      return charged();
    });
    costs.softDelete.mockImplementation(async (...args: unknown[]) => {
      await (args.at(-1) as (tx: unknown) => Promise<void>)("tx");
      return true;
    });
  });
  /** The line as it is, and the master job's others. */
  const has = (now: Record<string, unknown>, ...others: Record<string, unknown>[]) => {
    costs.get.mockResolvedValue(charged(now));
    costs.getHeld.mockResolvedValue(charged(now));
    costs.list.mockResolvedValue([charged(now), ...others]);
  };
  const save = (input: object, role = "user") => masterJobCostService.update(COMPANY, MASTER, LINE, input, "u1", role);
  const remove = (role = "user") => masterJobCostService.remove(COMPANY, MASTER, LINE, "u1", {}, role);
  const refused = { code: "permission_denied" };

  it.each([
    ["another container", { splitMethod: "shipment" }, { containerNumber: BOX }],
    ["another way of splitting it, by which one weighs nothing", { splitMethod: "shipment" }, { splitMethod: "wm" }],
    ["an amount of 0", { splitMethod: "shipment" }, { realAmount: "0" }],
    ["its only amount emptied", { estAmount: null }, { realAmount: "" }],
    ["one more shipment taken out", { splitMethod: "shipment" }, { excludedShipmentIds: ["s1"] }],
    ["out of the split", {}, { inSplit: false }],
    ["no longer charged on", {}, { chargeOn: false }],
    ["a share too small to sell", {}, { realAmount: "0.001" }],
  ])("is refused with %s", async (_what, now, input) => {
    has(now);
    await expect(save(input)).rejects.toMatchObject(refused);
    await expect(save(input, "manager")).resolves.toBeDefined();
  });

  it("is refused deleted, and goes by a manager", async () => {
    has({});
    await expect(remove()).rejects.toMatchObject(refused);
    await expect(remove("manager")).resolves.toBeDefined();
  });

  it.each([
    ["another amount", {}, { realAmount: "400" }],
    ["its real cost emptied while its estimate stays", {}, { realAmount: "" }],
    ["split per shipment too", {}, { splitMethod: "shipment" }],
    ["a shipment that carried nothing of it taken out", {}, { excludedShipmentIds: ["s2"] }],
    ["another description", {}, { description: "5 days" }],
  ])("is saved with %s", async (_what, now, input) => {
    has(now);
    await expect(save(input)).resolves.toBeDefined();
  });

  it.each([
    ["nothing of it is on a shipment's billing", []],
    ["only a shipment that left the master job has it", [sold("gone")]],
  ])("is anybody's to change while %s", async (_what, rows) => {
    has({});
    costs.soldAtCost.mockResolvedValue(rows);
    await expect(save({ chargeOn: false })).resolves.toBeDefined();
    await expect(remove()).resolves.toBeDefined();
  });

  it("is refused when a billed shipment's part leaves the other a share of 0", async () => {
    houses.mockResolvedValue({ houses: HOUSES });
    costs.billedStanding.mockResolvedValue({ carried: [{ lineId: LINE, shipmentId: "s1", est: null, estCurrency: "EUR", real: "300.00", realCurrency: "EUR" }], billed: new Set(["s1"]) });
    has({ estAmount: null, realAmount: "900.00" });
    await expect(save({ realAmount: "300.00" })).rejects.toMatchObject(refused);
    await expect(save({ realAmount: "300.00" }, "manager")).resolves.toBeDefined();
    await expect(save({ realAmount: "600.00" })).resolves.toBeDefined();
  });

  describe("of a container no shipment is in, whose split is not processed", () => {
    beforeEach(() => {
      houses.mockResolvedValue({ houses: [{ ...HOUSES[0]!, containers: [{ containerNumber: BOX, freightTon: 2 }] }, { ...HOUSES[1]!, freightTon: 0 }] });
      has({ containerNumber: "MSKU1234566", estAmount: null, splitMethod: "shipment" });
    });

    it.each([
      ["its amount emptied", { realAmount: "" }],
      ["an amount of 0", { realAmount: "0" }],
      ["no longer charged on", { chargeOn: false }],
      ["out of the split", { inSplit: false }],
      ["a container only one of them is in", { containerNumber: BOX }],
      ["split by a W/M one of them hasn't", { splitMethod: "wm" }],
    ])("is refused with %s", async (_what, input) => {
      await expect(save(input)).rejects.toMatchObject(refused);
      await expect(save(input, "manager")).resolves.toBeDefined();
    });

    it("is refused deleted, and saved with its right container or All containers", async () => {
      await expect(remove()).rejects.toMatchObject(refused);
      await expect(save({ containerNumber: "" })).resolves.toBeDefined();
      inBox("s1", "s2");
      await expect(save({ containerNumber: BOX })).resolves.toBeDefined();
    });
  });

  describe("with a shipment priced from a quote, which carries it only while the charge has a real cost here", () => {
    const SECOND = "5b0e7a52-94c1-4f0a-8d3e-1c2b3a4d5e6f";
    const second = (over: object = {}) => charged({ id: SECOND, realAmount: null, ...over });
    beforeEach(() => pricedFromQuote("s1"));

    it("is refused with its real cost emptied, though its estimate stays", async () => {
      has({});
      await expect(save({ realAmount: "" })).rejects.toThrow("only while the charge has a real cost here");
      await expect(save({ realAmount: "" }, "manager")).resolves.toBeDefined();
      // Another line of the charge has its real cost: the shipment keeps its part of the estimate.
      has({}, second({ realAmount: "50.00" }));
      await expect(save({ realAmount: "" })).resolves.toBeDefined();
    });

    it.each([
      ["its real cost emptied", { realAmount: "" }],
      ["it taken out of the split", { inSplit: false }],
      ["another charge", { category: "seal_fee" }],
    ])("keeps the estimate charged on beside a real cost that is not: refused with %s", async (_what, input) => {
      costs.soldAtCost.mockResolvedValue([sold("s1", SECOND)]);
      has({ chargeOn: false }, second());
      await expect(save(input)).rejects.toThrow("only while the charge has a real cost here");
      costs.soldAtCost.mockResolvedValue([]);
      await expect(save(input)).resolves.toBeDefined();
    });

    it("keeps it with that real cost deleted too", async () => {
      costs.soldAtCost.mockResolvedValue([sold("s1", SECOND)]);
      has({ chargeOn: false }, second());
      await expect(remove()).rejects.toMatchObject(refused);
      await expect(remove("manager")).resolves.toBeDefined();
    });
  });

  it("is judged on the line as it is in the write, not as it was read before", async () => {
    costs.get.mockResolvedValue(charged({ splitMethod: "shipment", excludedShipmentIds: ["s2"] }));
    costs.getHeld.mockResolvedValue(charged({ splitMethod: "shipment" }));
    costs.list.mockResolvedValue([charged({ splitMethod: "shipment" })]);
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { splitMethod: "wm" }, "u1", "user")).rejects.toMatchObject({ code: "permission_denied" });
    expect(costs.getHeld).toHaveBeenCalledWith("tx", LINE, COMPANY, MASTER);
  });
});

describe("two people on one line (decision 1)", () => {
  beforeEach(() => {
    costs.get.mockResolvedValue(line({ realAmount: "1200.00" }));
    costs.update.mockResolvedValue(line());
  });

  it("refuses a real cost typed over a value a colleague has changed since", async () => {
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "1150", was: { realAmount: "1100.00" } })).rejects.toMatchObject({ code: "aborted" });
    expect(costs.update).not.toHaveBeenCalled();
  });

  it("refuses it when only the real cost's currency or quantity moved", async () => {
    await expect(
      masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "1150", was: { realAmount: "1200.00", realCurrency: "USD", realQty: "" } }),
    ).rejects.toMatchObject({ code: "aborted" });
  });

  it("saves one typed over the value as it is, holding the write to it; the same value twice is no conflict", async () => {
    await masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "1150", was: { realAmount: "1200", realCurrency: "EUR", realQty: "" } });
    expect(costs.update).toHaveBeenCalledWith(LINE, COMPANY, MASTER, { realAmount: "1150" }, { realAmount: "1200.00", realCurrency: "EUR", realQty: null, ...ON_NO_INVOICE }, expect.any(Function));
    await masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "1200", was: { realAmount: "1100" } });
    expect(costs.update).toHaveBeenCalledTimes(2);
  });

  it("refuses a change landing between the check and the write, and tells a deleted line apart", async () => {
    costs.update.mockResolvedValue(null);
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "1150", was: { realAmount: "1200" } })).rejects.toMatchObject({ code: "aborted" });
    costs.get.mockResolvedValueOnce(line({ realAmount: "1200.00" })).mockResolvedValueOnce(null);
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "1150", was: { realAmount: "1200" } })).rejects.toMatchObject({ code: "not_found" });
  });

  it("refuses ticks set on an older list of shipments, in whatever order it is told (fault 131)", async () => {
    costs.get.mockResolvedValue(line({ excludedShipmentIds: ["s1"] }));
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { excludedShipmentIds: ["s2"], was: { excludedShipmentIds: [] } })).rejects.toMatchObject({ code: "aborted" });
    houses.mockResolvedValue({ houses: [...HOUSES, { shipmentId: "s3", jobNumber: "CZ00000023", freightTon: 1 }] });
    costs.get.mockResolvedValue(line({ excludedShipmentIds: ["s1", "s3"] }));
    await masterJobCostService.update(COMPANY, MASTER, LINE, { excludedShipmentIds: ["s1"], was: { excludedShipmentIds: ["s3", "s1"] } });
    expect(costs.update).toHaveBeenCalledWith(LINE, COMPANY, MASTER, { excludedShipmentIds: ["s1"] }, { excludedShipmentIds: ["s1", "s3"], ...ON_NO_INVOICE }, expect.any(Function));
  });
});

describe("a line's total has a limit (faults 130, 134)", () => {
  beforeEach(() => {
    costs.get.mockResolvedValue(line({ realAmount: "100.00" }));
    costs.update.mockResolvedValue(line());
  });

  it("refuses a quantity that takes it over, also on a new line, and lets such a line's other fields and its correction through", async () => {
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { realQty: "999999999999" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(masterJobCostService.add(COMPANY, MASTER, { estQty: "2", estAmount: "999999999999" })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(costs.update).not.toHaveBeenCalled();
    expect(costs.create).not.toHaveBeenCalled();

    const high = line({ realAmount: "100.00", realQty: "999999999999.00" });
    costs.get.mockResolvedValue(high);
    costs.list.mockResolvedValue([high]);
    await masterJobCostService.update(COMPANY, MASTER, LINE, { description: "THC" });
    await masterJobCostService.update(COMPANY, MASTER, LINE, { realQty: "1" });
    expect(costs.update).toHaveBeenCalledTimes(2);
    await expect(masterJobCostService.process(COMPANY, MASTER)).rejects.toMatchObject({ code: "failed_precondition" });
  });
});

describe("a cost added while somebody deletes the master job (fault 23)", () => {
  it("is counted in its company without asking Shipments for the master job, which is deleted by then", async () => {
    costs.list.mockResolvedValueOnce([line(), line({ id: "l2" })]);
    houses.mockClear();
    expect(await masterJobCostService.costCount(COMPANY, MASTER)).toBe(2);
    expect(costs.list).toHaveBeenLastCalledWith(COMPANY, MASTER);
    expect(houses).not.toHaveBeenCalled();
  });

  it("is taken off again, and its invoice is not booked", async () => {
    costs.create.mockResolvedValueOnce(line({ id: "new" }));
    houses.mockResolvedValueOnce({ houses: HOUSES }).mockRejectedValueOnce(APIError.notFound("Master job not found"));
    vi.mocked(supplierInvoiceService.afterLineWrite).mockClear();
    await expect(masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight" })).rejects.toMatchObject({ code: "not_found" });
    expect(costs.softDelete).toHaveBeenCalledExactlyOnceWith("new", COMPANY, MASTER);
    expect(supplierInvoiceService.afterLineWrite).not.toHaveBeenCalled();
  });

  it("stays when the master job is there, or can't be read just then", async () => {
    costs.create.mockResolvedValue(line({ id: "new" }));
    await masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight" });
    houses.mockResolvedValueOnce({ houses: HOUSES }).mockRejectedValueOnce(APIError.unavailable("down"));
    await masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight" });
    expect(costs.softDelete).not.toHaveBeenCalled();
  });
});

describe("a line sent again after a lost answer (faults 45, 90)", () => {
  const NEW = "9A1C6F8E-2B7D-4C1E-8F3A-5D6B7C8E9F0A";
  it("is added under the id the page gave it, and only once", async () => {
    await masterJobCostService.add(COMPANY, MASTER, { category: "", lineId: NEW });
    expect(costs.create).toHaveBeenCalledExactlyOnceWith(COMPANY, MASTER, { category: "", id: NEW.toLowerCase(), chargeOn: false }, expect.any(Function));
    costs.addedLine.mockResolvedValue({ id: NEW.toLowerCase(), deletedAt: null });
    await expect(masterJobCostService.add(COMPANY, MASTER, { category: "", lineId: NEW })).resolves.toHaveProperty("lines");
    expect(costs.addedLine).toHaveBeenLastCalledWith(NEW.toLowerCase(), COMPANY, MASTER);
    expect(costs.create).toHaveBeenCalledTimes(1);
  });

  it("is answered by the one that got there first when the two are sent at once", async () => {
    costs.create.mockResolvedValue(null);
    costs.addedLine.mockResolvedValueOnce(null).mockResolvedValue({ id: NEW.toLowerCase(), deletedAt: null });
    await expect(masterJobCostService.add(COMPANY, MASTER, { category: "", lineId: NEW })).resolves.toHaveProperty("lines");
    // An id of another master job's line: refused, never answered as added.
    costs.addedLine.mockResolvedValue(null);
    await expect(masterJobCostService.add(COMPANY, MASTER, { category: "", lineId: NEW })).rejects.toMatchObject({ code: "already_exists" });
  });

  it("is not added again once it was deleted, and an id that is none is refused", async () => {
    costs.addedLine.mockResolvedValue({ id: NEW.toLowerCase(), deletedAt: new Date() });
    await expect(masterJobCostService.add(COMPANY, MASTER, { category: "", lineId: NEW })).rejects.toMatchObject({ code: "already_exists", message: expect.stringContaining("deleted meanwhile") });
    await expect(masterJobCostService.add(COMPANY, MASTER, { category: "", lineId: "7" })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(costs.create).not.toHaveBeenCalled();
  });
});

describe("a copy of a line from a screen a colleague's change is not on yet (fault 44)", () => {
  it("is made of the line as it is stored under the lock, without its invoice", async () => {
    costs.get.mockResolvedValue(line());
    costs.createAfter.mockResolvedValue(line({ id: "copy" }));
    await masterJobCostService.add(COMPANY, MASTER, { category: "", copy: true, afterCostId: LINE });
    const values = costs.createAfter.mock.calls[0]![2] as (line: unknown) => Record<string, unknown>;
    const copied = values(line({ realAmount: "450.00", vendor: "MSC", invoiceNumber: "FV-1", received: true, excludedShipmentIds: ["s1", "gone"] }));
    expect(copied).toMatchObject({ category: "ocean_freight", vendor: "MSC", estAmount: "300.00", realAmount: "450.00", excludedShipmentIds: ["s1"] });
    expect(copied).not.toHaveProperty("invoiceNumber");
    expect(copied).not.toHaveProperty("received");
    expect(copied).not.toHaveProperty("id");
  });

  it("needs the line it is of", async () => {
    await expect(masterJobCostService.add(COMPANY, MASTER, { category: "", copy: true })).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("deleting a line from a screen a colleague's change is not on yet (fault 5)", () => {
  const SHOWN = { realAmount: "330.00", realCurrency: "EUR", invoiceNumber: "" };

  it("is refused with what the line has now, and nothing is deleted", async () => {
    costs.get.mockResolvedValue(line({ realAmount: "1000.00", invoiceNumber: "FV-1" }));
    await expect(masterJobCostService.remove(COMPANY, MASTER, LINE, "u1", SHOWN)).rejects.toMatchObject({
      code: "aborted",
      message: 'this line was changed meanwhile by someone else, so it was not deleted. It has now: Real Cost 1,000.00 EUR, Invoice number "FV-1". Delete it again if it should still go',
    });
    expect(costs.softDelete).not.toHaveBeenCalled();
    expect(supplierInvoiceService.beforeLineChange).not.toHaveBeenCalled();
  });

  it("deletes the line only as it was shown, taking an approval back in the same write", async () => {
    costs.get.mockResolvedValue(line());
    costs.softDelete.mockImplementation(async (...args: unknown[]) => {
      await (args[4] as (tx: unknown) => Promise<void>)("tx");
      return true;
    });
    await masterJobCostService.remove(COMPANY, MASTER, LINE, "u1", SHOWN);
    expect(costs.softDelete).toHaveBeenCalledExactlyOnceWith(LINE, COMPANY, MASTER, { ...SHOWN, ...ON_NO_INVOICE }, expect.any(Function));
    expect(supplierInvoiceService.beforeLineChange).toHaveBeenCalledExactlyOnceWith({ companyID: COMPANY, userID: "u1", email: "clerk@test.cz" }, expect.objectContaining({ id: LINE }), "delete", {}, "tx");
  });

  it("is refused also when the line is changed between the look and the write", async () => {
    costs.get.mockResolvedValueOnce(line()).mockResolvedValueOnce(line({ realAmount: "1000.00" }));
    costs.softDelete.mockResolvedValue(false);
    await expect(masterJobCostService.remove(COMPANY, MASTER, LINE, "u1", SHOWN)).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("Real Cost 1,000.00 EUR") });
    expect(supplierInvoiceService.afterLineWrite).not.toHaveBeenCalled();
    // Deleted by the colleague: it is gone.
    costs.get.mockResolvedValueOnce(line()).mockResolvedValueOnce(null);
    await expect(masterJobCostService.remove(COMPANY, MASTER, LINE, "u1", SHOWN)).rejects.toMatchObject({ code: "not_found" });
  });

  it("deletes as before for a page that does not say what it showed", async () => {
    costs.get.mockResolvedValue(line({ realAmount: "1000.00" }));
    costs.softDelete.mockResolvedValue(true);
    await masterJobCostService.remove(COMPANY, MASTER, LINE);
    expect(costs.softDelete).toHaveBeenCalledWith(LINE, COMPANY, MASTER, ON_NO_INVOICE, expect.any(Function));
  });
});

// The write is held to the invoice Accounts Payable was asked about: one the line came to since is asked about too.
describe("a line that came to another supplier invoice while it was judged", () => {
  const PAID = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6a";
  const askedAbout = () => vi.mocked(supplierInvoiceService.beforeLineChange).mock.calls.map((call) => (call[1] as { supplierInvoiceId?: string | null }).supplierInvoiceId);
  /** As the repository runs a write: Accounts Payable's hook first, then the line, unless it is on another invoice than it was read on. */
  const writes = (written: unknown, refused: unknown, asReadAt: number) => async (...args: unknown[]) => {
    await (args.at(-1) as (tx: unknown) => Promise<void>)("tx");
    return (args[asReadAt] as { supplierInvoiceId: string | null }).supplierInvoiceId === PAID ? written : refused;
  };
  beforeEach(() => {
    costs.get.mockResolvedValueOnce(line()).mockResolvedValue(line({ supplierInvoiceId: PAID }));
    costs.update.mockImplementation(writes(line({ supplierInvoiceId: PAID, realAmount: "400.00" }), null, 4));
    costs.softDelete.mockImplementation(writes(true, false, 3));
  });

  it("is judged again as it is now, once, and written when that one lets it", async () => {
    await masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "400" }, "u1");
    expect(askedAbout()).toEqual([null, PAID]);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("is deleted the same way", async () => {
    await masterJobCostService.remove(COMPANY, MASTER, LINE, "u1");
    expect(askedAbout()).toEqual([null, PAID]);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("is refused both when that one is paid", async () => {
    vi.mocked(supplierInvoiceService.beforeLineChange).mockImplementation(async (_who, l) => {
      if (l !== null && (l as { supplierInvoiceId?: string | null }).supplierInvoiceId === PAID) throw APIError.failedPrecondition("FV-1 is marked paid");
    });
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "400" }, "u1")).rejects.toMatchObject({ code: "failed_precondition" });
    costs.get.mockReset().mockResolvedValueOnce(line()).mockResolvedValue(line({ supplierInvoiceId: PAID }));
    await expect(masterJobCostService.remove(COMPANY, MASTER, LINE, "u1")).rejects.toMatchObject({ code: "failed_precondition" });
    expect(told).not.toHaveBeenCalled();
  });

  it("is refused as changed when it keeps moving", async () => {
    costs.get.mockReset();
    for (const invoice of [null, PAID, "x", "y", "z"]) costs.get.mockResolvedValueOnce(line({ supplierInvoiceId: invoice }));
    costs.update.mockResolvedValue(null);
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "400" }, "u1")).rejects.toMatchObject({ code: "aborted" });
    expect(costs.update).toHaveBeenCalledTimes(2);
  });
});

describe("a copy of a line (fault 121)", () => {
  it("is refused in plain words when its line was deleted meanwhile, before an approval is taken back for it", async () => {
    costs.get.mockResolvedValue(null);
    await expect(masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight", afterCostId: LINE })).rejects.toMatchObject({
      code: "not_found",
      message: expect.stringContaining("deleted meanwhile"),
    });
    expect(supplierInvoiceService.beforeLineChange).not.toHaveBeenCalled();
    expect(costs.createAfter).not.toHaveBeenCalled();
    // Deleted between that look and the write: refused under the lock all the same.
    costs.get.mockResolvedValue(line());
    costs.createAfter.mockResolvedValue(null);
    await expect(masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight", afterCostId: LINE })).rejects.toMatchObject({ code: "not_found", message: expect.stringContaining("deleted meanwhile") });
  });

  it("is added below its line in one write, with the shipments left out of it", async () => {
    costs.get.mockResolvedValue(line());
    costs.createAfter.mockResolvedValue(line({ id: "copy" }));
    await masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight", excludedShipmentIds: ["s1", "gone"], afterCostId: LINE });
    expect(costs.createAfter).toHaveBeenCalledWith(COMPANY, MASTER, { category: "ocean_freight", excludedShipmentIds: ["s1"], chargeOn: false }, LINE, expect.any(Function));
    expect(keptByTrucking).toHaveBeenCalledWith(COMPANY, ["s2"], "ocean_freight");
    expect(costs.create).not.toHaveBeenCalled();
  });
});

// Accounts Payable's hook (supplierInvoiceService beforeLineChange) is handed the transaction the line is written in
// (the repository runs it first there): an approval it takes back commits with the line, and goes with a write refused.
describe("the approval a line's change takes back (Accounts Payable)", () => {
  const TX = { tx: "the line's write" };
  /** As the repository runs a write: the hook first, in the write's transaction, then the line (null: refused). */
  const writes = (row: unknown) => async (...args: unknown[]) => {
    await (args.at(-1) as (tx: unknown) => Promise<void>)(TX);
    return row;
  };

  it("is taken back in the transaction the changed line is written in", async () => {
    costs.get.mockResolvedValue(line());
    costs.update.mockImplementation(writes(line({ realAmount: "400.00" })));
    await masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "400" }, "u1");
    expect(supplierInvoiceService.beforeLineChange).toHaveBeenCalledExactlyOnceWith({ companyID: COMPANY, userID: "u1", email: "clerk@test.cz" }, expect.objectContaining({ id: LINE }), { realAmount: "400" }, {}, TX);
    expect(supplierInvoiceService.afterLineWrite).toHaveBeenCalledTimes(1);
  });

  it("goes with a write refused as changed meanwhile: the save is refused, the lines not matched again", async () => {
    costs.get.mockResolvedValue(line());
    costs.update.mockImplementation(writes(null));
    await expect(masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "400" }, "u1")).rejects.toMatchObject({ code: "aborted" });
    expect(supplierInvoiceService.beforeLineChange).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.anything(), { realAmount: "400" }, {}, TX);
    expect(supplierInvoiceService.afterLineWrite).not.toHaveBeenCalled();
  });

  it("is taken back in the write of a new line and of a copy, and a copy refused there is refused", async () => {
    costs.create.mockImplementation(writes(line({ id: "new" })));
    await masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight", invoiceNumber: "FV-1" }, "u1");
    expect(supplierInvoiceService.beforeLineChange).toHaveBeenLastCalledWith(expect.anything(), { supplierInvoiceId: null, masterJobId: MASTER }, { category: "ocean_freight", invoiceNumber: "FV-1", chargeOn: false }, {}, TX);
    costs.get.mockResolvedValue(line());
    costs.createAfter.mockImplementation(writes(line({ id: "copy" })));
    await masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight", invoiceNumber: "FV-1", afterCostId: LINE }, "u1");
    expect(supplierInvoiceService.beforeLineChange).toHaveBeenCalledTimes(2);
    expect(vi.mocked(supplierInvoiceService.beforeLineChange).mock.lastCall?.[4]).toBe(TX);
    costs.createAfter.mockImplementation(writes(null));
    await expect(masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight", afterCostId: LINE }, "u1")).rejects.toMatchObject({ code: "not_found", message: expect.stringContaining("deleted meanwhile") });
  });
});

describe("an id in capitals is the same master job (fault 243)", () => {
  it("writes the shares under the one ref", async () => {
    await masterJobCostService.process(COMPANY, MASTER.toUpperCase());
    expect(costs.replaceSplitRows.mock.calls[0]![1]).toBe(MASTER);
    expect(written[0]!.sourceMasterJobRef).toBe(`master:${MASTER}:${LINE}`);
  });
});

describe("whether the shipments carry the costs, asked before billing (decision 8)", () => {
  it.each([
    [{ written: 0, inSync: true }, "none"],
    [{ written: 0, inSync: false }, "not_processed"],
    [{ written: 2, inSync: false }, "out_of_date"],
    [{ written: 2, inSync: true }, "processed"],
  ])("%o reads %s", async (state, standing) => {
    costs.splitState.mockResolvedValue(state);
    await expect(masterJobCostService.splitStanding(COMPANY, MASTER)).resolves.toEqual({ standing });
  });
});

describe("a shipment that left and carries a share still", () => {
  it("is named when taking it off failed (fault 240)", async () => {
    costs.splitState.mockResolvedValue({ written: 3, inSync: false, sellingOnInvoices: 0, billedKept: [], carrying: ["s1", "gone"] });
    basics.mockResolvedValue({ shipments: [{ id: "gone", jobNumber: "CZ00000025" }] });
    const { split } = await masterJobCostService.view(COMPANY, MASTER);
    expect(split.leftCarrying).toEqual([{ shipmentId: "gone", jobNumber: "CZ00000025" }]);
    expect(split).not.toHaveProperty("carrying");
  });

  it("is named in the order of the job numbers, whatever the ids are (fault 50)", async () => {
    costs.splitState.mockResolvedValue({ written: 3, inSync: false, sellingOnInvoices: 0, billedKept: [], carrying: ["x", "y", "z"] });
    basics.mockResolvedValue({ shipments: [{ id: "x", jobNumber: "CZ00000027" }, { id: "z", jobNumber: "CZ00000025" }] });
    const { split } = await masterJobCostService.view(COMPANY, MASTER);
    expect(split.leftCarrying.map((c) => c.jobNumber)).toEqual(["CZ00000025", "CZ00000027", ""]);
    const share = { lineId: LINE, est: "100.00", estCurrency: "EUR", real: null, realCurrency: "EUR" };
    costs.billedStanding.mockResolvedValue({ carried: [{ ...share, shipmentId: "x" }, { ...share, shipmentId: "z" }], billed: new Set(["x", "z"]) });
    expect((await masterJobCostService.view(COMPANY, MASTER)).split.stillCarried.map((c) => c.jobNumber)).toEqual(["CZ00000025", "CZ00000027"]);
  });

  it("gives it up of a deleted master job too, not while the shipments can't be read (decision 9)", async () => {
    let kept: string[] | undefined;
    costs.dropSplitRowsOutside.mockImplementation(async (_c: string, _m: string, keep: () => Promise<string[]>) => void (kept = await keep()));
    houses.mockRejectedValue(APIError.notFound("Master job not found"));
    await masterJobCostService.dropSharesOfLeftShipments(COMPANY, MASTER);
    expect(kept).toEqual([]);
    // The shipments service being down is no deleted master job: nothing is taken off.
    houses.mockRejectedValue(APIError.unavailable("down"));
    await expect(masterJobCostService.dropSharesOfLeftShipments(COMPANY, MASTER)).rejects.toMatchObject({ code: "unavailable" });
  });
});

describe("choosing which of the costs go through the split", () => {
  beforeEach(() => {
    costs.get.mockResolvedValue(line());
    costs.update.mockResolvedValue(line());
  });

  it("writes no shipment a share of a line out of the split, and keeps the line in the view", async () => {
    const other = line({ id: "9a1c6f8e-2b7d-4c1e-8f3a-5d6b7c8e9f02", inSplit: false });
    costs.list.mockResolvedValue([line(), other]);
    const view = await masterJobCostService.process(COMPANY, MASTER);
    expect(written.map((r) => r.sourceMasterJobRef)).toEqual([`master:${MASTER}:${LINE}`, `master:${MASTER}:${LINE}`]);
    expect(view.shares.every((s) => s.lineId === LINE)).toBe(true);
    expect(view.lines.map((l) => l.inSplit)).toEqual([true, false]);
  });

  it("saves the choice and writes nothing to the shipments", async () => {
    await masterJobCostService.update(COMPANY, MASTER, LINE, { inSplit: false });
    expect(costs.update).toHaveBeenCalledWith(LINE, COMPANY, MASTER, { inSplit: false }, ON_NO_INVOICE, expect.any(Function));
    expect(costs.replaceSplitRows).not.toHaveBeenCalled();
  });

  it("goes out of the split and back in without a Trucking check: the split itself leaves out what Trucking keeps (fault 132)", async () => {
    await masterJobCostService.update(COMPANY, MASTER, LINE, { inSplit: false });
    expect(keptByTrucking).not.toHaveBeenCalled();

    costs.get.mockResolvedValue(line({ inSplit: false }));
    trucking.keptBuyingCodes.mockResolvedValue(new Set(["s1 ocean_freight"]));
    const view = await masterJobCostService.update(COMPANY, MASTER, LINE, { inSplit: true });
    expect(keptByTrucking).not.toHaveBeenCalled();
    // s1 has it from Trucking, and the screen says so (fault 136); s2 keeps its own part of 330.00 by 1 of 3 W/M.
    expect(view.shares).toEqual([{ lineId: LINE, shipmentId: "s2", est: "100.00", real: "110.00" }]);
    expect(view.split.elsewhere).toEqual([{ lineId: LINE, shipmentId: "s1", by: "trucking" }]);

    await expect(async () => {
      keptByTrucking.mockRejectedValueOnce(APIError.failedPrecondition("Job CZ00000021 has its ocean freight cost from Trucking"));
      await masterJobCostService.update(COMPANY, MASTER, LINE, { inSplit: true, category: "ocean_freight" });
    }).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("names a shipment priced from a quote only while the estimate counts (fault 136)", async () => {
    pricedFromQuote("s1");
    costs.list.mockResolvedValue([line({ realAmount: null })]);
    expect((await masterJobCostService.view(COMPANY, MASTER)).split.elsewhere).toEqual([{ lineId: LINE, shipmentId: "s1", by: "quote" }]);
    costs.list.mockResolvedValue([line()]);
    expect((await masterJobCostService.view(COMPANY, MASTER)).split.elsewhere).toEqual([]);
  });

  it("names a billed shipment too that has the cost from elsewhere, not one that carries its part (fault 48)", async () => {
    pricedFromQuote("s1", "s2");
    costs.list.mockResolvedValue([line({ realAmount: null })]);
    costs.billedStanding.mockResolvedValue({ carried: [], billed: new Set(["s1"]) });
    expect((await masterJobCostService.view(COMPANY, MASTER)).split.elsewhere).toEqual([{ lineId: LINE, shipmentId: "s1", by: "quote" }, { lineId: LINE, shipmentId: "s2", by: "quote" }]);
    costs.billedStanding.mockResolvedValue({ carried: [{ lineId: LINE, shipmentId: "s1", est: "200.00", estCurrency: "EUR", real: null, realCurrency: "EUR" }], billed: new Set(["s1"]) });
    expect((await masterJobCostService.view(COMPANY, MASTER)).split.elsewhere).toEqual([{ lineId: LINE, shipmentId: "s2", by: "quote" }]);
  });

  it("lets a line out of the split change its code without a Trucking check", async () => {
    costs.get.mockResolvedValue(line({ inSplit: false }));
    await masterJobCostService.update(COMPANY, MASTER, LINE, { category: "road_freight" });
    expect(keptByTrucking).not.toHaveBeenCalled();
  });
});

describe("the shipments carry a master job's costs only once the split is processed", () => {
  beforeEach(() => {
    costs.get.mockResolvedValue(line());
    costs.update.mockResolvedValue(line());
    costs.softDelete.mockResolvedValue(true);
  });

  it("writes nothing when a line is added, changed or deleted, but shows the split as it now stands", async () => {
    const added = await masterJobCostService.add(COMPANY, MASTER, { category: "ocean_freight" });
    const changed = await masterJobCostService.update(COMPANY, MASTER, LINE, { realAmount: "330.00" });
    const deleted = await masterJobCostService.remove(COMPANY, MASTER, LINE);
    expect(costs.replaceSplitRows).not.toHaveBeenCalled();
    expect(costs.dropSplitRowsOutside).not.toHaveBeenCalled();
    for (const view of [added, changed, deleted]) {
      expect(view.shares).toEqual([
        { lineId: LINE, shipmentId: "s1", est: "200.00", real: "220.00" },
        { lineId: LINE, shipmentId: "s2", est: "100.00", real: "110.00" },
      ]);
      expect(view.split).toMatchObject({ written: 0, inSync: false });
    }
  });

  it("compares the shipments with the rows the split would write", async () => {
    costs.splitState.mockResolvedValue({ written: 2, inSync: true });
    const view = await masterJobCostService.view(COMPANY, MASTER);
    expect(view.split).toMatchObject({ written: 2, inSync: true, billedKept: [], stillCarried: [] });
    expect(costs.splitState).toHaveBeenCalledWith(COMPANY, MASTER, [
      expect.objectContaining({ shipmentId: "s1", estAmount: "200.00", realAmount: "220.00", sourceMasterJobRef: `master:${MASTER}:${LINE}` }),
      expect.objectContaining({ shipmentId: "s2", estAmount: "100.00", realAmount: "110.00", sourceMasterJobRef: `master:${MASTER}:${LINE}` }),
    ]);
  });

  it("answers processing with where the shipments now stand", async () => {
    costs.splitState.mockResolvedValue({ written: 2, inSync: true });
    const view = await masterJobCostService.process(COMPANY, MASTER);
    expect(written).toHaveLength(2);
    expect(view.split).toMatchObject({ written: 2, inSync: true, billedKept: [], stillCarried: [] });
  });

  it("hands the selling rows a house leaving gives up to its statuses' hook, and sends what it owes after the write (n9)", async () => {
    follow.steps = [];
    const dropped = [{ before: { amount: "89.89" }, now: null }];
    costs.dropSplitRowsOutside.mockImplementation(async (_c: string, _m: string, _keep: unknown, followOf: (shipmentId: string) => (tx: unknown, writes: unknown[]) => Promise<void>) => {
      await followOf("s3")({ tx: true }, dropped);
      follow.steps.push("written");
    });
    await masterJobCostService.dropSharesOfLeftShipments(COMPANY, MASTER);
    expect(follow.afterSet).toHaveBeenCalledWith({ tx: true }, dropped);
    expect(follow.steps).toEqual(["hook for s3", "written", "deliver s3"]);
  });

  it("takes the shares off only the shipments that left, and puts none on", async () => {
    costs.dropSplitRowsOutside.mockImplementation(async (_c: string, _m: string, keep: () => Promise<string[]>) => {
      expect(await keep()).toEqual(["s1", "s2"]);
    });
    await masterJobCostService.dropSharesOfLeftShipments(COMPANY, MASTER);
    expect(costs.dropSplitRowsOutside).toHaveBeenCalledTimes(1);
    expect(costs.replaceSplitRows).not.toHaveBeenCalled();
  });
});

// Shipments faults of 28 Dec 2026, no. 19, on a master job: a number typed here joined another job's invoice with nothing said.
describe("a typed invoice number that is on other jobs too", () => {
  const OTHER_MASTER = "5b0c1d2e-3f4a-4b5c-8d6e-7f8091a2b3c4";
  /** Saves `changes` on the line, which Accounts Payable has on the invoice "inv-1" then, with what else is on it. */
  const save = async (changes: Record<string, unknown>, jobLines: { shipmentId: string; sourceMasterJobRef?: string }[], otherMasters: string[] = []) => {
    costs.get.mockResolvedValue(line());
    costs.update.mockResolvedValue(line(changes));
    costs.list.mockResolvedValue([line({ ...changes, supplierInvoiceId: "inv-1" }), line({ id: "second", supplierInvoiceId: "inv-1" })]);
    vi.mocked(supplierInvoiceRepository.costLinesOf).mockResolvedValue(jobLines.map((l) => ({ sourceMasterJobRef: null, ...l })) as never);
    vi.mocked(supplierInvoiceRepository.masterLinesOf).mockResolvedValue([MASTER, MASTER, ...otherMasters].map((masterJobId) => ({ masterJobId })) as never);
    basics.mockImplementation(async ({ ids }: { ids: string[] }) => ({ shipments: ids.map((id) => ({ id, jobNumber: `JOB ${id}` })) }));
    masterBasics.mockImplementation(async ({ ids }: { ids: string[] }) => ({ masterJobs: ids.map((id) => ({ id, mczNumber: `MCZ ${id}` })) }));
    return (await masterJobCostService.update(COMPANY, MASTER, LINE, changes, "u1")).lines;
  };

  it("is saved, and answered on its line with the other jobs and master jobs, each once", async () => {
    const [saved, second] = await save({ invoiceNumber: "FV-1", received: true }, [{ shipmentId: "s8" }, { shipmentId: "s8" }], [OTHER_MASTER, OTHER_MASTER]);
    expect(saved).toMatchObject({ invoiceNumber: "FV-1", invoiceAlsoOn: ["JOB s8", `MCZ ${OTHER_MASTER}`] });
    expect(second).not.toHaveProperty("invoiceAlsoOn");
    expect(supplierInvoiceRepository.costLinesOf).toHaveBeenCalledWith(COMPANY, ["inv-1"]);
    // A supplier corrected afterwards may join another invoice as well.
    expect((await save({ vendor: "MSC" }, [{ shipmentId: "s8" }]))[0]).toMatchObject({ invoiceAlsoOn: ["JOB s8"] });
  });

  it("says nothing of its own lines and shares, or when the save is of something else", async () => {
    expect((await save({ invoiceNumber: "FV-1" }, [{ shipmentId: "s1", sourceMasterJobRef: `master:${MASTER}:${LINE}` }]))[0]).not.toHaveProperty("invoiceAlsoOn");
    expect((await save({ realAmount: "10.00" }, [{ shipmentId: "s8" }]))[0]).not.toHaveProperty("invoiceAlsoOn");
    expect((await save({ vendor: "Maersk" }, [{ shipmentId: "s8" }]))[0]).not.toHaveProperty("invoiceAlsoOn");
  });

  // The line names its supplier by text only, a job's line mostly links it: the two are two invoices in Accounts Payable.
  it("is answered with the jobs on the same supplier's linked invoice of that number too, not with another supplier's", async () => {
    const invoice = { id: "inv-1", supplierKey: "n:msc", vendor: "MSC", numberKey: "FV-1" };
    vi.mocked(supplierInvoiceRepository.byId).mockResolvedValue(invoice as never);
    vi.mocked(supplierInvoiceRepository.withNumbers).mockResolvedValue([
      invoice,
      { id: "linked", supplierKey: "c:1", vendor: "MSC s.r.o.", numberKey: "FV-1" },
      { id: "foreign", supplierKey: "c:2", vendor: "Maersk", numberKey: "FV-1" },
      { id: "other-form", supplierKey: "n:msc~as", vendor: "MSC a.s.", numberKey: "FV-1" },
    ]);
    const saving = save({ invoiceNumber: "FV-1" }, []);
    vi.mocked(supplierInvoiceRepository.costLinesOf).mockImplementation(async (_company, ids) => ids.map((id) => ({ shipmentId: `on ${id}`, sourceMasterJobRef: null })).filter((l) => l.shipmentId !== "on inv-1") as never);
    vi.mocked(supplierInvoiceRepository.masterLinesOf).mockImplementation(async (_company, ids) => (ids.includes("inv-1") ? [{ masterJobId: MASTER }] : []) as never);
    const [saved] = await saving;
    expect(saved).toMatchObject({ invoiceTwiceOn: ["JOB on linked"] });
    expect(saved).not.toHaveProperty("invoiceAlsoOn");
    expect(supplierInvoiceRepository.withNumbers).toHaveBeenCalledWith(COMPANY, ["FV-1"]);
    vi.mocked(supplierInvoiceRepository.byId).mockResolvedValue(null);
  });

  it("is saved also when the other jobs cannot be read", async () => {
    vi.mocked(supplierInvoiceRepository.masterLinesOf).mockReset();
    const saving = save({ invoiceNumber: "FV-1" }, [{ shipmentId: "s8" }]);
    basics.mockRejectedValue(new Error("down"));
    const [saved] = await saving;
    expect(saved!.invoiceNumber).toBe("FV-1");
    expect(saved).not.toHaveProperty("invoiceAlsoOn");
  });
});

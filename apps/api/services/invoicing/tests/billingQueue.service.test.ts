import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ listOpenInvoicesWithSources: vi.fn() }));
const selling = vi.hoisted(() => ({ listLiveByShipments: vi.fn() }));
const clients = vi.hoisted(() => ({ shipmentList: vi.fn() }));
vi.mock("~encore/clients", () => ({ shipments: { shipmentList: clients.shipmentList } }));
vi.mock("../repositories/invoice.repository", () => ({ invoiceRepository: repo }));
vi.mock("../repositories/sellingCost.repository", () => ({ sellingCostRepository: selling }));

import { billingQueueService, queueSearch } from "../services/billingQueue.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SHIPMENT = "6b1f4c1e-54e1-4a55-9f2b-0a4b3b1c2d3e";
beforeEach(() => vi.clearAllMocks());

describe("queue", () => {
  const listed = (over: Record<string, unknown>) => ({
    id: SHIPMENT, jobNumber: "CZ00000028", customer: "Alza.cz a.s.", shipper: "S", consignee: "C", tradeDirection: "Export",
    estimatedDeparture: "04/07/26", estimatedArrival: null, status: "Billing [EXP]", invoicingStatus: "Not Invoiced",
    customerId: "cust1", department: "Operation Department", houseBolType: "", masterBolType: "OBL", ...over,
  });

  // Counts per list filter, and two shipments for any listing.
  const mockQueue = () => {
    clients.shipmentList.mockImplementation(async (req: { invoicing: string; limit: number; sortDirection?: string }) => {
      if (req.limit === 1) return { pagination: { total: { all: 6, billing: 2, "not-invoiced": 5, invoiced: 1 }[req.invoicing] }, data: [] };
      const oldestFirst = [listed({}), listed({ id: "s2", jobNumber: "CZ00000030" })];
      return { pagination: { total: 2 }, data: req.sortDirection === "desc" ? oldestFirst.reverse() : oldestFirst };
    });
    selling.listLiveByShipments.mockResolvedValue([{ id: "r1", shipmentId: SHIPMENT, qty: "1.00", amount: "1000.00", currency: "EUR", invoice: true }]);
    repo.listOpenInvoicesWithSources.mockResolvedValue([]);
  };

  it("lists the shipments of the view and adds the lines still to bill, asking no exchange rate", async () => {
    mockQueue();

    const r = await billingQueueService.queue(COMPANY, "to_bill");
    expect(clients.shipmentList).toHaveBeenCalledWith(expect.objectContaining({ invoicing: "billing", limit: 200, offset: 0, sortDirection: "desc" }));
    expect(r.counts).toEqual({ all: 6, toBill: 2, notInvoiced: 5, invoiced: 1 });
    expect(r.truncated).toBe(false);
    expect(r.queue.map((x) => [x.jobNumber, x.shipmentStatus, x.billingState, x.rowsToBill])).toEqual([
      ["CZ00000028", "Billing [EXP]", "to_bill", 1],
      // a Billing job without selling lines is still listed, flagged as having none
      ["CZ00000030", "Billing [EXP]", "none", 0],
    ]);
    expect(r.queue[0]).toMatchObject({ customerId: "cust1", department: "Operation Department", houseBolType: "", masterBolType: "OBL" });
    // Only the listed shipments' selling rows and open invoices are read, not the company's every one.
    for (const read of [selling.listLiveByShipments, repo.listOpenInvoicesWithSources]) {
      expect(read).toHaveBeenCalledWith([SHIPMENT, "s2"], COMPANY);
    }
  });

  // Mock council S5-3 / S5-2.
  it("names a charge not ticked for Invoice, and says when the late charges could not be read", async () => {
    mockQueue();
    selling.listLiveByShipments.mockResolvedValue([
      { id: "r1", shipmentId: SHIPMENT, qty: "1.00", amount: "1000.00", currency: "EUR", invoice: true },
      { id: "r2", shipmentId: SHIPMENT, qty: "1.00", amount: "150.00", currency: "EUR", invoice: false },
    ]);
    const r = await billingQueueService.queue(COMPANY, "to_bill");
    expect(r.queue.map((x) => [x.jobNumber, x.notTickedLines])).toEqual([["CZ00000028", 1], ["CZ00000030", 0]]);
    expect(r.lateChargesNotRead).toBe(false);
    const listing = clients.shipmentList.getMockImplementation()!;
    clients.shipmentList.mockImplementation(async (req: { invoicing: string; limit: number }) => ({ ...(await listing(req)), ...(req.invoicing === "billing" ? { lateChargesNotRead: true } : {}) }));
    expect((await billingQueueService.queue(COMPANY, "to_bill")).lateChargesNotRead).toBe(true);
  });

  it("the All shipments view lists every shipment but cancelled ones through the list filter 'all'", async () => {
    mockQueue();

    const r = await billingQueueService.queue(COMPANY, "all");
    expect(clients.shipmentList).toHaveBeenCalledWith(expect.objectContaining({ invoicing: "all", limit: 200, offset: 0, sortDirection: "desc" }));
    expect(r.counts.all).toBe(6);
  });

  it("a shipment without department / BoL types / customer record maps to empty values", async () => {
    mockQueue();
    clients.shipmentList.mockImplementation(async (req: { limit: number }) =>
      req.limit === 1
        ? { pagination: { total: 1 }, data: [] }
        : { pagination: { total: 1 }, data: [listed({ customerId: undefined, department: undefined, houseBolType: undefined, masterBolType: undefined })] },
    );

    const r = await billingQueueService.queue(COMPANY, "all");
    expect(r.queue[0]).toMatchObject({ customerId: null, department: "", houseBolType: "", masterBolType: "" });
  });

  it("carries the B/L days, so an OBL whose originals or telex release came is not painted red (n22)", async () => {
    mockQueue();
    clients.shipmentList.mockImplementation(async (req: { limit: number }) =>
      req.limit === 1
        ? { pagination: { total: 1 }, data: [] }
        : { pagination: { total: 2 }, data: [listed({ originalsReceivedDate: "2026-11-10", telexReleaseReceivedDate: null }), listed({ id: "s2" })] },
    );
    const r = await billingQueueService.queue(COMPANY, "all");
    expect(r.queue.map((x) => [x.originalsReceivedDate, x.telexReleaseReceivedDate])).toEqual([[null, null], ["2026-11-10", null]]);
    // On no master job there is no carrier's release apart from the shipment's own days.
    expect(r.queue.map((x) => x.carrierBlInHand)).toEqual([null, null]);
  });

  it("the check 'Invoiced, charges or credits open' lists only the invoiced jobs with a charge on no open invoice (P16) or a credit owed (M3)", async () => {
    // Three jobs read Invoiced: one all invoiced but owing a credit, one with a late charge, one with no charge at all.
    const jobs = [listed({ id: "a", jobNumber: "CZ1", invoicingStatus: "Invoiced" }), listed({ id: "b", jobNumber: "CZ2", invoicingStatus: "Invoiced" }), listed({ id: "c", jobNumber: "CZ3", invoicingStatus: "Invoiced" })];
    clients.shipmentList.mockImplementation(async (req: { invoicing: string; limit: number }) => {
      if (req.limit === 1) return { pagination: { total: { all: 6, billing: 2, "not-invoiced": 5, invoiced: 3 }[req.invoicing] }, data: [] };
      expect(req.invoicing).toBe("invoiced");
      return { pagination: { total: 3 }, data: jobs };
    });
    selling.listLiveByShipments.mockResolvedValue([
      { id: "a1", shipmentId: "a", qty: "1.00", amount: "1000.00", currency: "CZK", invoice: true },
      { id: "b1", shipmentId: "b", qty: "1.00", amount: "1000.00", currency: "CZK", invoice: true },
      { id: "b2", shipmentId: "b", qty: "1.00", amount: "300.00", currency: "CZK", invoice: true },
      // a credit owed on "a": not a charge to bill, but owed - listed, with its count
      { id: "a2", shipmentId: "a", qty: "1.00", amount: "-50.00", currency: "CZK", invoice: true },
    ]);
    repo.listOpenInvoicesWithSources.mockResolvedValue([
      { id: "i1", shipmentId: "a", number: "INV1", currency: "CZK", gross: "1000.00", duzp: "2026-11-01", sourceSellingCostIds: ["a1"] },
      { id: "i2", shipmentId: "b", number: "INV2", currency: "CZK", gross: "1000.00", duzp: "2026-11-01", sourceSellingCostIds: ["b1"] },
    ]);

    const r = await billingQueueService.queue(COMPANY, "invoiced_charges_open");
    expect(r.queue.map((x) => [x.jobNumber, x.invoicedLines, x.sellingLines, x.creditsOwed])).toEqual([["CZ2", 1, 2, 0], ["CZ1", 1, 1, 1]]);
    expect(r.counts).toMatchObject({ invoiced: 3, invoicedChargesOpen: 2 });
    expect(r.truncated).toBe(false);
    // The other views do not count it: it reads every invoiced job.
    mockQueue();
    expect((await billingQueueService.queue(COMPANY, "to_bill")).counts).not.toHaveProperty("invoicedChargesOpen");
  });

  it("past its limit leaves out the oldest jobs, never the newest, and says so", async () => {
    // 1,200 jobs; the list endpoint pages them 200 at a time, newest (highest number) first.
    const all = Array.from({ length: 1200 }, (_, n) => listed({ id: `s${n}`, jobNumber: `CZ${String(n).padStart(8, "0")}` }));
    clients.shipmentList.mockImplementation(async (req: { limit: number; offset?: number; sortDirection?: string }) => {
      if (req.limit === 1) return { pagination: { total: 1200 }, data: [] };
      const ordered = req.sortDirection === "desc" ? [...all].reverse() : all;
      return { pagination: { total: 1200 }, data: ordered.slice(req.offset ?? 0, (req.offset ?? 0) + req.limit) };
    });
    selling.listLiveByShipments.mockResolvedValue([]);
    repo.listOpenInvoicesWithSources.mockResolvedValue([]);

    const r = await billingQueueService.queue(COMPANY, "not_invoiced");
    expect(r.truncated).toBe(true);
    expect(r.queue).toHaveLength(1000);
    expect(r.queue.map((x) => x.jobNumber)).toContain("CZ00001199");
    expect(r.queue.map((x) => x.jobNumber)).not.toContain("CZ00000000");
    // still shown oldest first
    expect(r.queue[0]!.jobNumber).toBe("CZ00000200");
  });

  // Finance mock test 13, 18, 31.
  it("finds a job by its invoice's number, dates a road job by its delivery and takes the DUZP of the highest number", async () => {
    mockQueue();
    clients.shipmentList.mockImplementation(async (req: { limit: number }) => ({ pagination: { total: 1 }, data: req.limit === 1 ? [] : [listed({ tradeDirection: "Domestic", actualDeliveryDate: "2026-11-20" })] }));
    repo.listOpenInvoicesWithSources.mockResolvedValue([
      { id: "i2", shipmentId: SHIPMENT, number: "INV2026CZ00000028-1000", currency: "CZK", gross: "1.00", duzp: "2026-11-02", sourceSellingCostIds: [] },
      { id: "i1", shipmentId: SHIPMENT, number: "INV2026CZ00000028-999", currency: "CZK", gross: "1.00", duzp: "2026-11-01", sourceSellingCostIds: [] },
    ]);
    const r = await billingQueueService.queue(COMPANY, "all", " inv2026CZ00000028-001 ");
    for (const [req] of clients.shipmentList.mock.calls) expect(req.search).toBe("CZ00000028");
    expect(r.queue[0]).toMatchObject({ actualDeliveryDate: "2026-11-20", duzp: "2026-11-02" });
  });

  it("searches anything but a whole invoice number as typed", () => {
    expect(queueSearch("CN2026CZFCL00000123")).toBe("CZFCL00000123");
    expect(queueSearch("INV2026CZFCL00000123-")).toBe("CZFCL00000123");
    for (const typed of ["CZ00000028", "Invest a.s.", "INV2026", "28-001"]) expect(queueSearch(typed)).toBe(typed);
    expect(queueSearch("  ")).toBeUndefined();
  });

  it("the check says how many older invoiced jobs it did not look at, apart from what it lists", async () => {
    clients.shipmentList.mockImplementation(async (req: { limit: number; offset?: number }) => ({
      pagination: { total: 5300 },
      data: req.limit === 1 ? [] : Array.from({ length: 200 }, (_, n) => listed({ id: `s${(req.offset ?? 0) + n}` })),
    }));
    selling.listLiveByShipments.mockResolvedValue([]);
    repo.listOpenInvoicesWithSources.mockResolvedValue([]);
    const r = await billingQueueService.queue(COMPANY, "invoiced_charges_open");
    expect(r).toMatchObject({ queue: [], truncated: false, notChecked: 300 });
  });
});

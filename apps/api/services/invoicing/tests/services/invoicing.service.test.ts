import { beforeEach, describe, expect, it, vi } from "vitest";

// What is told to the shipment's History (services/costHistory.service, tested by itself).
const history = vi.hoisted(() => ({ tellCostHistory: vi.fn() }));
vi.mock("../../repositories/agentLine.repository", () => ({ agentLineRepository: { follow: async () => null, collects: async () => false, billedOn: async () => new Map() } }));
vi.mock("../../services/costHistory.service", () => history);
// The import of a quote's costs is run for real - with the mapping of its lines - against a
// stand-in for the quotes service and for the repository that writes the rows.
// Accounts Payable's record is matched after each cost write (services/supplierInvoice): stood in for here.
vi.mock("../../services/supplierInvoice.service", () => ({ supplierInvoiceService: { beforeLineChange: vi.fn(async () => undefined), afterLineWrite: vi.fn(async () => []) } }));
vi.mock("../../repositories/supplierInvoice.repository", () => ({
  supplierInvoiceRepository: { linesOfNumber: vi.fn(async () => []), idOf: vi.fn(async () => null), fillFromReading: vi.fn(async () => undefined), sharesFollowPaid: vi.fn(async () => undefined), paidDays: vi.fn(async () => new Map<string, string>()) },
}));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({ quotes: { salesQuoteGet: vi.fn() }, shipments: { shipmentGet: vi.fn(), _internalMasterJobBasics: vi.fn() }, customers: { customerGet: vi.fn(), _internalCompaniesWithRole: vi.fn() } }));
// What a selling line's write owes the shipment's statuses (services/sellingStatusFollow, tested by itself): the
// hook handed to the write and the send after it, stood in for so that the wiring is seen.
const follow = vi.hoisted(() => ({ after: vi.fn(), deliver: vi.fn() }));
vi.mock("../../services/sellingStatusFollow", () => ({ statusesFollow: () => follow }));
vi.mock("../../repositories/customsInvoice.repository", () => ({ customsInvoiceLineRepository: {}, customsInvoiceRepository: {} }));
vi.mock("../../../../lib/shipmentRefs", () => ({ assertShipmentExists: vi.fn(async () => ({ jobNumber: "CZ00000001" })) }));
vi.mock("../../repositories/invoiceCost.repository", () => ({ invoiceCostRepository: {} }));
const chargedOn = vi.hoisted(() => vi.fn(async () => new Set<string>()));
vi.mock("../../repositories/masterJobCost.repository", () => ({ masterJobCostRepository: { chargedOn } }));
vi.mock("../../repositories/additionalCharge.repository", () => ({ additionalChargeRepository: {} }));
vi.mock("../../repositories/billingSettings.repository", () => ({ billingSettingsRepository: {} }));
vi.mock("../../repositories/billingOverride.repository", () => ({ billingOverrideRepository: {} }));
vi.mock("../../repositories/generatedInvoice.repository", () => ({ generatedInvoiceRepository: {} }));
vi.mock("../../repositories/invoice.repository", () => ({ invoiceRepository: { listByShipment: vi.fn(), countOpenInvoices: vi.fn(async () => 0) } }));
vi.mock("../../repositories/sellingCost.repository", () => ({ sellingCostRepository: {} }));
vi.mock("../../repositories/quoteCostImport.repository", () => ({ quoteCostImportRepository: { copy: vi.fn() } }));
vi.mock("../../repositories/truckingLines.repository", () => ({ truckingLinesRepository: { hasConsignmentRows: vi.fn() } }));
// The transaction under the billing-currency lock: what is done in it is told apart by the stand-in it hands on.
const held = vi.hoisted(() => ({ tx: { held: "billing-currency lock" }, trail: [] as string[] }));

import log from "encore.dev/log";
import { customers, quotes, shipments } from "~encore/clients";
import { APIError } from "../../../../lib/tests/encoreApi.stub";
import { additionalChargeRepository } from "../../repositories/additionalCharge.repository";
import { billingOverrideRepository } from "../../repositories/billingOverride.repository";
import { customsInvoiceLineRepository } from "../../repositories/customsInvoice.repository";
import { billingSettingsRepository } from "../../repositories/billingSettings.repository";
import { generatedInvoiceRepository } from "../../repositories/generatedInvoice.repository";
import { invoiceCostRepository } from "../../repositories/invoiceCost.repository";
import { invoiceRepository } from "../../repositories/invoice.repository";
import { quoteCostImportRepository } from "../../repositories/quoteCostImport.repository";
import { sellingCostRepository } from "../../repositories/sellingCost.repository";
import { truckingLinesRepository } from "../../repositories/truckingLines.repository";
import { invoicingService } from "../../services/invoicing.service";

const salesQuoteGet = vi.mocked(quotes.salesQuoteGet);
const copy = vi.mocked(quoteCostImportRepository.copy);

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SHIPMENT = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const REF = "QCZ20261010001-2";

const DATA = {
  customerName: "ITTEC s.r.o.",
  currency: "USD",
  buyingLines: [
    { type: "Ocean freight", description: "", supplier: "Maersk", currency: "USD", amount: 2000 },
    { type: "THC Destination", description: "", supplier: "", currency: "CZK", amount: 3500 },
  ],
  sellingLines: [{ type: "Ocean freight", description: "All-in", currency: "USD", amount: 2400 }],
};
const BUYING = [
  { category: "ocean_freight", description: "", vendor: "Maersk", supplierCustomerId: null, estQty: "1", estAmount: "2000.00", estCurrency: "USD", realQty: "1", realCurrency: "USD", unit: "", sourceQuoteTrucking: false },
  { category: "thc_destination", description: "", vendor: "", supplierCustomerId: null, estQty: "1", estAmount: "3500.00", estCurrency: "CZK", realQty: "1", realCurrency: "CZK", unit: "", sourceQuoteTrucking: false },
];
const SELLING = [{ category: "ocean_freight", description: "All-in", customer: "", qty: "1", amount: "2400.00", currency: "USD", invoice: true, sourceQuoteTrucking: false }];

beforeEach(() => {
  vi.resetAllMocks();
  salesQuoteGet.mockResolvedValue({ quote: { quoteNumber: REF, effectiveStatus: "won", data: DATA } } as Awaited<ReturnType<typeof quotes.salesQuoteGet>>);
  copy.mockImplementation(async (_companyId, _shipmentId, _quoteNumber, rows) => ({ buying: rows.buying?.length ?? 0, selling: rows.selling?.length ?? 0 }));
  // A shipment billed before: its billing settings are there, so the copy leaves its currency be.
  Object.assign(billingSettingsRepository, { getByShipmentId: vi.fn(async () => ({ shipmentId: SHIPMENT, billingCurrency: "CZK" })) });
  vi.mocked(invoiceRepository.listByShipment).mockResolvedValue([]);
});

describe("importQuote", () => {
  it("copies the lines of the stored quote - asked for by its whole reference - one row per line, to both sides", async () => {
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", false)).resolves.toEqual({ buying: 2, selling: 1 });
    // The variant suffix is part of the reference: -2 is another quote than the base.
    expect(salesQuoteGet).toHaveBeenCalledWith({ quoteNumber: REF });
    expect(copy).toHaveBeenCalledWith(COMPANY, SHIPMENT, REF, { buying: BUYING, selling: SELLING }, false, undefined, false);
  });

  it("leaves the other side untouched when one side is asked for", async () => {
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, REF, "buy", false)).resolves.toEqual({ buying: 2, selling: 0 });
    expect(copy).toHaveBeenLastCalledWith(COMPANY, SHIPMENT, REF, { buying: BUYING, selling: undefined }, false, undefined, false);
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, REF, "sell", false)).resolves.toEqual({ buying: 0, selling: 1 });
    expect(copy).toHaveBeenLastCalledWith(COMPANY, SHIPMENT, REF, { buying: undefined, selling: SELLING }, false, undefined, false);
  });

  it("marks the rows with the reference the quote is stored under", async () => {
    salesQuoteGet.mockResolvedValue({ quote: { quoteNumber: "QCZ20261010001", effectiveStatus: "won", data: DATA } } as Awaited<ReturnType<typeof quotes.salesQuoteGet>>);
    await invoicingService.importQuote(SHIPMENT, COMPANY, "QCZ20261010001", "both", false);
    expect(copy.mock.calls[0]![2]).toBe("QCZ20261010001");
  });

  it("refuses a quote whose costs were already copied to that side, in words for the user - unless forced", async () => {
    const replaces = { quoteNumbers: [REF], buying: 2, buyingKept: 0, selling: 1, sellingInvoiced: 0 };
    copy.mockResolvedValueOnce({ refused: "alreadyCopied", replaces });
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", false)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "costs from QCZ20261010001-2 were already copied to this shipment",
      details: { alreadyCopied: true, replaces },
    });
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", true)).resolves.toEqual({ buying: 2, selling: 1 });
    expect(copy).toHaveBeenLastCalledWith(COMPANY, SHIPMENT, REF, { buying: BUYING, selling: SELLING }, true, undefined, true);
  });

  it("refuses a copy that replaces an earlier one's lines until the user was told, naming them (owner's decision of 23 Dec 2026)", async () => {
    const replaces = { quoteNumbers: ["QCZ1", "QCZ2"], buying: 2, buyingKept: 0, selling: 1, sellingInvoiced: 0 };
    copy.mockResolvedValueOnce({ refused: "replaces", replaces });
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", false)).rejects.toMatchObject({
      code: "failed_precondition",
      message: `Copying ${REF} replaces the lines copied from QCZ1, QCZ2`,
      details: { replaces },
    });
    await invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", false, true);
    expect(copy).toHaveBeenLastCalledWith(COMPANY, SHIPMENT, REF, { buying: BUYING, selling: SELLING }, false, undefined, true);
  });

  it("refuses a quote that is not Won, by the status it is shown with, and writes nothing", async () => {
    for (const status of ["draft", "quoted", "expired", "lost"]) {
      salesQuoteGet.mockResolvedValueOnce({ quote: { quoteNumber: REF, effectiveStatus: status, data: DATA } } as Awaited<ReturnType<typeof quotes.salesQuoteGet>>);
      const refused = await invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", true).catch((err: unknown) => err);
      expect(refused).toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/ - the quote is \w+ - only a Won quote's costs can be copied to a shipment$/) });
      // Not the refusal that can be asked to copy again.
      expect((refused as { details?: unknown }).details).toBeUndefined();
    }
    expect(copy).not.toHaveBeenCalled();
  });

  it("answers an unknown reference with a sentence that names it, and writes nothing", async () => {
    salesQuoteGet.mockRejectedValue(APIError.notFound("Quote not found"));
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, "QCZ20269999001", "both", false)).rejects.toMatchObject({
      code: "not_found",
      message: "quote QCZ20269999001 not found",
    });
    expect(copy).not.toHaveBeenCalled();
  });

  it("passes on any other failure of the quotes service as it is", async () => {
    salesQuoteGet.mockRejectedValue(new Error("quotes is unreachable"));
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", false)).rejects.toThrow("quotes is unreachable");
    expect(copy).not.toHaveBeenCalled();
  });

  it("copies nothing from a quote without lines, and still records the quote on the shipment", async () => {
    salesQuoteGet.mockResolvedValue({ quote: { quoteNumber: REF, effectiveStatus: "won", data: { customerName: "ITTEC s.r.o." } } } as Awaited<ReturnType<typeof quotes.salesQuoteGet>>);
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", false)).resolves.toEqual({ buying: 0, selling: 0 });
    expect(copy).toHaveBeenCalledWith(COMPANY, SHIPMENT, REF, { buying: [], selling: [] }, false, undefined, false);
  });

  it("leaves out the quote's trucking lines when the job has a Trucking consignment (its road freight is Trucking's)", async () => {
    const withRoad = {
      ...DATA,
      buyingLines: [...DATA.buyingLines, { type: "Road freight", chargeCode: "road_freight", supplier: "Bravo", currency: "CZK", amount: 9000, tariffRef: "trucking:v1:D1" }],
      sellingLines: [...DATA.sellingLines, { type: "Road freight", chargeCode: "road_freight", currency: "CZK", amount: 12000, tariffRef: "trucking:v1:D1" }],
    };
    salesQuoteGet.mockResolvedValue({ quote: { quoteNumber: REF, effectiveStatus: "won", data: withRoad } } as Awaited<ReturnType<typeof quotes.salesQuoteGet>>);
    vi.mocked(truckingLinesRepository.hasConsignmentRows).mockResolvedValueOnce(true);
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", false)).resolves.toEqual({ buying: 2, selling: 1 });
    expect(copy).toHaveBeenLastCalledWith(COMPANY, SHIPMENT, REF, { buying: BUYING, selling: SELLING }, false, undefined, false);
    // Without a consignment the trucking lines are copied as any other.
    vi.mocked(truckingLinesRepository.hasConsignmentRows).mockResolvedValueOnce(false);
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", true)).resolves.toEqual({ buying: 3, selling: 2 });
  });

  it("keeps a quote line's supplier link only when it names a live supplier of this company (C-7)", async () => {
    const MAERSK = "3d55a500-d6f8-4def-8e95-82e77493cabb";
    const GONE = "3d55a500-d6f8-4def-8e95-82e77493ca00";
    const linked = {
      ...DATA,
      buyingLines: [
        { ...DATA.buyingLines[0], supplierCustomerId: MAERSK.toUpperCase() },
        { ...DATA.buyingLines[0], supplier: "Old Line", supplierCustomerId: GONE },
      ],
    };
    salesQuoteGet.mockResolvedValue({ quote: { quoteNumber: REF, effectiveStatus: "won", data: linked } } as Awaited<ReturnType<typeof quotes.salesQuoteGet>>);
    const withRole = vi.mocked(customers._internalCompaniesWithRole);
    withRole.mockImplementation((async ({ role }: { role: string }) => ({ companies: role === "shipping_line" ? [{ id: MAERSK }] : [] })) as never);
    await invoicingService.importQuote(SHIPMENT, COMPANY, REF, "buy", false);
    // Asked once per supplier role, agents and handling agents among them, for all the ids at once.
    expect(withRole).toHaveBeenCalledTimes(7);
    for (const role of ["agent", "handling_agent"]) expect(withRole).toHaveBeenCalledWith({ role, ids: [MAERSK, GONE] });
    expect(withRole).toHaveBeenCalledWith({ role: "shipping_line", ids: [MAERSK, GONE] });
    const buying = copy.mock.calls[0]![3].buying!;
    expect(buying.map((r) => [r.vendor, r.supplierCustomerId])).toEqual([
      ["Maersk", MAERSK],
      ["Old Line", null],
    ]);
  });

  it("asks the Customer Database nothing when no quote line is linked", async () => {
    await invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", false);
    expect(customers._internalCompaniesWithRole).not.toHaveBeenCalled();
  });

  it("starts a shipment's first billing settings in its customer's default currency, while nothing was invoiced", async () => {
    vi.mocked(billingSettingsRepository.getByShipmentId).mockResolvedValue(null);
    vi.mocked(shipments.shipmentGet).mockResolvedValue({ shipment: { id: SHIPMENT, customerId: "c1" } } as Awaited<ReturnType<typeof shipments.shipmentGet>>);
    vi.mocked(customers.customerGet).mockResolvedValue({ customer: { id: "c1", currency: "EUR" } } as Awaited<ReturnType<typeof customers.customerGet>>);
    await invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", false);
    expect(customers.customerGet).toHaveBeenCalledWith({ id: "c1" });
    expect(copy).toHaveBeenLastCalledWith(COMPANY, SHIPMENT, REF, { buying: BUYING, selling: SELLING }, false, "EUR", false);
    // Once an invoice was issued the currency is left as it was billed.
    vi.mocked(invoiceRepository.listByShipment).mockResolvedValue([{ id: "i1" }] as Awaited<ReturnType<typeof invoiceRepository.listByShipment>>);
    await invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", true);
    expect(copy).toHaveBeenLastCalledWith(COMPANY, SHIPMENT, REF, { buying: BUYING, selling: SELLING }, true, undefined, true);
  });

  it("copies nothing while the customer's currency can't be read, rather than make the billing settings in CZK", async () => {
    vi.mocked(billingSettingsRepository.getByShipmentId).mockResolvedValue(null);
    vi.mocked(shipments.shipmentGet).mockRejectedValue(new Error("shipments is unreachable"));
    copy.mockClear();
    // The settings it would make would stay in CZK for a customer billed in EUR: try again instead.
    await expect(invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", false)).rejects.toMatchObject({ code: "unavailable" });
    expect(copy).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
  });
});

describe("startBilling", () => {
  beforeEach(() => {
    Object.assign(billingSettingsRepository, { getByShipmentId: vi.fn(async () => null), createIfMissing: vi.fn() });
    vi.mocked(shipments.shipmentGet).mockResolvedValue({ shipment: { id: SHIPMENT, customerId: "c1" } } as Awaited<ReturnType<typeof shipments.shipmentGet>>);
    vi.mocked(customers.customerGet).mockResolvedValue({ customer: { id: "c1", currency: "EUR" } } as Awaited<ReturnType<typeof customers.customerGet>>);
  });

  it("makes a shipment's first billing settings in its customer's default currency", async () => {
    await invoicingService.startBilling(COMPANY, SHIPMENT);
    expect(billingSettingsRepository.createIfMissing).toHaveBeenCalledWith(SHIPMENT, COMPANY, { billingCurrency: "EUR" });
  });

  it("leaves a shipment with billing settings, or with an invoice, as it is", async () => {
    vi.mocked(billingSettingsRepository.getByShipmentId).mockResolvedValueOnce({ shipmentId: SHIPMENT, billingCurrency: "USD" } as never);
    await invoicingService.startBilling(COMPANY, SHIPMENT);
    vi.mocked(invoiceRepository.listByShipment).mockResolvedValueOnce([{ id: "i1" }] as never);
    await invoicingService.startBilling(COMPANY, SHIPMENT);
    expect(billingSettingsRepository.createIfMissing).not.toHaveBeenCalled();
  });

  it("makes nothing without a customer", async () => {
    vi.mocked(shipments.shipmentGet).mockResolvedValue({ shipment: { id: SHIPMENT, customerId: null } } as Awaited<ReturnType<typeof shipments.shipmentGet>>);
    await invoicingService.startBilling(COMPANY, SHIPMENT);
    expect(billingSettingsRepository.createIfMissing).not.toHaveBeenCalled();
  });
});

// SHP-0540: the billing settings made from the old customer's currency follow a new customer's while nothing is priced.
describe("startOrFollowBilling", () => {
  const settings = (billingCurrency: string, roe = "25.1") => ({ shipmentId: SHIPMENT, billingCurrency, roe }) as never;
  // A look at one of the shipment's lines, charges or invoices: in the locked transaction or outside it.
  const nothing = vi.fn(async (_shipmentId: string, _companyId: string, reader?: unknown) => {
    held.trail.push(reader === held.tx ? "look under the lock" : "look");
    return [];
  });
  // The old customer c1 bills in EUR, the new one c2 in CZK.
  const currencyOf: Record<string, string> = { c1: "EUR", c2: "CZK" };
  beforeEach(() => {
    held.trail = [];
    Object.assign(billingSettingsRepository, {
      getByShipmentId: vi.fn(async () => settings("EUR")),
      createIfMissing: vi.fn(),
      followCurrency: vi.fn(async (...args: unknown[]) => {
        held.trail.push(args[4] === held.tx ? "move under the lock" : "move outside it");
        return true;
      }),
      withCurrencyLocked: vi.fn(async (_companyId: string, _shipmentId: string, work: (tx: unknown) => Promise<unknown>) => {
        held.trail.push("lock alone");
        const done = await work(held.tx);
        held.trail.push("commit");
        return done;
      }),
    });
    Object.assign(invoiceCostRepository, { listByShipmentId: nothing });
    Object.assign(sellingCostRepository, { listByShipmentId: nothing });
    Object.assign(additionalChargeRepository, { listByShipmentId: nothing });
    Object.assign(generatedInvoiceRepository, { listByShipmentId: nothing });
    Object.assign(customsInvoiceLineRepository, { listLines: nothing });
    vi.mocked(invoiceRepository.listByShipment).mockImplementation(nothing as never);
    vi.mocked(shipments.shipmentGet).mockResolvedValue({ shipment: { id: SHIPMENT, customerId: "c2" } } as Awaited<ReturnType<typeof shipments.shipmentGet>>);
    vi.mocked(customers.customerGet).mockImplementation((async ({ id }: { id: string }) => ({ customer: { id, currency: currencyOf[id] } })) as never);
  });

  it("moves the currency to the new customer's, with the ROE at 1, while the shipment has no cost, charge or invoice", async () => {
    await invoicingService.startOrFollowBilling(COMPANY, SHIPMENT, "c1");
    expect(billingSettingsRepository.followCurrency).toHaveBeenCalledTimes(1);
    expect(billingSettingsRepository.followCurrency).toHaveBeenCalledWith(SHIPMENT, COMPANY, { billingCurrency: "EUR", roe: "25.1" }, { billingCurrency: "CZK", roe: "1" }, held.tx);
  });

  it("looks at the billing again and moves in one transaction, under the shipment's billing-currency lock held alone", async () => {
    await invoicingService.startOrFollowBilling(COMPANY, SHIPMENT, "c1");
    expect(billingSettingsRepository.withCurrencyLocked).toHaveBeenCalledWith(COMPANY, SHIPMENT, expect.any(Function));
    // The first look (no lock) spares the customer reads; the one that decides is in the locked transaction.
    const looks = held.trail.filter((step) => step === "look").length;
    expect(held.trail).toEqual([
      ...Array<string>(looks).fill("look"),
      "lock alone",
      // Every kind of line, charge and invoice is looked for again there.
      ...Array<string>(6).fill("look under the lock"),
      "move under the lock",
      "commit",
    ]);
  });

  it("keeps the currency when the look under the lock finds a line written since the first look", async () => {
    Object.assign(sellingCostRepository, { listByShipmentId: vi.fn(async (_s: string, _c: string, reader?: unknown) => (reader === held.tx ? [{ id: "x" }] : [])) });
    await invoicingService.startOrFollowBilling(COMPANY, SHIPMENT, "c1");
    expect(billingSettingsRepository.withCurrencyLocked).toHaveBeenCalledTimes(1);
    expect(billingSettingsRepository.followCurrency).not.toHaveBeenCalled();
  });

  it("moves only while the settings still hold the ROE read, so a ROE saved at the same moment stays", async () => {
    vi.mocked(billingSettingsRepository.getByShipmentId).mockResolvedValue(settings("EUR", "25.4"));
    vi.mocked(billingSettingsRepository.followCurrency).mockResolvedValue(false);
    await invoicingService.startOrFollowBilling(COMPANY, SHIPMENT, "c1");
    expect(billingSettingsRepository.followCurrency).toHaveBeenCalledTimes(1);
    expect(vi.mocked(billingSettingsRepository.followCurrency).mock.calls[0]![2]).toEqual({ billingCurrency: "EUR", roe: "25.4" });
  });

  it("keeps a currency picked by hand: one that is not the old customer's default, or not CZK without an old customer", async () => {
    vi.mocked(billingSettingsRepository.getByShipmentId).mockResolvedValue(settings("USD"));
    await invoicingService.startOrFollowBilling(COMPANY, SHIPMENT, "c1");
    // EUR settings on a shipment that had no customer were picked too.
    vi.mocked(billingSettingsRepository.getByShipmentId).mockResolvedValue(settings("EUR"));
    await invoicingService.startOrFollowBilling(COMPANY, SHIPMENT);
    expect(billingSettingsRepository.followCurrency).not.toHaveBeenCalled();
  });

  it("keeps the currency when the old customer is gone: its default can't be known", async () => {
    vi.mocked(customers.customerGet).mockRejectedValue(new APIError("not_found", "customer not found"));
    await expect(invoicingService.startOrFollowBilling(COMPANY, SHIPMENT, "c1")).resolves.toBeUndefined();
    expect(billingSettingsRepository.followCurrency).not.toHaveBeenCalled();
  });

  it("is refused (unavailable), for Shipments' outbox to try again, when the old customer can't be read just now", async () => {
    vi.mocked(customers.customerGet).mockRejectedValue(new Error("customers is unreachable"));
    await expect(invoicingService.startOrFollowBilling(COMPANY, SHIPMENT, "c1")).rejects.toMatchObject({ code: "unavailable" });
    expect(log.warn).toHaveBeenCalled();
    expect(billingSettingsRepository.withCurrencyLocked).not.toHaveBeenCalled();
    expect(billingSettingsRepository.followCurrency).not.toHaveBeenCalled();
  });

  it("keeps the currency once anything is priced or invoiced", async () => {
    const one = async () => [{ id: "x" }] as never;
    const owners: [object, string][] = [
      [invoiceCostRepository, "listByShipmentId"],
      [sellingCostRepository, "listByShipmentId"],
      [additionalChargeRepository, "listByShipmentId"],
      [generatedInvoiceRepository, "listByShipmentId"],
      [customsInvoiceLineRepository, "listLines"],
    ];
    for (const [repo, method] of owners) {
      Object.assign(repo, { [method]: vi.fn(one) });
      await invoicingService.startOrFollowBilling(COMPANY, SHIPMENT, "c1");
      Object.assign(repo, { [method]: nothing });
    }
    vi.mocked(invoiceRepository.listByShipment).mockResolvedValue([{ id: "i1" }] as never);
    await invoicingService.startOrFollowBilling(COMPANY, SHIPMENT, "c1");
    expect(billingSettingsRepository.followCurrency).not.toHaveBeenCalled();
    expect(billingSettingsRepository.withCurrencyLocked).not.toHaveBeenCalled();
  });

  it("writes nothing when the currency is the new customer's already, and starts the billing of a shipment without settings", async () => {
    currencyOf.c2 = "EUR";
    await invoicingService.startOrFollowBilling(COMPANY, SHIPMENT, "c1");
    expect(billingSettingsRepository.followCurrency).not.toHaveBeenCalled();
    vi.mocked(billingSettingsRepository.getByShipmentId).mockResolvedValue(null);
    await invoicingService.startOrFollowBilling(COMPANY, SHIPMENT, "c1");
    expect(billingSettingsRepository.createIfMissing).toHaveBeenCalledWith(SHIPMENT, COMPANY, { billingCurrency: "EUR" });
    currencyOf.c2 = "CZK";
  });
});

describe("getInvoicingData", () => {
  // A shipment without cost rows whose billing settings remember the quote its costs came from.
  const settingsWith = (quoteRef: string) =>
    Object.assign(billingSettingsRepository, {
      getByShipmentId: vi.fn(async () => ({ id: "settings-1", shipmentId: SHIPMENT, billingCurrency: "CZK", roe: "1", quoteRef })),
    });

  beforeEach(() => {
    const none = { listByShipmentId: vi.fn(async () => []) };
    for (const repository of [invoiceCostRepository, sellingCostRepository, additionalChargeRepository, billingOverrideRepository, generatedInvoiceRepository]) {
      Object.assign(repository, none);
    }
  });

  it("brings the quote the costs were copied from: its validity and who owns it", async () => {
    settingsWith(REF);
    salesQuoteGet.mockResolvedValueOnce({ quote: { quoteNumber: REF, validUntil: "2026-11-30", ownerName: "Jana Nováková" } } as Awaited<ReturnType<typeof quotes.salesQuoteGet>>);
    const data = await invoicingService.getInvoicingData(SHIPMENT, COMPANY);
    expect(data.costsQuote).toEqual({ quoteNumber: REF, validUntil: "2026-11-30", ownerName: "Jana Nováková" });
    expect(salesQuoteGet).toHaveBeenCalledWith({ quoteNumber: REF });
  });

  it("names the master jobs its shares come from, a deleted one with no number (MJ30-2044, MJ30-0411)", async () => {
    settingsWith("");
    const share = (masterJobId: string) => ({ id: masterJobId, sourceMasterJobRef: `master:${masterJobId}:line-1`, createdAt: new Date(), updatedAt: new Date() });
    Object.assign(sellingCostRepository, { listByShipmentId: vi.fn(async () => [share("mj-left"), share("mj-gone"), share("mj-left")]) });
    vi.mocked(shipments._internalMasterJobBasics).mockResolvedValueOnce({ masterJobs: [{ id: "mj-left", mczNumber: "MCZCONSOL00000099" }] } as never);
    expect((await invoicingService.getInvoicingData(SHIPMENT, COMPANY)).shareMasterJobs).toEqual([
      { id: "mj-left", mczNumber: "MCZCONSOL00000099" },
      { id: "mj-gone", mczNumber: "" },
    ]);
    expect(shipments._internalMasterJobBasics).toHaveBeenCalledWith({ ids: ["mj-left", "mj-gone"] });
    vi.mocked(shipments._internalMasterJobBasics).mockRejectedValueOnce(new Error("shipments is down"));
    expect((await invoicingService.getInvoicingData(SHIPMENT, COMPANY)).shareMasterJobs).toBeUndefined();
  });

  it("asks nothing for a reference that names no sales quote", async () => {
    settingsWith("ACME-PO-17");
    await expect(invoicingService.getInvoicingData(SHIPMENT, COMPANY)).resolves.toMatchObject({ costsQuote: null });
    expect(salesQuoteGet).not.toHaveBeenCalled();
  });

  it("loads the costs all the same when the quote is gone or cannot be read", async () => {
    settingsWith(REF);
    salesQuoteGet.mockRejectedValueOnce(APIError.notFound("Quote not found"));
    await expect(invoicingService.getInvoicingData(SHIPMENT, COMPANY)).resolves.toMatchObject({ costsQuote: null, costs: [] });
    expect(log.warn).not.toHaveBeenCalled();
    salesQuoteGet.mockRejectedValueOnce(new Error("quotes is down"));
    await expect(invoicingService.getInvoicingData(SHIPMENT, COMPANY)).resolves.toMatchObject({ costsQuote: null });
    expect(log.warn).toHaveBeenCalledTimes(1);
  });
});

describe("selling rows on an issued invoice", () => {
  const ROW = "0f5c1c3e-6a0e-4d7f-9a59-2d1b6f0c7a11";
  const RECORD = { id: ROW, shipmentId: SHIPMENT, category: "", description: "", customer: "", qty: "1", amount: "0", currency: "CZK", invoice: true, vatCode: null, sortOrder: 0, createdAt: new Date("2026-11-09T08:00:00Z") };
  const updateLine = vi.fn();
  const writeUnlessInvoiced = vi.fn();
  const isSplitRow = vi.fn();

  beforeEach(() => {
    Object.assign(sellingCostRepository, { updateLine, writeUnlessInvoiced, isSplitRow });
    updateLine.mockResolvedValue(RECORD);
    isSplitRow.mockResolvedValue(false);
  });

  it("can be neither changed nor deleted: the user is told to credit the invoice", async () => {
    writeUnlessInvoiced.mockResolvedValue("invoiced");
    await expect(invoicingService.updateSellingCost(ROW, COMPANY, SHIPMENT, { amount: "100" })).rejects.toThrow(/issued invoice/);
    await expect(invoicingService.deleteSellingCost(ROW, COMPANY, SHIPMENT)).rejects.toThrow(/issued invoice/);
    expect(writeUnlessInvoiced).toHaveBeenNthCalledWith(1, ROW, COMPANY, SHIPMENT, { data: expect.objectContaining({ amount: "100" }) }, { mayUntickSplit: true, after: follow.after });
    expect(writeUnlessInvoiced).toHaveBeenNthCalledWith(2, ROW, COMPANY, SHIPMENT, { delete: true }, { after: follow.after });
    expect(updateLine).not.toHaveBeenCalled();
    // Nothing was written: nothing is sent.
    expect(follow.deliver).not.toHaveBeenCalled();
  });

  it("may still move in the list (Duplicate / Undo renumber the rows below)", async () => {
    await expect(invoicingService.updateSellingCost(ROW, COMPANY, SHIPMENT, { sortOrder: 3 })).resolves.toBeTruthy();
    expect(updateLine).toHaveBeenCalledWith(ROW, COMPANY, SHIPMENT, { sortOrder: 3 }, { mayUntickSplit: true });
    expect(writeUnlessInvoiced).not.toHaveBeenCalled();
  });

  it("leaves a row not on one (or freed by a credit note) to change and delete as before", async () => {
    writeUnlessInvoiced.mockResolvedValue(RECORD);
    await expect(invoicingService.updateSellingCost(ROW, COMPANY, SHIPMENT, { amount: "100" })).resolves.toBeTruthy();
    await expect(invoicingService.deleteSellingCost(ROW, COMPANY, SHIPMENT)).resolves.toBeUndefined();
  });

  it("takes a master job's demurrage off the invoice only for a manager: a user asks for its deletion", async () => {
    isSplitRow.mockResolvedValue(true);
    writeUnlessInvoiced.mockResolvedValue(RECORD);
    await expect(invoicingService.updateSellingCost(ROW, COMPANY, SHIPMENT, { invoice: false }, "user")).rejects.toMatchObject({ code: "permission_denied" });
    expect(writeUnlessInvoiced).not.toHaveBeenCalled();
    // putting it on the invoice, or a manager taking it off, goes through
    await invoicingService.updateSellingCost(ROW, COMPANY, SHIPMENT, { invoice: true }, "user");
    expect(writeUnlessInvoiced).toHaveBeenLastCalledWith(ROW, COMPANY, SHIPMENT, { data: { invoice: true } }, { mayUntickSplit: false, after: follow.after });
    await invoicingService.updateSellingCost(ROW, COMPANY, SHIPMENT, { invoice: false }, "manager");
    expect(writeUnlessInvoiced).toHaveBeenLastCalledWith(ROW, COMPANY, SHIPMENT, { data: { invoice: false } }, { mayUntickSplit: true, after: follow.after });
  });

  it("refuses a save over what someone else changed meanwhile (fault 292), judging the line as it is when written", async () => {
    writeUnlessInvoiced.mockResolvedValueOnce("changed");
    await expect(invoicingService.updateSellingCost(ROW, COMPANY, SHIPMENT, { amount: "12000" }, "user", { amount: "10000.00" })).rejects.toMatchObject({ code: "aborted", message: expect.stringMatching(/changed meanwhile/) });
    const { asRead } = writeUnlessInvoiced.mock.lastCall![4] as { asRead: (row: unknown) => boolean };
    expect(asRead({ ...RECORD, amount: "10000.00" })).toBe(true);
    expect(asRead({ ...RECORD, amount: "11000.00" })).toBe(false);
    // Saved once already (the answer was lost): the same save again is no conflict.
    expect(asRead({ ...RECORD, amount: "12000.00" })).toBe(true);
  });

  it("brings a deleted line back as it was, and says when it was replaced meanwhile (faults 96-98)", async () => {
    const restoreLine = vi.fn(async (): Promise<unknown> => ({ ...RECORD, vatCode: "S21", sourceWarehouseRef: "warehouse:x:storage" }));
    Object.assign(sellingCostRepository, { restoreLine });
    await expect(invoicingService.restoreSellingCost(ROW, COMPANY, SHIPMENT, 2)).resolves.toMatchObject({ vatCode: "S21", sourceWarehouseRef: "warehouse:x:storage", createdAt: "2026-11-09T08:00:00.000Z" });
    expect(restoreLine).toHaveBeenCalledWith(ROW, COMPANY, SHIPMENT, 2, follow.after);
    expect(follow.deliver).toHaveBeenCalledTimes(1);
    restoreLine.mockResolvedValueOnce("replaced");
    await expect(invoicingService.restoreSellingCost(ROW, COMPANY, SHIPMENT)).rejects.toThrow(/charge the customer twice/);
    restoreLine.mockResolvedValueOnce(null);
    await expect(invoicingService.restoreSellingCost(ROW, COMPANY, SHIPMENT)).rejects.toMatchObject({ code: "not_found" });
  });

  it("answers a row that is not there as before", async () => {
    writeUnlessInvoiced.mockResolvedValue(null);
    await expect(invoicingService.deleteSellingCost(ROW, COMPANY, SHIPMENT)).rejects.toThrow(/not found/);
  });
});

describe("a billed shipment", () => {
  // Its first invoice issued and not credited.
  const billed = () => vi.mocked(invoiceRepository.countOpenInvoices).mockResolvedValue(1);
  const ROW = "0f5c1c3e-6a0e-4d7f-9a59-2d1b6f0c7a12";
  const RECORD = { id: ROW, shipmentId: SHIPMENT, category: "storage", description: "", customer: "", qty: "1", amount: "250.00", currency: "EUR", invoice: true, vatCode: null, sortOrder: 4, createdAt: new Date("2026-11-20T08:00:00Z") };
  const createLine = vi.fn();
  const writeUnlessInvoiced = vi.fn();
  const isSplitRow = vi.fn();

  beforeEach(() => {
    Object.assign(sellingCostRepository, { createLine, writeUnlessInvoiced, isSplitRow });
    createLine.mockResolvedValue(RECORD);
    writeUnlessInvoiced.mockResolvedValue(RECORD);
    isSplitRow.mockResolvedValue(false);
  });

  it("takes a new selling row (a late storage), which goes on its next invoice", async () => {
    billed();
    await expect(invoicingService.addSellingCost(SHIPMENT, COMPANY, { category: "storage", amount: "250", currency: "EUR" })).resolves.toMatchObject({ id: ROW, invoice: true, createdAt: "2026-11-20T08:00:00.000Z" });
    // Written with what it owes the shipment's statuses (X1 / K14), which are sent once it is.
    expect(createLine).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ shipmentId: SHIPMENT, category: "storage", amount: "250", currency: "EUR" }), follow.after);
    expect(follow.deliver).toHaveBeenCalledTimes(1);
    expect(follow.deliver.mock.invocationCallOrder[0]!).toBeGreaterThan(createLine.mock.invocationCallOrder[0]!);
    vi.mocked(invoiceRepository.countOpenInvoices).mockReset().mockResolvedValue(0);
  });

  it("gives a new line the id its page made, so a repeated save adds no second one (fault 293)", async () => {
    await invoicingService.addSellingCost(SHIPMENT, COMPANY, { amount: "250" }, ROW.toUpperCase());
    expect(createLine).toHaveBeenLastCalledWith(COMPANY, expect.objectContaining({ id: ROW }), follow.after);
    await expect(invoicingService.addSellingCost(SHIPMENT, COMPANY, {}, "nonsense")).rejects.toMatchObject({ code: "invalid_argument" });
    createLine.mockResolvedValueOnce(null);
    await expect(invoicingService.addSellingCost(SHIPMENT, COMPANY, {}, ROW)).rejects.toMatchObject({ code: "already_exists" });
  });

  it("edits and deletes a selling row that is on no issued invoice, and refuses one that is", async () => {
    billed();
    await expect(invoicingService.updateSellingCost(ROW, COMPANY, SHIPMENT, { amount: "300" })).resolves.toMatchObject({ id: ROW });
    await expect(invoicingService.deleteSellingCost(ROW, COMPANY, SHIPMENT)).resolves.toBeUndefined();
    // Each write is followed by the send of what it owed.
    expect(follow.deliver).toHaveBeenCalledTimes(2);
    writeUnlessInvoiced.mockResolvedValue("invoiced");
    await expect(invoicingService.updateSellingCost(ROW, COMPANY, SHIPMENT, { amount: "300" })).rejects.toThrow(/issued invoice/);
    await expect(invoicingService.deleteSellingCost(ROW, COMPANY, SHIPMENT)).rejects.toThrow(/issued invoice/);
    vi.mocked(invoiceRepository.countOpenInvoices).mockReset().mockResolvedValue(0);
  });
});

describe("a billed shipment's buying", () => {
  const billed = () => vi.mocked(invoiceRepository.countOpenInvoices).mockResolvedValueOnce(1);
  const refused = /billed.*Credit the invoice/;

  it("takes no new or changed cost by hand, no estimate and no quote's costs", async () => {
    billed();
    await expect(invoicingService.addBuyingCost("ship", "co", { estAmount: "10" })).rejects.toThrow(refused);
    billed();
    await expect(invoicingService.updateBuyingCost("row", "co", "ship", { estAmount: "10" })).rejects.toThrow(refused);
    billed();
    await expect(invoicingService.addBuyingCost("ship", "co", { realAmount: "10" })).rejects.toThrow(refused);
    // A real cost goes in on a billed line only with a supplier's invoice number (User Council Q1): this one has none.
    billed();
    (invoiceCostRepository as unknown as { findLine: unknown }).findLine = vi.fn(async () => ({ id: "row", invoiceNumber: "", sourceQuoteNumber: null, supplierCustomerId: null }));
    await expect(invoicingService.updateBuyingCost("row", "co", "ship", { realAmount: "10" })).rejects.toThrow(/billed: a real cost goes in only with the supplier's invoice number/);
    delete (invoiceCostRepository as unknown as { findLine?: unknown }).findLine;
    billed();
    (invoiceCostRepository as unknown as { findLine: unknown }).findLine = vi.fn(async () => ({ id: "row", invoiceNumber: "", realAmount: null, afterInvoicing: false }));
    await expect(invoicingService.deleteBuyingCost("row", "co", "ship", "", false, "manager")).rejects.toThrow(refused);
    // A charge agreed after the invoicing is a manager's to take off, while no invoice of it is in (Council Outlay 19, F2).
    (invoiceCostRepository as unknown as { findLine: unknown }).findLine = vi.fn(async () => ({ id: "row", invoiceNumber: "", realAmount: null, afterInvoicing: true }));
    await expect(invoicingService.deleteBuyingCost("row", "co", "ship", "", false, "user")).rejects.toThrow(/manager/);
    (invoiceCostRepository as unknown as { findLine: unknown }).findLine = vi.fn(async () => ({ id: "row", invoiceNumber: "FV1", realAmount: "60.00", afterInvoicing: true }));
    billed();
    await expect(invoicingService.deleteBuyingCost("row", "co", "ship", "", false, "manager")).rejects.toThrow(refused);
    delete (invoiceCostRepository as unknown as { findLine?: unknown }).findLine;
    billed();
    await expect(invoicingService.restoreBuyingCost("row", "co", "ship")).rejects.toThrow(refused);
    billed();
    await expect(invoicingService.importQuote("ship", "co", "QCZ1", "both", false)).rejects.toThrow(refused);
    billed();
    await expect(invoicingService.addAdditionalCharge("ship", "co", {})).rejects.toThrow(refused);
    vi.mocked(invoiceRepository.countOpenInvoices).mockReset().mockResolvedValue(0);
  });
});

it("tells the shipment's History what a quote's copy brought (fault 25)", async () => {
  await invoicingService.importQuote(SHIPMENT, COMPANY, REF, "both", false);
  expect(history.tellCostHistory).toHaveBeenCalledExactlyOnceWith(COMPANY, SHIPMENT, [{ what: "copied", before: "", after: `2 buying and 1 selling lines from ${REF}` }]);
});

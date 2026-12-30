import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lines = vi.hoisted(() => ({
  listLines: vi.fn(),
  addLine: vi.fn(),
  updateLine: vi.fn(),
  softDeleteLine: vi.fn(),
}));
const invoices = vi.hoisted(() => ({ getInvoice: vi.fn(), upsertInvoice: vi.fn(), setCurrency: vi.fn(), othersWithNumber: vi.fn(), jobsWithNumber: vi.fn() }));
vi.mock("../repositories/customsInvoice.repository", () => ({
  customsInvoiceLineRepository: lines,
  customsInvoiceRepository: invoices,
}));
// The Encore runtime isn't loaded under vitest; APIError only needs to carry its message here.
const shipments = vi.hoisted(() => ({ assertShipmentExists: vi.fn() }));
vi.mock("../../../lib/shipmentRefs", () => shipments);
vi.mock("encore.dev/api", () => ({
  APIError: { notFound: (msg: string) => new Error(msg), invalidArgument: (msg: string) => new Error(msg), aborted: (msg: string) => new Error(msg) },
}));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const clients = vi.hoisted(() => ({ _internalShipmentBasics: vi.fn(), shipmentGet: vi.fn() }));
const fx = vi.hoisted(() => ({ fxRatesOn: vi.fn() }));
vi.mock("~encore/clients", () => ({ shipments: clients, fx }));
const settings = vi.hoisted(() => ({ getByShipmentId: vi.fn() }));
vi.mock("../repositories/billingSettings.repository", () => ({ billingSettingsRepository: settings }));

import { customsInvoicingService } from "../services/customsInvoicing.service";

const COMPANY = "00000000-0000-0000-0000-000000000001";
const SHIPMENT = "00000000-0000-0000-0000-0000000000aa";
const row = (over: Record<string, unknown> = {}) => ({
  id: "l1", shipmentId: SHIPMENT, category: "Duty", currency: "CZK", value: "100.00", sortOrder: 0,
  companyId: COMPANY, createdAt: new Date(), updatedAt: new Date(), deletedAt: null, ...over,
});

type Line = ReturnType<typeof row>;

/** The line as the database holds it when the write reaches it: the write's check sees it, as under its lock. */
const stored = (over: Record<string, unknown> = {}) =>
  lines.updateLine.mockImplementation(async (_id: string, _c: string, _s: string, data: object, check: (now: Line) => void) => {
    check(row(over));
    return row({ ...over, ...data });
  });
/** The same for the shipment's number. */
const storedNumber = (now: string) => {
  invoices.getInvoice.mockResolvedValue({ issuedInvoiceNumber: now });
  invoices.upsertInvoice.mockImplementation(async (_s: string, _c: string, issuedInvoiceNumber: string, check: (now: string) => void) => {
    check(now);
    return { issuedInvoiceNumber };
  });
};

beforeEach(() => {
  vi.resetAllMocks();
  invoices.othersWithNumber.mockResolvedValue([]);
  vi.useFakeTimers({ now: new Date("2026-12-23T16:00:00Z"), toFake: ["Date"] });
  settings.getByShipmentId.mockResolvedValue(null);
  clients.shipmentGet.mockResolvedValue({ shipment: { tradeDirection: "Import", estimatedArrival: null, estimatedDeparture: null, actualArrival: "2026-12-19" } });
  fx.fxRatesOn.mockImplementation(async ({ date }: { date: string }) => rates(date));
});
afterEach(() => void vi.useRealTimers());

/** The ČNB rates as fx answers them for a day. */
const rates = (date: string, over = {}) => ({ date, fixingDate: date, provisional: false, missing: false, roePct: 102, rates: [{ currency: "EUR", rate: 25 }, { currency: "HUF", rate: 0.06 }], retired: [], ...over });

describe("customsInvoicingService", () => {
  it("returns the lines and a blank number when none was issued", async () => {
    lines.listLines.mockResolvedValue([row()]);
    invoices.getInvoice.mockResolvedValue(null);
    expect(await customsInvoicingService.get(SHIPMENT, COMPANY)).toEqual({
      lines: [{ id: "l1", shipmentId: SHIPMENT, category: "Duty", currency: "CZK", value: "100.00", sortOrder: 0 }],
      issuedInvoiceNumber: "",
      numberAlsoOn: [],
      conversion: { currency: "CZK", rates: [{ currency: "CZK", czk: 1 }, { currency: "EUR", czk: 25 }], rateDate: "2026-12-19", roePct: 102, kept: false, problem: "", warning: "" },
    });
    expect(invoices.othersWithNumber).not.toHaveBeenCalled();
  });

  it("writes only the fields sent, a cleared value as null", async () => {
    lines.updateLine.mockResolvedValue(row({ value: null }));
    await customsInvoicingService.updateLine(SHIPMENT, "l1", COMPANY, { value: "  " });
    expect(lines.updateLine).toHaveBeenCalledWith("l1", COMPANY, SHIPMENT, { value: null }, expect.any(Function));
  });

  it("normalises category and currency", async () => {
    lines.addLine.mockResolvedValue(row());
    await customsInvoicingService.addLine(SHIPMENT, COMPANY, { category: " Duty ", currency: "eur", value: "12.5" });
    expect(lines.addLine).toHaveBeenCalledWith(COMPANY, {
      shipmentId: SHIPMENT, category: "Duty", currency: "EUR", value: "12.5",
    });
  });

  it("refuses a value that is not an amount instead of letting Postgres fail", async () => {
    await expect(customsInvoicingService.updateLine(SHIPMENT, "l1", COMPANY, { value: "1.000.50" })).rejects.toThrow(
      "value must be a number",
    );
    expect(lines.updateLine).not.toHaveBeenCalled();
  });

  it("reports a line of another shipment or company as not found", async () => {
    lines.updateLine.mockResolvedValue(null);
    lines.softDeleteLine.mockResolvedValue(null);
    await expect(customsInvoicingService.updateLine(SHIPMENT, "x", COMPANY, { category: "VAT" })).rejects.toThrow("Line not found");
    await expect(customsInvoicingService.deleteLine(SHIPMENT, "x", COMPANY)).rejects.toThrow("Line not found");
  });

  it("checks a new shipment before its first line or invoice number", async () => {
    lines.addLine.mockResolvedValue(row());
    shipments.assertShipmentExists.mockRejectedValueOnce(new Error("Shipment not found"));
    await expect(customsInvoicingService.addLine(SHIPMENT, COMPANY, {})).rejects.toThrow("Shipment not found");
    expect(lines.addLine).not.toHaveBeenCalled();
  });

  // CU30-2621, CU30-2622: a changed category or currency carried the amount the browser had, over a colleague's.
  describe("a change of what someone else changed meanwhile", () => {
    const update = (input: object, shown?: object) => customsInvoicingService.updateLine(SHIPMENT, "l1", COMPANY, input, shown);

    it("is refused, and says which part", async () => {
      stored({ value: "120.00" });
      await expect(update({ value: "90" }, { value: "100.00" })).rejects.toThrow("the value was changed meanwhile by someone else");
      stored({ value: null, category: "VAT" });
      await expect(update({ value: "90", category: "Other" }, { value: "100.00", category: "Duty" })).rejects.toThrow("the category and value was changed");
    });

    it("goes through when only another part was changed", async () => {
      stored({ value: "120.00" });
      expect(await update({ category: "VAT" }, { category: "Duty" })).toMatchObject({ category: "VAT", value: "120.00" });
      // What was shown of a part that is not sent is not asked about.
      expect(await update({ category: "VAT" }, { category: "Duty", value: "100.00" })).toMatchObject({ category: "VAT" });
    });

    it("compares amounts as numbers and nothing as nothing", async () => {
      stored({ value: "100.50" });
      expect(await update({ value: "7" }, { value: "100.5" })).toMatchObject({ value: "7" });
      stored({ value: null });
      expect(await update({ value: "7" }, { value: "" })).toMatchObject({ value: "7" });
      await expect(update({ value: "7" }, { value: "0" })).rejects.toThrow("the value was changed");
    });

    it("is no conflict when the line already holds what is saved, nor when the page told nothing", async () => {
      stored({ value: "90.00" });
      await expect(update({ value: "90" }, { value: "100.00" })).resolves.toMatchObject({ id: "l1" });
      await expect(update({ value: "80" })).resolves.toMatchObject({ id: "l1" });
    });
  });

  it("takes only a currency the app invoices in, and keeps one a line has already", async () => {
    await expect(customsInvoicingService.addLine(SHIPMENT, COMPANY, { currency: "XYZ" })).rejects.toThrow("XYZ is not a currency the app invoices in");
    stored();
    await expect(customsInvoicingService.updateLine(SHIPMENT, "l1", COMPANY, { currency: "xyz" })).rejects.toThrow("XYZ is not a currency");
    await expect(customsInvoicingService.updateLine(SHIPMENT, "l1", COMPANY, { currency: " " })).rejects.toThrow("Nothing is not a currency");
    stored({ currency: "XYZ" });
    await expect(customsInvoicingService.updateLine(SHIPMENT, "l1", COMPANY, { currency: "XYZ", value: "5" })).resolves.toMatchObject({ value: "5" });
  });

  it("trims the issued invoice number", async () => {
    storedNumber("");
    expect(await customsInvoicingService.setIssuedInvoiceNumber(SHIPMENT, COMPANY, " FV-1 ")).toEqual({ issuedInvoiceNumber: "FV-1", numberAlsoOn: [] });
    expect(invoices.upsertInvoice).toHaveBeenCalledWith(SHIPMENT, COMPANY, "FV-1", expect.any(Function), { currency: "CZK", fxDate: "2026-12-19", roePct: "102" });
  });

  it("does not put a number over the one someone else wrote meanwhile", async () => {
    storedNumber("FV-2");
    await expect(customsInvoicingService.setIssuedInvoiceNumber(SHIPMENT, COMPANY, "FV-1", "")).rejects.toThrow("the number was changed meanwhile");
    await expect(customsInvoicingService.setIssuedInvoiceNumber(SHIPMENT, COMPANY, "FV-1", "FV-2")).resolves.toMatchObject({ issuedInvoiceNumber: "FV-1" });
    await expect(customsInvoicingService.setIssuedInvoiceNumber(SHIPMENT, COMPANY, "FV-2", "")).resolves.toMatchObject({ issuedInvoiceNumber: "FV-2" });
  });

  it("names the other shipments with the same number, and saves it all the same", async () => {
    storedNumber("");
    invoices.othersWithNumber.mockResolvedValue(["s2"]);
    clients._internalShipmentBasics.mockResolvedValueOnce({ shipments: [{ id: "s2", jobNumber: "CZ00000002" }] });
    expect(await customsInvoicingService.setIssuedInvoiceNumber(SHIPMENT, COMPANY, "FV-1", "")).toEqual({
      issuedInvoiceNumber: "FV-1",
      numberAlsoOn: ["CZ00000002"],
    });
    // The look failing is no reason to fail the save.
    clients._internalShipmentBasics.mockRejectedValueOnce(new Error("down"));
    expect(await customsInvoicingService.setIssuedInvoiceNumber(SHIPMENT, COMPANY, "FV-1", "")).toEqual({ issuedInvoiceNumber: "FV-1", numberAlsoOn: [] });
  });
});

// Owner's decision, 30 Dec 2026: the total is in one currency, at the rate of a customer invoice.
describe("the one currency of the total", () => {
  const conversion = async (invoice: object | null = null) => {
    lines.listLines.mockResolvedValue([]);
    invoices.getInvoice.mockResolvedValue(invoice && { issuedInvoiceNumber: "", currency: "", fxDate: null, roePct: null, ...invoice });
    return (await customsInvoicingService.get(SHIPMENT, COMPANY)).conversion;
  };

  it("is the one picked, else the job's billing currency", async () => {
    settings.getByShipmentId.mockResolvedValue({ billingCurrency: "EUR" });
    expect((await conversion()).currency).toBe("EUR");
    expect((await conversion({ currency: "USD" })).currency).toBe("USD");
    expect(settings.getByShipmentId).toHaveBeenCalledWith(SHIPMENT, COMPANY);
  });

  it("uses the last rate there is, and says so, while the tax date is to come or today's rate is not in", async () => {
    clients.shipmentGet.mockResolvedValue({ shipment: { tradeDirection: "Import", estimatedArrival: "2026-12-28", estimatedDeparture: null } });
    expect(await conversion()).toMatchObject({ rateDate: "2026-12-23", warning: "The job's tax date (28.12.2026) is still to come: the last ČNB rate is used, of 23.12.2026." });
    expect(fx.fxRatesOn).toHaveBeenCalledWith({ date: "2026-12-23" });
    clients.shipmentGet.mockResolvedValue({ shipment: { tradeDirection: "Import", estimatedArrival: null, estimatedDeparture: null, actualArrival: "2026-12-23" } });
    fx.fxRatesOn.mockResolvedValue(rates("2026-12-23", { provisional: true, fixingDate: "2026-12-22" }));
    expect(await conversion()).toMatchObject({ rateDate: "2026-12-22", warning: "Today's ČNB rate comes at 15:00: until then the last ČNB rate is used, of 22.12.2026." });
  });

  it("keeps the day and the ROE % once the invoice has its number, whatever the tax date or the ROE is by now", async () => {
    expect(await conversion({ issuedInvoiceNumber: "FV-1", currency: "CZK", fxDate: "2026-12-10", roePct: "101.500" })).toMatchObject({ rateDate: "2026-12-10", roePct: 101.5, kept: true });
    expect(clients.shipmentGet).not.toHaveBeenCalled();
    storedNumber("FV-1");
    invoices.getInvoice.mockResolvedValue({ issuedInvoiceNumber: "FV-1", currency: "CZK", fxDate: "2026-12-10", roePct: "101.500" });
    await customsInvoicingService.setIssuedInvoiceNumber(SHIPMENT, COMPANY, "FV-2");
    expect(invoices.upsertInvoice.mock.lastCall![4]).toBeNull();
    // Emptied, it is no issued invoice: nothing is asked for.
    await customsInvoicingService.setIssuedInvoiceNumber(SHIPMENT, COMPANY, " ");
    expect(invoices.upsertInvoice.mock.lastCall!.slice(2, 5)).toEqual(["", expect.any(Function), null]);
  });

  it("says why there is no rate, and still answers the lines and saves the number", async () => {
    fx.fxRatesOn.mockResolvedValue(rates("2026-12-19", { missing: true }));
    expect(await conversion()).toMatchObject({ rateDate: null, problem: expect.stringMatching(/^The ČNB rates of 19.12.2026 have not been imported/) });
    fx.fxRatesOn.mockRejectedValue(new Error("down"));
    expect(await conversion()).toMatchObject({ currency: "CZK", rates: [{ currency: "CZK", czk: 1 }], problem: expect.stringMatching(/could not be read just now/) });
    storedNumber("");
    await expect(customsInvoicingService.setIssuedInvoiceNumber(SHIPMENT, COMPANY, "FV-1")).resolves.toMatchObject({ issuedInvoiceNumber: "FV-1" });
    expect(invoices.upsertInvoice.mock.lastCall![4]).toBeNull();
  });

  it("is saved in the caller's company, only as one the app invoices in, and not over a colleague's", async () => {
    const holds = (now: string) =>
      invoices.setCurrency.mockImplementation(async (_s: string, _c: string, currency: string, check: (now: string) => void) => {
        check(now);
        return { currency };
      });
    holds("");
    expect(await customsInvoicingService.setCurrency(SHIPMENT, COMPANY, "eur", "CZK")).toEqual({ currency: "EUR" });
    expect(invoices.setCurrency).toHaveBeenCalledWith(SHIPMENT, COMPANY, "EUR", expect.any(Function));
    await expect(customsInvoicingService.setCurrency(SHIPMENT, COMPANY, "XYZ")).rejects.toThrow("XYZ is not a currency");
    await expect(customsInvoicingService.setCurrency(SHIPMENT, COMPANY, "")).rejects.toThrow("is not a currency");
    holds("USD");
    await expect(customsInvoicingService.setCurrency(SHIPMENT, COMPANY, "EUR", "CZK")).rejects.toThrow("the invoice currency was changed meanwhile");
    await expect(customsInvoicingService.setCurrency(SHIPMENT, COMPANY, "USD", "CZK")).resolves.toEqual({ currency: "USD" });
    shipments.assertShipmentExists.mockRejectedValueOnce(new Error("Shipment not found"));
    await expect(customsInvoicingService.setCurrency(SHIPMENT, COMPANY, "EUR")).rejects.toThrow("Shipment not found");
  });
});

describe("the jobs of a customs invoice number", () => {
  it("are read within the company, and not for a text without a figure", async () => {
    invoices.jobsWithNumber.mockResolvedValue([SHIPMENT]);
    expect(await customsInvoicingService.jobsWithNumber(COMPANY, "FV-17")).toEqual([SHIPMENT]);
    expect(invoices.jobsWithNumber).toHaveBeenCalledWith(COMPANY, "FV-17", 200);
    invoices.jobsWithNumber.mockClear();
    expect(await customsInvoicingService.jobsWithNumber(COMPANY, "shanghai")).toEqual([]);
    expect(invoices.jobsWithNumber).not.toHaveBeenCalled();
  });
});

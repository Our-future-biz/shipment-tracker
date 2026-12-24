import { beforeEach, describe, expect, it, vi } from "vitest";

// The overnight check run for real against stand-ins for the tariffs and trucking services and for
// the repositories: who it calls the services as, and what it reads and writes.
vi.mock("encore.dev", () => ({ appMeta: () => ({ environment: { cloud: "test" } }) }));
vi.mock("encore.dev/api", () => ({
  ErrCode: { InvalidArgument: "invalid_argument" },
  APIError: class APIError extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
}));
vi.mock("encore.dev/log", () => ({ default: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  tariffs: { _quoteTariffRefs: vi.fn(), _quoteTariffOffers: vi.fn() },
  trucking: { _internalTruckingRate: vi.fn(), _internalTruckingVersionsValid: vi.fn() },
}));
vi.mock("../../repositories/salesQuote.repository", () => ({
  salesQuoteRepository: { unsentWithTariffLines: vi.fn(), loadSales: vi.fn(), saveDocument: vi.fn(), withLockedQuote: vi.fn(), writeLifecycle: vi.fn() },
}));
vi.mock("../../repositories/quoteComment.repository", () => ({ quoteCommentRepository: { createForCompany: vi.fn() } }));

import log from "encore.dev/log";
import { tariffs, trucking } from "~encore/clients";
import { quoteCommentRepository } from "../../repositories/quoteComment.repository";
import { salesQuoteRepository } from "../../repositories/salesQuote.repository";
import type { SalesQuoteRecord } from "../../schemas/quote.schema";
import { checkQuote, runTariffCheck, TARIFF_CHECK_PAGE } from "../../services/tariffOvernight.service";
import { TARIFF_CHECK_AUTHOR_ID } from "../../lib/tariffOvernight";

const repository = vi.mocked(salesQuoteRepository);
const tariffApi = vi.mocked(tariffs);
const truckingApi = vi.mocked(trucking);
const chat = vi.mocked(quoteCommentRepository);

const COMPANY = "11111111-1111-4111-8111-111111111111";
const OLD = "ocean:22222222-2222-4222-8222-222222222222:r1";
const TODAY = "2026-11-09";

const data = {
  serviceType: "Sea FCL",
  direction: "Export",
  pol: "Hamburg (DEHAM)",
  pod: "Newark (USEWR)",
  containers: [{ type: "40' DC", qty: 1 }],
  buyingLines: [{ type: "Ocean freight", description: "Ocean freight Hamburg → Newark (OOCL)", currency: "USD", basis: "container", containerType: "40' DC", qty: 1, unitPrice: 1200, amount: 1200, tariffRef: OLD }],
  sellingLines: [],
  quoteStatus: "draft",
  timeline: [{ at: "2026-11-01" }],
};

const record = (over: Partial<SalesQuoteRecord> = {}) =>
  ({ id: "q1", companyId: COMPANY, quoteNumber: "QCZ20261101001", status: "draft", dataVersion: 7, ownerUserId: "u-owner", ownerLabel: "", substatus: null, lostReason: null, lostComment: null, validUntil: null, firstSentAt: null, customerId: null, data, ...over }) as unknown as SalesQuoteRecord;

/** What the tariffs say of a tariff's reference; a tariff for everything unless told otherwise. */
const check = (over: object) => ({ ref: OLD, tariffId: "t1", startsLater: false, validFrom: "2026-01-01", ports: [], directions: [], freightModes: [], ...over }) as never;
/** The quote as it is when the check locks it to write; as it was read unless a test changes it. */
let locked: SalesQuoteRecord | null;
/** What the check wrote. */
const written = () => repository.writeLifecycle.mock.calls[0]![2] as { state: { status: string }; entries: { kind: string; comment?: string; user?: string }[]; document: Record<string, unknown>; drop: string[] };

const found = { id: "q1", companyId: COMPANY, quoteNumber: "QCZ20261101001" };
const authData = { userID: TARIFF_CHECK_AUTHOR_ID, companyID: COMPANY, role: "user" };

beforeEach(() => {
  vi.clearAllMocks();
  repository.loadSales.mockResolvedValue(record());
  repository.saveDocument.mockImplementation(async () => record({ dataVersion: 8 }));
  locked = null;
  repository.withLockedQuote.mockImplementation(async (_company, _number, change) => change(locked ?? (await repository.loadSales.mock.results.at(-1)!.value), {} as never));
  tariffApi._quoteTariffRefs.mockResolvedValue({ checks: [check({ valid: false, validTo: "2026-10-31" })] });
  tariffApi._quoteTariffOffers.mockResolvedValue({
    offers: [{ versionId: "v2", rateId: "r2", tariffId: "t1", supplierName: "OOCL", via: "", validTo: "2026-12-31", totals: [{ currency: "USD", amount: 1350 }], lines: [{ containerType: "40' DC", currency: "USD", amount: 1350 }] }],
    refused: null,
    refusals: [],
  });
});

describe("the overnight tariff check of a quote", () => {
  it("asks the tariffs as the quote's company, so the services the offers call know whose they are", async () => {
    await checkQuote(found, TODAY);
    expect(tariffApi._quoteTariffRefs).toHaveBeenCalledWith({ date: TODAY, refs: [OLD] }, { authData });
    expect(tariffApi._quoteTariffOffers).toHaveBeenCalledWith(expect.objectContaining({ ocean: expect.objectContaining({ polCode: "DEHAM", podCode: "USEWR" }) }), { authData });
  });

  it("gives the lines of a tariff still valid its end date as it is now, and saves nothing when it is the same", async () => {
    tariffApi._quoteTariffRefs.mockResolvedValue({ checks: [check({ valid: true, validTo: "2027-01-31" })] });
    await expect(checkQuote(found, TODAY)).resolves.toBe(true);
    expect(tariffApi._quoteTariffOffers).not.toHaveBeenCalled();
    expect((repository.saveDocument.mock.calls[0]![2].data.buyingLines as { tariffValidTo?: string }[])[0]!.tariffValidTo).toBe("2027-01-31");
    // Only the day noted: no new version, so a colleague's open page isn't refused for it (mock council S2-6).
    expect(repository.saveDocument.mock.calls[0]![4]).toMatchObject({ keepVersion: true });
    expect(chat.createForCompany).not.toHaveBeenCalled();
    repository.saveDocument.mockClear();
    repository.loadSales.mockResolvedValue(record({ data: { ...data, buyingLines: data.buyingLines.map((l) => ({ ...l, tariffValidTo: "2027-01-31" })) } }));
    await expect(checkQuote(found, TODAY)).resolves.toBe(false);
    expect(repository.saveDocument).not.toHaveBeenCalled();
  });

  it("reads the quote again when its turn comes, and leaves one sent meanwhile alone", async () => {
    repository.loadSales.mockResolvedValue(record({ status: "quoted" }));
    await expect(checkQuote(found, TODAY)).resolves.toBe(false);
    expect(repository.loadSales).toHaveBeenCalledWith(COMPANY, found.quoteNumber);
    expect(tariffApi._quoteTariffRefs).not.toHaveBeenCalled();
    expect(repository.saveDocument).not.toHaveBeenCalled();
  });

  it("writes only what it changed, with a line of history, and tells the owner", async () => {
    await expect(checkQuote(found, TODAY)).resolves.toBe(true);
    expect(repository.withLockedQuote.mock.calls[0]!.slice(0, 2)).toEqual([COMPANY, found.quoteNumber]);
    expect(Object.keys(written().document)).toEqual(["tariffUpdates"]);
    expect(written().state.status).toBe("draft");
    expect(written().entries).toEqual([expect.objectContaining({ kind: "tariff", user: "Tariff check", comment: expect.stringContaining("waits for approval: was 1,200 USD, now 1,350 USD") })]);
    expect(repository.saveDocument).not.toHaveBeenCalled();
    expect(chat.createForCompany).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ authorId: TARIFF_CHECK_AUTHOR_ID, mentionedUserIds: ["u-owner"] }));
  });

  it("writes nothing and tells nobody when the quote was changed, sent or gone meanwhile", async () => {
    for (const now of [record({ dataVersion: 8 }), record({ status: "quoted" })]) {
      locked = now;
      await expect(checkQuote(found, TODAY)).resolves.toBe(false);
    }
    repository.withLockedQuote.mockResolvedValue(null);
    await expect(checkQuote(found, TODAY)).resolves.toBe(false);
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    expect(chat.createForCompany).not.toHaveBeenCalled();
  });

  it("puts a quote Ready to Send back to Draft when transport is left without a price, and only then (decision 9)", async () => {
    repository.loadSales.mockResolvedValue(record({ status: "ready_to_send" }));
    // A new rate that waits holds the quote by itself.
    await checkQuote(found, TODAY);
    expect(written().state.status).toBe("ready_to_send");
    repository.writeLifecycle.mockClear();
    tariffApi._quoteTariffOffers.mockResolvedValue({ offers: [], refused: null, refusals: [] });
    await checkQuote(found, TODAY);
    expect(written().state.status).toBe("draft");
    expect(written().entries.map((e) => e.kind)).toEqual(["tariff", "status"]);
    expect(written().document).toMatchObject({ buyingLines: [], tariffMissing: [{ ref: OLD, why: "removed" }] });
    expect(chat.createForCompany.mock.lastCall![1].message).toContain("The quote went from Ready to Send back to Draft.");
  });

  it("asks each of two deliveries from one tariff for its own place, and the same question once", async () => {
    const ref = "collection:22222222-2222-4222-8222-222222222222";
    const line = (postcode: string) => ({ type: "Delivery", description: "Delivery A → B", currency: "CZK", amount: 280, tariffRef: ref, pricedInputs: { postcode, country: "CZ" } });
    repository.loadSales.mockResolvedValue(record({ data: { serviceType: "Sea LCL", direction: "Import", delivery: "602 00 Brno", weight: 500, cbm: 1, buyingLines: [line("16000"), line("60200"), line("60200")], sellingLines: [] } }));
    tariffApi._quoteTariffRefs.mockResolvedValue({ checks: [check({ ref, valid: false, validTo: "2026-10-31" })] });
    await checkQuote(found, TODAY);
    expect(tariffApi._quoteTariffOffers.mock.calls.map(([r]) => r.collection!.customerPostcode)).toEqual(["16000", "60200"]);
  });

  it("keeps the lines of a route the tariffs refuse, and says so", async () => {
    tariffApi._quoteTariffOffers.mockResolvedValue({ offers: [], refused: "Choose the ports of loading and discharge (UN/LOCODE places)", refusals: [] });
    await checkQuote(found, TODAY);
    expect(written().document).not.toHaveProperty("buyingLines");
    expect(written().document.tariffUnchecked).toEqual([OLD]);
    expect(chat.createForCompany.mock.calls[0]![1].message).toContain("Choose the ports of loading and discharge");
  });

  it("does not ask for offers on a route the quote can't give, and keeps its lines", async () => {
    repository.loadSales.mockResolvedValue(record({ data: { ...data, direction: undefined } }));
    await checkQuote(found, TODAY);
    expect(tariffApi._quoteTariffOffers).not.toHaveBeenCalled();
    expect(written().document).not.toHaveProperty("buyingLines");
  });
});

// Approving another version until 30 June moves the start of this one to 1 July, after it priced the quote.
describe("a tariff that only starts later", () => {
  const priced = (pricedOn?: string) =>
    repository.loadSales.mockResolvedValue(record({ data: { ...data, buyingLines: data.buyingLines.map((l) => ({ ...l, tariffValidTo: "2027-12-31", ...(pricedOn ? { pricedOn } : {}) })) } }));
  const noOffer = () => tariffApi._quoteTariffOffers.mockResolvedValue({ offers: [], refused: null, refusals: [] });
  beforeEach(() => {
    tariffApi._quoteTariffRefs.mockResolvedValue({ checks: [check({ valid: true, startsLater: true, validFrom: "2027-07-01", validTo: "2027-12-31" })] });
  });

  it("holds lines priced for a day from its start on, and asks nothing", async () => {
    for (const day of ["2027-07-01", "2027-08-15"]) {
      priced(day);
      await expect(checkQuote(found, TODAY)).resolves.toBe(false);
    }
    expect(tariffApi._quoteTariffOffers).not.toHaveBeenCalled();
  });

  it("is lapsed for lines priced for a day before it: today's rate waits, or they are removed", async () => {
    priced("2026-11-01");
    await expect(checkQuote(found, TODAY)).resolves.toBe(true);
    expect(written().document.tariffUpdates).toEqual([expect.objectContaining({ newVersionId: "v2" })]);
    repository.writeLifecycle.mockClear();
    noOffer();
    await checkQuote(found, TODAY);
    expect(written().document.buyingLines).toEqual([]);
  });

  it("has lines that do not say their day take today's rate, and stay when there is none", async () => {
    priced();
    await expect(checkQuote(found, TODAY)).resolves.toBe(true);
    expect(written().document.tariffUpdates).toHaveLength(1);
    noOffer();
    await expect(checkQuote(found, TODAY)).resolves.toBe(false);
  });
});

describe("the revision of a Won quote", () => {
  it("is checked as an open quote, its save let through for a Won quote's revision only", async () => {
    repository.loadSales.mockResolvedValue(record({ status: "won", data: { ...data, wonRevisionOf: "QCZ20261020001" } }));
    await expect(checkQuote(found, TODAY)).resolves.toBe(true);
    // It stays Won.
    expect(written().state.status).toBe("won");
  });

  it("is told apart from a Won quote that is no revision, which is never touched", async () => {
    repository.loadSales.mockResolvedValue(record({ status: "won", data }));
    await expect(checkQuote(found, TODAY)).resolves.toBe(false);
    expect(tariffApi._quoteTariffRefs).not.toHaveBeenCalled();
    expect(truckingApi._internalTruckingRate).not.toHaveBeenCalled();
    expect(repository.saveDocument).not.toHaveBeenCalled();
  });
});

describe("a road quote", () => {
  const HAULIER = "33333333-3333-4333-8333-333333333333";
  const side = (tariffVersionId: string, total: number, owner: { id: string; name: string } | null) => ({
    tariffId: `t-${tariffVersionId}`,
    tariffName: owner ? "Haulier list" : "Standard",
    tariffVersionId,
    versionNo: 4,
    ownerCustomerId: owner?.id ?? null,
    ownerName: owner?.name ?? null,
    currency: "CZK",
    zoneCode: "Z1",
    zoneLabel: "Zone 1",
    bandLabel: "1 pallet",
    chargeable: { basis: "PALLET", quantity: 1, explanation: "" },
    lines: [{ code: "FREIGHT", label: "Freight", qty: 1, unit: "shipment", unitPrice: total, amount: total }],
    total,
    totalCzk: total,
    fx: null,
    preferred: true,
  });
  const roadData = {
    serviceType: "Road",
    road: { fromPostcode: "11000", toPostcode: "60200", pickupDate: null, pallets: 1 },
    roadPricing: {
      serviceLevel: "EXPRESS",
      sell: { tariffId: "t-sv1", tariffName: "Standard", tariffVersionId: "sv1", versionNo: 4, currency: "CZK", total: 4250, totalCzk: 4250 },
      buy: { haulierCustomerId: HAULIER, haulierName: "Haulier", tariffVersionId: "bv1", versionNo: 4, currency: "CZK", total: 3000, totalCzk: 3000, preferred: true },
    },
    buyingLines: [{ type: "Road freight", chargeCode: "road_freight", description: "Freight", currency: "CZK", amount: 3000, tariffRef: "trucking:bv1:EXPRESS" }],
    sellingLines: [{ type: "Road freight", chargeCode: "road_freight", description: "Freight", currency: "CZK", amount: 4250, tariffRef: "trucking:sv1:EXPRESS" }],
  };
  const rateToday = (buyTotal: number) =>
    truckingApi._internalTruckingRate.mockResolvedValue({
      ratedAt: "2026-11-09T02:00:00Z",
      results: [{ serviceLevel: "EXPRESS", label: "Express", promisedDate: null, promisedTime: null, promiseNote: "", sell: side("sv1", 4250, null), buy: [side("bv1", buyTotal, { id: HAULIER, name: "Haulier" })], excluded: [] }],
    } as never);

  beforeEach(() => {
    repository.loadSales.mockResolvedValue(record({ data: roadData }));
  });

  it("asks the trucking tariffs, as the quote's company, whether the versions it was priced on still hold on its rating day", async () => {
    rateToday(3000);
    truckingApi._internalTruckingVersionsValid.mockResolvedValue({ valid: ["sv1", "bv1"] });
    await expect(checkQuote(found, TODAY)).resolves.toBe(false);
    expect(truckingApi._internalTruckingVersionsValid).toHaveBeenCalledWith({ ids: ["sv1", "bv1"], date: TODAY }, { authData });
    expect(truckingApi._internalTruckingRate).toHaveBeenCalledWith(expect.objectContaining({ serviceLevels: ["EXPRESS"], pickupDate: TODAY }), { authData });
    // Every named level, not only the offered ones: a quote priced on a level switched off since is still
    // checked against its tariffs (not kept untouched, its road lines not removed).
    expect(truckingApi._internalTruckingRate.mock.calls[0][0]).not.toHaveProperty("offeredOnly");
    // Nothing moved: nothing is written.
    expect(repository.saveDocument).not.toHaveBeenCalled();
  });

  it("refreshes only its buying while they hold, telling the owner and holding nothing", async () => {
    rateToday(3100);
    truckingApi._internalTruckingVersionsValid.mockResolvedValue({ valid: ["sv1", "bv1"] });
    await expect(checkQuote(found, TODAY)).resolves.toBe(true);
    const saved = written().document;
    expect(saved.buyingLines).toEqual([expect.objectContaining({ amount: 3100, supplier: "Haulier", supplierCustomerId: HAULIER, tariffRef: "trucking:bv1:EXPRESS" })]);
    expect(saved.sellingLines).toEqual(roadData.sellingLines);
    expect(saved.roadPricing).toMatchObject({ buy: { total: 3100 }, sell: { total: 4250 } });
    expect(saved).not.toHaveProperty("tariffUpdates");
    expect(chat.createForCompany.mock.calls[0]![1].message).toContain("Buying was 3,000 CZK, now 3,100 CZK");
  });

  it("holds it for approval once a version it was priced on has lapsed", async () => {
    rateToday(3100);
    truckingApi._internalTruckingVersionsValid.mockResolvedValue({ valid: ["sv1"] });
    await expect(checkQuote(found, TODAY)).resolves.toBe(true);
    const saved = written().document;
    expect(saved).not.toHaveProperty("buyingLines");
    expect(saved.tariffUpdates).toEqual([expect.objectContaining({ kind: "road", buyNow: [{ currency: "CZK", amount: 3100 }] })]);
  });
});

describe("the overnight run", () => {
  it("goes through every page of quotes, one at a time, and a quote that fails stops nothing", async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `id-${from + i}`, companyId: COMPANY, quoteNumber: `Q${from + i}` }));
    repository.unsentWithTariffLines.mockResolvedValueOnce(page(0, TARIFF_CHECK_PAGE)).mockResolvedValueOnce(page(TARIFF_CHECK_PAGE, 2));
    repository.loadSales.mockRejectedValueOnce(new Error("boom"));
    await runTariffCheck(new Date("2026-11-09T02:00:00Z"));
    expect(repository.unsentWithTariffLines.mock.calls).toEqual([
      [null, TARIFF_CHECK_PAGE],
      [`id-${TARIFF_CHECK_PAGE - 1}`, TARIFF_CHECK_PAGE],
    ]);
    expect(repository.loadSales).toHaveBeenCalledTimes(TARIFF_CHECK_PAGE + 2);
    expect(log.error).toHaveBeenCalledTimes(1);
  });
});

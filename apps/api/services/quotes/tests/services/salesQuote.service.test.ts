import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The service is run for real - with the rules, the mapper, the policy and the owner matching it
// uses - against a stand-in for the repository and for the users of the auth service. What the
// repository's statements do to stored rows is not checked here.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/clients", () => ({
  auth: { usersList: vi.fn(), userLookup: vi.fn() },
  customers: { customerActivate: vi.fn(), _internalCustomerRefs: vi.fn(), _internalSupplierApprovalStates: vi.fn() },
  fx: { fxRatesOn: vi.fn() },
  loadingPlanner: { _internalPlansMoveQuote: vi.fn() },
  sales: { termsList: vi.fn() },
  shipments: { _internalShipmentsNamingQuote: vi.fn(), _internalShipmentsMoveQuote: vi.fn(), _internalQuoteReferencesByJob: vi.fn(), _internalCoLoadingNextSailings: vi.fn() },
  tariffs: { _quoteTariffRefs: vi.fn(async () => ({ checks: [] })) },
  trucking: { _internalTruckingRate: vi.fn(), _internalTruckingMarginFloor: vi.fn(), _internalTruckingNamingQuote: vi.fn() },
}));
vi.mock("../../topics", () => ({ quoteRenamed: { publish: vi.fn() } }));
vi.mock("../../services/quoteEvents.service", () => ({ deliverQuoteEvents: vi.fn(async () => ({ sent: 1, retry: 0, failed: 0 })) }));
vi.mock("../../repositories/quoteRename.repository", () => ({ quoteRenameRepository: { rename: vi.fn() } }));
vi.mock("../../repositories/quoteAttachment.repository", () => ({ quoteAttachmentRepository: { deleteForQuote: vi.fn() } }));
vi.mock("../../repositories/quoteComment.repository", () => ({ quoteCommentRepository: { createForCompany: vi.fn() } }));
// The floors Sales sets: none stored, so the council's defaults (and Trucking's for Road).
vi.mock("../../repositories/quoteGuardrail.repository", () => ({ quoteGuardrailRepository: { list: vi.fn(async () => []), save: vi.fn() } }));
// The warehouse questions as table rows (Council Outlay 6, step 5): written with the quote, read by the lists.
vi.mock("../../repositories/quoteInquiry.repository", () => ({ quoteInquiryRepository: { recordWarehouse: vi.fn(), listWarehouse: vi.fn(), warehouseAnswersFor: vi.fn(), withdrawOpenOf: vi.fn(), moveOpen: vi.fn(), pendingOf: vi.fn(async () => null), markWarehouseSeen: vi.fn() } }));
// A rep's question waiting about a margin is closed by a direct approval (tested in marginInquiry.service.test).
vi.mock("../../services/marginInquiry.service", () => ({ marginInquiryService: { closeByDirectApproval: vi.fn() } }));
// The check of a quote's tariffs a revision runs (tested in tariffOvernight.service.test).
vi.mock("../../services/tariffOvernight.service", () => ({ checkQuote: vi.fn(async () => false) }));
vi.mock("../../repositories/salesQuote.repository", () => ({
  salesQuoteRepository: {
    adoptions: vi.fn(),
    adoptPending: vi.fn(),
    list: vi.fn(),
    loadSales: vi.fn(),
    withLockedQuote: vi.fn(),
    writeLifecycle: vi.fn(),
    saveDocument: vi.fn(),
    createWithReference: vi.fn(),
    createVariantOf: vi.fn(),
    revise: vi.fn(),
    unexaminedOwnerLabels: vi.fn(),
    recordOwnerMatch: vi.fn(),
    shipmentLinks: vi.fn(),
    customerFacts: vi.fn(),
    openCustomerQuotes: vi.fn(),
    openQuotes: vi.fn(async () => []),
    liveReplacedBy: vi.fn(async (): Promise<string | null> => null),
    liveFollowUps: vi.fn(async (): Promise<Map<string, string>> => new Map()),
  },
}));

import log from "encore.dev/log";
import { auth, customers, fx, loadingPlanner, sales, shipments, tariffs, trucking } from "~encore/clients";
import type { Actor } from "../../../../lib/rbac";
import { quoteAttachmentRepository } from "../../repositories/quoteAttachment.repository";
import { quoteCommentRepository } from "../../repositories/quoteComment.repository";
import { salesQuoteRepository, type LifecycleWrite, type QuoteTransaction } from "../../repositories/salesQuote.repository";
import { quoteRenameRepository } from "../../repositories/quoteRename.repository";
import { deliverQuoteEvents } from "../../services/quoteEvents.service";
import type { SalesQuoteRecord } from "../../schemas/quote.schema";
import type { PricedSide, RateLevelResult } from "../../../trucking/interfaces/interfaces";
import type { QuoteRoadInput } from "../../interfaces/interfaces";
import { salesQuoteService, type SalesQuoteListRequest } from "../../services/salesQuote.service";
import { checkQuote } from "../../services/tariffOvernight.service";
import { SHIPPING_TERMS_FIRST } from "../../utils/shippingTerms.utils";
import { quoteInquiryRepository } from "../../repositories/quoteInquiry.repository";
import { PROTECTED_KEYS } from "../../utils/quoteDocument.utils";
import { columnsOf, stateOf } from "../../utils/quoteLifecycle.utils";

const repository = vi.mocked(salesQuoteRepository);
const attachments = vi.mocked(quoteAttachmentRepository);
const chat = vi.mocked(quoteCommentRepository);
const usersList = vi.mocked(auth.usersList);
const fxRatesOn = vi.mocked(fx.fxRatesOn);
const namingShipments = vi.mocked(shipments._internalShipmentsNamingQuote);
const nextSailings = vi.mocked(shipments._internalCoLoadingNextSailings);
const truckingRate = vi.mocked(trucking._internalTruckingRate);
const marginFloor = vi.mocked(trucking._internalTruckingMarginFloor);
const namingConsignments = vi.mocked(trucking._internalTruckingNamingQuote);
const customerActivate = vi.mocked(customers.customerActivate);
const termsList = vi.mocked(sales.termsList);
const customerRefs = vi.mocked(customers._internalCustomerRefs);

// 10 October 2026, noon in Prague.
const NOW = new Date("2026-10-10T10:00:00.000Z");
const YESTERDAY = "2026-10-09";
const SENT = new Date("2026-10-01T08:00:00.000Z");
const EXAMINED = new Date("2026-09-20T08:00:00.000Z");
const REF = "QCZ20261010001";
const TX = {} as QuoteTransaction;

const U_MANAGER = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a01";
const U_MARTIN = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a02";
const U_JANA = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a03";
const user = (id: string, displayName: string, email: string, role: string) => ({
  id,
  companyId: "",
  email,
  displayName,
  role,
  departmentId: null,
  branchId: null,
  reportsToUserId: null, agentCustomerId: null,
});
const USERS = [
  user(U_MANAGER, "Marie Manager", "marie@forwarder.cz", "manager"),
  user(U_MARTIN, "Martin Koubek", "martin@forwarder.cz", "user"),
  user(U_JANA, "Jana Nováková", "jana@forwarder.cz", "user"),
];

// A company of its own for every test: what the owner matching remembers about one must not
// decide what happens in the next.
let manager: Actor;
let martin: Actor;
let jana: Actor;

/** The quote the repository holds; null = there is no such sales quote. */
let stored: SalesQuoteRecord | null;

/** A Draft of Martin's whose owner text was compared with the users long ago: recorded by his e-mail. */
const quote = (over: Partial<SalesQuoteRecord> = {}): SalesQuoteRecord => ({
  id: "0b8d5a0e-6a43-4f4a-9a53-5d0d3a2b6c11",
  companyId: martin.companyID,
  quoteNumber: REF,
  data: { reference: REF, quoteStatus: "draft", salesOwner: "martin@forwarder.cz", timeline: [], origin: "Praha", shippingTerms: "SEA EXPORT" },
  terms: "",
  createdAt: new Date("2026-09-15T08:00:00.000Z"),
  updatedAt: new Date("2026-10-02T09:30:00.456Z"),
  deletedAt: null,
  status: "draft",
  substatus: null,
  lostReason: null,
  lostComment: null,
  sentAt: null,
  firstSentAt: null,
  decidedAt: null,
  validUntil: null,
  lastContactAt: null,
  ownerUserId: U_MARTIN,
  ownerLabel: "martin@forwarder.cz",
  ownerMatchCheckedAt: EXAMINED,
  shipmentId: null,
  shipmentJobNumber: null,
  deletedBy: null,
  dataVersion: 3,
  customerId: null,
  ...over,
});

/** What a quote needs to be Quoted besides its Shipping terms and a date: whom it is for, and a price (well above the floor, in CZK so no rate is needed). */
const FOR_SENDING = {
  customerName: "ACME s.r.o.",
  serviceType: "Air",
  currency: "CZK",
  sellingLines: [{ type: "Air freight", description: "", currency: "CZK", amount: 10000 }],
  buyingLines: [{ type: "Air freight", description: "", currency: "CZK", amount: 5000 }],
};

/** What the one lifecycle write of a test stored. */
const written = (): LifecycleWrite => {
  expect(repository.writeLifecycle).toHaveBeenCalledTimes(1);
  return repository.writeLifecycle.mock.calls[0]![2];
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  // Sending a quote reads today's ČNB rates first (outside the lock); a quiet default for the tests
  // that are not about them.
  fxRatesOn.mockResolvedValue({ date: "2026-10-10", fixingDate: "2026-10-09", provisional: false, missing: false, roePct: 100, rates: [] } as never);
  termsList.mockResolvedValue({ data: ["SEA EXPORT", "Standard", "ROAD"].map((name) => ({ name })) } as never);
  namingShipments.mockResolvedValue({ shipments: [] });
  namingConsignments.mockResolvedValue({ consignments: [] });

  const companyID = randomUUID();
  manager = { userID: U_MANAGER, companyID, role: "manager" };
  martin = { userID: U_MARTIN, companyID, role: "user" };
  jana = { userID: U_JANA, companyID, role: "user" };
  stored = quote();

  usersList.mockResolvedValue({ users: USERS });
  repository.adoptions.mockReturnValue(0);
  repository.adoptPending.mockResolvedValue(0);
  repository.unexaminedOwnerLabels.mockResolvedValue([]);
  repository.loadSales.mockImplementation(async () => stored);
  repository.withLockedQuote.mockImplementation(async (_companyId, _quoteNumber, change) => (stored ? change(stored, TX) : null));
  // The row after a lifecycle write, as far as its columns go.
  repository.writeLifecycle.mockImplementation(async (_tx, row, write) => ({ ...row, ...columnsOf(write.state) }));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("get", () => {
  it("is not found for a quote that is missing, deleted or a row of the old quotes module", async () => {
    stored = null;
    await expect(salesQuoteService.get(martin, REF)).rejects.toMatchObject({ code: "not_found", message: "Quote not found" });
  });

  it("adopts what waits and matches the owner texts before it reads the quote", async () => {
    await salesQuoteService.get(martin, REF);
    const order = [repository.adoptPending, repository.unexaminedOwnerLabels, repository.loadSales].map((step) => step.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a! - b!));
    expect(repository.adoptPending).toHaveBeenCalledWith(martin.companyID);
  });

  it("hands out the quote with what the asking user may do with its owner", async () => {
    await expect(salesQuoteService.get(manager, REF)).resolves.toMatchObject({ quoteNumber: REF, permissions: { canChangeOwner: "any" } });
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ ownerName: "martin@forwarder.cz", permissions: { canChangeOwner: "own" } });
    await expect(salesQuoteService.get(jana, REF)).resolves.toMatchObject({ permissions: { canChangeOwner: "none" } });
  });

  it("hands out the quote with whether the asking user may delete it, and why not", async () => {
    // Martin's Draft, never sent.
    expect((await salesQuoteService.get(manager, REF)).permissions).toMatchObject({ canDelete: true });
    expect((await salesQuoteService.get(martin, REF)).permissions).toMatchObject({ canDelete: true });
    expect((await salesQuoteService.get(jana, REF)).permissions).toMatchObject({
      canDelete: false,
      deleteBlockedReason: "only a manager can delete this quote",
    });
    stored = quote({ shipmentId: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01", shipmentJobNumber: "CZ00000101" });
    expect((await salesQuoteService.get(manager, REF)).permissions).toMatchObject({
      canDelete: false,
      deleteBlockedReason: "shipment CZ00000101 was created from this quote - remove the Sales Reference from the shipment first",
    });
  });

  it("tells the page that a Draft revision of a Replaced quote cannot be deleted, so Delete is not offered only to be refused", async () => {
    vi.mocked(repository.liveReplacedBy).mockResolvedValue("QCZ20261111002");
    expect((await salesQuoteService.get(manager, REF)).permissions).toMatchObject({
      canDelete: false,
      deleteBlockedReason: "it is the revision that replaced QCZ20261111002 - deleted, it would leave QCZ20261111002 Replaced for good; mark it Lost instead, or keep working on it",
      deleteBlockedBy: "status",
    });
    expect(repository.liveReplacedBy).toHaveBeenCalledWith(manager.companyID, REF);
    // Anything but a Draft is refused by its status: nothing is looked up for it.
    vi.mocked(repository.liveReplacedBy).mockClear();
    stored = quote({ status: "revised" });
    expect((await salesQuoteService.get(manager, REF)).permissions).toMatchObject({ canDelete: false, deleteBlockedBy: "status" });
    expect(repository.liveReplacedBy).not.toHaveBeenCalled();
  });

  it("tells the page that the original offer of a variant or revision cannot be deleted, naming the follow-up", async () => {
    vi.mocked(repository.liveFollowUps).mockResolvedValue(new Map([[REF, `${REF}-2`]]));
    expect((await salesQuoteService.get(manager, REF)).permissions).toMatchObject({
      canDelete: false,
      deleteBlockedReason: `it is the original offer of ${REF}-2 and stays as the record of what was offered; mark it Lost instead`,
      deleteBlockedBy: "status",
    });
    expect(repository.liveFollowUps).toHaveBeenCalledWith(manager.companyID, [REF]);
    vi.mocked(repository.liveFollowUps).mockResolvedValue(new Map());
  });

  it("matches a quote that only this request adopted - its owner still a text nobody compared - before it answers", async () => {
    // What older code leaves: the document names Jana, and the load is what takes that over.
    const adopted = quote({ ownerUserId: null, ownerLabel: "Jana Nováková", ownerMatchCheckedAt: null });
    stored = adopted;
    // Nothing waits when the read starts; the text is there once the quote was loaded.
    repository.unexaminedOwnerLabels.mockResolvedValueOnce([]).mockResolvedValue(["Jana Nováková"]);
    repository.recordOwnerMatch.mockImplementation(async (_companyId, _label, owner) => {
      stored = { ...adopted, ownerUserId: owner?.userId ?? null, ownerLabel: owner?.label ?? adopted.ownerLabel, ownerMatchCheckedAt: NOW };
      return owner ? [adopted.id] : [];
    });

    const item = await salesQuoteService.get(martin, REF);

    // Linked to Jana, and from now on owned under her e-mail.
    expect(repository.recordOwnerMatch).toHaveBeenCalledWith(martin.companyID, "Jana Nováková", { userId: U_JANA, label: "jana@forwarder.cz" });
    // Not "claim": Martin is not offered a quote the server would refuse him.
    expect(item).toMatchObject({ ownerUserId: U_JANA, ownerName: "jana@forwarder.cz", ownerLabel: "jana@forwarder.cz", permissions: { canChangeOwner: "none" } });
  });

  it("does not look again for a quote whose owner text was examined and fits nobody", async () => {
    stored = quote({ ownerUserId: null, ownerLabel: "Petr", ownerMatchCheckedAt: EXAMINED });
    await expect(salesQuoteService.get(jana, REF)).resolves.toMatchObject({ ownerUserId: null, ownerName: "Petr", permissions: { canChangeOwner: "claim" } });
    expect(repository.loadSales).toHaveBeenCalledTimes(1);
    expect(repository.recordOwnerMatch).not.toHaveBeenCalled();
  });

  it("still answers when the users cannot be read: the owner stays the text, and nothing is stamped", async () => {
    stored = quote({ ownerUserId: null, ownerLabel: "Jana Nováková", ownerMatchCheckedAt: null });
    repository.unexaminedOwnerLabels.mockResolvedValue(["Jana Nováková"]);
    usersList.mockRejectedValue(new Error("auth is unreachable"));
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ ownerUserId: null, ownerName: "Jana Nováková" });
    expect(repository.recordOwnerMatch).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalled();
  });
});

describe("the next sailings of a Sea LCL quote's Co-Loading service (Council Outlay 14, C7)", () => {
  const SERVICE = "11111111-1111-4111-8111-111111111111";
  const lcl = (more: Record<string, unknown> = {}) => quote({ data: { ...(quote().data as object), serviceType: "Sea LCL", coLoadingServiceId: SERVICE, ...more } });
  const SAILING = { id: "sailing-1", serviceId: SERVICE, vessel: "WEEK 51", voyage: "", cutoffDate: "2026-12-01", departureDate: "2026-12-08" };

  it("are asked of Co-Loading for the service the quote names, and come with the quote", async () => {
    stored = lcl();
    nextSailings.mockResolvedValue({ open: true, name: "Import from Shanghai", sailings: [SAILING] } as never);
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ nextSailings: { serviceId: SERVICE, state: "open", serviceName: "Import from Shanghai", sailings: [SAILING] } });
    expect(nextSailings).toHaveBeenCalledWith({ serviceId: SERVICE });
  });

  it("come with a save's answer for the service it names now, so another pick shows that one's", async () => {
    const OTHER = "33333333-3333-4333-8333-333333333333";
    repository.saveDocument.mockResolvedValue(lcl({ coLoadingServiceId: OTHER }));
    nextSailings.mockResolvedValue({ open: true, name: "Import from Busan", sailings: [] } as never);
    await expect(salesQuoteService.save(martin, REF, { serviceType: "Sea LCL", coLoadingServiceId: OTHER }, 3)).resolves.toMatchObject({ nextSailings: { serviceId: OTHER, serviceName: "Import from Busan" } });
    expect(nextSailings).toHaveBeenCalledWith({ serviceId: OTHER });
  });

  it("say the service is gone when Co-Loading no longer has it open", async () => {
    stored = lcl();
    nextSailings.mockResolvedValue({ open: false, name: "", sailings: [] } as never);
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ nextSailings: { serviceId: SERVICE, state: "gone", sailings: [] } });
  });

  it("are not asked for a quote that is no Sea LCL quote, or names no service", async () => {
    stored = quote({ data: { ...(quote().data as object), serviceType: "Sea FCL", coLoadingServiceId: SERVICE } });
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ nextSailings: null });
    stored = lcl({ coLoadingServiceId: undefined });
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ nextSailings: null });
    expect(nextSailings).not.toHaveBeenCalled();
  });

  it("say they could not be read - never that there are none - when Co-Loading does not answer, and the quote still opens", async () => {
    stored = lcl();
    nextSailings.mockRejectedValue(new Error("connect ECONNREFUSED"));
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ quoteNumber: REF, nextSailings: { serviceId: SERVICE, state: "unavailable", sailings: [] } });
    expect(log.warn).toHaveBeenCalled();
  });

  it("are not asked for the quotes of a list", async () => {
    stored = lcl();
    repository.list.mockResolvedValue({ rows: [lcl()], total: 1 });
    const page = await salesQuoteService.list(martin, {});
    expect(page.data[0]).not.toHaveProperty("nextSailings");
    expect(nextSailings).not.toHaveBeenCalled();
  });
});

describe("list", () => {
  const AFTER = "5f0c1c7e-3f1b-4f0e-8a56-2d1e7a9b4c22";
  const CUSTOMER = "946e01e8-a4ed-4aa7-932b-2c5d5e991c30";

  beforeEach(() => {
    repository.list.mockResolvedValue({ rows: [], total: 0 });
  });

  /** What the repository was asked for by the one list read of a test. */
  const asked = async (request: SalesQuoteListRequest, actor: Actor = martin) => {
    repository.list.mockClear();
    await salesQuoteService.list(actor, request);
    expect(repository.list).toHaveBeenCalledTimes(1);
    const [companyId, filter, page, moment] = repository.list.mock.calls[0]!;
    return { companyId, filter, page, moment };
  };

  it("finds a quote by any of its shipments' job numbers, asking the shipments service only for that filter", async () => {
    const byJob = vi.mocked(shipments._internalQuoteReferencesByJob);
    byJob.mockResolvedValue({ references: ["QCZ26110501", "QCZ26110502"] });
    const { filter } = await asked({ columnFilters: JSON.stringify([{ key: "shipment", value: "CZ0042" }, { key: "customer", value: "Alza" }]) });
    expect(byJob).toHaveBeenCalledWith({ jobNumber: "cz0042" });
    expect(filter.columns).toEqual([
      { key: "shipment", value: "cz0042", exact: false, text: "cz0042", references: ["QCZ26110501", "QCZ26110502"] },
      { key: "customer", value: "alza", exact: false, text: "alza" },
    ]);
    byJob.mockClear();
    await asked({ columnFilters: JSON.stringify([{ key: "customer", value: "Alza" }]) });
    expect(byJob).not.toHaveBeenCalled();
  });

  it("still lists the quotes that keep the job number when Shipments does not answer, and says so (SA30-0145)", async () => {
    const byJob = vi.mocked(shipments._internalQuoteReferencesByJob);
    byJob.mockRejectedValue(new Error("shipments down"));
    const columnFilters = JSON.stringify([{ key: "shipment", value: "CZ0042" }]);
    const { filter } = await asked({ columnFilters });
    expect(filter.columns).toEqual([{ key: "shipment", value: "cz0042", exact: false, text: "cz0042" }]);
    await expect(salesQuoteService.list(martin, { columnFilters })).resolves.toMatchObject({ shipmentsUnavailable: true });
    await expect(salesQuoteService.list(martin, { search: "CZ0042" })).resolves.toMatchObject({ shipmentsUnavailable: true });
    byJob.mockResolvedValue({ references: [] });
    await expect(salesQuoteService.list(martin, { columnFilters })).resolves.toMatchObject({ shipmentsUnavailable: false });
  });

  // SAL-0048: the main (top-bar) search finds a quote by a later shipment's job number too.
  it("the main search asks which quotes a searched job number's shipments name", async () => {
    const byJob = vi.mocked(shipments._internalQuoteReferencesByJob);
    byJob.mockClear();
    byJob.mockResolvedValue({ references: ["QCZ26110502"] });
    repository.list.mockClear();
    await salesQuoteService.searchMain(martin, "CZAIR00001812", 10);
    expect(byJob).toHaveBeenCalledWith({ jobNumber: "czair00001812" });
    expect(repository.list.mock.calls[0]![1]).toMatchObject({ searchReferences: [["QCZ26110502"]] });
  });

  it("adopts what waits and matches the owner texts before it reads the list", async () => {
    await salesQuoteService.list(martin, {});
    const order = [repository.adoptPending, repository.unexaminedOwnerLabels, repository.list].map((step) => step.mock.invocationCallOrder[0]);
    expect(order).toEqual([...order].sort((a, b) => a! - b!));
    expect(repository.adoptPending).toHaveBeenCalledWith(martin.companyID);
  });

  it("asks for the first 50 of the caller's company, newest first, unfiltered - judged now", async () => {
    expect(await asked({})).toEqual({
      companyId: martin.companyID,
      filter: {
        statuses: [],
        serviceType: undefined,
        direction: undefined,
        createdFrom: undefined,
        createdTo: undefined,
        decidedFrom: undefined,
        decidedTo: undefined,
        ownerUserId: undefined,
        customerId: undefined,
        followUpDue: false,
        family: undefined,
        hasShipment: undefined,
        search: [],
        columns: [],
      },
      page: { limit: 50, offset: 0, sortBy: "createdAt", sortDirection: "desc", afterId: undefined },
      // Today is the day in Prague; a follow-up is due on a last contact three days old.
      moment: { today: "2026-10-10", dueBefore: new Date("2026-10-07T10:00:00.000Z") },
    });
  });

  it("takes 'today' from the business day, not from the server's clock", async () => {
    // 23:30 in Prague on 10 October is still the 10th there, and already the 11th an hour later.
    vi.setSystemTime(new Date("2026-10-10T21:30:00.000Z"));
    expect((await asked({})).moment.today).toBe("2026-10-10");
    vi.setSystemTime(new Date("2026-10-10T22:30:00.000Z"));
    expect((await asked({})).moment.today).toBe("2026-10-11");
  });

  it("passes the filters on as the list takes them", async () => {
    const { filter } = await asked({
      statuses: " quoted, expired ,",
      serviceType: "Air",
      direction: "Import",
      createdFrom: "2026-10-01",
      createdTo: "2026-10-10",
      decidedFrom: "2026-09-01",
      decidedTo: "2026-09-30",
      customerId: CUSTOMER,
      followUp: "due",
      search: "  Praha ITTEC% ",
    });
    expect(filter).toMatchObject({
      statuses: ["quoted", "expired"],
      serviceType: "Air",
      direction: "Import",
      createdFrom: "2026-10-01",
      createdTo: "2026-10-10",
      decidedFrom: "2026-09-01",
      decidedTo: "2026-09-30",
      customerId: CUSTOMER,
      followUpDue: true,
      search: ["praha", "ittec\\%"],
    });
  });

  it("reads owner 'me' as whoever asks, 'none' as no owner user, and an id as that user", async () => {
    expect((await asked({ owner: "me" }, martin)).filter.ownerUserId).toBe(U_MARTIN);
    expect((await asked({ owner: "me" }, jana)).filter.ownerUserId).toBe(U_JANA);
    expect((await asked({ owner: "none" })).filter.ownerUserId).toBeNull();
    expect((await asked({ owner: U_JANA })).filter.ownerUserId).toBe(U_JANA);
    expect((await asked({ owner: "" })).filter.ownerUserId).toBeUndefined();
  });

  it("asks for the quotes a shipment names, for those none does, or for both", async () => {
    expect((await asked({ hasShipment: true })).filter.hasShipment).toBe(true);
    expect((await asked({ hasShipment: false })).filter.hasShipment).toBe(false);
    expect((await asked({})).filter.hasShipment).toBeUndefined();
  });

  it("asks for the family of the base, whichever of its quotes is named", async () => {
    expect((await asked({ familyOf: `${REF}-3` })).filter.family).toBe(REF);
    expect((await asked({ familyOf: ` ${REF} ` })).filter.family).toBe(REF);
    expect((await asked({ familyOf: "  " })).filter.family).toBeUndefined();
  });

  it("keeps the page within bounds and passes the sort on as it came", async () => {
    expect((await asked({ limit: 20, offset: 40, sortBy: "customer", sortDirection: "asc" })).page).toEqual({
      limit: 20,
      offset: 40,
      sortBy: "customer",
      sortDirection: "asc",
      afterId: undefined,
    });
    expect((await asked({ limit: 1000 })).page.limit).toBe(200);
    expect((await asked({ limit: 0 })).page.limit).toBe(1);
    expect((await asked({ limit: 2.7, offset: -5 })).page).toMatchObject({ limit: 2, offset: 0 });
    // Which sorts exist is the list's business: it answers one it does not know with the newest first.
    expect((await asked({ sortBy: "price" })).page.sortBy).toBe("price");
  });

  it("with afterId asks for the rows after that id: no offset", async () => {
    expect((await asked({ afterId: AFTER, limit: 200, offset: 400 })).page).toMatchObject({ afterId: AFTER, limit: 200, offset: 0 });
  });

  it("hands out every quote as a single read would, judged at the same moment as the filter, with the real total", async () => {
    const lapsed = quote({ quoteNumber: `${REF}-2`, status: "quoted", sentAt: SENT, firstSentAt: SENT, validUntil: YESTERDAY, ownerUserId: U_JANA, ownerLabel: "Jana" });
    const waiting = quote({ quoteNumber: `${REF}-3`, status: "feedback", sentAt: SENT, firstSentAt: SENT, lastContactAt: SENT });
    repository.list.mockResolvedValue({ rows: [quote(), lapsed, waiting], total: 137 });

    const page = await salesQuoteService.list(martin, { limit: 3, offset: 6 });

    expect(page.pagination).toEqual({ total: 137, offset: 6, limit: 3 });
    expect(page.data).toMatchObject([
      { quoteNumber: REF, status: "draft", effectiveStatus: "draft", followUpDue: false, permissions: { canChangeOwner: "own", canDelete: true } },
      // The owner under the user's current e-mail, not the stored label.
      { quoteNumber: `${REF}-2`, status: "quoted", effectiveStatus: "expired", followUpDue: false, ownerName: "jana@forwarder.cz", permissions: { canChangeOwner: "none", canDelete: false } },
      { quoteNumber: `${REF}-3`, effectiveStatus: "feedback", followUpDue: true, lastContactAt: SENT.toISOString() },
    ]);
    // The whole document comes along.
    expect(page.data[0]!.data).toEqual(quote().data);
    expect(usersList).toHaveBeenCalledTimes(1);
  });

  it("answers with offset 0 for rows after an id", async () => {
    repository.list.mockResolvedValue({ rows: [quote()], total: 9 });
    await expect(salesQuoteService.list(martin, { afterId: AFTER, limit: 1, offset: 5 })).resolves.toMatchObject({ pagination: { total: 9, offset: 0, limit: 1 } });
  });

  it("refuses what cannot be a filter as an invalid argument, before anything is read or adopted", async () => {
    const refused: [SalesQuoteListRequest, string][] = [
      [{ statuses: "quoted,sent" }, '"sent" is not a quote status'],
      [{ createdFrom: "2026-02-31" }, "createdFrom must be a real date (YYYY-MM-DD)"],
      [{ createdTo: "10.10.2026" }, "createdTo must be a real date (YYYY-MM-DD)"],
      [{ decidedFrom: "0000-01-01" }, "decidedFrom must be a real date (YYYY-MM-DD)"],
      [{ decidedTo: "2026-10-1" }, "decidedTo must be a real date (YYYY-MM-DD)"],
      [{ afterId: "abc" }, "afterId must be the id of a quote"],
      [{ afterId: `${AFTER}'` }, "afterId must be the id of a quote"],
      [{ owner: "Martin" }, 'owner must be "me", "none" or the id of a user'],
      [{ customerId: "42" }, "customerId must be the id of a customer"],
    ];
    for (const [request, message] of refused) {
      await expect(salesQuoteService.list(martin, request), message).rejects.toMatchObject({ code: "invalid_argument", message });
    }
    expect(repository.adoptPending).not.toHaveBeenCalled();
    expect(repository.list).not.toHaveBeenCalled();
  });

  it("accepts every status a quote can show", async () => {
    const statuses = "draft,ready_to_send,quoted,feedback,revised,won,lost,expired";
    expect((await asked({ statuses })).filter.statuses).toEqual(statuses.split(","));
  });

  it("still lists when the users cannot be read: owners show under their stored labels", async () => {
    usersList.mockRejectedValue(new Error("auth is unreachable"));
    repository.list.mockResolvedValue({ rows: [quote({ ownerLabel: "Martin Koubek" })], total: 1 });
    await expect(salesQuoteService.list(jana, {})).resolves.toMatchObject({ data: [{ ownerName: "Martin Koubek", ownerUserId: U_MARTIN }] });
  });
});

describe("create and duplicate", () => {
  beforeEach(() => {
    repository.createWithReference.mockImplementation(async (companyId, _prefix, pick, build) => {
      const quoteNumber = pick([`${REF}-2`]);
      return { ...quote(), ...build(quoteNumber), companyId, quoteNumber };
    });
    repository.createVariantOf.mockImplementation(async (companyId, _source, _prefix, pick, build) => {
      const quoteNumber = pick([`${REF}-2`]);
      return { ...quote(), ...build(quoteNumber), companyId, quoteNumber };
    });
  });

  it("creates a Draft of whoever creates it - recorded by their e-mail - under today's prefix, already examined", async () => {
    usersList.mockResolvedValue({ users: [user(U_MARTIN, "Martin Koubek", "Martin@Forwarder.cz", "user")] });
    const item = await salesQuoteService.create(martin, { origin: "Brno", quoteStatus: "won" });
    expect(repository.createWithReference.mock.calls[0]!.slice(0, 2)).toEqual([martin.companyID, "QCZ20261010"]);
    expect(item).toMatchObject({ quoteNumber: REF, status: "draft", ownerUserId: U_MARTIN, ownerLabel: "martin@forwarder.cz", ownerName: "martin@forwarder.cz", permissions: { canChangeOwner: "own" } });
    expect(item.data).toMatchObject({ reference: REF, origin: "Brno", quoteStatus: "draft", salesOwner: "martin@forwarder.cz" });
    const [, , , build] = repository.createWithReference.mock.calls[0]!;
    expect(build(REF)).toMatchObject({ status: "draft", ownerUserId: U_MARTIN, ownerMatchCheckedAt: NOW });
  });

  it("is owned, by their own e-mail, by a superadmin working as the company who creates it (found in their own company)", async () => {
    const ROOT = "5e1d2c3b-4a59-4687-9a6b-7c8d9e0f1a2b";
    // The superadmin is no user of the company; the auth service finds them, as the caller, only when asked.
    vi.mocked(auth.userLookup).mockImplementation(
      async ({ ids, selfInOwnCompany }) => ({ users: selfInOwnCompany && ids.includes(ROOT) ? [{ id: ROOT, name: "Root", email: "Root@Platform.cz", role: "superadmin" }] : [] }) as never,
    );
    const root = { userID: ROOT, companyID: martin.companyID, role: "superadmin" };
    const item = await salesQuoteService.create(root, { origin: "Brno" });
    expect(auth.userLookup).toHaveBeenCalledWith({ ids: [ROOT], selfInOwnCompany: true });
    expect(item).toMatchObject({ ownerUserId: ROOT, ownerLabel: "root@platform.cz" });
    expect(item.data).toMatchObject({ salesOwner: "root@platform.cz" });
    // They are no colleague to pick: the users the quote offers are the company's own.
    expect(USERS.some((u) => u.id === ROOT)).toBe(false);
  });

  it("asks nobody outside the company for a plain user", async () => {
    await salesQuoteService.create(martin, { origin: "Brno" });
    expect(auth.userLookup).not.toHaveBeenCalled();
  });

  it("duplicates into the next variant of the base reference - also when a variant is duplicated", async () => {
    stored = quote({ quoteNumber: `${REF}-2`, ownerUserId: U_JANA });
    const item = await salesQuoteService.duplicate(martin, `${REF}-2`, {});
    // Made with the quote copied from locked (createVariantOf), under the base's next variant.
    expect(repository.createVariantOf.mock.calls[0]!.slice(0, 3)).toEqual([martin.companyID, `${REF}-2`, `${REF}-`]);
    expect(repository.createWithReference).not.toHaveBeenCalled();
    expect(item).toMatchObject({ quoteNumber: `${REF}-3`, status: "draft", ownerUserId: U_MARTIN });
  });

  // Fault 15: the copy has the old prices, so the new rate waits in it too.
  it("copies a new tariff rate that waits, also when the caller leaves it out", async () => {
    const update = { oldRef: "ocean:v1:r1", kind: "ocean" };
    stored = quote({ data: { ...(quote().data as object), tariffUpdates: [update], tariffUnchecked: ["ocean:v1:r1"] } });
    const copied = async (fields: Record<string, unknown>) => {
      await salesQuoteService.duplicate(martin, REF, fields);
      return repository.createVariantOf.mock.lastCall![4](REF).data;
    };
    expect(await copied({ buyingLines: [{ type: "Ocean freight", tariffRef: "ocean:v1:r1" }] })).toMatchObject({ tariffUpdates: [update], tariffUnchecked: ["ocean:v1:r1"] });
    expect(await copied({ origin: "Brno" })).not.toHaveProperty("tariffUpdates");
  });

  it("is not found when the quote to duplicate does not exist", async () => {
    stored = null;
    await expect(salesQuoteService.duplicate(martin, REF, {})).rejects.toMatchObject({ code: "not_found" });
    expect(repository.createVariantOf).not.toHaveBeenCalled();
  });

  it("is not found, and makes no copy, when the quote was deleted between the read and the lock", async () => {
    // A colleague's delete went first: under the lock the quote is gone, and nothing was inserted.
    repository.createVariantOf.mockResolvedValue(null);
    await expect(salesQuoteService.duplicate(martin, REF, {})).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("the reference takes the letters of the Freight Mode", () => {
  const rename = vi.mocked(quoteRenameRepository.rename);
  // The rename writes its event (the outbox row, in the rename's transaction); then it is published.
  const publish = vi.mocked(deliverQuoteEvents);
  const LCL = "QCZLCL20261010001";
  // The fixture's document with a Freight Mode.
  const withMode = (serviceType: string) => ({ ...(quote().data as Record<string, unknown>), serviceType });

  it("on a save that sets it, while the quote is open: renamed, and the other services told", async () => {
    repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4, data: withMode("Sea LCL") }));
    rename.mockResolvedValue(quote({ quoteNumber: LCL, dataVersion: 4 }));
    const item = await salesQuoteService.save(martin, REF, { serviceType: "Sea LCL" }, 3);
    expect(rename).toHaveBeenCalledWith(martin.companyID, REF, LCL);
    expect(publish).toHaveBeenCalledWith(quote().id);
    expect(item.quoteNumber).toBe(LCL);
  });

  it("saves under the reference as stored, also when the page still names it with its letters from before", async () => {
    repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4 }));
    await salesQuoteService.save(martin, LCL, {}, 3);
    expect(repository.saveDocument.mock.calls[0]![1]).toBe(REF);
  });

  it("not on a quote that is closed: Won, Lost, Replaced, or Expired by its validity", async () => {
    for (const closed of [{ status: "won" }, { status: "lost" }, { status: "replaced" }, { status: "quoted", validUntil: "2026-10-01" }]) {
      repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4, ...closed, data: withMode("Air") }));
      await salesQuoteService.save(martin, REF, {}, 3);
    }
    expect(rename).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("not once the quote went out (Q33): Quoted or Feedback, also reopened as a Draft or revised in place after it was sent", async () => {
    const SENT_ON = new Date("2026-10-08T09:00:00Z");
    for (const sent of [
      { status: "quoted" },
      { status: "feedback" },
      { status: "draft", sentAt: SENT_ON, firstSentAt: SENT_ON },
      { status: "revised", sentAt: SENT_ON, firstSentAt: SENT_ON },
    ]) {
      repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4, ...sent, data: withMode("Air") }));
      await expect(salesQuoteService.save(martin, REF, {}, 3)).resolves.toMatchObject({ quoteNumber: REF });
    }
    expect(rename).not.toHaveBeenCalled();
  });

  // System-21 review: a quote set to Quoted before sent dates were kept, expired and reopened as a
  // Draft, has no sent date - only its history's `from: "quoted"` says the customer holds it.
  it("not on a Draft whose history says it left Quoted, though no sent date was kept (wasEverSent)", async () => {
    const reopened = { status: "draft", sentAt: null, firstSentAt: null };
    const timeline = [{ status: "draft", from: "quoted" }];
    repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4, ...reopened, data: { ...withMode("Air"), timeline } }));
    await expect(salesQuoteService.save(martin, REF, {}, 3)).resolves.toMatchObject({ quoteNumber: REF });
    expect(rename).not.toHaveBeenCalled();
    // Nor when the open quotes take their letters after a restart: only the Draft never sent does.
    const NEVER_SENT = "QCZ20261010002";
    repository.openQuotes.mockResolvedValueOnce([
      quote({ ...reopened, data: { ...withMode("Air"), timeline } }),
      quote({ quoteNumber: NEVER_SENT, data: { ...withMode("Air"), timeline: [{ status: "draft" }] } }),
    ]);
    await salesQuoteService.catchUp(martin.companyID);
    expect(rename.mock.calls).toEqual([[martin.companyID, NEVER_SENT, `QCZAIR${NEVER_SENT.slice(3)}`]]);
  });

  it("on a revision not sent yet, and on a quote Ready to Send", async () => {
    for (const open of [{ status: "revised" }, { status: "ready_to_send" }]) {
      repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4, ...open, data: withMode("Air") }));
      await salesQuoteService.save(martin, REF, {}, 3);
    }
    expect(rename.mock.calls.map((call) => call[2])).toEqual([`QCZAIR${REF.slice(3)}`, `QCZAIR${REF.slice(3)}`]);
  });

  it("not when it already has them, nor when the quote went away in the same moment", async () => {
    repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4, quoteNumber: LCL, data: withMode("Sea LCL") }));
    await salesQuoteService.save(martin, REF, {}, 3);
    expect(rename).not.toHaveBeenCalled();
    repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4, data: withMode("Rail") }));
    rename.mockResolvedValue(null);
    await expect(salesQuoteService.save(martin, REF, {}, 3)).resolves.toMatchObject({ quoteNumber: REF });
    expect(publish).not.toHaveBeenCalled();
  });

  it("from the start, for a new quote or a variant that comes with a Freight Mode", async () => {
    repository.createWithReference.mockImplementation(async (companyId, _prefix, pick, build) => {
      const quoteNumber = pick([`${REF}-2`]);
      return { ...quote(), ...build(quoteNumber), companyId, quoteNumber };
    });
    repository.createVariantOf.mockImplementation(async (companyId, _source, _prefix, pick, build) => {
      const quoteNumber = pick([`${REF}-2`]);
      return { ...quote(), ...build(quoteNumber), companyId, quoteNumber };
    });
    await expect(salesQuoteService.create(martin, { serviceType: "Air" })).resolves.toMatchObject({ quoteNumber: "QCZAIR20261010001" });
    await expect(salesQuoteService.duplicate(martin, REF, { serviceType: "Rail" })).resolves.toMatchObject({ quoteNumber: `QCZRAIL${REF.slice(3)}-3` });
  });
});

describe("save", () => {
  it("saves under the version it names, with the lifecycle keys taken from the stored document", async () => {
    repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4 }));
    const data = { origin: "Brno", quoteStatus: "won" };
    await expect(salesQuoteService.save(martin, REF, data, 3)).resolves.toMatchObject({ dataVersion: 4, status: "draft" });
    expect(repository.saveDocument).toHaveBeenCalledWith(martin.companyID, REF, { data, carry: [...PROTECTED_KEYS] }, { dataVersion: 3 });
  });

  it("is a conflict, and writes nothing, when the document is no longer the version the editor loaded", async () => {
    await expect(salesQuoteService.save(martin, REF, {}, 2)).rejects.toMatchObject({ code: "aborted" });
    expect(repository.saveDocument).not.toHaveBeenCalled();
  });

  it("is a conflict when somebody saved in the same moment, and not found when the quote went away", async () => {
    repository.saveDocument.mockResolvedValue(null);
    await expect(salesQuoteService.save(martin, REF, {}, 3)).rejects.toMatchObject({ code: "aborted" });
    repository.loadSales.mockResolvedValueOnce(quote()).mockResolvedValueOnce(null);
    await expect(salesQuoteService.save(martin, REF, {}, 3)).rejects.toMatchObject({ code: "not_found" });
  });

  it("is not found for a quote that is no sales quote", async () => {
    stored = null;
    await expect(salesQuoteService.save(martin, REF, {}, 1)).rejects.toMatchObject({ code: "not_found" });
  });

  // Mock council S2-6 / M4, system-21 review: the night's note of a tariff's last valid day makes no new version, so
  // a page loaded before it saves on the same version - and its lines keep the day the night noted.
  it("keeps the last valid day the night noted on a tariff line the page sends without one", async () => {
    const line = { type: "Ocean freight", description: "Ocean freight", currency: "USD", amount: 1200, tariffRef: "ocean:v1:r1", pairId: "p1" };
    stored = quote({ data: { ...(quote().data as object), buyingLines: [{ ...line, tariffValidTo: "2026-12-31" }] } });
    repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4 }));
    await salesQuoteService.save(martin, REF, { origin: "Brno", buyingLines: [{ ...line, amount: 1300 }] }, 3);
    expect(repository.saveDocument.mock.lastCall![2].data).toEqual({ origin: "Brno", buyingLines: [{ ...line, amount: 1300, tariffValidTo: "2026-12-31" }] });
    // The night cut the tariff's end since the page was loaded: the page's longer day is not put back.
    stored = quote({ data: { ...(quote().data as object), buyingLines: [{ ...line, tariffValidTo: "2026-11-30" }] } });
    await salesQuoteService.save(martin, REF, { buyingLines: [{ ...line, tariffValidTo: "2026-12-31" }] }, 3);
    expect(repository.saveDocument.mock.lastCall![2].data).toEqual({ buyingLines: [{ ...line, tariffValidTo: "2026-11-30" }] });
  });

  // System-30 mock test run, fault 196: who approved a new tariff rate, and when.
  it("tells the history of a new tariff rate it approves", async () => {
    const line = { type: "Ocean freight", description: "Ocean freight", currency: "USD", amount: 1200, tariffRef: "ocean:v1:r1" };
    const update = { oldRef: "ocean:v1:r1", kind: "ocean", newVersionId: "v2", newRateId: "r2", supplierName: "OOCL", was: [{ currency: "USD", amount: 1200 }], now: [{ currency: "USD", amount: 1350 }] };
    stored = quote({ data: { ...(quote().data as object), buyingLines: [line], tariffUpdates: [update] } });
    repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4 }));
    await salesQuoteService.save(martin, REF, { buyingLines: [{ ...line, tariffRef: "ocean:v2:r2", amount: 1350 }] }, 3);
    expect(repository.saveDocument.mock.lastCall![4]).toEqual({
      entries: [{ kind: "tariff", at: NOW.toISOString(), user: "martin@forwarder.cz", userId: U_MARTIN, comment: 'New rate of the OOCL tariff behind "Ocean freight" approved: was 1,200 USD, now 1,350 USD' }],
    });
  });

  it("stores the day a tariff extended since the night has now, not the noted one", async () => {
    const line = { type: "Ocean freight", currency: "USD", amount: 1200, tariffRef: "ocean:v1:r1" };
    stored = quote({ data: { ...(quote().data as object), buyingLines: [{ ...line, tariffValidTo: "2026-12-31" }] } });
    repository.saveDocument.mockResolvedValue(quote({ dataVersion: 4 }));
    vi.mocked(tariffs._quoteTariffRefs).mockResolvedValueOnce({ checks: [{ ref: "ocean:v1:r1", valid: true, tariffId: "t1", validTo: "2027-06-30" }] } as never);
    await salesQuoteService.save(martin, REF, { buyingLines: [{ ...line, tariffValidTo: "2027-06-30" }] }, 3);
    expect(repository.saveDocument.mock.lastCall![2].data).toEqual({ buyingLines: [{ ...line, tariffValidTo: "2027-06-30" }] });
  });

  // Fault 76: the end of a tariff moved since the night noted it on the lines.
  it("answers with the last valid day of the quote's tariffs as it is now, and as stored when they can't be read", async () => {
    const line = { type: "Ocean freight", currency: "USD", amount: 1200, tariffRef: "ocean:v1:r1", tariffValidTo: "2027-06-30" };
    stored = quote({ data: { ...(quote().data as object), buyingLines: [line] } });
    vi.mocked(tariffs._quoteTariffRefs).mockResolvedValueOnce({ checks: [{ ref: "ocean:v1:r1", valid: true, tariffId: "t1", validTo: "2026-12-31" }] } as never);
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ data: { buyingLines: [{ tariffValidTo: "2026-12-31" }] } });
    vi.mocked(tariffs._quoteTariffRefs).mockRejectedValueOnce(new Error("down"));
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ data: { buyingLines: [{ tariffValidTo: "2027-06-30" }] } });
  });

  it("keeps the whole document of a quote that went out as stored, its details as well as its prices", async () => {
    for (const status of ["quoted", "feedback", "won", "lost", "replaced"]) {
      stored = quote({ status });
      repository.saveDocument.mockResolvedValue(quote({ status, dataVersion: 4 }));
      // The document as it is stored, sent back by a page.
      await salesQuoteService.save(martin, REF, structuredClone(stored.data) as Record<string, unknown>, 3);
      const carry = repository.saveDocument.mock.lastCall![2].carry as string[];
      expect(carry).toEqual(expect.arrayContaining([...PROTECTED_KEYS, ...Object.keys(stored.data as object)]));
    }
    for (const status of ["draft", "ready_to_send", "revised"]) {
      stored = quote({ status });
      repository.saveDocument.mockResolvedValue(quote({ status, dataVersion: 4 }));
      await salesQuoteService.save(martin, REF, { sellingLines: [] }, 3);
      expect(repository.saveDocument).toHaveBeenLastCalledWith(martin.companyID, REF, { data: { sellingLines: [] }, carry: [...PROTECTED_KEYS] }, { dataVersion: 3 });
    }
  });

  it("refuses a change of a quote closed since the page was loaded, instead of dropping it in silence (mock test 0604)", async () => {
    // How it is changed all the same goes by its status: only a quote that was sent can be revised.
    for (const [status, label, wayOut] of [
      ["quoted", "Quoted", "change a revision of it"],
      ["won", "Won", "change a revision of it"],
      ["lost", "Lost", "set it back to Draft to change it"],
      ["replaced", "Replaced", "change the revision that took its place"],
    ] as const) {
      stored = quote({ status });
      const data = { ...(structuredClone(stored.data) as object), commodity: "Parts" };
      await expect(salesQuoteService.save(martin, REF, data, 3)).rejects.toMatchObject({
        code: "aborted",
        message: `the quote is ${label}: it stays as it is, so nothing was saved - ${wayOut}`,
      });
    }
    expect(repository.saveDocument).not.toHaveBeenCalled();
  });
});

describe("revise", () => {
  // Jana's quote, sent: a manager revises it (or she does).
  const sent = () =>
    quote({
      status: "feedback",
      sentAt: SENT,
      firstSentAt: SENT,
      validUntil: "2026-10-25",
      ownerUserId: U_JANA,
      ownerLabel: "Jana Nováková",
      data: {
        reference: REF,
        quoteStatus: "feedback",
        timeline: [{ status: "quoted" }],
        sellingLines: [{ type: "Air freight", amount: 650 }],
        allIn: true,
        fx: { date: "2026-10-01" },
        roadPricing: { sell: { tariffVersionId: "946e01e8-a4ed-4aa7-932b-2c5d5e991c30" } },
        marginApproval: { marginCzk: 100, byUserId: U_JANA, at: "2026-10-02T00:00:00.000Z" },
      },
    });
  // The plan the service hands the repository, run on the stored quote and the references there are.
  // The revision is a row of its own, with its own id.
  const REVISION_ID = "0b8d5a0e-6a43-4f4a-9a53-5d0d3a2b6c22";
  let planned: ReturnType<Parameters<typeof salesQuoteRepository.revise>[3]> | undefined;
  beforeEach(() => {
    planned = undefined;
    repository.revise.mockImplementation(async (_companyId, _quoteNumber, _prefix, plan) => {
      if (!stored) return null;
      planned = plan(stored, [REF, `${REF}-2`, `${REF}-R1`]);
      return {
        quote: { ...stored, ...columnsOf(planned.write.state) },
        revision: { ...stored, ...planned.row, id: REVISION_ID, quoteNumber: planned.reference } as SalesQuoteRecord,
      };
    });
  });

  it("is refused when the quote is no longer in the status the user saw (made Won meanwhile)", async () => {
    stored = sent();
    // The page showed Feedback; a colleague's shipment has made it Won since - no document key moved.
    stored = { ...stored, status: "won" } as SalesQuoteRecord;
    await expect(salesQuoteService.revise(manager, REF, undefined, "feedback")).rejects.toMatchObject({ message: expect.stringContaining("the quote is now Won") });
    // As shown, it goes.
    stored = sent();
    await expect(salesQuoteService.revise(manager, REF, undefined, "feedback")).resolves.toMatchObject({ revision: { quoteNumber: `${REF}-R2` } });
  });

  it("makes the next revision with everything the quote holds, Revised, and replaces the quote", async () => {
    stored = sent();
    const result = await salesQuoteService.revise(manager, REF, 3);
    expect(repository.revise.mock.calls[0]!.slice(0, 3)).toEqual([martin.companyID, REF, `${REF}-R`]);
    expect(planned!.reference).toBe(`${REF}-R2`);
    expect(result.quote).toMatchObject({ quoteNumber: REF, status: "replaced" });
    expect(result.revision).toMatchObject({ quoteNumber: `${REF}-R2`, status: "revised" });
    expect(planned!.write.entries).toEqual([
      { kind: "status", status: "replaced", at: NOW.toISOString(), user: "marie@forwarder.cz", userId: U_MANAGER, comment: `Replaced by ${REF}-R2` },
    ]);
    // The quote names its revision, for the screens that lead to it.
    expect(planned!.write.document).toEqual({ replacedBy: `${REF}-R2` });
    const { data, ...columns } = planned!.row;
    // The owner and validity are the quote's; nothing of its sending, its history or its rates.
    expect(columns).toMatchObject({ status: "revised", ownerUserId: U_JANA, ownerLabel: "Jana Nováková", validUntil: "2026-10-25", sentAt: null, firstSentAt: null });
    // The prices as they stand, with the tariff pricing and the margin approval they were given.
    expect(data).toMatchObject({
      reference: `${REF}-R2`,
      quoteStatus: "revised",
      sellingLines: [{ type: "Air freight", amount: 650 }],
      allIn: true,
      roadPricing: { sell: { tariffVersionId: "946e01e8-a4ed-4aa7-932b-2c5d5e991c30" } },
      marginApproval: { marginCzk: 100 },
    });
    expect(data).not.toHaveProperty("fx");
    expect(data).not.toHaveProperty("replacedBy");
    expect((data as { timeline: unknown[] }).timeline).toEqual([
      { kind: "status", status: "revised", at: NOW.toISOString(), user: "marie@forwarder.cz", userId: U_MANAGER, comment: `Revision of ${REF}` },
    ]);
  });

  // Fault 71: a tariff replaced while the quote was with the customer.
  it("checks the tariffs behind the revision as it is made, and says so when they can't be read", async () => {
    stored = sent();
    vi.mocked(checkQuote).mockImplementationOnce(async () => {
      stored = { ...sent(), quoteNumber: `${REF}-R2`, status: "revised", data: { ...(sent().data as object), tariffUpdates: [{ oldRef: "ocean:v1:r1" }] } } as SalesQuoteRecord;
      return true;
    });
    const result = await salesQuoteService.revise(manager, REF, 3);
    expect(checkQuote).toHaveBeenCalledWith({ companyId: martin.companyID, quoteNumber: `${REF}-R2` }, "2026-10-10", NOW);
    expect(result.revision.data).toMatchObject({ tariffUpdates: [{ oldRef: "ocean:v1:r1" }] });
    expect(result).not.toHaveProperty("warning");
    stored = sent();
    vi.mocked(checkQuote).mockRejectedValueOnce(new Error("down"));
    await expect(salesQuoteService.revise(manager, REF, 3)).resolves.toMatchObject({ warning: expect.stringContaining("could not be checked") });
  });

  it("numbers a revision of a revision from the same quote", async () => {
    stored = { ...sent(), quoteNumber: `${REF}-R1` };
    await salesQuoteService.revise(manager, `${REF}-R1`);
    expect(repository.revise.mock.calls[0]![2]).toBe(`${REF}-R`);
    expect(planned!.reference).toBe(`${REF}-R2`);
  });

  it("refuses a quote that was not sent or is decided, and one changed since the caller saw it", async () => {
    stored = quote({ status: "draft" });
    await expect(salesQuoteService.revise(martin, REF)).rejects.toMatchObject({ code: "failed_precondition" });
    stored = quote({ status: "lost" });
    await expect(salesQuoteService.revise(martin, REF)).rejects.toMatchObject({ code: "failed_precondition" });
    stored = sent();
    await expect(salesQuoteService.revise(manager, REF, 2)).rejects.toMatchObject({ code: "aborted" });
  });

  it("is not found for a quote that is not there", async () => {
    stored = null;
    await expect(salesQuoteService.revise(martin, REF)).rejects.toMatchObject({ code: "not_found" });
  });

  it("revises a Won quote into a Won revision that takes over its shipments", async () => {
    stored = quote({ status: "won", sentAt: SENT, firstSentAt: SENT, decidedAt: SENT, data: { reference: REF, quoteStatus: "won", sellingLines: [] } });
    vi.mocked(shipments._internalShipmentsMoveQuote).mockResolvedValue({ moved: ["CZ00000042"], invoiced: [] });
    const result = await salesQuoteService.revise(martin, REF);
    expect(planned!.write.state.status).toBe("replaced");
    expect(planned!.row.status).toBe("won");
    // The shipments told both quotes: they are read again for their links.
    expect(repository.loadSales).toHaveBeenCalledWith(martin.companyID, `${REF}-R2`);
    expect((planned!.row.data as Record<string, unknown>).wonRevisionOf).toBe(REF);
    expect(shipments._internalShipmentsMoveQuote).toHaveBeenCalledWith({ from: REF, to: `${REF}-R2` });
    expect(result.warning).toBeUndefined();
  });

  it("names the invoiced shipments that stay with the quote they were invoiced from (SA30-3084)", async () => {
    stored = quote({ status: "won", sentAt: SENT, firstSentAt: SENT, decidedAt: SENT, data: { reference: REF, quoteStatus: "won" } });
    vi.mocked(shipments._internalShipmentsMoveQuote).mockResolvedValueOnce({ moved: ["CZ00000042"], invoiced: ["CZ00000041"] });
    expect((await salesQuoteService.revise(martin, REF)).warning).toBe(`Shipment CZ00000041 is invoiced and stays with ${REF}`);
    vi.mocked(shipments._internalShipmentsMoveQuote).mockResolvedValueOnce({ moved: [], invoiced: ["CZ00000041", "CZ00000043"] });
    expect((await salesQuoteService.revise(martin, REF)).warning).toBe(`Shipments CZ00000041, CZ00000043 are invoiced and stay with ${REF}`);
  });

  it("still makes the revision of a Won quote when its shipments cannot be moved, and says what to do", async () => {
    stored = quote({ status: "won", sentAt: SENT, firstSentAt: SENT, decidedAt: SENT, data: { reference: REF, quoteStatus: "won" } });
    vi.mocked(shipments._internalShipmentsMoveQuote).mockRejectedValue(new Error("down"));
    const result = await salesQuoteService.revise(martin, REF);
    expect(result.revision).toMatchObject({ quoteNumber: `${REF}-R2` });
    expect(result.warning).toBe(`The shipments of ${REF} could not be moved to ${REF}-R2 - change their Sales Reference to ${REF}-R2`);
  });

  it("does not move shipments for the revision of a quote that was not Won", async () => {
    stored = sent();
    await salesQuoteService.revise(manager, REF);
    expect(shipments._internalShipmentsMoveQuote).not.toHaveBeenCalled();
  });

  it("takes the quote's loading plans along to the revision, Won or not", async () => {
    const revised = sent();
    stored = revised;
    const result = await salesQuoteService.revise(manager, REF);
    // From the quote to its revision, by their ids - never the other way round.
    expect(loadingPlanner._internalPlansMoveQuote).toHaveBeenCalledWith({ fromQuoteId: revised.id, toQuoteId: REVISION_ID, toReference: `${REF}-R2` });
    expect(result.warning).toBeUndefined();
  });

  it("still makes the revision when the loading plans cannot be moved, and says what to do", async () => {
    stored = sent();
    vi.mocked(loadingPlanner._internalPlansMoveQuote).mockRejectedValue(new Error("down"));
    const result = await salesQuoteService.revise(manager, REF);
    expect(result.revision).toMatchObject({ quoteNumber: `${REF}-R2` });
    expect(result.warning).toBe(`The loading plans of ${REF} could not be moved to ${REF}-R2 - link them to ${REF}-R2 in the Loading Planner`);
  });

  it("says both when neither the shipments nor the loading plans of a Won quote could be moved", async () => {
    stored = quote({ status: "won", sentAt: SENT, firstSentAt: SENT, decidedAt: SENT, data: { reference: REF, quoteStatus: "won" } });
    vi.mocked(shipments._internalShipmentsMoveQuote).mockRejectedValue(new Error("down"));
    vi.mocked(loadingPlanner._internalPlansMoveQuote).mockRejectedValue(new Error("down"));
    const result = await salesQuoteService.revise(martin, REF);
    expect(result.warning).toBe(
      `The shipments of ${REF} could not be moved to ${REF}-R2 - change their Sales Reference to ${REF}-R2. ` +
        `The loading plans of ${REF} could not be moved to ${REF}-R2 - link them to ${REF}-R2 in the Loading Planner`,
    );
  });
});

describe("transition", () => {
  it("writes the new status with its history line under the acting user's e-mail and id", async () => {
    const result = await salesQuoteService.transition(martin, REF, { to: "ready_to_send", comment: "checked" });
    expect(result).toMatchObject({ changed: true, quote: { status: "ready_to_send" } });
    const write = written();
    expect(write.state).toMatchObject({ status: "ready_to_send", ownerUserId: U_MARTIN });
    expect(write.entries).toEqual([
      { kind: "status", status: "ready_to_send", at: NOW.toISOString(), user: "martin@forwarder.cz", userId: U_MARTIN, comment: "checked" },
    ]);
    expect(write.document).toBeUndefined();
    expect(repository.writeLifecycle.mock.calls[0]!.slice(0, 2)).toEqual([TX, stored]);
  });

  it("refuses Ready to send and Quoted before a Shipping terms template is chosen, writing nothing; Lost is let", async () => {
    stored = quote({ data: { reference: REF, quoteStatus: "draft", salesOwner: "martin@forwarder.cz", timeline: [], shippingTerms: " " } });
    for (const to of ["ready_to_send", "quoted"] as const) {
      await expect(salesQuoteService.transition(martin, REF, { to })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining(SHIPPING_TERMS_FIRST) });
    }
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    await expect(salesQuoteService.transition(martin, REF, { to: "lost", lostReason: "Price: too high" })).resolves.toMatchObject({ changed: true });
  });

  it("is Quoted only with a customer, a selling price and a Valid until, naming what is missing; Ready to Send needs none (SA30-2870, 2878, 2879)", async () => {
    const full = { ...(quote().data as object), ...FOR_SENDING };
    const send = (data: object, more: object = {}) => {
      stored = quote({ data });
      return salesQuoteService.transition(martin, REF, { to: "quoted", ...more });
    };
    const LACKS = "yet — fill it in before the quote goes to the customer";
    await expect(send(full)).rejects.toMatchObject({ code: "failed_precondition", message: `The quote has no Valid until date ${LACKS}` });
    await expect(send({ ...full, customerName: "" }, { validUntil: "2026-10-31" })).rejects.toMatchObject({ message: `The quote has no customer ${LACKS}` });
    await expect(send({ ...full, sellingLines: [], buyingLines: [] }, { validUntil: "2026-10-31" })).rejects.toMatchObject({ message: `The quote has no selling price ${LACKS}` });
    await expect(send({ ...(quote().data as object), serviceType: "Air" })).rejects.toMatchObject({ message: "The quote has no customer, selling price or Valid until date yet — fill them in before the quote goes to the customer" });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).resolves.toMatchObject({ changed: true });
    await expect(send(full, { validUntil: "2026-10-31" })).resolves.toMatchObject({ changed: true, quote: { validUntil: "2026-10-31" } });
  });

  it("does not ask it of a quote sent before: an old one without a date is still worked with", async () => {
    stored = quote({ status: "feedback", sentAt: SENT, firstSentAt: SENT, data: { reference: REF, quoteStatus: "feedback" } });
    await expect(salesQuoteService.transition(martin, REF, { to: "quoted" })).resolves.toMatchObject({ changed: true });
    await expect(salesQuoteService.transition(martin, REF, { to: "won" })).resolves.toMatchObject({ changed: true });
  });

  it("holds a quote whose Shipping terms template was deleted, and says so when the templates cannot be read (SA30-4265)", async () => {
    termsList.mockResolvedValue({ data: [{ name: "AIR EXPORT" }] } as never);
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "The Shipping terms template SEA EXPORT is no longer in Sales Settings (deleted or renamed) — choose another one in the Shipping terms step before the quote goes out",
    });
    termsList.mockRejectedValue(new Error("down"));
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).rejects.toMatchObject({ code: "unavailable", message: expect.stringMatching(/could not be read/) });
    // A quote sent with it is not held: Quoted to Won asks nothing of the templates.
    stored = quote({ status: "quoted", sentAt: SENT, firstSentAt: SENT });
    await expect(salesQuoteService.transition(martin, REF, { to: "won" })).resolves.toMatchObject({ changed: true });
  });

  it("holds an overloaded container and a reefer without its set-point (SA30-1187, SA30-1201)", async () => {
    const fcl = (containers: object[], more: object = {}) => quote({ data: { ...(quote().data as object), serviceType: "Sea FCL", containers, ...more } });
    const line = (containerType: string, unitPrice: number) => ({ type: "Ocean freight", basis: "container", containerType, unitPrice, amount: unitPrice, currency: "EUR", qty: 1 });
    const priced = (type: string) => ({ buyingLines: [line(type, 100)], sellingLines: [line(type, 900)] });
    const send = () => salesQuoteService.transition(martin, REF, { to: "ready_to_send" });
    stored = fcl([{ qty: 1, type: "40' HC", weight: 30000 }], priced("40' HC"));
    await expect(send()).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/^30,000 kg is too heavy for a 40' HC, which takes at most 28,400 kg/) });
    stored = fcl([{ qty: 1, type: "40' HRF", weight: 20000 }], priced("40' HRF"));
    await expect(send()).rejects.toMatchObject({ message: "Enter the reefer set-point temperature in Cargo details before the quote goes out" });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("refuses a send of a Sea FCL quote with a container type without a profit; Lost is let", async () => {
    const line = (containerType: string, unitPrice: number) => ({ type: "Ocean freight", basis: "container", containerType, unitPrice, amount: unitPrice, currency: "EUR" });
    const data = { reference: REF, quoteStatus: "draft", salesOwner: "martin@forwarder.cz", timeline: [], shippingTerms: "Standard", direction: "Import", serviceType: "Sea FCL", containers: [{ type: "20' DC", qty: 1 }, { type: "40' DC", qty: 1 }] };
    stored = quote({ data: { ...data, buyingLines: [line("20' DC", 100), line("40' DC", 200)], sellingLines: [line("20' DC", 150), line("40' DC", 200)] } });
    for (const to of ["ready_to_send", "quoted"] as const) {
      await expect(salesQuoteService.transition(martin, REF, { to })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/^No profit on 40' DC yet/) });
    }
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    await expect(salesQuoteService.transition(martin, REF, { to: "lost", lostReason: "Price: too high" })).resolves.toMatchObject({ changed: true });
  });

  it("refuses a send while a rail or ocean line is priced in the other Trade Direction; Lost is let", async () => {
    const data = { reference: REF, quoteStatus: "draft", salesOwner: "martin@forwarder.cz", timeline: [], shippingTerms: "Standard", direction: "Import", serviceType: "Sea FCL" };
    stored = quote({ data: { ...data, buyingLines: [{ type: "Ocean freight", tariffRef: "ocean:v1", pricedDirection: "export" }] } });
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringMatching(/^A buying line was priced from an export tariff, and the quote is now an import/),
    });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    await expect(salesQuoteService.transition(martin, REF, { to: "lost", lostReason: "Price: too high" })).resolves.toMatchObject({ changed: true });
  });

  // Decision 4 of the system-30 mock test run: the address changed after the tariff was picked.
  it("refuses a send while a line's tariff was picked for other details of the quote, and says so beforehand", async () => {
    const data = { reference: REF, quoteStatus: "draft", salesOwner: "martin@forwarder.cz", timeline: [], shippingTerms: "Standard", serviceType: "Air", pickup: "10115 Berlin, Germany", direction: "Export", weight: 100 };
    const buyingLines = [{ type: "Collection", tariffRef: "collection:v1", pricedInputs: { postcode: "25261", country: "CZ", weight: "100", cbm: "", longest: "", mode: "air" } }];
    stored = quote({ data: { ...data, buyingLines } });
    const message = expect.stringMatching(/^A buying line's tariff price was picked for other details of the quote/);
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ sendBlocked: message });
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).rejects.toMatchObject({ code: "failed_precondition", message });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    stored = quote({ data: { ...data, pickup: "252 61 Dobrovíz, CZ", buyingLines } });
    await expect(salesQuoteService.get(martin, REF)).resolves.not.toMatchObject({ sendBlocked: message });
  });

  it("records the user id alone when the name cannot be resolved", async () => {
    usersList.mockRejectedValue(new Error("auth is unreachable"));
    await salesQuoteService.transition(martin, REF, { to: "ready_to_send" });
    expect(written().entries).toEqual([{ kind: "status", status: "ready_to_send", at: NOW.toISOString(), userId: U_MARTIN }]);
  });

  it("says so, and writes nothing, when the quote already has that status", async () => {
    await expect(salesQuoteService.transition(martin, REF, { to: "draft" })).resolves.toMatchObject({ changed: false, quote: { status: "draft" } });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("leaves a Feedback quote as it is when Feedback is set again without a sub-status (the bulk action)", async () => {
    stored = quote({ status: "feedback", substatus: "Negotiation", sentAt: SENT, firstSentAt: SENT, lastContactAt: SENT });
    await expect(salesQuoteService.transition(martin, REF, { to: "feedback" })).resolves.toMatchObject({
      changed: false,
      quote: { substatus: "Negotiation", lastContactAt: SENT.toISOString() },
    });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("is a conflict when the document is no longer the version the caller saw", async () => {
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send", expectedDataVersion: 2 })).rejects.toMatchObject({ code: "aborted" });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send", expectedDataVersion: 3 })).resolves.toMatchObject({ changed: true });
  });

  it("refuses a change decided on a status the quote no longer has, before it judges the change itself", async () => {
    // Draft to Won is not allowed either: the caller is told what the quote is now, not that.
    await expect(salesQuoteService.transition(martin, REF, { to: "won", expectedStatus: "quoted" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "the quote is now Draft",
    });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("compares the expected status with the one shown: Expired for a quote whose validity has passed", async () => {
    stored = quote({ status: "quoted", sentAt: SENT, firstSentAt: SENT, validUntil: YESTERDAY });
    await expect(salesQuoteService.transition(martin, REF, { to: "draft", expectedStatus: "quoted" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "the quote is now Expired",
    });
    await expect(salesQuoteService.transition(martin, REF, { to: "draft", expectedStatus: "expired" })).resolves.toMatchObject({ changed: true });
  });

  describe("customer of a won quote", () => {
    const CUSTOMER = "c0ffee00-0000-4000-8000-000000000002";

    it("makes the customer Active when the quote is won", async () => {
      stored = quote({ status: "quoted", customerId: CUSTOMER, data: { reference: REF, quoteStatus: "quoted" } });
      await expect(salesQuoteService.transition(martin, REF, { to: "won" })).resolves.toMatchObject({ changed: true });
      expect(customerActivate).toHaveBeenCalledWith({ id: CUSTOMER, companyId: martin.companyID });
    });

    it("leaves the customer alone for any other status, and for a quote without a customer", async () => {
      stored = quote({ status: "quoted", customerId: CUSTOMER, data: { reference: REF, quoteStatus: "quoted" } });
      await salesQuoteService.transition(martin, REF, { to: "lost", lostReason: "Price: too high" });
      stored = quote({ status: "quoted", data: { reference: REF, quoteStatus: "quoted" } });
      await salesQuoteService.transition(martin, REF, { to: "won" });
      expect(customerActivate).not.toHaveBeenCalled();
    });

    it("keeps the win when the customer cannot be updated", async () => {
      stored = quote({ status: "quoted", customerId: CUSTOMER, data: { reference: REF, quoteStatus: "quoted" } });
      customerActivate.mockRejectedValue(new Error("customers down"));
      await expect(salesQuoteService.transition(martin, REF, { to: "won" })).resolves.toMatchObject({ changed: true, quote: { status: "won" } });
      expect(log.warn).toHaveBeenCalled();
    });
  });

  it("refuses a move the status does not allow, in words for the user", async () => {
    await expect(salesQuoteService.transition(martin, REF, { to: "won" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "a quote cannot go from Draft to Won",
    });
    stored = quote({ status: "revised", sentAt: SENT, firstSentAt: SENT, validUntil: YESTERDAY });
    await expect(salesQuoteService.transition(martin, REF, { to: "quoted" })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "the validity date has passed - choose a new validity",
    });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("answers a request that is wrong in itself as an invalid argument", async () => {
    await expect(salesQuoteService.transition(martin, REF, { to: "expired" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(salesQuoteService.transition(martin, REF, { to: "quoted", validityDays: 0 })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "the validity must be between 1 and 365 days",
    });
  });

  describe("ČNB rates (data.fx)", () => {
    const TODAY_FX = {
      date: "2026-10-10",
      fixingDate: "2026-10-09",
      provisional: false,
      missing: false,
      roePct: 102,
      rates: [
        { currency: "EUR", rate: 24.375 },
        { currency: "USD", rate: 21.04 },
      ],
    };
    const STORED_FX = { date: "2026-10-01", fixingDate: "2026-10-01", roePct: 100, rates: { EUR: 25 }, lockedAt: "2026-10-01T10:00:00.000Z" };

    beforeEach(() => fxRatesOn.mockResolvedValue(TODAY_FX as never));

    it("stamps today's ČNB rates and ROE % when the quote is sent", async () => {
      stored = quote({ data: { reference: REF, quoteStatus: "draft", shippingTerms: "SEA EXPORT", ...FOR_SENDING } });
      await salesQuoteService.transition(martin, REF, { to: "quoted", validityDays: 15 });
      expect(written().document).toEqual({
        fx: { date: "2026-10-10", fixingDate: "2026-10-09", roePct: 102, rates: { EUR: 24.375, USD: 21.04 }, lockedAt: NOW.toISOString() },
      });
    });

    it("keeps the rates a sent quote stores", async () => {
      stored = quote({ status: "quoted", data: { reference: REF, quoteStatus: "quoted", fx: STORED_FX } });
      await salesQuoteService.transition(martin, REF, { to: "won" });
      expect(written().document).toBeUndefined();
    });

    it("needs no rate service for a quote that stores its rates; one sent now still does (SA30-4808, SA30-4807)", async () => {
      fxRatesOn.mockRejectedValue(new Error("the rates are down"));
      stored = quote({ status: "quoted", validUntil: "2026-10-25", data: { reference: REF, quoteStatus: "quoted", fx: STORED_FX } });
      for (const to of ["won", "feedback"] as const) await expect(salesQuoteService.transition(martin, REF, { to })).resolves.toMatchObject({ changed: true });
      expect(repository.writeLifecycle.mock.calls.map(([, , write]) => write.document)).toEqual([undefined, undefined]);
      stored = quote({ data: { ...(quote().data as object), ...FOR_SENDING } });
      await expect(salesQuoteService.transition(martin, REF, { to: "quoted", validityDays: 15 })).rejects.toThrow("the rates are down");
      expect(repository.writeLifecycle).toHaveBeenCalledTimes(2);
      fxRatesOn.mockResolvedValue(TODAY_FX as never);
    });

    it("reads today's rates before locking the quote", async () => {
      stored = quote({ data: { ...(quote().data as object), ...FOR_SENDING } });
      const order: string[] = [];
      fxRatesOn.mockImplementation(async () => {
        order.push("rates");
        return TODAY_FX as never;
      });
      repository.withLockedQuote.mockImplementationOnce(async (_companyId, _quoteNumber, change) => {
        order.push("lock");
        return change(stored!, TX);
      });
      await salesQuoteService.transition(martin, REF, { to: "quoted", validityDays: 15 });
      // Those it stores and those its margin is judged with; after the lock only the answer's margin.
      expect(order).toEqual(["rates", "rates", "lock", "rates"]);
    });

    it("drops the rates of a quote reopened as a Draft", async () => {
      stored = quote({ status: "lost", data: { reference: REF, quoteStatus: "lost", fx: STORED_FX } });
      await salesQuoteService.transition(martin, REF, { to: "draft" });
      expect(written().document).toEqual({ fx: null });
    });

    it("writes no rates for a draft change", async () => {
      await salesQuoteService.transition(martin, REF, { to: "ready_to_send" });
      expect(written().document).toBeUndefined();
      expect(fxRatesOn).not.toHaveBeenCalled();
    });

    it("writes no rates for a quote lost before it was sent", async () => {
      await salesQuoteService.transition(martin, REF, { to: "lost", lostReason: "Price: too high" });
      expect(written().document).toBeUndefined();
      expect(fxRatesOn).not.toHaveBeenCalled();
    });
  });

  describe("what the cargo no longer bears (staleCargo.utils)", () => {
    const freight = { type: "Ocean freight", description: "LCL", currency: "EUR", amount: 300 };
    const surcharge = { type: "Handling", description: "Extra handling", currency: "EUR", amount: 50, pairId: "heavy-pieces" };
    const lcl = (extra: Record<string, unknown>) =>
      quote({ data: { ...(quote().data as Record<string, unknown>), serviceType: "Sea LCL", cbm: 3, buyingLines: [freight, surcharge], sellingLines: [freight, surcharge], ...extra } });

    it("takes the heavy-pieces surcharge of a shipment under 2 t and the reason of a quote not overweight off as the status changes", async () => {
      stored = lcl({ weight: 1800, heavyPieces: { anyOver2t: true, pieces: { "2000": 1 } }, overweightReason: "In the freight" });
      await salesQuoteService.transition(martin, REF, { to: "lost", lostReason: "Price: too high" });
      // A new version of the document: an editor that still has the surcharge is refused.
      expect(written()).toMatchObject({
        document: { heavyPieces: { anyOver2t: false }, buyingLines: [freight], sellingLines: [freight] },
        drop: ["overweightReason"],
      });
    });

    it("drops the reason alone as a change of the document too", async () => {
      stored = lcl({ weight: 1500, overweightReason: "In the freight" });
      await salesQuoteService.transition(martin, REF, { to: "lost", lostReason: "Price: too high" });
      expect(written().document).toEqual({});
      expect(written().drop).toEqual(["overweightReason"]);
    });

    it("judges the move on the quote without them: heavy pieces nobody asked about no longer hold a shipment under 2 t", async () => {
      stored = lcl({ weight: 1800, buyingLines: [], sellingLines: [], heavyPieces: { anyOver2t: true, pieces: { "12500": 1 } } });
      await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).resolves.toMatchObject({ changed: true });
      expect(written().document).toMatchObject({ heavyPieces: { anyOver2t: false } });
    });

    it("leaves a shipment of 2 t or more, an overweight quote, and a quote whose prices are closed as they are", async () => {
      const dense = { weight: 9000, overweightReason: "In the freight", heavyPieces: { anyOver2t: true, pieces: { "2000": 1 } } };
      stored = lcl(dense);
      await salesQuoteService.transition(martin, REF, { to: "lost", lostReason: "Price: too high" });
      expect(written().document).toBeUndefined();
      expect(written().drop).toBeUndefined();
      repository.writeLifecycle.mockClear();
      const fx = { date: "2026-10-01", fixingDate: "2026-10-01", roePct: 100, rates: { EUR: 25 }, lockedAt: "2026-10-01T10:00:00.000Z" };
      stored = { ...lcl({ ...dense, weight: 1500, quoteStatus: "quoted", fx }), status: "quoted", sentAt: SENT, firstSentAt: SENT };
      await salesQuoteService.transition(martin, REF, { to: "won" });
      expect(written().document).toBeUndefined();
      expect(written().drop).toBeUndefined();
    });
  });

  it("is not found for a quote that is no sales quote", async () => {
    stored = null;
    await expect(salesQuoteService.transition(martin, REF, { to: "quoted" })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("setValidity", () => {
  it("writes the date without a history line before the first sending", async () => {
    await expect(salesQuoteService.setValidity(martin, REF, "2026-11-30")).resolves.toMatchObject({ validUntil: "2026-11-30" });
    expect(written()).toMatchObject({ state: { validUntil: "2026-11-30" }, entries: [] });
  });

  it("leaves a history line under the acting user's e-mail once the quote was sent", async () => {
    stored = quote({ status: "revised", sentAt: SENT, firstSentAt: SENT, validUntil: "2026-10-20" });
    await salesQuoteService.setValidity(manager, REF, "2026-11-30");
    expect(written().entries).toEqual([
      { kind: "validity", at: NOW.toISOString(), user: "marie@forwarder.cz", userId: U_MANAGER, comment: "Valid until 2026-11-30 (was 2026-10-20)" },
    ]);
  });

  it("writes nothing when the date is the one stored", async () => {
    stored = quote({ validUntil: "2026-11-30" });
    await salesQuoteService.setValidity(martin, REF, "2026-11-30");
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("refuses on a closed quote, and a date that is none as an invalid argument", async () => {
    await expect(salesQuoteService.setValidity(martin, REF, "2026-02-31")).rejects.toMatchObject({
      code: "invalid_argument",
      message: "the validity must be a real date (YYYY-MM-DD)",
    });
    stored = quote({ status: "won", decidedAt: SENT });
    await expect(salesQuoteService.setValidity(martin, REF, "2026-11-30")).rejects.toMatchObject({
      code: "failed_precondition",
      message: "the validity of a Won quote cannot be changed - revise it",
    });
    stored = quote({ status: "quoted", sentAt: SENT, firstSentAt: SENT, validUntil: "2026-10-20" });
    await expect(salesQuoteService.setValidity(martin, REF, "2026-11-30")).rejects.toMatchObject({
      code: "failed_precondition",
      message: "the validity of a Quoted quote cannot be changed - revise it",
    });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("is not found for a quote that is no sales quote", async () => {
    stored = null;
    await expect(salesQuoteService.setValidity(martin, REF, null)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("followUp", () => {
  const FOUR_DAYS_AGO = new Date("2026-10-06T10:00:00.000Z");
  /** A Quoted quote of Martin's, sent on 1 October and last followed up four days ago. */
  const quoted = (over: Partial<SalesQuoteRecord> = {}) => quote({ status: "quoted", sentAt: SENT, firstSentAt: SENT, lastContactAt: FOUR_DAYS_AGO, ...over });

  it("records the contact under the lock: last contact now, a history line with who and what - and nothing else", async () => {
    stored = quoted();
    const item = await salesQuoteService.followUp(manager, REF, "  called, decision next week ");
    expect(item).toMatchObject({ status: "quoted", followUpDue: false, lastContactAt: NOW.toISOString(), sentAt: SENT.toISOString() });
    const write = written();
    expect(write.state).toEqual({ ...columnsOf(stored), createdAt: stored.createdAt, lastContactAt: NOW });
    expect(write.entries).toEqual([{ kind: "follow_up", at: NOW.toISOString(), user: "marie@forwarder.cz", userId: U_MANAGER, comment: "called, decision next week" }]);
    // No document key: the document keeps its version, an open editor is not disturbed.
    expect(write.document).toBeUndefined();
    expect(repository.writeLifecycle.mock.calls[0]!.slice(0, 2)).toEqual([TX, stored]);
  });

  it("takes the flag off a quote a follow-up was due on", async () => {
    stored = quoted();
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ followUpDue: true });
    await expect(salesQuoteService.followUp(martin, REF)).resolves.toMatchObject({ followUpDue: false });
    expect(written().entries).toEqual([{ kind: "follow_up", at: NOW.toISOString(), user: "martin@forwarder.cz", userId: U_MARTIN }]);
  });

  it("works on a Feedback quote too", async () => {
    stored = quoted({ status: "feedback", substatus: "Negotiation" });
    await expect(salesQuoteService.followUp(martin, REF, "sent the revised rate")).resolves.toMatchObject({ status: "feedback", substatus: "Negotiation" });
  });

  it("refuses a quote that is not with the customer, in words for the user, and writes nothing", async () => {
    await expect(salesQuoteService.followUp(martin, REF, "note")).rejects.toMatchObject({
      code: "failed_precondition",
      message: "a follow-up can be recorded only on a Quoted or Feedback quote - this one is Draft",
    });
    stored = quoted({ validUntil: YESTERDAY });
    await expect(salesQuoteService.followUp(martin, REF)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "a follow-up can be recorded only on a Quoted or Feedback quote - this one is Expired",
    });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("refuses a note that is too long as an invalid argument", async () => {
    stored = quoted();
    await expect(salesQuoteService.followUp(martin, REF, "x".repeat(2001))).rejects.toMatchObject({
      code: "invalid_argument",
      message: "a follow-up note can have at most 2000 characters",
    });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("is not found for a quote that is no sales quote", async () => {
    stored = null;
    await expect(salesQuoteService.followUp(martin, REF)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("syncShipments", () => {
  const FIRST = { id: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01", jobNumber: "CZ00000101" };
  const SECOND = { id: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02", jobNumber: "CZ00000102" };
  const OTHER_REF = "QCZ20261010002";
  const quoted = (over: Partial<SalesQuoteRecord> = {}) =>
    quote({ status: "quoted", sentAt: SENT, firstSentAt: SENT, lastContactAt: SENT, validUntil: "2026-10-25", ...over });
  const linkedLine = (shipment: typeof FIRST) => ({ kind: "shipment", action: "linked", shipmentId: shipment.id, jobNumber: shipment.jobNumber });

  const TODAY_FX = { date: "2026-10-10", fixingDate: "2026-10-09", provisional: false, missing: false, roePct: 102, rates: [{ currency: "EUR", rate: 24.375 }] };

  beforeEach(() => {
    // Only REF is a live sales quote.
    repository.withLockedQuote.mockImplementation(async (_companyId, quoteNumber, change) => (stored && quoteNumber === REF ? change(stored, TX) : null));
    fxRatesOn.mockResolvedValue(TODAY_FX as never);
  });

  it("stamps today's ČNB rates on a quote that becomes Won from a shipment, read before the lock", async () => {
    let lockedWhenRead: boolean | undefined;
    let locked = false;
    fxRatesOn.mockImplementation(async () => {
      lockedWhenRead = locked;
      return TODAY_FX as never;
    });
    repository.withLockedQuote.mockImplementation(async (_companyId, quoteNumber, change) => {
      locked = true;
      try {
        return stored && quoteNumber === REF ? await change(stored, TX) : null;
      } finally {
        locked = false;
      }
    });
    await salesQuoteService.syncShipments(martin, [{ quoteNumber: REF, shipments: [FIRST], wonByShipmentId: FIRST.id }]);
    expect(written().document).toEqual({ fx: { date: "2026-10-10", fixingDate: "2026-10-09", roePct: 102, rates: { EUR: 24.375 }, lockedAt: NOW.toISOString() } });
    expect(lockedWhenRead).toBe(false);
  });

  it("makes the customer Active when the hourly reconcile (no login) wins the quote", async () => {
    const CUSTOMER = "c0ffee00-0000-4000-8000-000000000002";
    stored = quoted({ customerId: CUSTOMER });
    const system = { userID: "", companyID: martin.companyID, role: "system" };
    await salesQuoteService.syncShipments(system, [{ quoteNumber: REF, shipments: [FIRST], wonByShipmentId: FIRST.id }]);
    // The company goes along explicitly: customerActivate gets no login on this path.
    expect(customerActivate).toHaveBeenCalledWith({ id: CUSTOMER, companyId: martin.companyID });
  });

  it("asks ČNB for nothing when no shipment was created from a quote", async () => {
    stored = quoted();
    await salesQuoteService.syncShipments(martin, [{ quoteNumber: REF, shipments: [FIRST] }]);
    expect(fxRatesOn).not.toHaveBeenCalled();
  });

  it("links the quote to the oldest shipment that names it, under the lock, with a history line for each", async () => {
    stored = quoted();
    await expect(salesQuoteService.syncShipments(martin, [{ quoteNumber: REF, shipments: [FIRST, SECOND] }])).resolves.toEqual([
      { quoteNumber: REF, found: true, shipmentId: FIRST.id, shipmentJobNumber: "CZ00000101", status: "quoted", becameWon: false, revertedTo: null, note: null },
    ]);
    expect(repository.withLockedQuote).toHaveBeenCalledWith(martin.companyID, REF, expect.any(Function));
    expect(repository.writeLifecycle.mock.calls[0]!.slice(0, 2)).toEqual([TX, stored]);
    expect(written()).toMatchObject({
      state: { status: "quoted", shipmentId: FIRST.id, shipmentJobNumber: "CZ00000101" },
      entries: [
        { ...linkedLine(FIRST), at: NOW.toISOString(), user: "martin@forwarder.cz", userId: U_MARTIN },
        { ...linkedLine(SECOND), user: "martin@forwarder.cz", userId: U_MARTIN },
      ],
    });
    // A lifecycle write like the others: the document keeps its version.
    expect(written().document).toBeUndefined();
  });

  it("makes the quote Won for a shipment that was created from it - with the job number and the status before on the line", async () => {
    await expect(salesQuoteService.syncShipments(martin, [{ quoteNumber: REF, shipments: [FIRST], wonByShipmentId: FIRST.id }])).resolves.toMatchObject([
      { found: true, shipmentId: FIRST.id, status: "won", becameWon: true, note: null },
    ]);
    // The quote has no customer, so there is no one to make Active.
    expect(customerActivate).not.toHaveBeenCalled();
    expect(written()).toMatchObject({
      state: { status: "won", decidedAt: NOW, sentAt: null, firstSentAt: null },
      entries: [linkedLine(FIRST), { kind: "status", status: "won", from: "draft", shipmentId: FIRST.id, jobNumber: "CZ00000101", user: "martin@forwarder.cz" }],
    });
  });

  it("links a Lost quote, leaves it Lost and says why", async () => {
    stored = quote({ status: "lost", lostReason: "Pricing: Price too high", decidedAt: SENT });
    await expect(salesQuoteService.syncShipments(martin, [{ quoteNumber: REF, shipments: [FIRST], wonByShipmentId: FIRST.id }])).resolves.toMatchObject([
      { found: true, shipmentId: FIRST.id, status: "lost", becameWon: false, note: "the quote is Lost and stays Lost" },
    ]);
    expect(written().state).toMatchObject({ status: "lost", lostReason: "Pricing: Price too high", shipmentId: FIRST.id });
  });

  it("writes nothing when the quote already knows exactly these shipments", async () => {
    stored = quoted({
      shipmentId: FIRST.id,
      shipmentJobNumber: "CZ00000101",
      data: { reference: REF, quoteStatus: "quoted", timeline: [{ ...linkedLine(FIRST), at: SENT.toISOString() }] },
    });
    await expect(salesQuoteService.syncShipments(martin, [{ quoteNumber: REF, shipments: [FIRST] }])).resolves.toMatchObject([
      { found: true, shipmentId: FIRST.id, shipmentJobNumber: "CZ00000101", status: "quoted" },
    ]);
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("drops the rates of the Won moment when the quote goes back to a draft status: it is priced live again", async () => {
    stored = quote({
      status: "won",
      decidedAt: SENT,
      shipmentId: FIRST.id,
      shipmentJobNumber: "CZ00000101",
      data: {
        reference: REF,
        quoteStatus: "won",
        fx: { date: "2026-10-01", fixingDate: "2026-10-01", roePct: 100, rates: { EUR: 24 }, lockedAt: SENT.toISOString() },
        timeline: [
          { ...linkedLine(FIRST), at: SENT.toISOString() },
          { kind: "status", status: "won", from: "draft", shipmentId: FIRST.id, jobNumber: "CZ00000101", at: SENT.toISOString() },
        ],
      },
    });
    const [result] = await salesQuoteService.syncShipments(martin, [{ quoteNumber: REF, shipments: [] }]);
    expect(result).toMatchObject({ revertedTo: "draft" });
    expect(written()).toMatchObject({ state: { status: "draft" }, document: { fx: null } });
  });

  it("takes the link away, and a Won a shipment had made, when no shipment names the quote any more", async () => {
    stored = quoted({
      status: "won",
      decidedAt: SENT,
      shipmentId: FIRST.id,
      shipmentJobNumber: "CZ00000101",
      data: {
        reference: REF,
        quoteStatus: "won",
        timeline: [
          { ...linkedLine(FIRST), at: SENT.toISOString() },
          { kind: "status", status: "won", from: "quoted", shipmentId: FIRST.id, jobNumber: "CZ00000101", at: SENT.toISOString() },
        ],
      },
    });
    await expect(salesQuoteService.syncShipments(martin, [{ quoteNumber: REF, shipments: [] }])).resolves.toEqual([
      { quoteNumber: REF, found: true, shipmentId: null, shipmentJobNumber: null, status: "quoted", becameWon: false, revertedTo: "quoted", note: null },
    ]);
    expect(written()).toMatchObject({
      state: { status: "quoted", decidedAt: null, shipmentId: null, shipmentJobNumber: null },
      entries: [
        { kind: "shipment", action: "removed", shipmentId: FIRST.id },
        { kind: "status", status: "quoted", comment: "Shipment CZ00000101 removed - status back to Quoted" },
      ],
    });
  });

  it("reports the status the quote shows: Expired once its validity has passed", async () => {
    stored = quoted({ validUntil: YESTERDAY });
    await expect(salesQuoteService.syncShipments(martin, [{ quoteNumber: REF, shipments: [FIRST] }])).resolves.toMatchObject([{ status: "expired" }]);
  });

  it("answers a reference that is not a live sales quote as not found, writes nothing for it and goes on with the next", async () => {
    await expect(
      salesQuoteService.syncShipments(martin, [
        { quoteNumber: OTHER_REF, shipments: [SECOND], wonByShipmentId: SECOND.id },
        { quoteNumber: REF, shipments: [FIRST] },
      ]),
    ).resolves.toEqual([
      { quoteNumber: OTHER_REF, found: false, shipmentId: null, shipmentJobNumber: null, status: null, becameWon: false, revertedTo: null, note: null },
      { quoteNumber: REF, found: true, shipmentId: FIRST.id, shipmentJobNumber: "CZ00000101", status: "draft", becameWon: false, revertedTo: null, note: null },
    ]);
    // Each quote under a lock and in a transaction of its own.
    expect(repository.withLockedQuote.mock.calls.map((call) => call[1])).toEqual([OTHER_REF, REF]);
    expect(repository.writeLifecycle).toHaveBeenCalledTimes(1);
  });

  it("records a repair nobody asked for as the system's, without looking anybody's name up", async () => {
    stored = quoted();
    await salesQuoteService.syncShipments(martin, [{ quoteNumber: REF, shipments: [FIRST] }], true);
    expect(written().entries).toEqual([
      { ...linkedLine(FIRST), comment: "Shipment CZ00000101 linked", at: NOW.toISOString(), user: "System", auto: true },
    ]);
    expect(usersList).not.toHaveBeenCalled();
  });

  it("still links when the users cannot be read: the line then carries the user id alone", async () => {
    usersList.mockRejectedValue(new Error("auth is unreachable"));
    await salesQuoteService.syncShipments(martin, [{ quoteNumber: REF, shipments: [FIRST] }]);
    expect(written().entries[0]).toMatchObject({ userId: U_MARTIN });
    expect(written().entries[0]).not.toHaveProperty("user");
  });

  it("refuses more than 200 quotes in one call, and a shipment that is not named by an id, before any quote is touched", async () => {
    const many = Array.from({ length: 201 }, (_, i) => ({ quoteNumber: `QCZ20261010${String(i + 1).padStart(3, "0")}`, shipments: [] }));
    await expect(salesQuoteService.syncShipments(martin, many)).rejects.toMatchObject({
      code: "invalid_argument",
      message: "at most 200 quotes can be synced in one call",
    });
    await expect(
      salesQuoteService.syncShipments(martin, [
        { quoteNumber: REF, shipments: [FIRST] },
        { quoteNumber: OTHER_REF, shipments: [{ id: "CZ00000102", jobNumber: "CZ00000102" }] },
      ]),
    ).rejects.toMatchObject({ code: "invalid_argument", message: "a shipment must be named by its id" });
    expect(repository.withLockedQuote).not.toHaveBeenCalled();
    await expect(salesQuoteService.syncShipments(martin, many.slice(0, 200))).resolves.toHaveLength(200);
  });
});

describe("shipmentLinks", () => {
  it("hands out the links of the company's quotes as stored", async () => {
    const links = [{ quoteNumber: REF, shipmentId: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01" }];
    repository.shipmentLinks.mockResolvedValue(links);
    await expect(salesQuoteService.shipmentLinks(martin.companyID)).resolves.toEqual(links);
    expect(repository.shipmentLinks).toHaveBeenCalledWith(martin.companyID);
  });
});

describe("customerFacts", () => {
  const CUSTOMER = "946e01e8-a4ed-4aa7-932b-2c5d5e991c30";
  const OPEN = [{ customerId: CUSTOMER, quoteNumber: REF, status: "quoted", validUntil: "2026-10-25", currency: "EUR", fx: null, rates: null, sellingLines: [] }];

  beforeEach(() => {
    repository.customerFacts.mockResolvedValue({ customers: [], quotesWithoutCustomer: 0 });
    repository.openCustomerQuotes.mockResolvedValue([]);
  });

  it("adopts what waits before it reads: the facts come from the columns", async () => {
    await salesQuoteService.customerFacts(martin.companyID);
    expect(repository.adoptPending).toHaveBeenCalledWith(martin.companyID);
    const adopted = repository.adoptPending.mock.invocationCallOrder[0]!;
    expect(adopted).toBeLessThan(repository.customerFacts.mock.invocationCallOrder[0]!);
    expect(adopted).toBeLessThan(repository.openCustomerQuotes.mock.invocationCallOrder[0]!);
  });

  it("hands out what the quotes say about each customer, times as ISO strings", async () => {
    repository.customerFacts.mockResolvedValue({
      customers: [
        {
          customerId: CUSTOMER,
          sentQuotes: 2,
          sentQuotesWithoutDate: 1,
          firstSentAt: new Date("2026-10-03T09:00:00.000Z"),
          firstSentAtKnown: true,
          lastActivityAt: new Date("2026-10-10T19:17:34.487Z"),
        },
        // Only Drafts so far: nothing went out.
        { customerId: "c0ffee00-0000-4000-8000-000000000001", sentQuotes: 0, sentQuotesWithoutDate: 0, firstSentAt: null, firstSentAtKnown: false, lastActivityAt: SENT },
      ],
      quotesWithoutCustomer: 3,
    });
    repository.openCustomerQuotes.mockResolvedValue(OPEN);
    await expect(salesQuoteService.customerFacts(martin.companyID)).resolves.toEqual({
      customers: [
        {
          customerId: CUSTOMER,
          hasSentQuote: true,
          sentQuotes: 2,
          firstSentAt: "2026-10-03T09:00:00.000Z",
          firstSentAtKnown: true,
          sentQuotesWithoutDate: 1,
          lastActivityAt: "2026-10-10T19:17:34.487Z",
        },
        {
          customerId: "c0ffee00-0000-4000-8000-000000000001",
          hasSentQuote: false,
          sentQuotes: 0,
          firstSentAt: null,
          firstSentAtKnown: false,
          sentQuotesWithoutDate: 0,
          lastActivityAt: SENT.toISOString(),
        },
      ],
      openQuotes: OPEN,
      quotesWithoutCustomer: 3,
    });
    expect(repository.customerFacts).toHaveBeenCalledWith(martin.companyID);
  });

  it("judges which quotes are open on today's business day in Prague", async () => {
    await salesQuoteService.customerFacts(martin.companyID);
    expect(repository.openCustomerQuotes).toHaveBeenLastCalledWith(martin.companyID, "2026-10-10");
    // Half past midnight in Prague is the next day there.
    vi.setSystemTime(new Date("2026-10-10T22:30:00.000Z"));
    await salesQuoteService.customerFacts(martin.companyID);
    expect(repository.openCustomerQuotes).toHaveBeenLastCalledWith(martin.companyID, "2026-10-11");
  });
});

describe("who may change a quote (the owner's decision of 22 Dec 2026)", () => {
  const ROAD = {} as QuoteRoadInput;
  const changes = (actor: Actor): [string, () => Promise<unknown>][] => [
    ["save", () => salesQuoteService.save(actor, REF, {}, 3)],
    ["status", () => salesQuoteService.transition(actor, REF, { to: "lost" })],
    ["revise", () => salesQuoteService.revise(actor, REF)],
    ["road price", () => salesQuoteService.roadPrice(actor, REF, { road: ROAD, serviceLevel: "D1" as never, haulierCustomerId: null, expectedDataVersion: 3 } as never)],
    ["warehouse question", () => salesQuoteService.inquireWarehouse(actor, REF, { pieces: 1, grossWeightKg: 13000 })],
    ["validity", () => salesQuoteService.setValidity(actor, REF, "2026-11-30")],
    ["follow-up", () => salesQuoteService.followUp(actor, REF)],
  ];
  beforeEach(() => {
    repository.revise.mockImplementation(async (_companyId, _quoteNumber, _prefix, plan) => (plan(stored!, [REF]), null));
  });

  it("refuses every change to a colleague, saying who can, and writes nothing", async () => {
    for (const [what, change] of changes(jana)) {
      await expect(change(), what).rejects.toMatchObject({ code: "permission_denied", message: "only martin@forwarder.cz (Quoted by) or a manager can change this quote" });
    }
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    expect(repository.saveDocument).not.toHaveBeenCalled();
    expect(truckingRate).not.toHaveBeenCalled();
    expect((await salesQuoteService.get(jana, REF)).permissions).toMatchObject({ canEdit: false, editBlockedReason: "only martin@forwarder.cz (Quoted by) or a manager can change this quote" });
  });

  it("lets the person in Quoted by and a manager", async () => {
    for (const actor of [martin, manager]) {
      expect((await salesQuoteService.get(actor, REF)).permissions).toMatchObject({ canEdit: true });
      await expect(salesQuoteService.transition(actor, REF, { to: "lost" })).resolves.toMatchObject({ changed: true });
    }
  });

  it("asks who takes over a quote that is nobody's first; a text nobody compared yet counts as the colleague it names", async () => {
    stored = quote({ ownerUserId: null, ownerLabel: "" });
    await expect(salesQuoteService.setValidity(jana, REF, "2026-11-30")).rejects.toMatchObject({
      code: "permission_denied",
      message: "nobody is in Quoted by - put yourself there to change this quote, or ask a manager",
    });
    stored = quote({ ownerUserId: null, ownerLabel: "Martin Koubek", ownerMatchCheckedAt: null });
    await expect(salesQuoteService.setValidity(jana, REF, "2026-11-30")).rejects.toMatchObject({ message: "only martin@forwarder.cz (Quoted by) or a manager can change this quote" });
    await salesQuoteService.setValidity(martin, REF, "2026-11-30");
    expect(written()).toMatchObject({ state: { validUntil: "2026-11-30" } });
  });

  it("does not hold what the app does with a quote for others: a shipment created from it, a copy", async () => {
    const shipment = { id: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01", jobNumber: "CZ00000101" };
    stored = quote({ status: "quoted", sentAt: SENT, firstSentAt: SENT });
    await expect(salesQuoteService.syncShipments(jana, [{ quoteNumber: REF, shipments: [shipment], wonByShipmentId: shipment.id }])).resolves.toMatchObject([{ becameWon: true }]);
    repository.createVariantOf.mockResolvedValue(quote({ quoteNumber: `${REF}-2`, ownerUserId: U_JANA }));
    await expect(salesQuoteService.duplicate(jana, REF, {})).resolves.toMatchObject({ quoteNumber: `${REF}-2` });
  });
});

describe("setOwner", () => {
  const denied = { code: "permission_denied", message: "only a manager can reassign this quote" };

  // Refused to everybody until the owner's decision of 22 Dec 2026: a manager hands a sent quote over (SA30-5270).
  it("lets a manager hand over a quote that was sent, with its history line; its salesperson may not", async () => {
    stored = quote({ status: "quoted", sentAt: SENT, firstSentAt: SENT });
    await expect(salesQuoteService.setOwner(martin, REF, U_JANA)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "only a manager can change Quoted by on a Quoted quote",
    });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    await expect(salesQuoteService.setOwner(manager, REF, U_JANA)).resolves.toMatchObject({ changed: true, quote: { status: "quoted", ownerUserId: U_JANA } });
    expect(written().entries).toEqual([
      { kind: "owner", at: NOW.toISOString(), user: "marie@forwarder.cz", userId: U_MANAGER, comment: "Quoted by jana@forwarder.cz (was martin@forwarder.cz)" },
    ]);
  });

  it("lets a salesperson take over a sent quote that is nobody's, or nobody could work with it", async () => {
    stored = quote({ status: "quoted", sentAt: SENT, firstSentAt: SENT, ownerUserId: null, ownerLabel: "Petr" });
    await expect(salesQuoteService.setOwner(jana, REF, U_JANA)).resolves.toMatchObject({ changed: true, quote: { ownerUserId: U_JANA, permissions: { canEdit: true } } });
  });

  it("refuses somebody who is not a user of the company, before the quote is touched", async () => {
    await expect(salesQuoteService.setOwner(manager, REF, randomUUID())).rejects.toMatchObject({
      code: "invalid_argument",
      message: "not a user of this company",
    });
    expect(repository.withLockedQuote).not.toHaveBeenCalled();
  });

  it("refuses a warehouse account, which is never anybody's person (SAL#18)", async () => {
    const floor = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a99";
    usersList.mockResolvedValue({ users: [...USERS, user(floor, "Floor", "floor@forwarder.cz", "warehouse")] });
    await expect(salesQuoteService.setOwner(manager, REF, floor)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repository.withLockedQuote).not.toHaveBeenCalled();
  });

  it("fails when the users cannot be read: an owner is chosen only from users that were", async () => {
    usersList.mockRejectedValue(new Error("auth is unreachable"));
    await expect(salesQuoteService.setOwner(manager, REF, U_JANA)).rejects.toThrow("auth is unreachable");
    expect(repository.withLockedQuote).not.toHaveBeenCalled();
  });

  it("lets a manager give any quote to anybody, with a history line - and to nobody", async () => {
    const result = await salesQuoteService.setOwner(manager, REF, U_JANA);
    expect(result).toMatchObject({ changed: true, quote: { ownerUserId: U_JANA, ownerName: "jana@forwarder.cz", ownerLabel: "jana@forwarder.cz" } });
    // Recorded by her e-mail; the history still says who did it by name.
    expect(written()).toMatchObject({
      state: { ownerUserId: U_JANA, ownerLabel: "jana@forwarder.cz", status: "draft" },
      entries: [{ kind: "owner", user: "marie@forwarder.cz", userId: U_MANAGER, comment: "Quoted by jana@forwarder.cz (was martin@forwarder.cz)" }],
    });

    repository.writeLifecycle.mockClear();
    await expect(salesQuoteService.setOwner(manager, REF, null)).resolves.toMatchObject({ changed: true, quote: { ownerUserId: null, ownerLabel: "" } });
    expect(written().entries).toMatchObject([{ kind: "owner", comment: "Quoted by nobody (was martin@forwarder.cz)" }]);
  });

  it("says so, and writes nothing, when the quote already has that owner", async () => {
    await expect(salesQuoteService.setOwner(manager, REF, U_MARTIN)).resolves.toMatchObject({ changed: false, quote: { ownerUserId: U_MARTIN } });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("lets a plain user hand over or give up their own quote, and no colleague's", async () => {
    await expect(salesQuoteService.setOwner(martin, REF, U_JANA)).resolves.toMatchObject({ changed: true, quote: { ownerUserId: U_JANA } });
    await expect(salesQuoteService.setOwner(martin, REF, null)).resolves.toMatchObject({ changed: true });
    repository.writeLifecycle.mockClear();
    // Not even to themselves.
    await expect(salesQuoteService.setOwner(jana, REF, U_JANA)).rejects.toMatchObject(denied);
    await expect(salesQuoteService.setOwner(jana, REF, null)).rejects.toMatchObject(denied);
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("lets a plain user take a quote that has no owner user - for themselves only", async () => {
    stored = quote({ ownerUserId: null, ownerLabel: "Petr", ownerMatchCheckedAt: EXAMINED });
    await expect(salesQuoteService.setOwner(jana, REF, U_MARTIN)).rejects.toMatchObject(denied);
    await expect(salesQuoteService.setOwner(jana, REF, U_JANA)).resolves.toMatchObject({ changed: true, quote: { ownerUserId: U_JANA } });
  });

  it("judges an owner text nobody compared with the users yet as the user it names", async () => {
    // "Martin" is Martin Koubek by his e-mail; the matching has not run for this quote.
    stored = quote({ ownerUserId: null, ownerLabel: "Martin", ownerMatchCheckedAt: null });
    await expect(salesQuoteService.setOwner(jana, REF, U_JANA)).rejects.toMatchObject(denied);
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    // The one it names may hand it over, as an owner may.
    await expect(salesQuoteService.setOwner(martin, REF, U_JANA)).resolves.toMatchObject({ changed: true, quote: { ownerUserId: U_JANA } });
  });

  it("does not tell the owner it is nobody's quote when the users could not be read to match its owner text", async () => {
    stored = quote({ ownerUserId: null, ownerLabel: "Martin", ownerMatchCheckedAt: null });
    usersList.mockRejectedValue(new Error("auth is unreachable"));
    await expect(salesQuoteService.setValidity(martin, REF, "2026-11-30")).rejects.toMatchObject({ code: "unavailable" });
  });

  it("lets anybody take a quote whose unexamined owner text names no user", async () => {
    stored = quote({ ownerUserId: null, ownerLabel: "Petr", ownerMatchCheckedAt: null });
    await expect(salesQuoteService.setOwner(jana, REF, U_JANA)).resolves.toMatchObject({ changed: true });
  });

  it("is not found for a quote that is no sales quote", async () => {
    stored = null;
    await expect(salesQuoteService.setOwner(manager, REF, U_JANA)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("delete", () => {
  it("refuses while a live shipment still names the quote, even when the quote's own link is empty", async () => {
    namingShipments.mockResolvedValue({ shipments: [{ id: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01", jobNumber: "CZ00000101" }] });
    await expect(salesQuoteService.delete(manager, REF)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(repository.withLockedQuote).not.toHaveBeenCalled();
    expect(namingShipments).toHaveBeenCalledWith({ reference: REF });
  });

  it("refuses while a trucking job names the quote, and names the job", async () => {
    namingConsignments.mockResolvedValue({ consignments: ["TCZ20260012"] });
    await expect(salesQuoteService.delete(manager, REF)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "trucking job TCZ20260012 names this quote - mark the quote Lost instead",
    });
    expect(repository.withLockedQuote).not.toHaveBeenCalled();
    expect(namingConsignments).toHaveBeenCalledWith({ reference: REF });
  });

  const managersOnly = { code: "permission_denied", message: "only a manager can delete this quote" };
  const SENT_BEFORE = "the quote went to the customer before and stays for the reports; mark it Lost instead";
  const sentBefore = { code: "failed_precondition", message: SENT_BEFORE };
  const SHIPMENT = { shipmentId: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01", shipmentJobNumber: "CZ00000101" };
  const linked = {
    code: "failed_precondition",
    message: "shipment CZ00000101 was created from this quote - remove the Sales Reference from the shipment first",
  };
  /** A quote of Martin's that is with the customer. */
  const quoted = (over: Partial<SalesQuoteRecord> = {}) => quote({ status: "quoted", sentAt: SENT, firstSentAt: SENT, lastContactAt: SENT, ...over });
  const keptQuoted = {
    code: "failed_precondition",
    message: "the quote is Quoted - it went to the customer and stays for the reports; mark it Lost instead, or revise it",
  };

  const nothingDeleted = () => {
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    expect(attachments.deleteForQuote).not.toHaveBeenCalled();
  };

  it("refuses to delete the revision a Replaced quote handed its offer on to, naming that quote once", async () => {
    vi.mocked(repository.liveReplacedBy).mockResolvedValueOnce("QCZ20261010001");
    await expect(salesQuoteService.delete(manager, REF)).rejects.toMatchObject({
      code: "failed_precondition",
      message: "it is the revision that replaced QCZ20261010001 - deleted, it would leave QCZ20261010001 Replaced for good; mark it Lost instead, or keep working on it",
    });
    expect(repository.liveReplacedBy).toHaveBeenCalledWith(stored!.companyId, stored!.quoteNumber, TX);
    nothingDeleted();
  });

  it("refuses to delete the original offer a variant or revision follows on from, judged under the lock", async () => {
    vi.mocked(repository.liveFollowUps).mockResolvedValueOnce(new Map([[REF, `${REF}-R1`]]));
    await expect(salesQuoteService.delete(manager, REF)).rejects.toMatchObject({
      code: "failed_precondition",
      message: `it is the original offer of ${REF}-R1 and stays as the record of what was offered; mark it Lost instead`,
    });
    expect(repository.liveFollowUps).toHaveBeenCalledWith(stored!.companyId, [stored!.quoteNumber], TX);
    nothingDeleted();
  });

  it("deletes under the lock: the row stamped with who and when, a last history line, the attachments - one transaction, one moment", async () => {
    await expect(salesQuoteService.delete(martin, REF)).resolves.toBeUndefined();
    expect(repository.withLockedQuote).toHaveBeenCalledWith(martin.companyID, REF, expect.any(Function));
    const write = written();
    // Every lifecycle fact stays what it was: a deleted quote is still the Draft it was.
    expect(write.state).toEqual({ ...columnsOf(stored!), createdAt: stored!.createdAt });
    expect(write.entries).toEqual([{ kind: "deleted", at: NOW.toISOString(), user: "martin@forwarder.cz", userId: U_MARTIN }]);
    expect(write.deleted).toEqual({ by: U_MARTIN, at: NOW });
    // No document key: nothing of the document is rewritten by its deletion.
    expect(write.document).toBeUndefined();
    expect(repository.writeLifecycle.mock.calls[0]!.slice(0, 2)).toEqual([TX, stored]);
    expect(attachments.deleteForQuote).toHaveBeenCalledTimes(1);
    expect(attachments.deleteForQuote).toHaveBeenCalledWith(TX, REF, martin.companyID, NOW);
    // What waited on it could never be answered: withdrawn in the same transaction.
    expect(quoteInquiryRepository.withdrawOpenOf).toHaveBeenCalledWith(martin.companyID, stored!.id, U_MARTIN, NOW, TX);
  });

  it("lets a manager delete any Draft that never went out: a colleague's, one that belongs to nobody", async () => {
    for (const row of [quote(), quote({ ownerUserId: U_JANA, ownerLabel: "jana@forwarder.cz" }), quote({ ownerUserId: null, ownerLabel: "Petr" })]) {
      repository.writeLifecycle.mockClear();
      stored = row;
      await salesQuoteService.delete(manager, REF);
      expect(written().deleted).toEqual({ by: U_MANAGER, at: NOW });
      expect(written().entries).toMatchObject([{ kind: "deleted", user: "marie@forwarder.cz", userId: U_MANAGER }]);
    }
  });

  it("refuses everybody - managers too - a quote from Ready to Send on: it stays for the reports", async () => {
    const kept: [SalesQuoteRecord, string][] = [
      [quote({ status: "ready_to_send" }), "the quote is Ready to Send - only a Draft can be deleted; mark it Lost instead"],
      [quoted(), keptQuoted.message],
      [quoted({ status: "won", decidedAt: SENT }), "the quote is Won - it stays for the reports; revise it instead"],
      [quoted({ status: "lost", decidedAt: SENT }), "the quote is Lost - it stays for the reports as it is"],
      [quoted({ status: "replaced" }), "the quote is Replaced - it stays for the reports as what the customer was given; work on its revision instead"],
      // Told by the status shown: a Quoted quote whose validity has passed is Expired.
      [quoted({ validUntil: YESTERDAY }), "the quote is Expired - it went to the customer and stays for the reports; revise it instead"],
    ];
    for (const [row, message] of kept) {
      stored = row;
      for (const actor of [manager, { ...manager, role: "admin" }, { ...manager, role: "superadmin" }, martin]) {
        await expect(salesQuoteService.delete(actor, REF), `${actor.role} / ${row.status}`).rejects.toMatchObject({ code: "failed_precondition", message });
      }
    }
    // Nothing of these is a revision to look up, and no other service is asked: the status refuses them first.
    expect(repository.liveReplacedBy).not.toHaveBeenCalled();
    expect(namingShipments).not.toHaveBeenCalled();
    expect(namingConsignments).not.toHaveBeenCalled();
    expect(repository.withLockedQuote).not.toHaveBeenCalled();
    nothingDeleted();
  });

  it("refuses a plain user a colleague's Draft", async () => {
    await expect(salesQuoteService.delete(jana, REF)).rejects.toMatchObject(managersOnly);
    nothingDeleted();
  });

  it("refuses everybody a Draft that was sent once and reopened (Lost -> Draft)", async () => {
    stored = quote({ status: "draft", sentAt: SENT, firstSentAt: SENT });
    await expect(salesQuoteService.delete(martin, REF)).rejects.toMatchObject(sentBefore);
    await expect(salesQuoteService.delete(manager, REF)).rejects.toMatchObject(sentBefore);
    nothingDeleted();
  });

  it("refuses everybody a Draft that was Quoted without a sent date and reopened through Lost", async () => {
    // Set to Quoted in bulk before sendings were dated: no sent date, no history line.
    stored = quote({ status: "quoted", data: { reference: REF, quoteStatus: "quoted", salesOwner: "martin@forwarder.cz" } });
    // The row after a lifecycle write, with the lines the write adds to its history.
    repository.writeLifecycle.mockImplementation(async (_tx, row, write) => {
      const data = row.data as Record<string, unknown>;
      const timeline = [...(Array.isArray(data.timeline) ? data.timeline : []), ...write.entries];
      return (stored = { ...row, ...columnsOf(write.state), data: { ...data, timeline } });
    });

    await salesQuoteService.transition(martin, REF, { to: "lost" });
    const { quote: reopened } = await salesQuoteService.transition(martin, REF, { to: "draft" });

    // No fact of the Draft says it went out any more; the line by which it left Quoted does.
    expect(reopened).toMatchObject({ status: "draft", firstSentAt: null, sentAt: null, ownerUserId: U_MARTIN });
    expect(reopened.permissions).toEqual({ canEdit: true, canChangeOwner: "own", canDelete: false, deleteBlockedReason: SENT_BEFORE, deleteBlockedBy: "status", canApproveMargin: false });
    repository.writeLifecycle.mockClear();
    await expect(salesQuoteService.delete(martin, REF)).rejects.toMatchObject(sentBefore);
    await expect(salesQuoteService.delete(manager, REF)).rejects.toMatchObject(sentBefore);
    nothingDeleted();
  });

  it("answers the flag a screen gets and the delete from the same history", async () => {
    // A Draft of Martin's whose history says it left Quoted without a sent date.
    const left = [{ kind: "status", status: "lost", from: "quoted", at: SENT.toISOString(), userId: U_MARTIN }];
    stored = quote({ data: { reference: REF, quoteStatus: "draft", salesOwner: "martin@forwarder.cz", timeline: left } });
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ permissions: { canDelete: false, deleteBlockedReason: SENT_BEFORE } });
    await expect(salesQuoteService.delete(martin, REF)).rejects.toMatchObject(sentBefore);
    nothingDeleted();
  });

  it("cannot be walked around through the owner: a colleague's Draft cannot be taken, an unowned one must be taken first", async () => {
    // Jana cannot make Martin's Draft her own, so she cannot delete it that way either.
    await expect(salesQuoteService.setOwner(jana, REF, U_JANA)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(salesQuoteService.delete(jana, REF)).rejects.toMatchObject(managersOnly);
    nothingDeleted();

    // A never-sent Draft without an owner user: "Assign to me", then delete - both recorded.
    stored = quote({ ownerUserId: null, ownerLabel: "Petr", ownerMatchCheckedAt: EXAMINED });
    await expect(salesQuoteService.delete(jana, REF)).rejects.toMatchObject(managersOnly);
    repository.writeLifecycle.mockImplementation(async (_tx, row, write) => (stored = { ...row, ...columnsOf(write.state) }));
    await salesQuoteService.setOwner(jana, REF, U_JANA);
    await expect(salesQuoteService.delete(jana, REF)).resolves.toBeUndefined();
    const [taken, deleted] = repository.writeLifecycle.mock.calls.map((call) => call[2]);
    expect(taken!.entries).toMatchObject([{ kind: "owner", userId: U_JANA, comment: "Quoted by jana@forwarder.cz (was Petr)" }]);
    expect(deleted!.entries).toMatchObject([{ kind: "deleted", userId: U_JANA }]);
    expect(deleted!.deleted).toEqual({ by: U_JANA, at: NOW });
  });

  it("takes an owner text nobody compared with the users yet for nobody's quote: a plain user is refused", async () => {
    // "Martin" would be matched to Martin by the next read; until then the quote is not his.
    stored = quote({ ownerUserId: null, ownerLabel: "Martin", ownerMatchCheckedAt: null });
    await expect(salesQuoteService.delete(martin, REF)).rejects.toMatchObject(managersOnly);
    nothingDeleted();
  });

  it("refuses everybody while a shipment is linked to the quote - as a failed precondition that names the shipment", async () => {
    for (const row of [quote(SHIPMENT), quoted({ status: "won", decidedAt: SENT, ...SHIPMENT })]) {
      stored = row;
      for (const actor of [manager, { ...manager, role: "admin" }, { ...manager, role: "superadmin" }, martin, jana]) {
        await expect(salesQuoteService.delete(actor, REF), actor.role).rejects.toMatchObject(linked);
      }
    }
    nothingDeleted();
  });

  it("works again once the shipment no longer names the quote", async () => {
    stored = quote(SHIPMENT);
    await expect(salesQuoteService.delete(manager, REF)).rejects.toMatchObject(linked);
    stored = quote();
    await expect(salesQuoteService.delete(manager, REF)).resolves.toBeUndefined();
    expect(written().deleted).toEqual({ by: U_MANAGER, at: NOW });
  });

  it("judges the quote as it is under the lock, whatever a screen showed before", async () => {
    // The list said "may delete" a moment ago; meanwhile the quote went out.
    await expect(salesQuoteService.get(martin, REF)).resolves.toMatchObject({ permissions: { canDelete: true } });
    stored = quoted();
    await expect(salesQuoteService.delete(martin, REF)).rejects.toMatchObject(keptQuoted);
    nothingDeleted();
    // Read as a Draft by the delete itself, and sent by the time it is locked: the lock decides.
    repository.loadSales.mockResolvedValueOnce(quote());
    await expect(salesQuoteService.delete(martin, REF)).rejects.toMatchObject(keptQuoted);
    expect(repository.withLockedQuote).toHaveBeenCalledTimes(1);
    nothingDeleted();
  });

  it("does not delete the attachments when the quote could not be written", async () => {
    repository.writeLifecycle.mockRejectedValue(new Error("the database is gone"));
    await expect(salesQuoteService.delete(martin, REF)).rejects.toThrow("the database is gone");
    expect(attachments.deleteForQuote).not.toHaveBeenCalled();
  });

  it("records the user id alone when the name cannot be resolved", async () => {
    usersList.mockRejectedValue(new Error("auth is unreachable"));
    await salesQuoteService.delete(martin, REF);
    expect(written().entries).toEqual([{ kind: "deleted", at: NOW.toISOString(), userId: U_MARTIN }]);
    expect(written().deleted).toEqual({ by: U_MARTIN, at: NOW });
  });

  it("is not found for a quote that is missing, already deleted or a row of the old quotes module", async () => {
    stored = null;
    await expect(salesQuoteService.delete(manager, REF)).rejects.toMatchObject({ code: "not_found", message: "Quote not found" });
    nothingDeleted();
  });
});

// ---- road transport: pricing from the trucking tariffs, margin floor and approval ----------------

const HAULIER_A = "5a1e0c1f-7d1b-4c51-8d7e-0a0000000001";
const HAULIER_B = "5a1e0c1f-7d1b-4c51-8d7e-0a0000000002";
const HAULIER_X = "5a1e0c1f-7d1b-4c51-8d7e-0a0000000003";
const CUSTOMER = "946e01e8-a4ed-4aa7-932b-2c5d5e991c30";

const ROAD: QuoteRoadInput = {
  fromSiteId: null,
  fromPostcode: "110 00",
  toSiteId: null,
  toPostcode: "602 00",
  pickupDate: null,
  pickupTime: null,
  scope: "LTL",
  pieces: 3,
  palletPlaces: 3,
  ldm: 1.2,
  weightKg: 900,
  cbm: 3,
  extras: { adr: false, tailLift: false, avizace: false, timeWindow: false, b2c: false, nonStackable: false, waitingHours: 0, declaredValueCzk: null },
};

const side = (over: Partial<PricedSide> = {}): PricedSide => ({
  tariffId: "tariff-standard",
  tariffName: "Standard",
  tariffVersionId: "version-standard-3",
  versionNo: 3,
  ownerCustomerId: null,
  ownerName: null,
  currency: "CZK",
  zoneCode: "3",
  zoneLabel: "Zone 3",
  bandLabel: "1 001 – 1 500 kg",
  chargeable: { basis: "KG", quantity: 1250, explanation: "1 250 kg" },
  lines: [
    { code: "FREIGHT", label: "Freight 1 001 – 1 500 kg, zone 3", qty: 1, unit: "shipment", unitPrice: 4000, amount: 4000 },
    { code: "FUEL", label: "Fuel surcharge 6.25 %", qty: 4000, unit: "base", unitPrice: 0.0625, amount: 250 },
  ],
  total: 4250,
  totalCzk: 4250,
  fx: null,
  preferred: false,
  ...over,
});

const haulierSide = (customerId: string, name: string, amount: number, preferred: boolean): PricedSide =>
  side({
    tariffId: `tariff-${name}`,
    tariffName: `${name} buy`,
    tariffVersionId: `version-${name}`,
    versionNo: 1,
    ownerCustomerId: customerId,
    ownerName: name,
    lines: [{ code: "FREIGHT", label: "Freight zone 3", qty: 1, unit: "shipment", unitPrice: amount, amount }],
    total: amount,
    totalCzk: amount,
    preferred,
  });

const levelResult = (over: Partial<RateLevelResult> = {}): RateLevelResult => ({
  serviceLevel: "D1",
  label: "+1 day",
  promisedDate: "2026-10-12",
  promisedTime: null,
  promiseNote: "Assumes gate-in on the pick-up day",
  sell: side(),
  // As the engine sorts them: preferred first, then cheapest.
  buy: [haulierSide(HAULIER_A, "Alfa Trans", 3500, true), haulierSide(HAULIER_B, "Beta Cargo", 3200, false)],
  excluded: [{ customerId: HAULIER_X, name: "Xeno Logistik", issues: [{ code: "blocked", severity: "block", message: "Blocked by Trucking" }] }],
  internal: null,
  marginCzk: 750,
  marginPercent: 17.65,
  belowFloor: false,
  ...over,
});

const manual = (amount: number, over: Record<string, unknown> = {}) => ({ type: "Customs clearance", description: "Export", currency: "CZK", amount, ...over });
const oldTrucking = (amount: number) => ({ type: "Road freight", description: "old", currency: "CZK", amount, tariffRef: "trucking:version-old:D2" });

/** A Road quote of Martin's with these lines. */
const roadQuote = (selling: unknown[], buying: unknown[], over: Record<string, unknown> = {}, row: Partial<SalesQuoteRecord> = {}) =>
  quote({
    customerId: CUSTOMER,
    data: { reference: REF, quoteStatus: "draft", salesOwner: "martin@forwarder.cz", timeline: [], customerName: "ACME s.r.o.", serviceType: "Road", sellingLines: selling, buyingLines: buying, shippingTerms: "ROAD", ...over },
    ...row,
  });

/** fx /fx/rates as it answers for 2026-10-10: these rates and ROE %. */
const sheet = (rates: { currency: string; rate: number }[], roePct = 100) =>
  ({ date: "2026-10-10", fixingDate: "2026-10-09", provisional: false, missing: false, roePct, rates }) as never;

const APPROVAL = { byUserId: U_MANAGER, byName: "Marie Manager", at: SENT.toISOString(), reason: "Key account", marginCzk: 400, marginPercent: 4 };

describe("road transport", () => {
  beforeEach(() => {
    marginFloor.mockResolvedValue({ percent: 8, minAmountCzk: 300 });
    // Today's ČNB sheet and ROE %, the rates the editor prices with too.
    fxRatesOn.mockResolvedValue(sheet([{ currency: "EUR", rate: 25 }]));
    truckingRate.mockResolvedValue({ request: {} as never, ratedAt: NOW.toISOString(), results: [levelResult()] });
    // The row after a write, document keys and all, as the statement leaves it.
    repository.writeLifecycle.mockImplementation(async (_tx, row, write) => {
      const data: Record<string, unknown> = { ...(row.data as Record<string, unknown>), salesOwner: write.state.ownerLabel, ...write.serverKeys, ...write.document };
      for (const key of write.drop ?? []) delete data[key];
      return { ...row, ...columnsOf(write.state), data, dataVersion: row.dataVersion + (write.document ? 1 : 0) };
    });
  });

  const price = (over: Partial<Parameters<typeof salesQuoteService.roadPrice>[2]> = {}, actor = martin) =>
    salesQuoteService.roadPrice(actor, REF, { road: ROAD, serviceLevel: "D1", haulierCustomerId: null, expectedDataVersion: 3, ...over });

  describe("roadPrice", () => {
    it("prices road for a company with no Trucking switch row: nothing asks Trucking whether it is open", async () => {
      stored = roadQuote([], []);
      await price();
      expect(truckingRate).toHaveBeenCalledTimes(1);
      expect(repository.writeLifecycle).toHaveBeenCalled();
    });

    it("rates the one level for the quote's customer with buy prices, picking up today when no date is given", async () => {
      stored = roadQuote([], []);
      await price();
      expect(truckingRate).toHaveBeenCalledWith({
        fromPostcode: "110 00",
        toPostcode: "602 00",
        pickupDate: "2026-10-10",
        pickupTime: null,
        scope: "LTL",
        pieces: 3,
        palletPlaces: 3,
        ldm: 1.2,
        weightKg: 900,
        cbm: 3,
        extras: ROAD.extras,
        customerId: CUSTOMER,
        serviceLevels: ["D1"],
        includeBuy: true,
        includeInternal: false,
        // Only a level Trucking offers: the overnight check does not ask for this.
        offeredOnly: true,
        // A lane nobody prices counts the quote once.
        quoteNumber: expect.any(String),
      });
      await price({ road: { ...ROAD, pickupDate: "2026-10-20", pickupTime: "14:00" } });
      expect(truckingRate).toHaveBeenLastCalledWith(expect.objectContaining({ pickupDate: "2026-10-20", pickupTime: "14:00" }));
    });

    it("replaces only the trucking lines, where the first of them stood, and keeps every manual line", async () => {
      stored = roadQuote([manual(500), oldTrucking(3000), oldTrucking(100)], [oldTrucking(2000), manual(400, { supplier: "Celní" })]);
      const { quote: item, result } = await price();
      expect(result).toEqual(levelResult());
      const { document, state } = written();
      const tariffRef = "trucking:version-standard-3:D1";
      expect(document!.sellingLines).toEqual([
        manual(500),
        // The customer's lines in its words, each under its charge code (Owl Council 3, S3 · F8); the haulier's keep the engine's notes.
        // Czech and English: the trucking tariffs price domestic lanes only (Test Council S12-Q4); it pinned the English alone.
        // The two lines of one charge share a pair, so removing one asks for the other (SA30-1510); it pinned none.
        { type: "Road freight", chargeCode: "road_freight", description: "Silniční doprava (následující pracovní den) / Road transport (next working day)", currency: "CZK", amount: 4000, qty: 1, unit: "shipment", unitPrice: 4000, tariffRef, pairId: "road:FREIGHT" },
        { type: "Road freight", chargeCode: "road_fuel", description: "Palivový příplatek 6,25 % / Fuel surcharge 6.25 %", currency: "CZK", amount: 250, qty: 4000, unit: "base", unitPrice: 0.0625, tariffRef, pairId: "road:FUEL" },
      ]);
      expect(document!.buyingLines).toEqual([
        {
          type: "Road freight",
          chargeCode: "road_freight",
          description: "Freight zone 3",
          supplier: "Alfa Trans",
          supplierCustomerId: HAULIER_A,
          currency: "CZK",
          amount: 3500,
          qty: 1,
          unit: "shipment",
          unitPrice: 3500,
          tariffRef: "trucking:version-Alfa Trans:D1",
          pairId: "road:FREIGHT",
        },
        manual(400, { supplier: "Celní" }),
      ]);
      expect(document!.road).toEqual(ROAD);
      // The status and the rest of the lifecycle stay as they are.
      expect(state).toEqual(stateOf(stored!));
      expect(item).toMatchObject({ dataVersion: 4, roadMargin: { sellingCzk: 4750, buyingCzk: 3900, marginCzk: 850 } });
    });

    it("records the pricing and a history line, and puts the new lines first when there were none", async () => {
      stored = roadQuote([manual(500)], []);
      await price();
      const { document, entries } = written();
      expect(document!.roadPricing).toEqual({
        ratedAt: NOW.toISOString(),
        serviceLevel: "D1",
        serviceLabel: "+1 day",
        promisedDate: "2026-10-12",
        promisedTime: null,
        promiseNote: "Assumes gate-in on the pick-up day",
        // A fixed fuel %: the booking never sets it again, so the printed quote leaves the fuel clause out (Test Council S12-12).
        fuelByIndex: false,
        sell: { tariffId: "tariff-standard", tariffName: "Standard", tariffVersionId: "version-standard-3", versionNo: 3, currency: "CZK", total: 4250, totalCzk: 4250 },
        buy: {
          haulierCustomerId: HAULIER_A,
          haulierName: "Alfa Trans",
          tariffVersionId: "version-Alfa Trans",
          versionNo: 1,
          currency: "CZK",
          total: 3500,
          totalCzk: 3500,
          preferred: true,
        },
      });
      expect((document!.sellingLines as unknown[]).at(-1)).toEqual(manual(500));
      expect(entries).toEqual([
        { kind: "road_price", at: NOW.toISOString(), user: "martin@forwarder.cz", userId: U_MARTIN, comment: "Priced from tariff: Standard v3, +1 day, 4,250 CZK" },
      ]);
    });

    it("records that the sell list sets fuel by the monthly index, as the engine names it on the line (Test Council S12-12)", async () => {
      stored = roadQuote([], []);
      const byIndex = side({
        lines: [
          { code: "FREIGHT", label: "Freight 1 001 – 1 500 kg, zone 3", qty: 1, unit: "shipment", unitPrice: 4000, amount: 4000 },
          { code: "FUEL", label: "Fuel surcharge 6.25 % (index 2026-10)", qty: 4000, unit: "base", unitPrice: 0.0625, amount: 250 },
        ],
      });
      truckingRate.mockResolvedValueOnce({ request: {} as never, ratedAt: NOW.toISOString(), results: [levelResult({ sell: byIndex })] });
      await price();
      expect(written().document!.roadPricing).toMatchObject({ fuelByIndex: true });
    });

    it("buys from the haulier named, when it is a candidate", async () => {
      stored = roadQuote([], []);
      await price({ haulierCustomerId: HAULIER_B });
      const { document } = written();
      expect(document!.buyingLines).toEqual([expect.objectContaining({ supplier: "Beta Cargo", supplierCustomerId: HAULIER_B, amount: 3200 })]);
      expect(document!.roadPricing).toMatchObject({ buy: { haulierCustomerId: HAULIER_B, preferred: false } });
    });

    it("refuses an excluded haulier with its issues, and one that is no candidate, writing nothing", async () => {
      stored = roadQuote([], []);
      await expect(price({ haulierCustomerId: HAULIER_X })).rejects.toMatchObject({
        code: "invalid_argument",
        message: "Xeno Logistik cannot be used: Blocked by Trucking",
      });
      await expect(price({ haulierCustomerId: "5a1e0c1f-7d1b-4c51-8d7e-0a00000000ff" })).rejects.toMatchObject({ code: "invalid_argument" });
      expect(repository.writeLifecycle).not.toHaveBeenCalled();
    });

    it("writes no buying lines when no haulier has a price: the old trucking ones go, the manual ones stay", async () => {
      truckingRate.mockResolvedValue({ request: {} as never, ratedAt: NOW.toISOString(), results: [levelResult({ buy: [], excluded: [] })] });
      stored = roadQuote([], [oldTrucking(2000), manual(400)]);
      await price();
      const { document } = written();
      expect(document!.buyingLines).toEqual([manual(400)]);
      expect(document!.roadPricing).toMatchObject({ buy: null });
    });

    it("refuses a sell price the tariffs cannot give, in the engine's words", async () => {
      truckingRate.mockResolvedValue({
        request: {} as never,
        ratedAt: NOW.toISOString(),
        results: [levelResult({ sell: { reason: "No zone for postcode 790 01 in Standard sell list" } })],
      });
      stored = roadQuote([], []);
      await expect(price()).rejects.toMatchObject({ code: "invalid_argument", message: "No zone for postcode 790 01 in Standard sell list" });
      expect(repository.writeLifecycle).not.toHaveBeenCalled();
    });

    it("refuses a level Trucking does not have", async () => {
      truckingRate.mockResolvedValue({ request: {} as never, ratedAt: NOW.toISOString(), results: [] });
      stored = roadQuote([], []);
      await expect(price({ serviceLevel: "EXP_FIXED" })).rejects.toMatchObject({ code: "invalid_argument" });
    });

    it("is a conflict when the document is no longer the version the caller saw - also when it changed while the price was worked out", async () => {
      stored = roadQuote([], []);
      await expect(price({ expectedDataVersion: 2 })).rejects.toMatchObject({ code: "aborted" });
      expect(truckingRate).not.toHaveBeenCalled();
      repository.loadSales.mockResolvedValueOnce(stored);
      stored = roadQuote([], [], {}, { dataVersion: 4 });
      await expect(price()).rejects.toMatchObject({ code: "aborted" });
      expect(repository.writeLifecycle).not.toHaveBeenCalled();
    });

    it("refuses a won or lost quote before anything is rated", async () => {
      for (const status of ["won", "lost"]) {
        stored = roadQuote([], [], {}, { status, decidedAt: SENT });
        await expect(price()).rejects.toMatchObject({ code: "failed_precondition", message: "A won or lost quote cannot be priced again" });
      }
      expect(truckingRate).not.toHaveBeenCalled();
    });

    it("prices the revision of a Won quote again: it stays Won with its prices open", async () => {
      stored = roadQuote([], [], { wonRevisionOf: REF }, { status: "won", decidedAt: SENT });
      await expect(price()).resolves.toMatchObject({ quote: { quoteNumber: REF } });
      expect(truckingRate).toHaveBeenCalledTimes(1);
      expect(written().document).toBeDefined();
    });

    it("is not found for a quote that is no sales quote", async () => {
      stored = null;
      await expect(price()).rejects.toMatchObject({ code: "not_found" });
    });

    it("drops a margin approval given before: it approved another price", async () => {
      stored = roadQuote([], [], { marginApproval: APPROVAL });
      const { quote: item } = await price();
      expect(written().drop).toEqual(["marginApproval"]);
      expect(item.data).not.toHaveProperty("marginApproval");
      expect(item.roadMargin).toMatchObject({ approval: null });
    });
  });

  describe("roadMargin on a read", () => {
    it("is handed out for a Road quote, and nothing is asked for any other", async () => {
      stored = roadQuote([manual(10000)], [manual(9600)]);
      expect((await salesQuoteService.get(martin, REF)).roadMargin).toMatchObject({
        marginCzk: 400,
        marginPercent: 4,
        belowFloor: true,
        needsApproval: true,
        problem: null,
      });
      expect(marginFloor).toHaveBeenCalledTimes(1);
      marginFloor.mockClear();
      stored = quote();
      expect((await salesQuoteService.get(martin, REF)).roadMargin).toBeNull();
      expect(marginFloor).not.toHaveBeenCalled();
    });

    it("reads today's ČNB sheet and ROE % for a currency the quote stored none for, and names a rate that is missing", async () => {
      stored = roadQuote([manual(400, { currency: "EUR" })], [manual(9000)], { currency: "CZK" });
      expect((await salesQuoteService.get(martin, REF)).roadMargin).toMatchObject({ sellingCzk: 10000, marginCzk: 1000 });
      expect(fxRatesOn).toHaveBeenCalledWith({});
      // A selling line in another currency carries today's ROE %, as the editor shows it (D4).
      fxRatesOn.mockResolvedValue(sheet([{ currency: "EUR", rate: 25 }], 102));
      expect((await salesQuoteService.get(martin, REF)).roadMargin).toMatchObject({ sellingCzk: 10200, marginCzk: 1200 });
      fxRatesOn.mockRejectedValue(new Error("fx is unreachable"));
      // The sheet could not be loaded at all: the margin says so, not that a rate is missing.
      expect((await salesQuoteService.get(martin, REF)).roadMargin).toMatchObject({ marginCzk: null, problem: "Today's ČNB rates could not be loaded (EUR needed) - try again in a moment" });
    });

    it("tells whether the user may approve a margin", async () => {
      expect((await salesQuoteService.get(manager, REF)).permissions.canApproveMargin).toBe(true);
      expect((await salesQuoteService.get(martin, REF)).permissions.canApproveMargin).toBe(false);
    });
  });

  describe("approveMargin", () => {
    it("lets only a manager approve", async () => {
      stored = roadQuote([manual(10000)], [manual(9600)]);
      await expect(salesQuoteService.approveMargin(martin, REF, "Key account", 3)).rejects.toMatchObject({ code: "permission_denied" });
      expect(repository.writeLifecycle).not.toHaveBeenCalled();
    });

    it("stores the margin as it is now with who approved it and why, and a history line", async () => {
      stored = roadQuote([manual(10000)], [manual(9600)]);
      const item = await salesQuoteService.approveMargin(manager, REF, "  Key account  ", 3);
      const { document, entries, state } = written();
      expect(document).toEqual({
        marginApproval: {
          byUserId: U_MANAGER,
          byName: "marie@forwarder.cz",
          at: NOW.toISOString(),
          reason: "Key account",
          marginCzk: 400,
          marginPercent: 4,
          // What the quote was: a change of any of it ends the approval (D10).
          // (This fixture keeps the customer on the row only; a stored quote has it in its document too.)
          basis: { customerId: null, serviceType: "Road", containers: 0, salesOwner: "martin@forwarder.cz", validUntil: null },
        },
      });
      expect(state).toEqual(stateOf(stored!));
      expect(entries).toEqual([
        { kind: "margin_approval", at: NOW.toISOString(), user: "marie@forwarder.cz", userId: U_MANAGER, comment: "Margin approved: 400 CZK (4 %) - Key account" },
      ]);
      expect(item.roadMargin).toMatchObject({ belowFloor: true, approvalValid: true, needsApproval: false });
    });

    // The approval names who quoted it: without this, a quote handed over once sent read as below the floor and
    // unapproved, and Trucking refused its consignment.
    it("keeps the approval of a sent quote that is handed over; an open one needs a new approval", async () => {
      const basis = { customerId: null, serviceType: "Road", containers: 0, salesOwner: "martin@forwarder.cz", validUntil: null };
      const approved = (over: Partial<SalesQuoteRecord>) => {
        const row = roadQuote([manual(10000)], [manual(9600)], { salesOwner: "martin@forwarder.cz", marginApproval: { ...APPROVAL, basis } });
        return { ...row, ...over } as SalesQuoteRecord;
      };
      stored = approved({ status: "quoted", sentAt: SENT, firstSentAt: SENT });
      const { quote: handed } = await salesQuoteService.setOwner(manager, REF, U_JANA);
      expect(written().serverKeys).toEqual({ marginApproval: { ...APPROVAL, basis: { ...basis, salesOwner: "jana@forwarder.cz" } } });
      expect(handed.roadMargin).toMatchObject({ belowFloor: true, approvalValid: true, needsApproval: false });

      repository.writeLifecycle.mockClear();
      stored = approved({ status: "draft" });
      const { quote: open } = await salesQuoteService.setOwner(manager, REF, U_JANA);
      expect(written().serverKeys).toBeUndefined();
      expect(open.roadMargin).toMatchObject({ approvalValid: false, needsApproval: true });
    });

    it("refuses a margin above the floor, a quote without a road margin, and one that cannot be worked out", async () => {
      stored = roadQuote([manual(10000)], [manual(5000)]);
      await expect(salesQuoteService.approveMargin(manager, REF, "Key account", 3)).rejects.toMatchObject({
        code: "failed_precondition",
        message: "The margin is above the floor; nothing to approve",
      });
      stored = quote();
      await expect(salesQuoteService.approveMargin(manager, REF, "Key account", 3)).rejects.toMatchObject({ code: "failed_precondition" });
      fxRatesOn.mockResolvedValue(sheet([]));
      stored = roadQuote([manual(400, { currency: "EUR" })], [manual(9000)], { currency: "CZK" });
      await expect(salesQuoteService.approveMargin(manager, REF, "Key account", 3)).rejects.toMatchObject({
        code: "failed_precondition",
        message: "The margin cannot be worked out: No ČNB rate for EUR on 2026-10-10",
      });
      expect(repository.writeLifecycle).not.toHaveBeenCalled();
    });

    it("is a conflict when the document is no longer the version the manager saw, and refuses a reason too short", async () => {
      stored = roadQuote([manual(10000)], [manual(9600)]);
      await expect(salesQuoteService.approveMargin(manager, REF, "Key account", 2)).rejects.toMatchObject({ code: "aborted" });
      await expect(salesQuoteService.approveMargin(manager, REF, " ok ", 3)).rejects.toMatchObject({ code: "invalid_argument" });
      expect(repository.writeLifecycle).not.toHaveBeenCalled();
    });
  });

  describe("the margin gate", () => {
    const BLOCKED = "The margin of 400 CZK (4 %) is below the Road floor of 8 % / 300 CZK. A manager must approve it before the quote is sent.";

    it("refuses Ready to send and Quoted while the margin needs approval, writing nothing", async () => {
      stored = roadQuote([manual(10000)], [manual(9600)]);
      for (const to of ["ready_to_send", "quoted"]) {
        await expect(salesQuoteService.transition(martin, REF, { to })).rejects.toMatchObject({ code: "failed_precondition", message: BLOCKED });
      }
      expect(repository.writeLifecycle).not.toHaveBeenCalled();
    });

    it("lets the quote go while an approval covers the margin", async () => {
      stored = roadQuote([manual(10000)], [manual(9600)], { marginApproval: APPROVAL });
      await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).resolves.toMatchObject({ changed: true });
    });

    it("names who approved by e-mail, also on an approval recorded by name", async () => {
      stored = roadQuote([manual(10000)], [manual(9600)], { marginApproval: APPROVAL });
      expect((await salesQuoteService.get(martin, REF)).roadMargin?.approval).toMatchObject({ byUserId: U_MANAGER, byName: "marie@forwarder.cz" });
    });

    it("blocks again when the margin got worse after it was approved", async () => {
      stored = roadQuote([manual(10000)], [manual(9700)], { marginApproval: APPROVAL });
      await expect(salesQuoteService.transition(martin, REF, { to: "quoted" })).rejects.toMatchObject({
        code: "failed_precondition",
        message: "The margin of 300 CZK (3 %) is below the Road floor of 8 % / 300 CZK. A manager must approve it before the quote is sent.",
      });
    });

    it("lets a margin above the floor go without any approval", async () => {
      stored = roadQuote([manual(10000)], [manual(5000)]);
      await expect(salesQuoteService.transition(martin, REF, { to: "quoted", validityDays: 15 })).resolves.toMatchObject({ changed: true });
    });

    it("gates Won from a quote that never went out, not from one that was sent - expired since, or answered (D11)", async () => {
      const SHIPMENT = "5e0c7c2a-4f1b-4d8e-9a6a-0b1c2d3e4f51";
      stored = roadQuote([manual(10000)], [manual(9600)], { quoteStatus: "revised" }, { status: "revised" });
      await expect(salesQuoteService.transition(martin, REF, { to: "won" })).rejects.toMatchObject({ code: "failed_precondition", message: BLOCKED });
      // Sent at 4 % before there were guardrails, its validity over: the customer's yes is not refused.
      const sent = { status: "quoted", sentAt: SENT, firstSentAt: SENT, validUntil: "2026-10-05", shipmentId: SHIPMENT };
      stored = roadQuote([manual(10000)], [manual(9600)], { quoteStatus: "quoted" }, sent);
      await expect(salesQuoteService.transition(martin, REF, { to: "won" })).resolves.toMatchObject({ changed: true });
      // Sending a Feedback quote again: its prices are the ones it was sent with.
      stored = roadQuote([manual(10000)], [manual(9600)], { quoteStatus: "feedback" }, { status: "feedback", sentAt: SENT, firstSentAt: SENT, validUntil: "2026-10-30" });
      await expect(salesQuoteService.transition(martin, REF, { to: "quoted" })).resolves.toMatchObject({ changed: true });
    });

    it("holds a quote with prices and no Freight Mode: no floor would judge it", async () => {
      stored = roadQuote([manual(10000)], [manual(9999)], { serviceType: undefined });
      await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).rejects.toMatchObject({
        code: "failed_precondition",
        message: "Choose the Freight Mode first: its margin floor decides whether the quote can be sent",
      });
      expect((await salesQuoteService.get(martin, REF)).sendBlocked).toBe("Choose the Freight Mode first: its margin floor decides whether the quote can be sent");
      expect(repository.writeLifecycle).not.toHaveBeenCalled();
    });

    it("judges the approval on the validity the sending gives: a later one ends it (D10)", async () => {
      const basis = { customerId: null, serviceType: "Road", containers: 0, salesOwner: "martin@forwarder.cz", validUntil: "2026-10-05" };
      stored = roadQuote([manual(10000)], [manual(9600)], { marginApproval: { ...APPROVAL, basis }, validUntil: "2026-10-05" }, { validUntil: "2026-10-05" });
      await expect(salesQuoteService.transition(martin, REF, { to: "quoted", validityDays: 30 })).rejects.toMatchObject({
        code: "failed_precondition",
        message: expect.stringContaining("The approval no longer covers it: the validity was extended past 2026-10-05."),
      });
      expect(repository.writeLifecycle).not.toHaveBeenCalled();
    });

    it("gives an approval recorded with no validity the one the quote is sent with, so a later one ends it", async () => {
      const basis = { customerId: null, serviceType: "Road", containers: 0, salesOwner: "martin@forwarder.cz", validUntil: null };
      stored = roadQuote([manual(10000)], [manual(9600)], { marginApproval: { ...APPROVAL, basis } });
      await expect(salesQuoteService.transition(martin, REF, { to: "quoted", validityDays: 30 })).resolves.toMatchObject({ changed: true });
      expect(written().serverKeys).toEqual({ marginApproval: { ...APPROVAL, basis: { ...basis, validUntil: "2026-11-09" } } });
    });

    it("does not hold a sent quote's Email or shipment for its margin: sendBlocked is for a quote that can still go out", async () => {
      stored = roadQuote([manual(10000)], [manual(9600)], { quoteStatus: "quoted" }, { status: "quoted", sentAt: SENT, firstSentAt: SENT, validUntil: "2026-10-30" });
      expect((await salesQuoteService.get(martin, REF)).sendBlocked).toBeNull();
      stored = roadQuote([manual(10000)], [manual(9600)]);
      expect((await salesQuoteService.get(martin, REF)).sendBlocked).toBe(BLOCKED);
    });

    it("never blocks another change of status, nor a save", async () => {
      stored = roadQuote([manual(10000)], [manual(9600)]);
      await expect(salesQuoteService.transition(martin, REF, { to: "lost", lostReason: "Pricing: Price too high" })).resolves.toMatchObject({ changed: true });
      repository.saveDocument.mockResolvedValue(stored);
      await expect(salesQuoteService.save(martin, REF, { serviceType: "Road" }, 3)).resolves.toMatchObject({ roadMargin: { needsApproval: true } });
    });
  });
});

describe("the warehouse inquiry of pieces of 12.5 t or more", () => {
  const INQ = "7c1d4c2e-1b0a-4f43-8a52-2b7a1c9d0e11";
  const heavy = { anyOver2t: true, pieces: { "12500": 2 } };
  const withData = (extra: Record<string, unknown>) => quote({ data: { ...(quote().data as Record<string, unknown>), serviceType: "Sea LCL", weight: 26000, heavyPieces: heavy, ...extra } });
  const pending = {
    id: INQ,
    status: "pending",
    pieces: 2,
    grossWeightKg: 26000,
    note: "",
    requestedById: U_MARTIN,
    requestedByName: "Martin Koubek",
    requestedAt: "2026-10-09T08:00:00.000Z",
    decidedById: null,
    decidedByName: null,
    decidedAt: null,
    priceEurPerPiece: null,
    comment: "",
    answerSeenAt: null,
  };

  it("Sales asks: a pending question with who asked, a history line, and no new version of the document", async () => {
    stored = withData({});
    await salesQuoteService.inquireWarehouse(martin, REF, { pieces: 2, grossWeightKg: 26000, note: "  two press frames  " });
    const write = written();
    expect(write.document).toBeUndefined();
    expect(write.serverKeys?.warehouseInquiry).toMatchObject({
      status: "pending",
      pieces: 2,
      grossWeightKg: 26000,
      note: "two press frames",
      requestedById: U_MARTIN,
      requestedByName: "martin@forwarder.cz",
      requestedAt: NOW.toISOString(),
      priceEurPerPiece: null,
    });
    expect(write.entries).toEqual([
      { kind: "warehouse_inquiry", at: NOW.toISOString(), user: "martin@forwarder.cz", userId: U_MARTIN, comment: "Warehouse asked about 2 colli of 12.5 t or more - two press frames" },
    ]);
    // The question is in the quote's chat too, from the one who asked.
    expect(chat.createForCompany).toHaveBeenCalledWith(martin.companyID, {
      threadRef: REF,
      quoteNumber: REF,
      authorId: U_MARTIN,
      authorName: "martin@forwarder.cz",
      message: "Warehouse asked about 2 colli of 12.5 t or more - two press frames",
      mentionedUserIds: [],
    });
  });

  it("refuses a second question while one waits, a quote that was sent, and pieces that are not a count", async () => {
    stored = withData({ warehouseInquiry: pending });
    await expect(salesQuoteService.inquireWarehouse(martin, REF, { pieces: 1, grossWeightKg: 13000 })).rejects.toMatchObject({ code: "failed_precondition" });
    stored = { ...withData({}), status: "quoted" };
    await expect(salesQuoteService.inquireWarehouse(martin, REF, { pieces: 1, grossWeightKg: 13000 })).rejects.toMatchObject({ code: "failed_precondition" });
    stored = withData({});
    await expect(salesQuoteService.inquireWarehouse(martin, REF, { pieces: 1.5, grossWeightKg: 13000 })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("names the day in Prague the waiting question was asked, not the day before in UTC (SA30-1294)", async () => {
    stored = withData({ warehouseInquiry: { ...pending, requestedAt: "2026-10-09T22:30:00.000Z" } });
    await expect(salesQuoteService.inquireWarehouse(martin, REF, { pieces: 1, grossWeightKg: 13000 })).rejects.toMatchObject({
      message: "The warehouse was asked 2026-10-10 by martin@forwarder.cz - wait for its answer",
    });
  });

  it("refuses a quote that is not Sea LCL, or whose cargo is under 12.5 t in all (SAL#20)", async () => {
    stored = withData({ serviceType: "Air Freight" });
    await expect(salesQuoteService.inquireWarehouse(martin, REF, { pieces: 1, grossWeightKg: 13000 })).rejects.toMatchObject({ code: "failed_precondition" });
    stored = withData({ weight: 9000 });
    await expect(salesQuoteService.inquireWarehouse(martin, REF, { pieces: 1, grossWeightKg: 13000 })).rejects.toMatchObject({ code: "failed_precondition" });
    // The package lines' weight counts when they have one: 2 x 7 t is 14 t in all.
    stored = withData({ weight: 0, packages: [{ qty: 2, weight: 7000 }] });
    await expect(salesQuoteService.inquireWarehouse(martin, REF, { pieces: 1, grossWeightKg: 14000 })).resolves.toMatchObject({ quoteNumber: REF });
    expect(repository.writeLifecycle).toHaveBeenCalledTimes(1);
  });

  it("takes a question from the revision of a Won quote, whose prices stay open, and puts the approved fee to its Pricing", async () => {
    const wonRevision = (extra: Record<string, unknown>): SalesQuoteRecord => ({ ...withData({ wonRevisionOf: REF, ...extra }), status: "won", decidedAt: SENT });
    stored = wonRevision({});
    await expect(salesQuoteService.inquireWarehouse(martin, REF, { pieces: 2, grossWeightKg: 26000 })).resolves.toMatchObject({ quoteNumber: REF });
    expect(written().serverKeys?.warehouseInquiry).toMatchObject({ status: "pending", pieces: 2 });
    vi.mocked(repository.writeLifecycle).mockClear();
    stored = wonRevision({ warehouseInquiry: pending });
    await salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: INQ, approve: true, priceEurPerPiece: 400 });
    expect(written().document).toMatchObject({ buyingLines: [expect.objectContaining({ description: "Heavy Cargo Handling Fee", amount: 800 })] });
  });

  it("only a manager answers; approval needs a price, rejection a reason; the answer goes to the one who asked", async () => {
    stored = withData({ warehouseInquiry: pending });
    await expect(salesQuoteService.decideWarehouseInquiry(martin, REF, { inquiryId: INQ, approve: true, priceEurPerPiece: 400 })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: INQ, approve: true })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: INQ, approve: false, comment: " " })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: "other", approve: true, priceEurPerPiece: 400 })).rejects.toMatchObject({ code: "not_found" });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();

    const item = await salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: INQ, approve: true, priceEurPerPiece: 400, comment: "crane booked" });
    const write = written();
    // The fee goes to Pricing at once: buying price × pieces, selling EUR 50 above it.
    const fee = { type: "Handling", chargeCode: "handling", description: "Heavy Cargo Handling Fee", currency: "EUR", value: 2, pairId: "heavy-cargo-warehouse" };
    expect(write.document).toEqual({
      heavyPieces: { anyOver2t: true, pieces: { "12500": 2 } },
      buyingLines: [{ ...fee, amount: 800 }],
      sellingLines: [{ ...fee, amount: 850 }],
    });
    expect(write.drop).toEqual(["marginApproval"]);
    expect(write.serverKeys?.warehouseInquiry).toMatchObject({ status: "approved", priceEurPerPiece: 400, comment: "crane booked", decidedById: U_MANAGER, decidedByName: "marie@forwarder.cz", answerSeenAt: null });
    expect(write.entries[0]).toMatchObject({ kind: "warehouse_inquiry", comment: "Warehouse approved 2 colli of 12.5 t or more: EUR 400 per piece - crane booked" });
    expect(item).toMatchObject({ quoteNumber: REF, quoteStatus: "draft", inquiry: { status: "pending" } });
    // The answer is in the quote's chat too, from the manager; refused answers posted nothing.
    expect(chat.createForCompany).toHaveBeenCalledTimes(1);
    expect(chat.createForCompany).toHaveBeenCalledWith(manager.companyID, expect.objectContaining({
      threadRef: REF,
      authorId: U_MANAGER,
      message: "Warehouse approved 2 colli of 12.5 t or more: EUR 400 per piece - crane booked",
    }));
  });

  it("keeps an answer that was saved when the chat cannot be written", async () => {
    stored = withData({ warehouseInquiry: pending });
    chat.createForCompany.mockRejectedValueOnce(new Error("chat is down"));
    await expect(salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: INQ, approve: false, comment: "broken forklift" })).resolves.toMatchObject({ quoteNumber: REF });
    expect(repository.writeLifecycle).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalled();
  });

  it("refuses an answer to a question already answered", async () => {
    stored = withData({ warehouseInquiry: { ...pending, status: "rejected", decidedByName: "Marie Manager" } });
    await expect(salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: INQ, approve: true, priceEurPerPiece: 1 })).rejects.toMatchObject({
      code: "failed_precondition",
      message: "This inquiry was already rejected by Marie Manager",
    });
  });

  it("keeps the quote from Ready to send and Quoted while the warehouse has not approved", async () => {
    for (const status of ["pending", "rejected"]) {
      stored = withData({ warehouseInquiry: { ...pending, status, comment: status === "rejected" ? "too heavy for our crane" : "" } });
      for (const to of ["ready_to_send", "quoted"]) {
        await expect(salesQuoteService.transition(martin, REF, { to })).rejects.toMatchObject({ code: "failed_precondition" });
      }
    }
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    stored = withData({ warehouseInquiry: { ...pending, status: "rejected", comment: "too heavy for our crane" } });
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).rejects.toMatchObject({
      message: "The warehouse rejected the colli of 12.5 t or more (too heavy for our crane) — change the cargo or ask the warehouse again",
    });
    // Approved, with its fee on the buying (and sold well above the LCL floor): the quote may go.
    fxRatesOn.mockResolvedValue(sheet([{ currency: "EUR", rate: 25 }]));
    const fee = { type: "Handling", description: "Heavy Cargo Handling Fee", currency: "EUR", amount: 800, pairId: "heavy-cargo-warehouse" };
    stored = withData({ warehouseInquiry: { ...pending, status: "approved", priceEurPerPiece: 400 }, buyingLines: [fee], sellingLines: [{ ...fee, amount: 2000 }] });
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).resolves.toMatchObject({ changed: true });
  });

  it("holds heavy pieces nobody asked about, more pieces than approved, and an approved fee taken off or lowered (Council Outlay 6)", async () => {
    const approved = { ...pending, status: "approved", priceEurPerPiece: 400 };
    const fee = (amount: number) => ({ type: "Handling", description: "Heavy Cargo Handling Fee", currency: "EUR", amount, pairId: "heavy-cargo-warehouse" });
    fxRatesOn.mockResolvedValue(sheet([{ currency: "EUR", rate: 25 }]));
    const refused = async (data: Record<string, unknown>, message: string) => {
      // Priced, so only the heavy pieces can hold it: a freight line bought, the fee sold well above it.
      stored = withData({ sellingLines: [fee(2000)], buyingLines: [{ type: "Ocean freight", description: "LCL", currency: "EUR", amount: 100 }], ...data });
      await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).rejects.toMatchObject({ code: "failed_precondition", message });
    };
    await refused({}, "Colli of 12.5 t or more have no handling rate — ask the warehouse first (Inquire Warehouse in the heavy pieces)");
    await refused({ warehouseInquiry: { ...approved, pieces: 1 }, buyingLines: [fee(400)] }, "The warehouse approved 1 colli of 12.5 t or more, the quote has 2 — ask the warehouse again");
    const missing = "The warehouse's approved Heavy Cargo Handling Fee (EUR 800) is missing from the buying, lowered or no longer in EUR — put it back, or ask the warehouse again";
    await refused({ warehouseInquiry: approved }, missing);
    await refused({ warehouseInquiry: approved, buyingLines: [fee(500)] }, missing);
    // The same figure in another currency is not the fee the warehouse approved.
    await refused({ warehouseInquiry: approved, buyingLines: [{ ...fee(800), currency: "CZK" }] }, missing);
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    // Fewer heavy pieces than approved: the fee is for the pieces the quote has.
    stored = withData({ sellingLines: [fee(2000)], buyingLines: [fee(400)], warehouseInquiry: approved, heavyPieces: { anyOver2t: true, pieces: { "12500": 1 } } });
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).resolves.toMatchObject({ changed: true });
  });

  it("holds a quote while its question waits, even before the pieces are saved; a rejection only with pieces of 12.5 t or more", async () => {
    stored = quote({ data: { ...(quote().data as Record<string, unknown>), heavyPieces: { anyOver2t: true, pieces: { "7500": 1 } }, warehouseInquiry: pending } });
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).rejects.toMatchObject({ code: "failed_precondition" });
    stored = quote({ data: { ...(quote().data as Record<string, unknown>), heavyPieces: { anyOver2t: true, pieces: { "7500": 1 } }, warehouseInquiry: { ...pending, status: "rejected", comment: "no" } } });
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).resolves.toMatchObject({ changed: true });
  });

  it("holds a rejected quote while the cargo can still hold the piece, though no pieces were saved", async () => {
    const rejected = { ...pending, status: "rejected", comment: "no crane" };
    const cargo = async (data: Record<string, unknown>) => {
      stored = quote({ data: { ...(quote().data as Record<string, unknown>), serviceType: "Sea LCL", warehouseInquiry: rejected, ...data } });
      return salesQuoteService.transition(martin, REF, { to: "ready_to_send" });
    };
    for (const data of [{ packages: [{ qty: 1, weight: 14_000 }] }, { packages: [], weight: 14_000 }]) {
      await expect(cargo(data)).rejects.toMatchObject({ message: "The warehouse rejected the colli of 12.5 t or more (no crane) — change the cargo or ask the warehouse again" });
    }
    // The cargo changed: no piece of 12.5 t is left, however heavy the shipment as a whole.
    await expect(cargo({ packages: [{ qty: 8, weight: 2_000 }], weight: 16_000 })).resolves.toMatchObject({ changed: true });
  });

  it("replaces the fee lines of an earlier approval, keeping the other lines and the other bands", async () => {
    const freight = { type: "Ocean freight", description: "LCL", currency: "EUR", amount: 300 };
    const old = { type: "Handling", description: "Heavy Cargo Handling Fee", currency: "EUR", amount: 1, pairId: "heavy-cargo-warehouse" };
    stored = withData({
      warehouseInquiry: { ...pending, pieces: 1 },
      heavyPieces: { anyOver2t: true, pieces: { "2000": 1 }, surcharge: { "12500": 5 } },
      buyingLines: [freight, old],
      sellingLines: [freight, old],
    });
    await salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: INQ, approve: true, priceEurPerPiece: 1250.5 });
    const doc = written().document!;
    expect(doc.heavyPieces).toEqual({ anyOver2t: true, pieces: { "2000": 1, "12500": 1 } });
    expect((doc.buyingLines as { amount: number }[]).map((l) => l.amount)).toEqual([300, 1250.5]);
    expect((doc.sellingLines as { amount: number }[]).map((l) => l.amount)).toEqual([300, 1300.5]);
  });

  it("puts nothing to Pricing on a rejection, nor on a quote whose pricing is closed", async () => {
    stored = withData({ warehouseInquiry: pending });
    await salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: INQ, approve: false, comment: "too heavy" });
    expect(written().document).toBeUndefined();
    vi.mocked(repository.writeLifecycle).mockClear();
    stored = { ...withData({ warehouseInquiry: pending }), status: "quoted" };
    await salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: INQ, approve: true, priceEurPerPiece: 400 });
    expect(written().document).toBeUndefined();
  });

  it("marks the answer seen for the one who asked only", async () => {
    stored = withData({ warehouseInquiry: { ...pending, status: "approved", priceEurPerPiece: 400 } });
    await salesQuoteService.markInquiryAnswerSeen(manager, REF, INQ);
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    await salesQuoteService.markInquiryAnswerSeen(martin, REF, INQ);
    expect(written().serverKeys?.warehouseInquiry).toMatchObject({ answerSeenAt: NOW.toISOString() });
  });

  it("marks an answer the quote no longer holds by its row, so it can leave the bell", async () => {
    const OLD = "7c1d4c2e-1b0a-4f43-8a52-2b7a1c9d0e99";
    stored = withData({ warehouseInquiry: pending });
    await salesQuoteService.markInquiryAnswerSeen(martin, REF, OLD);
    expect(quoteInquiryRepository.markWarehouseSeen).toHaveBeenCalledWith(martin.companyID, OLD, U_MARTIN, NOW, TX);
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  // A warehouse question as its table row reads it, with its quote's facts.
  const tableRow = (inquiry: Record<string, unknown>, recorded: unknown = inquiry) => ({
    inquiry: {
      id: inquiry.id,
      status: inquiry.status,
      requestedById: inquiry.requestedById,
      requestedAt: new Date(String(inquiry.requestedAt)),
      note: inquiry.note ?? "",
      details: { pieces: inquiry.pieces, grossWeightKg: inquiry.grossWeightKg, priceEurPerPiece: inquiry.priceEurPerPiece ?? null },
      decidedById: inquiry.decidedById ?? null,
      decidedAt: inquiry.decidedAt ? new Date(String(inquiry.decidedAt)) : null,
      comment: inquiry.comment ?? "",
      answerSeenAt: null,
    },
    quote: { quoteNumber: REF, status: "draft", ownerUserId: U_MARTIN, ownerLabel: "", customerName: "Alza.cz a.s.", serviceType: "Sea LCL", from: "Hamburg", to: "Prague", recorded },
  });

  it("lists the asker's answers not opened yet and those opened in the last 7 days, from the table", async () => {
    vi.mocked(quoteInquiryRepository.warehouseAnswersFor).mockResolvedValue([]);
    await salesQuoteService.myInquiryAnswers(martin);
    expect(quoteInquiryRepository.warehouseAnswersFor).toHaveBeenCalledWith(martin.companyID, U_MARTIN, new Date(NOW.getTime() - 7 * 86_400_000), 1000);
  });

  it("names who asked and who answered by e-mail, also on an inquiry recorded by name - unless they are no longer users", async () => {
    const answered = { ...pending, status: "approved", priceEurPerPiece: 400, decidedById: U_MANAGER, decidedByName: "Marie Manager", decidedAt: NOW.toISOString() };
    vi.mocked(quoteInquiryRepository.warehouseAnswersFor).mockResolvedValue([tableRow(answered)] as never);
    const [item] = await salesQuoteService.myInquiryAnswers(martin);
    expect(item!.inquiry).toMatchObject({ requestedByName: "martin@forwarder.cz", decidedByName: "marie@forwarder.cz", pieces: 2, priceEurPerPiece: 400 });
    expect(item).toMatchObject({ quoteNumber: REF, customerName: "Alza.cz a.s.", from: "Hamburg", to: "Prague" });
    // Somebody who left keeps what the quote recorded.
    const gone = randomUUID();
    const left = { ...answered, requestedById: gone, decidedById: gone };
    vi.mocked(quoteInquiryRepository.warehouseAnswersFor).mockResolvedValue([tableRow(left)] as never);
    const [old] = await salesQuoteService.myInquiryAnswers(martin);
    expect(old!.inquiry).toMatchObject({ requestedByName: "Martin Koubek", decidedByName: "Marie Manager" });
  });

  it("keeps each warehouse question as a table row: asked, answered and opened, in the quote's transaction", async () => {
    stored = withData({});
    await salesQuoteService.inquireWarehouse(martin, REF, { pieces: 2, grossWeightKg: 26000, note: "crane?" });
    expect(quoteInquiryRepository.recordWarehouse).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "warehouse_heavy", status: "pending", requestedById: U_MARTIN, note: "crane?", details: { pieces: 2, grossWeightKg: 26000, priceEurPerPiece: null } }),
      TX,
    );
    stored = withData({ warehouseInquiry: pending });
    await salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: INQ, approve: true, priceEurPerPiece: 400 });
    expect(quoteInquiryRepository.recordWarehouse).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: INQ, status: "approved", decision: "approve", decidedById: U_MANAGER, details: expect.objectContaining({ priceEurPerPiece: 400 }) }),
      TX,
    );
  });

  it("says who answered already by e-mail", async () => {
    stored = withData({ warehouseInquiry: { ...pending, status: "rejected", decidedById: U_MANAGER, decidedByName: "Marie Manager" } });
    await expect(salesQuoteService.decideWarehouseInquiry(manager, REF, { inquiryId: INQ, approve: true, priceEurPerPiece: 1 })).rejects.toMatchObject({
      message: "This inquiry was already rejected by marie@forwarder.cz",
    });
  });

  it("is a key only the server writes", () => {
    expect(PROTECTED_KEYS).toContain("warehouseInquiry");
  });
});

describe("who a quote is for (the Customer Database)", () => {
  const ACME = "6d1c3f0e-1a2b-4c3d-8e9f-000000000001";
  const PETR = "7a000000-0000-4000-8000-000000000001";
  const KAREL = "7a000000-0000-4000-8000-000000000003";
  const PETR_NOW = { customerContactId: PETR, customerContact: "Petr Masák", customerEmail: "petr@acme.cz", customerPhone: "+420 601 000 001" };

  beforeEach(() => {
    customerRefs.mockResolvedValue({
      customers: [{ id: ACME, companyName: "ACME Logistics s.r.o.", label: "KEY ACCOUNT" }],
      contacts: [{ id: PETR, customerId: ACME, name: "Petr Masák", email: "petr@acme.cz", phone: "+420 601 000 001", isMain: true }],
    });
    repository.saveDocument.mockImplementation(async () => quote({ dataVersion: 4 }));
    repository.createWithReference.mockImplementation(async (companyId, _prefix, pick, build) => {
      const quoteNumber = pick([]);
      return { ...quote(), ...build(quoteNumber), companyId, quoteNumber };
    });
    repository.createVariantOf.mockImplementation(async (companyId, _source, _prefix, pick, build) => {
      const quoteNumber = pick([]);
      return { ...quote(), ...build(quoteNumber), companyId, quoteNumber };
    });
  });

  it("saves an open quote with the customer's current name and the picked contact's current details", async () => {
    await salesQuoteService.save(martin, REF, { customerId: ACME, customerName: "ACME", customerContactId: PETR, customerContact: "Petr" }, 3);
    expect(customerRefs).toHaveBeenCalledWith({ customerIds: [ACME] });
    expect(repository.saveDocument.mock.calls[0]![2].data).toEqual({ customerId: ACME, customerName: "ACME Logistics s.r.o.", customerLabel: "KEY ACCOUNT", ...PETR_NOW });
  });

  // A supplier's rename keeps the quote's version: an editor that loaded the quote before it saves on that version.
  it("saves the buying lines linked to a supplier with its current name, and keeps the names sent when it can't be read", async () => {
    const SUPPLIER = "6d1c3f0e-1a2b-4c3d-8e9f-000000000005";
    customerRefs.mockResolvedValue({
      customers: [
        { id: ACME, companyName: "ACME Logistics s.r.o.", label: "KEY ACCOUNT" },
        { id: SUPPLIER, companyName: "New Carrier a.s.", label: "STANDARD" },
      ],
      contacts: [],
    });
    const lines = [
      { type: "Ocean freight", supplier: "Old Carrier", supplierCustomerId: SUPPLIER },
      { type: "Customs", supplier: "Typed s.r.o." },
    ];
    await salesQuoteService.save(martin, REF, { customerId: ACME, buyingLines: lines }, 3);
    expect(customerRefs).toHaveBeenCalledWith({ customerIds: [ACME, SUPPLIER] });
    expect(repository.saveDocument.mock.calls[0]![2].data).toMatchObject({
      buyingLines: [{ ...lines[0], supplier: "New Carrier a.s." }, lines[1]],
    });
    // A quote without a customer record still asks for its suppliers.
    await salesQuoteService.save(martin, REF, { buyingLines: lines }, 3);
    expect(customerRefs).toHaveBeenLastCalledWith({ customerIds: [SUPPLIER] });
    expect(repository.saveDocument.mock.calls[1]![2].data).toEqual({ buyingLines: [{ ...lines[0], supplier: "New Carrier a.s." }, lines[1]] });
    customerRefs.mockRejectedValue(new Error("down"));
    await salesQuoteService.save(martin, REF, { buyingLines: lines }, 3);
    expect(repository.saveDocument.mock.calls[2]![2].data).toEqual({ buyingLines: lines });
  });

  it("refuses a contact that is not one of the quote's customer, and writes nothing", async () => {
    await expect(salesQuoteService.save(martin, REF, { customerId: ACME, customerContactId: KAREL }, 3)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repository.saveDocument).not.toHaveBeenCalled();
  });

  it("saves as sent when the Customer Database cannot be read, but cannot accept a newly picked contact then", async () => {
    customerRefs.mockRejectedValue(new Error("down"));
    await salesQuoteService.save(martin, REF, { customerId: ACME, customerName: "ACME" }, 3);
    expect(repository.saveDocument.mock.calls[0]![2].data).toEqual({ customerId: ACME, customerName: "ACME" });
    await expect(salesQuoteService.save(martin, REF, { customerId: ACME, customerContactId: PETR }, 3)).rejects.toMatchObject({ code: "unavailable" });
  });

  it("asks nothing for a quote that names no customer record, or one that went out (kept as stored)", async () => {
    await salesQuoteService.save(martin, REF, { customerName: "Typed s.r.o." }, 3);
    stored = quote({ status: "quoted" });
    await salesQuoteService.save(martin, REF, structuredClone(stored.data) as Record<string, unknown>, 3);
    expect(customerRefs).not.toHaveBeenCalled();
    expect(repository.saveDocument).toHaveBeenCalledTimes(2);
  });

  it("creates a quote with the customer and the contact as the Customer Database has them", async () => {
    const item = await salesQuoteService.create(martin, { customerId: ACME, customerName: "ACME", customerContactId: PETR });
    expect(item.data).toMatchObject({ customerName: "ACME Logistics s.r.o.", customerLabel: "KEY ACCOUNT", ...PETR_NOW });
    await expect(salesQuoteService.create(martin, { customerId: ACME, customerContactId: KAREL })).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("duplicates with the contact link of the quote it is copied from, even when the caller leaves it out", async () => {
    stored = quote({ data: { reference: REF, customerId: ACME, customerContactId: PETR, customerContact: "Petr Masák" } });
    const item = await salesQuoteService.duplicate(martin, REF, { customerId: ACME, customerContact: "Petr Masák" });
    expect(item.data).toMatchObject(PETR_NOW);
  });

  // A sent quote revised with the document `data`: what the revision's document and the sent quote's write are.
  async function revised(data: Record<string, unknown>) {
    stored = quote({ status: "quoted", sentAt: SENT, firstSentAt: SENT, customerId: ACME, data: { reference: REF, quoteStatus: "quoted", ...data } });
    let planned: ReturnType<Parameters<typeof salesQuoteRepository.revise>[3]> | undefined;
    repository.revise.mockImplementation(async (_companyId, _quoteNumber, _prefix, plan) => {
      planned = plan(stored!, [REF]);
      return { quote: { ...stored!, ...columnsOf(planned.write.state) }, revision: { ...stored!, ...planned.row, quoteNumber: planned.reference } as SalesQuoteRecord };
    });
    await salesQuoteService.revise(martin, REF);
    return planned!;
  }

  it("revises a sent quote into a revision that names the customer and the linked contact as they are now", async () => {
    const planned = await revised({ customerId: ACME, customerName: "ACME", customerContactId: PETR, customerContact: "Petr", customerEmail: "old@acme.cz" });
    expect(planned.row.data).toMatchObject({ customerName: "ACME Logistics s.r.o.", customerLabel: "KEY ACCOUNT", ...PETR_NOW });
    // The quote that went out keeps what it was sent with.
    expect(planned.write.document).toEqual({ replacedBy: `${REF}-R1` });
  });

  it("keeps a contact typed by hand - or never linked - through a revision: no name is guessed", async () => {
    for (const link of [{ customerContactId: "" }, {}]) {
      const planned = await revised({ customerId: ACME, customerName: "ACME", ...link, customerContact: "Petr", customerEmail: "old@acme.cz" });
      expect(planned.row.data).toMatchObject({ customerName: "ACME Logistics s.r.o.", ...link, customerContact: "Petr", customerEmail: "old@acme.cz" });
      if (!("customerContactId" in link)) expect(planned.row.data).not.toHaveProperty("customerContactId");
    }
  });

  it("stores a contact the editor unlinked as typed by hand, and a later save that leaves the key out keeps it so", async () => {
    stored = quote({ data: { reference: REF, customerId: ACME, customerContactId: PETR, customerContact: "Petr Masák", customerEmail: "petr@acme.cz" } });
    await salesQuoteService.save(martin, REF, { customerId: ACME, customerContactId: null, customerContact: "Petr", customerEmail: "private@mail.cz" }, 3);
    const unlinked = repository.saveDocument.mock.calls[0]![2].data;
    expect(unlinked).toMatchObject({ customerContactId: "", customerContact: "Petr", customerEmail: "private@mail.cz" });
    stored = quote({ data: { reference: REF, ...unlinked } });
    await salesQuoteService.save(martin, REF, { customerId: ACME, customerContact: "Petr", customerEmail: "private@mail.cz" }, 3);
    expect(repository.saveDocument.mock.calls[1]![2].data).toMatchObject({ customerContactId: "", customerContact: "Petr", customerEmail: "private@mail.cz" });
  });
});

describe("the suppliers of the buying lines (Customer Database only, a new one approved by a manager)", () => {
  const WAITS = "6f1c2b9e-1d3a-4c5b-8e7f-0a1b2c3d4e5f";
  const supplierStates = vi.mocked(customers._internalSupplierApprovalStates);
  // Priced well above the LCL floor, so only its suppliers can hold it.
  const priced = (buyingLines: unknown[], over: Partial<SalesQuoteRecord> = {}) =>
    quote({
      data: { ...(quote().data as Record<string, unknown>), serviceType: "Sea LCL", sellingLines: [{ type: "Ocean freight", currency: "EUR", amount: 2000 }], buyingLines },
      ...over,
    });
  const line = (supplier: string, supplierCustomerId?: string) => ({ type: "Ocean freight", description: "LCL", currency: "EUR", amount: 100, supplier, ...(supplierCustomerId ? { supplierCustomerId } : {}) });

  beforeEach(() => fxRatesOn.mockResolvedValue(sheet([{ currency: "EUR", rate: 25 }])));

  it("refuses to send a quote with a supplier only typed, naming its line, writing nothing; Lost is let", async () => {
    stored = priced([line("DANGO"), { ...line("Rail Cargo"), type: "Rail freight", tariffRef: "rail:v1:r1" }]);
    for (const to of ["ready_to_send", "quoted"] as const) {
      await expect(salesQuoteService.transition(martin, REF, { to })).rejects.toMatchObject({
        code: "failed_precondition",
        message: "The supplier of the buying line Ocean freight (DANGO) is only typed — pick it from the Customer Database on Pricing (or add it there)",
      });
    }
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
    await expect(salesQuoteService.transition(martin, REF, { to: "lost", lostReason: "Price: too high" })).resolves.toMatchObject({ changed: true });
  });

  it("holds a quote linked to a supplier waiting for a manager", async () => {
    stored = priced([line("DANGO", WAITS)]);
    supplierStates.mockResolvedValue({ states: [{ id: WAITS, companyName: "DANGO s.r.o.", status: "pending", comment: "" }] });
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/^The new supplier DANGO s\.r\.o\. waits/) });
    expect(supplierStates).toHaveBeenCalledWith({ ids: [WAITS] });
  });

  it("says that the Customer Database could not be read, in the words of the quote page, when it fails (SA30-4684)", async () => {
    stored = priced([line("DANGO", WAITS)]);
    supplierStates.mockRejectedValue(new Error("connect ECONNREFUSED"));
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).rejects.toMatchObject({
      code: "unavailable",
      message: "Where the customer and the suppliers stand in the Customer Database could not be read — try again in a moment",
    });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("does not hold a quote sent before, nor ask where its suppliers stand: Quoted → Won", async () => {
    stored = priced([line("DANGO"), line("Waits", WAITS)], { status: "quoted", sentAt: SENT, firstSentAt: SENT });
    await expect(salesQuoteService.transition(martin, REF, { to: "won" })).resolves.toMatchObject({ changed: true });
    expect(supplierStates).not.toHaveBeenCalled();
  });

  it("tries again when the quote became one to hold under the lock with a supplier nobody looked up", async () => {
    // Read as Quoted (not held), then reopened as a draft by someone else before the lock.
    const reopened = priced([line("Waits", WAITS)]);
    stored = priced([line("Waits", WAITS)], { status: "quoted", sentAt: SENT, firstSentAt: SENT });
    repository.withLockedQuote.mockImplementation(async (_companyId, _quoteNumber, change) => change(reopened, TX));
    await expect(salesQuoteService.transition(martin, REF, { to: "ready_to_send" })).rejects.toMatchObject({ code: "aborted" });
    expect(repository.writeLifecycle).not.toHaveBeenCalled();
  });

  it("says in the list that a quote for a customer waiting for a manager can't be sent yet, asking once for the open quotes", async () => {
    const forWaiting = priced([], { quoteNumber: `${REF}-2` });
    (forWaiting.data as Record<string, unknown>).customerId = WAITS;
    const sent = priced([], { quoteNumber: `${REF}-3`, status: "quoted", sentAt: SENT, firstSentAt: SENT });
    (sent.data as Record<string, unknown>).customerId = "7a2c3d4e-5f60-4718-8a9b-0c1d2e3f4a5b";
    repository.list.mockResolvedValue({ rows: [forWaiting, sent], total: 2 });
    supplierStates.mockResolvedValue({ states: [{ id: WAITS, companyName: "ACME s.r.o.", status: "pending", comment: "" }] });
    const page = await salesQuoteService.list(martin, {});
    expect(supplierStates).toHaveBeenCalledTimes(1);
    expect(supplierStates).toHaveBeenCalledWith({ ids: [WAITS] });
    expect(page.data[0]!.sendBlocked).toMatch(/^ACME s\.r\.o\. waits for a manager's approval/);
  });

  it("still lists the quotes when the Customer Database does not answer", async () => {
    const forWaiting = priced([]);
    (forWaiting.data as Record<string, unknown>).customerId = WAITS;
    repository.list.mockResolvedValue({ rows: [forWaiting], total: 1 });
    supplierStates.mockRejectedValue(new Error("down"));
    await expect(salesQuoteService.list(martin, {})).resolves.toMatchObject({ pagination: { total: 1 } });
  });
});

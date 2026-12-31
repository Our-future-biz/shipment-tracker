import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Finance → Accounts Payable (Council Outlay 9) run for real - approve, refuse, paid, the take-backs, the
// supplier link, the details, the bell, the list and the hooks of the cost writes - against stand-ins for its
// repository, the other services (customers, shipments, trucking) and the company's users.
const repo = vi.hoisted(() => ({
  sync: vi.fn(),
  list: vi.fn(),
  expectedLines: vi.fn(),
  expectedMasterLines: vi.fn(),
  expectedGroups: vi.fn(),
  withNumbers: vi.fn(),
  successorsOf: vi.fn(),
  touchBooked: vi.fn(),
  otherLines: vi.fn(),
  approvalUndone: vi.fn(),
  earlierNumbers: vi.fn(),
  idsOnMasterJob: vi.fn(),
  approvedWithDocument: vi.fn(),
  costLinesOf: vi.fn(),
  masterLinesOf: vi.fn(),
  shareShipmentsOf: vi.fn(),
  byId: vi.fn(),
  events: vi.fn(),
  decide: vi.fn(),
  takeLinesOff: vi.fn(),
  storeRefusedLines: vi.fn(),
  setLinesPaid: vi.fn(),
  linkSupplier: vi.fn(),
  setDetails: vi.fn(),
  countByStatus: vi.fn(),
  bookedSince: vi.fn(),
  seenIds: vi.fn(),
  markSeen: vi.fn(),
  idOf: vi.fn(async () => null),
  idOfMasterSibling: vi.fn(async (): Promise<string | null> => null),
  liveIds: vi.fn(async (_c: string, ids: string[]) => new Set(ids)),
  setDocument: vi.fn(async () => true),
}));
const { billedOn } = vi.hoisted(() => ({ billedOn: vi.fn(async () => new Map()) }));
vi.mock("../../repositories/agentLine.repository", () => ({ agentLineRepository: { follow: async () => null, collects: async () => false, billedOn } }));
vi.mock("../../repositories/supplierInvoice.repository", () => ({ supplierInvoiceRepository: repo }));
const told = vi.hoisted(() => vi.fn());
const toldJob = vi.hoisted(() => vi.fn());
vi.mock("../../services/costHistory.service", () => ({ tellCostHistory: toldJob, tellMasterJobCostHistory: told }));
// The day each job was first billed (arrived after billing): none billed unless a test says so.
vi.mock("../../repositories/invoice.repository", () => ({ invoiceRepository: { firstBilledOn: vi.fn(async () => new Map()) } }));
const costs = vi.hoisted(() => ({ listByShipmentId: vi.fn() }));
vi.mock("../../repositories/invoiceCost.repository", () => ({ invoiceCostRepository: costs }));
const clients = vi.hoisted(() => ({
  supplierFacts: vi.fn(),
  shipmentBasics: vi.fn(),
  masterJobBasics: vi.fn(),
  costClaims: vi.fn(),
  attachmentLink: vi.fn(),
  haulierInvoices: vi.fn(),
  fxRatesOn: vi.fn(),
}));
vi.mock("~encore/clients", () => ({
  customers: { _internalSupplierFacts: clients.supplierFacts },
  shipments: { _internalShipmentBasics: clients.shipmentBasics, _internalMasterJobBasics: clients.masterJobBasics, _internalCostClaims: clients.costClaims, _internalAttachmentLink: clients.attachmentLink },
  trucking: { _internalHaulierInvoiceList: clients.haulierInvoices },
  fx: { fxRatesOn: clients.fxRatesOn },
}));
const users = vi.hoisted(() => ({ companyUsersWithRoles: vi.fn(), userEmailOf: vi.fn() }));
vi.mock("../../../../lib/companyUsers", () => users);
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));

import log from "encore.dev/log";
import { supplierInvoiceService as service } from "../../services/supplierInvoice.service";
import { invoiceRepository } from "../../repositories/invoice.repository";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const INV = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6a";
const OTHER_INV = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6b";
const SUPPLIER = "3f2b8c1a-0d4e-4c55-9a7b-1e2d3c4b5a69";
const SHIP_A = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const SHIP_B = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02";
const LINE = "9a1c6f8e-2b7d-4c1e-8f3a-5d6b7c8e9f01";
const TX = { tx: true, execute: vi.fn(async () => undefined) };

const manager = { userID: "u-boss", companyID: COMPANY, role: "manager" };
const clerk = { userID: "u-clerk", companyID: COMPANY, role: "user" };
const superadmin = { userID: "u-root", companyID: COMPANY, role: "superadmin" };

type Header = Record<string, unknown> & { id: string; version: number; status: string };
const header = (over: Record<string, unknown> = {}): Header => ({
  id: INV,
  createdAt: new Date("2026-11-03T09:00:00Z"),
  updatedAt: new Date("2026-11-03T09:00:00Z"),
  deletedAt: null,
  companyId: COMPANY,
  supplierKey: `c:${SUPPLIER}`,
  supplierCustomerId: SUPPLIER,
  haulierId: null,
  vendor: "MSC",
  invoiceNumber: "FV-1",
  numberKey: "FV-1",
  kind: "invoice",
  issueDate: null,
  dueDate: null,
  receivedAt: new Date("2026-11-03T09:00:00Z"),
  currency: "EUR",
  totalNet: null,
  vatAmount: null,
  totalGross: null,
  status: "booked",
  decidedByUserId: null,
  decidedBy: "",
  decidedAt: null,
  decisionReason: "",
  selfDecision: false,
  paidOn: null,
  paidAt: null,
  paidByUserId: null,
  paidBy: "",
  source: "typed",
  documentShipmentId: null,
  documentAttachmentId: null,
  documentName: "",
  enteredByUserId: "u-clerk",
  enteredBy: "u-clerk@test.cz",
  refusedLines: [],
  version: 3,
  ...over,
});

const costLine = (over: Record<string, unknown> = {}) => ({
  id: LINE,
  createdAt: new Date("2026-11-01T09:00:00Z"),
  updatedAt: new Date("2026-11-01T09:00:00Z"),
  deletedAt: null,
  companyId: COMPANY,
  shipmentId: SHIP_A,
  category: "ocean_freight",
  description: "",
  estQty: null,
  estAmount: "900.00",
  estCurrency: "EUR",
  realQty: null,
  realAmount: "1000.00",
  realCurrency: "EUR",
  unit: "",
  invoiceNumber: "FV-1",
  received: true,
  vendor: "MSC",
  haulierId: null,
  supplierCustomerId: SUPPLIER,
  receivedAt: new Date("2026-11-03T09:00:00Z"),
  paidOn: null,
  paidAt: null,
  paidByUserId: null,
  paidBy: null,
  sortOrder: 0,
  sourceQuoteNumber: "",
  sourceTruckingRef: null,
  sourceMasterJobRef: null,
  postedFromLines: true,
  supplierInvoiceId: INV,
  ...over,
});

const supplierFacts = (over: Record<string, unknown> = {}) => ({
  id: SUPPLIER,
  companyName: "MSC Czech s.r.o.",
  dic: "CZ12345678",
  country: "CZ",
  paymentDays: 14,
  vatUnreliable: false,
  bankAccountPublished: true,
  vatCheckedAt: "2026-11-10T08:00:00Z",
  bankAccountsChangedAt: null,
  approvalStatus: "approved",
  rating: null,
  ...over,
});

const JOBS: Record<string, Record<string, unknown>> = {
  [SHIP_A]: { id: SHIP_A, jobNumber: "CZFCL00000023", customer: "ITTEC s.r.o.", status: "Booked", invoicingStatus: "", personInCharge: "u-boss@test.cz", holidayCover: "" },
  [SHIP_B]: { id: SHIP_B, jobNumber: "CZFCL00000030", customer: "Other a.s.", status: "Cancelled Shipment", invoicingStatus: "", personInCharge: "someone@test.cz", holidayCover: "" },
};

const claim = (over: Record<string, unknown> = {}) => ({
  id: "claim-1",
  shipmentId: SHIP_A,
  supplierInvoiceId: INV,
  supplier: "MSC",
  invoiceNumber: "FV-1",
  reason: "Damaged",
  amount: "",
  claimAmount: "100.00",
  claimCurrency: "EUR",
  status: "open",
  ...over,
});

/** The values and event the last decision wrote. */
const lastDecision = () => {
  const call = repo.decide.mock.calls.at(-1)!;
  return { current: call[1], values: call[2], event: call[3] };
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-17T10:00:00Z"));
  repo.byId.mockResolvedValue(header());
  repo.costLinesOf.mockResolvedValue([costLine()]);
  repo.masterLinesOf.mockResolvedValue([]);
  repo.shareShipmentsOf.mockResolvedValue(new Map());
  repo.events.mockResolvedValue([]);
  repo.sync.mockResolvedValue({ touched: [], gained: [] });
  repo.list.mockResolvedValue([header()]);
  repo.expectedLines.mockResolvedValue([]);
  repo.expectedMasterLines.mockResolvedValue([]);
  // As the database adds up what the two lists answer.
  repo.expectedGroups.mockImplementation(async () => {
    const group = (l: ReturnType<typeof costLine> & { masterJobId?: string }, ownerId: string) => {
      const [amount, qty, currency] = l.realAmount !== null ? [l.realAmount, l.realQty, l.realCurrency] : [l.estAmount, l.estQty, l.estCurrency];
      return { ownerId, currency, fromTrucking: !!l.sourceTruckingRef, amount: String(Number(amount) * Number(qty ?? 1)), lines: 1 };
    };
    return { jobs: (await repo.expectedLines()).map((l: never) => group(l, (l as { shipmentId: string }).shipmentId)), masters: (await repo.expectedMasterLines()).map((l: never) => group(l, (l as { masterJobId: string }).masterJobId)) };
  });
  repo.withNumbers.mockResolvedValue([]);
  repo.successorsOf.mockResolvedValue(new Map());
  repo.touchBooked.mockResolvedValue(true);
  repo.otherLines.mockResolvedValue(true);
  repo.approvalUndone.mockResolvedValue(false);
  repo.earlierNumbers.mockResolvedValue(new Map());
  repo.approvedWithDocument.mockResolvedValue(null);
  repo.takeLinesOff.mockResolvedValue({ jobLines: [], masterLines: [], kept: [{ table: "invoice_cost", lineId: LINE, ownerId: SHIP_A, category: "ocean_freight", description: "", realQty: null, realAmount: "1000.00", realCurrency: "EUR" }] });
  repo.decide.mockImplementation(async (_company: string, current: Header, values: Record<string, unknown>, _event: unknown, work?: (tx: unknown) => Promise<void>) => {
    if (work) await work(TX);
    return { ...current, ...values, version: current.version + 1 };
  });
  repo.countByStatus.mockResolvedValue(0);
  repo.liveIds.mockImplementation(async (_c: string, ids: string[]) => new Set(ids));
  repo.bookedSince.mockResolvedValue([]);
  repo.seenIds.mockResolvedValue(new Set());
  clients.supplierFacts.mockImplementation(async ({ ids }: { ids: string[] }) => ({ suppliers: ids.includes(SUPPLIER) ? [supplierFacts()] : [] }));
  clients.shipmentBasics.mockImplementation(async ({ ids }: { ids: string[] }) => ({ shipments: ids.map((id) => JOBS[id]).filter(Boolean) }));
  clients.masterJobBasics.mockResolvedValue({ masterJobs: [] });
  clients.costClaims.mockResolvedValue({ claims: [] });
  clients.haulierInvoices.mockResolvedValue({ invoices: [], truncated: false });
  users.companyUsersWithRoles.mockResolvedValue([
    { id: "u-boss", email: "u-boss@test.cz", displayName: "Boss", role: "manager" },
    { id: "u-other", email: "u-other@test.cz", displayName: "Other", role: "admin" },
    { id: "u-clerk", email: "u-clerk@test.cz", displayName: "Clerk", role: "user" },
  ]);
  users.userEmailOf.mockImplementation(async (id: string) => `${id}@test.cz`);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("approve", () => {
  it("lets a manager approve a linked supplier's invoice, and answers it as it is now", async () => {
    repo.byId.mockResolvedValueOnce(header()).mockResolvedValue(header({ status: "approved", version: 4 }));
    const answer = await service.approve(manager, INV, 3);
    expect(lastDecision().current).toMatchObject({ id: INV, status: "booked", version: 3 });
    expect(lastDecision().values).toMatchObject({ status: "approved", decidedByUserId: "u-boss", decidedBy: "u-boss@test.cz", decisionReason: "", selfDecision: false });
    expect(lastDecision().event).toMatchObject({ action: "approved", fromStatus: "booked", toStatus: "approved", byUserId: "u-boss", payload: {} });
    expect(answer.invoice).toMatchObject({ id: INV, status: "approved", version: 4, supplier: "MSC Czech s.r.o." });
    expect(answer.canDecide).toBe(true);
  });

  it("is for managers only (D8)", async () => {
    await expect(service.approve(clerk, INV, 3)).rejects.toMatchObject({ code: "permission_denied" });
    expect(repo.byId).not.toHaveBeenCalled();
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("refuses an id that is not one, and an invoice that is not there", async () => {
    await expect(service.approve(manager, "nope", 3)).rejects.toMatchObject({ code: "not_found" });
    repo.byId.mockResolvedValueOnce(null);
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "not_found" });
  });

  it("answers aborted when the invoice changed since it was read, or changes while it is approved", async () => {
    await expect(service.approve(manager, INV, 2)).rejects.toMatchObject({ code: "aborted" });
    expect(repo.decide).not.toHaveBeenCalled();
    repo.decide.mockResolvedValueOnce(null);
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "aborted" });
  });

  it("does not approve an invoice none of whose lines has a real cost yet (User Council A1)", async () => {
    repo.costLinesOf.mockResolvedValue([costLine({ realAmount: null })]);
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/no amount yet/) });
    expect(repo.decide).not.toHaveBeenCalled();
    // Mock council M2: one line with an amount is not enough while another has none - named by job and line.
    repo.masterLinesOf.mockResolvedValue([costLine({ realAmount: "250.00" })]);
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/^The real cost of CZFCL00000023 · .* is not in yet/) });
    expect(repo.decide).not.toHaveBeenCalled();
    // Every line with a real cost: approved.
    repo.costLinesOf.mockResolvedValue([costLine({ realAmount: "100.00" })]);
    await service.approve(manager, INV, 3);
    expect(repo.decide).toHaveBeenCalledTimes(1);
  });

  // Owner's decision, 30 Dec 2026: one amount in one currency, the supplier's own.
  it("does not approve or pay an invoice in two currencies until its own total is entered, and shows an estimate till then", async () => {
    const two = [costLine({ realAmount: "15000.00", realCurrency: "CZK" }), costLine({ id: "l-2", realAmount: "200.00", realCurrency: "EUR" })];
    repo.costLinesOf.mockResolvedValue(two);
    clients.fxRatesOn.mockResolvedValue({ rates: [{ currency: "EUR", rate: 25 }] });
    const refused = { code: "failed_precondition", message: expect.stringMatching(/^Its lines are in CZK and EUR: enter the total/) };
    repo.byId.mockResolvedValue(header({ currency: "CZK", issueDate: "2026-11-02" }));
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject(refused);
    expect(repo.decide).not.toHaveBeenCalled();
    expect((await service.detail(manager, INV)).invoice).toMatchObject({ payable: [{ currency: "CZK", amount: 20000, estimated: true }], missingAmount: refused.message });
    expect(clients.fxRatesOn).toHaveBeenCalledWith({ date: "2026-11-02" });
    // No rate: no amount, never two.
    clients.fxRatesOn.mockRejectedValue(new Error("down"));
    expect((await service.detail(manager, INV)).invoice.payable).toEqual([]);
    repo.byId.mockResolvedValue(header({ status: "approved", currency: "CZK" }));
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject(refused);
    // Entered: that one amount is what is approved, and no rate is asked for.
    clients.fxRatesOn.mockClear();
    repo.byId.mockResolvedValue(header({ currency: "CZK", totalGross: "24150.00" }));
    expect((await service.approve(manager, INV, 3)).invoice).toMatchObject({ payable: [{ currency: "CZK", amount: 24150, withVat: true }], missingAmount: "" });
    expect(clients.fxRatesOn).not.toHaveBeenCalled();
  });

  it("needs the supplier linked to a company the Customer Database still has (D13)", async () => {
    repo.byId.mockResolvedValue(header({ supplierCustomerId: null, supplierKey: "n:msc" }));
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/Link the supplier first/) });
    expect(clients.supplierFacts).not.toHaveBeenCalled();
    // Linked to a company that is gone.
    repo.byId.mockResolvedValue(header());
    clients.supplierFacts.mockResolvedValue({ suppliers: [] });
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/was deleted from the Customer Database/) });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("does not approve when the VAT checks can't be read", async () => {
    clients.supplierFacts.mockRejectedValue(new Error("customers down"));
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "unavailable" });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("stops a Czech VAT payer that is unreliable or whose account is not published (D14)", async () => {
    clients.supplierFacts.mockResolvedValue({ suppliers: [supplierFacts({ vatUnreliable: true })] });
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/unreliable VAT payer/) });
    clients.supplierFacts.mockResolvedValue({ suppliers: [supplierFacts({ bankAccountPublished: false })] });
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/not published/) });
    // A supplier from abroad is not checked in the Czech register.
    clients.supplierFacts.mockResolvedValue({ suppliers: [supplierFacts({ dic: "DE123456789", bankAccountPublished: false })] });
    await expect(service.approve(manager, INV, 3)).resolves.toBeDefined();
  });

  it("four eyes: the manager who entered it does not approve it while another manager can (D9)", async () => {
    repo.byId.mockResolvedValue(header({ enteredByUserId: "u-boss" }));
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/another manager approves it/) });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("lets the only manager approve what they entered, stored as a self-approval", async () => {
    repo.byId.mockResolvedValue(header({ enteredByUserId: "u-boss" }));
    users.companyUsersWithRoles.mockResolvedValue([
      { id: "u-boss", email: "", displayName: "", role: "manager" },
      { id: "u-clerk", email: "", displayName: "", role: "user" },
    ]);
    await service.approve(manager, INV, 3);
    expect(lastDecision().values).toMatchObject({ status: "approved", selfDecision: true });
    expect(lastDecision().event).toMatchObject({ payload: { selfDecision: true } });
  });

  it("does not approve an approved or a refused invoice", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/approved already/) });
    repo.byId.mockResolvedValue(header({ status: "refused", decisionReason: "Wrong rate" }));
    await expect(service.approve(manager, INV, 3)).rejects.toMatchObject({ code: "failed_precondition" });
  });
});

describe("refuse", () => {
  it("needs a reason the supplier is told (D8, D12)", async () => {
    await expect(service.refuse(manager, INV, 3, "  ")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.refuse(manager, INV, 3, " no ")).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repo.byId).not.toHaveBeenCalled();
  });

  it("is for managers only", async () => {
    await expect(service.refuse(clerk, INV, 3, "Wrong rate")).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("takes the lines off the jobs and keeps them on the invoice, in the decision's own transaction", async () => {
    await service.refuse(manager, INV, 3, "  Wrong rate applied  ");
    expect(lastDecision().values).toMatchObject({ status: "refused", decidedByUserId: "u-boss", decisionReason: "Wrong rate applied", selfDecision: false });
    expect(lastDecision().event).toMatchObject({ action: "refused", fromStatus: "booked", toStatus: "refused", reason: "Wrong rate applied" });
    expect(repo.takeLinesOff).toHaveBeenCalledWith(TX, COMPANY, INV);
    expect(repo.storeRefusedLines).toHaveBeenCalledWith(TX, COMPANY, INV, [expect.objectContaining({ lineId: LINE, realAmount: "1000.00" })]);
  });

  it("tells the history of each master job whose line it took off: back to its estimate, or gone (Council Outlay 17, S4)", async () => {
    const line = { category: "ocean_freight", description: "", vendor: "Maersk", estQty: null, estAmount: "900.00", estCurrency: "EUR", realQty: null, realAmount: "1000.00", realCurrency: "EUR", invoiceNumber: "F-1", splitMethod: "wm", inSplit: true, excludedShipmentIds: ["s1"] };
    repo.takeLinesOff.mockResolvedValue({ kept: [], jobLines: [], masterLines: [{ ...line, masterJobId: "mj-1" }, { ...line, masterJobId: "mj-2", estAmount: null }] });
    await service.refuse(manager, INV, 3, "Wrong rate");
    expect(told.mock.calls).toEqual([
      [COMPANY, "mj-1", [{ what: "line", before: expect.stringMatching(/estimate 900\.00 EUR · real 1000\.00 EUR · Maersk · invoice F-1/), after: expect.stringMatching(/estimate 900\.00 EUR · Maersk · split/) }]],
      [COMPANY, "mj-2", [{ what: "line", before: expect.stringMatching(/real 1000\.00 EUR/), after: "" }]],
    ]);
    // Changed meanwhile: nothing was taken off, so nothing is told.
    told.mockClear();
    repo.decide.mockResolvedValueOnce(null);
    await expect(service.refuse(manager, INV, 3, "Wrong rate")).rejects.toMatchObject({ code: "aborted" });
    expect(told).not.toHaveBeenCalled();
  });

  it("tells the History of each job whose lines it took off: back to the estimate, or gone, once for the job", async () => {
    const line = { shipmentId: SHIP_A, category: "ocean_freight", description: "", vendor: "MSC", estQty: null, estAmount: "900.00", estCurrency: "EUR", realQty: null, realAmount: "1000.00", realCurrency: "EUR", invoiceNumber: "FV-1" };
    const typed = { ...line, category: "thc", estAmount: null, realAmount: "20.00" };
    repo.takeLinesOff.mockResolvedValue({
      kept: [],
      masterLines: [],
      jobLines: [
        { before: line, after: { ...line, realAmount: null, invoiceNumber: "" } },
        { before: typed, after: null },
        { before: { ...typed, shipmentId: SHIP_B }, after: null },
      ],
    });
    toldJob.mockClear();
    await service.refuse(manager, INV, 3, "Wrong rate");
    const gone = { what: "buying", before: expect.stringMatching(/real 20\.00 EUR · MSC · invoice FV-1$/), after: "" };
    expect(toldJob.mock.calls).toEqual([
      [COMPANY, SHIP_A, [{ what: "buying", before: expect.stringMatching(/estimate 900\.00 EUR · real 1000\.00 EUR · MSC · invoice FV-1$/), after: expect.stringMatching(/estimate 900\.00 EUR · MSC$/) }, gone]],
      [COMPANY, SHIP_B, [gone]],
    ]);
    toldJob.mockClear();
    repo.decide.mockResolvedValueOnce(null);
    await expect(service.refuse(manager, INV, 3, "Wrong rate")).rejects.toMatchObject({ code: "aborted" });
    expect(toldJob).not.toHaveBeenCalled();
  });

  it("refuses an approved invoice too, but not a paid or a refused one", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    await service.refuse(manager, INV, 3, "Wrong rate");
    expect(lastDecision().event).toMatchObject({ fromStatus: "approved" });
    repo.decide.mockClear();
    repo.byId.mockResolvedValue(header({ status: "approved", paidOn: "2026-11-10" }));
    await expect(service.refuse(manager, INV, 3, "Wrong rate")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/take the payment back first/) });
    repo.byId.mockResolvedValue(header({ status: "refused" }));
    await expect(service.refuse(manager, INV, 3, "Wrong rate")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/refused already/) });
    expect(repo.decide).not.toHaveBeenCalled();
    expect(repo.takeLinesOff).toHaveBeenCalledTimes(1);
  });

  it("takes nothing off when the invoice changed meanwhile", async () => {
    await expect(service.refuse(manager, INV, 2, "Wrong rate")).rejects.toMatchObject({ code: "aborted" });
    // The repository runs the work only once it wrote the decision.
    repo.decide.mockResolvedValueOnce(null);
    await expect(service.refuse(manager, INV, 3, "Wrong rate")).rejects.toMatchObject({ code: "aborted" });
    expect(repo.takeLinesOff).not.toHaveBeenCalled();
  });
});

describe("markPaid", () => {
  beforeEach(() => {
    repo.byId.mockResolvedValue(header({ status: "approved" }));
  });

  it("notes the day for the whole invoice and its job lines (D11)", async () => {
    await service.markPaid(manager, INV, 3, " 2026-11-15 ");
    const { values, event } = lastDecision();
    expect(values).toMatchObject({ paidOn: "2026-11-15", paidByUserId: "u-boss", paidBy: "u-boss@test.cz" });
    expect(values.paidAt).toBeInstanceOf(Date);
    expect(values).not.toHaveProperty("status");
    expect(event).toMatchObject({ action: "paid", fromStatus: "approved", toStatus: "approved", payload: { paidOn: "2026-11-15" } });
    expect(repo.setLinesPaid).toHaveBeenCalledWith(TX, COMPANY, INV, { pay: { paidOn: "2026-11-15", paidAt: values.paidAt, paidByUserId: "u-boss", paidBy: "u-boss@test.cz" } });
    expect(clients.costClaims).toHaveBeenCalledWith({ shipmentIds: [SHIP_A] });
    expect(clients.costClaims).toHaveBeenCalledWith({ supplierInvoiceIds: [INV] });
  });

  it("asks a manager first while the consignee has not paid what is passed on to the agent", async () => {
    repo.costLinesOf.mockResolvedValue([costLine({ collectedSellingId: "s1", realAmount: "80.00", realCurrency: "USD" })]);
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("80.00 USD") });
    expect(repo.decide).not.toHaveBeenCalled();
    await service.markPaid(manager, INV, 3, "2026-11-15", true);
    expect(lastDecision().event).toMatchObject({ payload: { paidOn: "2026-11-15", notCollected: expect.stringContaining("80.00 USD") } });
    const figures = { invoice: { status: "issued", gross: "80.00", number: "INV-9" }, credited: 0, paid: 80, writtenOff: 0, bankCharges: 0 };
    billedOn.mockResolvedValueOnce(new Map([["s1", figures]]) as never);
    await service.markPaid(manager, INV, 3, "2026-11-15");
    expect(lastDecision().event.payload).toEqual({ paidOn: "2026-11-15" });
  });

  it("is for managers only, with a real day", async () => {
    await expect(service.markPaid(clerk, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(service.markPaid(manager, INV, 3, "15.11.2026")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.markPaid(manager, INV, 3, "2026-02-30")).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("pays only an approved invoice", async () => {
    repo.byId.mockResolvedValue(header({ status: "booked" }));
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/Approve the invoice first/) });
    expect(repo.setLinesPaid).not.toHaveBeenCalled();
  });

  it("does not pay an invoice none of whose lines has a real cost (User Council A1)", async () => {
    repo.costLinesOf.mockResolvedValue([costLine({ realAmount: null })]);
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/no amount yet/) });
    expect(repo.setLinesPaid).not.toHaveBeenCalled();
    // Mock council M2: paid short no more - one of two lines still without its amount.
    repo.costLinesOf.mockResolvedValue([costLine({ realAmount: "100.00" }), costLine({ id: "l-2", realAmount: null })]);
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/is not in yet/) });
    expect(repo.setLinesPaid).not.toHaveBeenCalled();
  });

  it("is held by an open claim tied to it, or typed with its number on one of its jobs (D15)", async () => {
    clients.costClaims.mockImplementation(async (q: { shipmentIds?: string[] }) => ({ claims: q.shipmentIds ? [] : [claim()] }));
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/claim on this invoice is open/) });
    clients.costClaims.mockImplementation(async (q: { shipmentIds?: string[] }) => ({ claims: q.shipmentIds ? [claim({ supplierInvoiceId: null, invoiceNumber: "fv-1" })] : [] }));
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition" });
    // A settled claim holds nothing; one with another number on the job is another invoice's.
    clients.costClaims.mockResolvedValue({ claims: [claim({ status: "accepted" }), claim({ id: "c2", supplierInvoiceId: null, invoiceNumber: "FV-2" })] });
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).resolves.toBeDefined();
  });

  it("is held by an open claim tied to the record merged into it when the supplier was linked", async () => {
    const MERGED = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6f";
    clients.costClaims.mockImplementation(async (q: { shipmentIds?: string[] }) => ({ claims: q.shipmentIds ? [claim({ supplierInvoiceId: MERGED, invoiceNumber: "FV-1" })] : [] }));
    repo.liveIds.mockResolvedValue(new Set());
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/claim on this invoice is open/) });
    expect(repo.liveIds).toHaveBeenCalledWith(COMPANY, [MERGED]);
    // Tied to another invoice that is still there, it is that invoice's.
    repo.liveIds.mockResolvedValue(new Set([MERGED]));
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).resolves.toBeDefined();
  });

  it("is held by an open claim tied to an invoice whose lines all came to this one, whatever number it says (fault 154)", async () => {
    const OLD = "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b6f";
    clients.costClaims.mockResolvedValue({ claims: [claim({ supplierInvoiceId: OLD, invoiceNumber: "FV-l" })] });
    repo.liveIds.mockImplementation(async (_c: string, ids: string[]) => new Set(ids.filter((id) => id !== OLD)));
    repo.successorsOf.mockResolvedValue(new Map([[OLD, INV]]));
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/claim on this invoice is open/) });
    expect(repo.successorsOf).toHaveBeenCalledWith(COMPANY, [OLD]);
  });

  it("is held by a claim that only names the number the invoice had before it was corrected (fault 154)", async () => {
    repo.earlierNumbers.mockResolvedValue(new Map([[INV, [{ number: "FV-0", until: "2099-01-01T00:00:00.000Z" }]]]));
    clients.costClaims.mockResolvedValue({ claims: [claim({ supplierInvoiceId: null, invoiceNumber: "fv 0" })] });
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/claim on this invoice is open/) });
    expect(repo.earlierNumbers).toHaveBeenCalledWith(COMPANY, [INV]);
  });

  it("is held by a claim raised on a shipment of the master job it bills (faults 134, 311)", async () => {
    repo.costLinesOf.mockResolvedValue([]);
    repo.masterLinesOf.mockResolvedValue([costLine({ masterJobId: "mj1" })]);
    clients.masterJobBasics.mockResolvedValue({ masterJobs: [{ id: "mj1", mczNumber: "MCZ00000001", personInCharge: "", holidayCover: "", shipmentIds: [SHIP_A] }] });
    clients.costClaims.mockResolvedValue({ claims: [claim({ supplierInvoiceId: null, invoiceNumber: "fv 1" })] });
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/claim on this invoice is open/) });
    expect(clients.costClaims).toHaveBeenCalledWith({ shipmentIds: [SHIP_A] });
  });

  it("stops a supplier that became an unreliable VAT payer after the approval, a Czech one only (owner's decision)", async () => {
    clients.supplierFacts.mockResolvedValue({ suppliers: [supplierFacts({ vatUnreliable: true })] });
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/unreliable VAT payer/) });
    clients.supplierFacts.mockRejectedValueOnce(new Error("customers down"));
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "unavailable" });
    expect(repo.decide).not.toHaveBeenCalled();
    clients.supplierFacts.mockResolvedValue({ suppliers: [supplierFacts({ vatUnreliable: true, dic: "DE123456789" })] });
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).resolves.toBeDefined();
  });

  it("does not pay a supplier deleted from the Customer Database, as it is not approved for one", async () => {
    clients.supplierFacts.mockResolvedValue({ suppliers: [] });
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/was deleted from the Customer Database: take back the approval, then link/) });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("does not pay when the claims can't be read", async () => {
    clients.costClaims.mockRejectedValue(new Error("shipments down"));
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "unavailable" });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("refuses a day after today, before it was booked, or a second payment", async () => {
    await expect(service.markPaid(manager, INV, 3, "2026-11-18")).rejects.toMatchObject({ message: expect.stringMatching(/after today/) });
    await expect(service.markPaid(manager, INV, 3, "2026-11-02")).rejects.toMatchObject({ message: expect.stringMatching(/before it was booked \(03\.11\.2026\)/) });
    repo.byId.mockResolvedValue(header({ status: "approved", paidOn: "2026-11-10" }));
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ message: expect.stringMatching(/marked paid already/) });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("answers aborted when another manager decided first", async () => {
    await expect(service.markPaid(manager, INV, 4, "2026-11-15")).rejects.toMatchObject({ code: "aborted" });
    repo.decide.mockResolvedValueOnce(null);
    await expect(service.markPaid(manager, INV, 3, "2026-11-15")).rejects.toMatchObject({ code: "aborted" });
  });
});

describe("taking an approval or a payment back", () => {
  it("sends an approved, unpaid invoice back to wait for approval, with a reason", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved", decidedByUserId: "u-other", decidedBy: "u-other@test.cz", selfDecision: true }));
    await service.takeBackApproval(manager, INV, 3, "Approved by mistake");
    expect(lastDecision().values).toEqual({ status: "booked", decidedByUserId: null, decidedBy: "", decidedAt: null, decisionReason: "", selfDecision: false });
    expect(lastDecision().event).toMatchObject({ action: "approval_taken_back", fromStatus: "approved", toStatus: "booked", reason: "Approved by mistake" });
  });

  it("takes back only an approval that is there and not paid, with a reason, by a manager", async () => {
    await expect(service.takeBackApproval(clerk, INV, 3, "Mistake")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(service.takeBackApproval(manager, INV, 3, "")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.takeBackApproval(manager, INV, 3, "Mistake")).rejects.toMatchObject({ code: "failed_precondition", message: "This invoice is not approved" });
    repo.byId.mockResolvedValue(header({ status: "approved", paidOn: "2026-11-10" }));
    await expect(service.takeBackApproval(manager, INV, 3, "Mistake")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/take the payment back first/) });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("takes a payment back with a reason: the lines are unpaid again, the old day kept in the history", async () => {
    const paidAt = new Date("2026-11-10T08:00:00Z");
    repo.byId.mockResolvedValue(header({ status: "approved", decidedByUserId: "u-other", paidOn: "2026-11-10", paidAt, paidByUserId: "u-other", paidBy: "u-other@test.cz" }));
    await service.takeBackPayment(manager, INV, 3, "Noted on the wrong invoice");
    expect(lastDecision().values).toEqual({ paidOn: null, paidAt: null, paidByUserId: null, paidBy: "" });
    expect(lastDecision().event).toMatchObject({ action: "payment_taken_back", fromStatus: "approved", toStatus: "approved", reason: "Noted on the wrong invoice", payload: { paidOn: "2026-11-10" } });
    // The lines that payment stamped, not those paid before Accounts Payable existed.
    expect(repo.setLinesPaid).toHaveBeenCalledWith(TX, COMPANY, INV, { takeBack: { paidOn: "2026-11-10", paidAt, fromLines: false } });
  });

  it("takes back a payment taken from its lines (paid before Accounts Payable existed) off all of them", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved", paidOn: "2026-10-01", paidAt: null, paidByUserId: null, paidBy: "" }));
    await service.takeBackPayment(manager, INV, 3, "It was never paid");
    expect(repo.setLinesPaid).toHaveBeenCalledWith(TX, COMPANY, INV, { takeBack: { paidOn: "2026-10-01", paidAt: null, fromLines: true } });
    // No manager approved it: it waits for approval, not for payment (fault 151).
    expect(lastDecision()).toMatchObject({ values: { status: "booked", paidOn: null }, event: { fromStatus: "approved", toStatus: "booked" } });
  });

  it("takes back only a payment that is there, with a reason, by a manager", async () => {
    await expect(service.takeBackPayment(clerk, INV, 3, "Mistake")).rejects.toMatchObject({ code: "permission_denied" });
    await expect(service.takeBackPayment(manager, INV, 3, "x".repeat(1001))).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.takeBackPayment(manager, INV, 3, "x")).rejects.toMatchObject({ code: "invalid_argument" });
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    await expect(service.takeBackPayment(manager, INV, 3, "Mistake")).rejects.toMatchObject({ code: "failed_precondition", message: "This invoice is not marked paid" });
    expect(repo.setLinesPaid).not.toHaveBeenCalled();
  });
});

describe("linkSupplier", () => {
  const assertSupplier = vi.fn(async () => undefined);
  beforeEach(() => {
    repo.byId.mockResolvedValue(header({ supplierCustomerId: null, supplierKey: "n:msc" }));
    repo.linkSupplier.mockImplementation(async (_c: string, current: Header) => ({ ...current, supplierCustomerId: SUPPLIER, version: current.version + 1 }));
  });

  it("links a booked invoice to a supplier of the Customer Database, named as it is there (D13)", async () => {
    await service.linkSupplier(manager, INV, 3, SUPPLIER, assertSupplier);
    expect(assertSupplier).toHaveBeenCalledWith(SUPPLIER);
    expect(repo.linkSupplier).toHaveBeenCalledWith(
      COMPANY,
      expect.objectContaining({ id: INV, version: 3 }),
      { id: SUPPLIER, name: "MSC Czech s.r.o." },
      expect.objectContaining({ action: "details_changed", byUserId: "u-boss", payload: { supplierCustomerId: SUPPLIER, from: "MSC" } }),
    );
  });

  it("links no supplier a manager has not approved yet, or declined (fault 140)", async () => {
    for (const approvalStatus of ["pending", "declined"]) {
      clients.supplierFacts.mockResolvedValue({ suppliers: [supplierFacts({ approvalStatus })] });
      await expect(service.linkSupplier(manager, INV, 3, SUPPLIER, assertSupplier)).rejects.toMatchObject({ code: "failed_precondition" });
    }
    expect(repo.linkSupplier).not.toHaveBeenCalled();
  });

  it("answers the invoice the lines are on when they joined the supplier's invoice of that number", async () => {
    repo.linkSupplier.mockResolvedValue(header({ id: OTHER_INV, version: 8 }));
    repo.byId.mockResolvedValueOnce(header({ supplierCustomerId: null, supplierKey: "n:msc" })).mockResolvedValue(header({ id: OTHER_INV, version: 8 }));
    const answer = await service.linkSupplier(manager, INV, 3, SUPPLIER, assertSupplier);
    expect(repo.byId).toHaveBeenLastCalledWith(COMPANY, OTHER_INV);
    expect(answer.invoice.id).toBe(OTHER_INV);
  });

  // The merge itself sends an approved invoice back to booked, in the repository's transaction; a paid one takes no
  // lines (the repository answers "paid", writing nothing).
  it("refuses to merge the lines into the supplier's invoice that is paid already", async () => {
    repo.linkSupplier.mockResolvedValue("paid");
    repo.byId.mockResolvedValue(header({ supplierCustomerId: null, supplierKey: "n:msc" }));
    await expect(service.linkSupplier(manager, INV, 3, SUPPLIER, assertSupplier)).rejects.toMatchObject({ code: "failed_precondition" });
  });

  it("is for a manager, a supplier id, an invoice waiting for approval, and a supplier the user may pick", async () => {
    await expect(service.linkSupplier(clerk, INV, 3, SUPPLIER, assertSupplier)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(service.linkSupplier(manager, INV, 3, "MSC", assertSupplier)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.linkSupplier(manager, INV, 2, SUPPLIER, assertSupplier)).rejects.toMatchObject({ code: "aborted" });
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    await expect(service.linkSupplier(manager, INV, 3, SUPPLIER, assertSupplier)).rejects.toMatchObject({ code: "failed_precondition" });
    repo.byId.mockResolvedValue(header({ supplierCustomerId: null }));
    const refused = Object.assign(new Error("not a supplier"), { code: "failed_precondition" });
    await expect(service.linkSupplier(manager, INV, 3, SUPPLIER, vi.fn(async () => Promise.reject(refused)))).rejects.toBe(refused);
    expect(repo.linkSupplier).not.toHaveBeenCalled();
  });

  it("answers aborted when the invoice changed meanwhile", async () => {
    repo.linkSupplier.mockResolvedValue(null);
    await expect(service.linkSupplier(manager, INV, 3, SUPPLIER, assertSupplier)).rejects.toMatchObject({ code: "aborted" });
  });
});

describe("setDetails", () => {
  it("lets anyone change the details of an invoice waiting for approval, as on the document", async () => {
    await service.setDetails(clerk, INV, 3, { issueDate: "2026-11-01", dueDate: " ", totalNet: "1000.50", currency: " eur ", kind: "credit_note" });
    const { values, event } = lastDecision();
    expect(values).toEqual({ issueDate: "2026-11-01", dueDate: null, totalNet: "1000.50", currency: "EUR", kind: "credit_note", numberKey: "FV-1 CREDIT" });
    expect(event).toMatchObject({
      action: "details_changed",
      fromStatus: "booked",
      byUserId: "u-clerk",
      payload: { issueDate: { from: null, to: "2026-11-01" }, dueDate: { from: null, to: null }, totalNet: { from: null, to: "1000.50" }, currency: { from: "EUR", to: "EUR" }, kind: { from: "invoice", to: "credit_note" } },
    });
  });

  it("keeps a credit note turned back into an invoice under the invoice's number, unless there is one already", async () => {
    repo.byId.mockResolvedValue(header({ kind: "credit_note", numberKey: "FV-1 CREDIT" }));
    await service.setDetails(clerk, INV, 3, { kind: "invoice" });
    expect(lastDecision().values).toEqual({ kind: "invoice", numberKey: "FV-1" });
    repo.decide.mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { code: "23505" }));
    await expect(service.setDetails(clerk, INV, 3, { kind: "invoice" })).rejects.toMatchObject({ code: "failed_precondition", message: "This supplier has an invoice with the number FV-1 already" });
  });

  it("lets only a manager change an approved invoice; nobody a paid or refused one", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    await expect(service.setDetails(clerk, INV, 3, { dueDate: "2026-12-01" })).rejects.toMatchObject({ code: "permission_denied" });
    await service.setDetails(manager, INV, 3, { dueDate: "2026-12-01" });
    expect(lastDecision().values).toEqual({ dueDate: "2026-12-01" });
    repo.byId.mockResolvedValue(header({ status: "approved", paidOn: "2026-11-10" }));
    await expect(service.setDetails(manager, INV, 3, { dueDate: "2026-12-01" })).rejects.toMatchObject({ code: "failed_precondition" });
    repo.byId.mockResolvedValue(header({ status: "refused" }));
    await expect(service.setDetails(manager, INV, 3, { dueDate: "2026-12-01" })).rejects.toMatchObject({ code: "failed_precondition" });
    expect(repo.decide).toHaveBeenCalledTimes(1);
  });

  it("sends an approved invoice back to be approved when what is owed changes, not for a date or the same figures", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved", totalNet: "1000.00", vatAmount: "210.00", totalGross: "1210.00", currency: "EUR" }));
    await service.setDetails(manager, INV, 3, { totalGross: "12100" });
    expect(lastDecision()).toMatchObject({ values: { totalGross: "12100", status: "booked", decidedByUserId: null, decidedBy: "", decidedAt: null }, event: { action: "details_changed", fromStatus: "approved", toStatus: "booked" } });
    await service.setDetails(manager, INV, 3, { kind: "credit_note" });
    expect(lastDecision().values).toMatchObject({ kind: "credit_note", status: "booked" });
    await service.setDetails(manager, INV, 3, { totalNet: "1000", totalGross: "1210.0", currency: "eur", dueDate: "2026-12-01" });
    expect(lastDecision().values).not.toHaveProperty("status");
    expect(lastDecision().event).toMatchObject({ toStatus: "approved" });
  });

  it("refuses a day that is no date, an amount that is no number, and a currency that is not 3 letters", async () => {
    await expect(service.setDetails(clerk, INV, 3, { dueDate: "1.12.2026" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.setDetails(clerk, INV, 3, { totalGross: "12,50" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.setDetails(clerk, INV, 3, { currency: "EURO" })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("writes nothing when nothing is given, and nothing over a newer version", async () => {
    await service.setDetails(clerk, INV, 3, {});
    expect(repo.decide).not.toHaveBeenCalled();
    await expect(service.setDetails(clerk, INV, 2, { dueDate: "2026-12-01" })).rejects.toMatchObject({ code: "aborted" });
    repo.decide.mockResolvedValueOnce(null);
    await expect(service.setDetails(clerk, INV, 3, { dueDate: "2026-12-01" })).rejects.toMatchObject({ code: "aborted" });
  });

  // decide writes only while the invoice has the status and the version the check read (an approval moves both): a
  // clerk's change read while it waited is not written onto one approved meanwhile.
  it("writes a clerk's change only onto the invoice as the check read it", async () => {
    repo.decide.mockResolvedValueOnce(null);
    await expect(service.setDetails(clerk, INV, 3, { dueDate: "2026-12-01" })).rejects.toMatchObject({ code: "aborted", message: expect.stringMatching(/changed meanwhile/) });
    expect(lastDecision().current).toMatchObject({ status: "booked", version: 3 });
  });
});

describe("forMe (the bell, D10)", () => {
  const booked = (id: string, over: Record<string, unknown> = {}) => header({ id, createdAt: new Date("2026-11-16T08:00:00Z"), ...over });
  const ids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003", "00000000-0000-4000-8000-000000000004", "00000000-0000-4000-8000-000000000005", "00000000-0000-4000-8000-000000000006"];

  beforeEach(() => {
    repo.bookedSince.mockResolvedValue([
      booked(ids[0]!), // on my job, by the clerk: told
      booked(ids[1]!, { source: "backfill", enteredByUserId: null }), // gathered from older lines: not news
      booked(ids[2]!, { status: "refused" }),
      booked(ids[3]!, { enteredByUserId: "u-boss" }), // my own
      booked(ids[4]!), // seen already
      booked(ids[5]!), // not on my job
    ]);
    repo.seenIds.mockResolvedValue(new Set([ids[4]]));
    repo.costLinesOf.mockImplementation(async (_c: string, invoiceIds: string[]) =>
      invoiceIds.map((id) => costLine({ id: `line-${id}`, supplierInvoiceId: id, shipmentId: id === ids[5] ? SHIP_B : SHIP_A, realAmount: "1200.00" })),
    );
  });

  it("tells a manager how many wait, and of an invoice booked on their job by someone else, until seen", async () => {
    repo.countByStatus.mockResolvedValue(4);
    const answer = await service.forMe(manager);
    expect(repo.countByStatus).toHaveBeenCalledWith(COMPANY, "booked");
    expect(repo.bookedSince).toHaveBeenCalledWith(COMPANY, new Date("2026-11-10T10:00:00Z"));
    expect(repo.seenIds).toHaveBeenCalledWith(COMPANY, "u-boss", [ids[0], ids[4], ids[5]]);
    expect(answer.toApprove).toBe(4);
    expect(answer.booked).toEqual([
      {
        invoiceId: ids[0],
        supplier: "MSC Czech s.r.o.",
        invoiceNumber: "FV-1",
        jobs: ["CZFCL00000023"],
        amounts: [{ currency: "EUR", amount: 1200, withVat: false }],
        aboveEstimate: true,
        jobBilled: false,
        bookedAt: "2026-11-16T08:00:00.000Z",
      },
    ]);
  });

  it("tells a user who is no manager nothing of approvals", async () => {
    const answer = await service.forMe({ ...clerk, userID: "u-boss" });
    expect(repo.countByStatus).not.toHaveBeenCalled();
    expect(answer.toApprove).toBe(0);
    expect(answer.booked).toHaveLength(1);
  });

  it("tells a holiday cover too", async () => {
    clients.shipmentBasics.mockResolvedValue({ shipments: [{ ...JOBS[SHIP_A], personInCharge: "x@test.cz", holidayCover: "U-BOSS@test.cz " }] });
    expect((await service.forMe(manager)).booked.map((b) => b.invoiceId)).toEqual([ids[0]]);
  });

  it("answers the count alone when who the user is can't be read", async () => {
    repo.countByStatus.mockResolvedValue(2);
    users.userEmailOf.mockRejectedValue(new Error("auth down"));
    expect(await service.forMe(manager)).toEqual({ toApprove: 2, booked: [] });
    expect(repo.bookedSince).not.toHaveBeenCalled();
  });

  it("marks seen only ids", async () => {
    await service.seen(manager, [ids[0]!, "nope", ids[0]!]);
    expect(repo.markSeen).toHaveBeenCalledWith(COMPANY, "u-boss", [ids[0]]);
  });
});

describe("beforeLineChange", () => {
  const actor = { userID: "u-clerk", companyID: COMPANY, email: "u-clerk@test.cz" };
  const line = (over: Record<string, unknown> = {}) => costLine(over) as unknown as Parameters<typeof service.beforeLineChange>[1];

  it("does nothing for a line on no supplier invoice", async () => {
    await service.beforeLineChange(actor, line({ supplierInvoiceId: null }), { realAmount: "5.00" });
    await service.beforeLineChange(actor, line({ supplierInvoiceId: null }), "delete");
    expect(repo.byId).not.toHaveBeenCalled();
  });

  // Faults 100, 151: the invoice made for such a line later was approved and paid by no manager.
  it("refuses a Paid day on a line with no invoice too, but not a payment taken back or a deleted line brought back", async () => {
    const free = (over: Record<string, unknown> = {}) => line({ supplierInvoiceId: null, invoiceNumber: "", ...over });
    await expect(service.beforeLineChange(actor, free(), { paidOn: "2026-11-10" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/Accounts Payable/) });
    await service.beforeLineChange(actor, free({ paidOn: "2026-11-10" }), { paidOn: null });
    await service.beforeLineChange(actor, free(), { ...free({ paidOn: "2026-11-10", deletedAt: new Date() }) });
  });

  it("refuses to delete or renumber the only cost line of an approved invoice (owner's decision), not one of several", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    repo.otherLines.mockResolvedValue(false);
    for (const change of ["delete", { invoiceNumber: "FV-2" }, { invoiceNumber: "" }] as const) {
      await expect(service.beforeLineChange(actor, line(), change, { checkOnly: true })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/only cost line of supplier invoice FV-1/) });
    }
    expect(repo.otherLines).toHaveBeenCalledWith(COMPANY, INV, LINE, undefined);
    // The same number written another way stays on it; its amount may still change, for a new approval.
    await service.beforeLineChange(actor, line(), { invoiceNumber: "fv-1" }, { checkOnly: true });
    await service.beforeLineChange(actor, line(), { realAmount: "900.00" });
    expect(repo.decide).toHaveBeenCalledTimes(1);
    repo.otherLines.mockResolvedValue(true);
    await service.beforeLineChange(actor, line(), "delete");
    expect(repo.decide).toHaveBeenCalledTimes(2);
  });

  it("refuses the same once a line change undid the approval, until a manager has decided again (owner's decision)", async () => {
    repo.otherLines.mockResolvedValue(false);
    repo.approvalUndone.mockResolvedValue(true);
    for (const change of ["delete", { invoiceNumber: "FV-2" }, { invoiceNumber: "" }] as const) {
      for (const checkOnly of [true, false]) {
        await expect(service.beforeLineChange(actor, line(), change, { checkOnly })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/only cost line of supplier invoice FV-1.*refuses the invoice/) });
      }
    }
    expect(repo.touchBooked).not.toHaveBeenCalled();
    // Its amount may change again, and one of several lines may go.
    await service.beforeLineChange(actor, line(), { realAmount: "900.00" });
    repo.otherLines.mockResolvedValue(true);
    await service.beforeLineChange(actor, line(), "delete");
    // Never approved, or the approval taken back by a manager: the last line goes.
    repo.otherLines.mockResolvedValue(false);
    repo.approvalUndone.mockResolvedValue(false);
    await service.beforeLineChange(actor, line(), "delete");
    expect(repo.touchBooked).toHaveBeenCalledTimes(3);
  });

  it("refuses another supplier on the last line only when it would join that supplier's invoice of the number", async () => {
    repo.otherLines.mockResolvedValue(false);
    repo.approvalUndone.mockResolvedValue(true);
    const cost = line({ shipmentId: SHIP_A });
    await service.beforeLineChange(actor, cost, { vendor: "Someone else", supplierCustomerId: null });
    repo.idOf.mockResolvedValue(OTHER_INV as never);
    await expect(service.beforeLineChange(actor, cost, { vendor: "Someone else", supplierCustomerId: null })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/only cost line/) });
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    await expect(service.beforeLineChange(actor, cost, { vendor: "Someone else", supplierCustomerId: null })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/only cost line/) });
    expect(repo.decide).not.toHaveBeenCalled();
    repo.idOf.mockResolvedValue(null as never);
  });

  it("raises the version of an invoice waiting for approval when what it bills changes (faults 142, 284)", async () => {
    await service.beforeLineChange(actor, line(), { description: "Sea" });
    await service.beforeLineChange(actor, line(), { realAmount: "9000.00" }, { checkOnly: true });
    expect(repo.touchBooked).not.toHaveBeenCalled();
    await service.beforeLineChange(actor, line(), { realAmount: "9000.00" });
    expect(repo.touchBooked).toHaveBeenCalledWith(COMPANY, INV, undefined);
    expect(repo.decide).not.toHaveBeenCalled();
    // Approved between the read and that: sent back as an approved one is.
    repo.touchBooked.mockResolvedValue(false);
    repo.byId.mockResolvedValueOnce(header()).mockResolvedValue(header({ status: "approved", version: 4 }));
    await service.beforeLineChange(actor, line(), { realAmount: "9000.00" });
    expect(lastDecision()).toMatchObject({ current: { version: 4 }, values: { status: "booked" } });
  });

  it("refuses a Paid day typed on a line of an invoice: it is noted for the whole invoice (D11)", async () => {
    await expect(service.beforeLineChange(actor, line(), { paidOn: "2026-11-10" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/Accounts Payable/) });
    await expect(service.beforeLineChange(actor, line({ paidOn: "2026-11-10" }), { paidOn: null })).rejects.toMatchObject({ code: "failed_precondition" });
    // The same day again is no change.
    await service.beforeLineChange(actor, line({ paidOn: "2026-11-10" }), { paidOn: "2026-11-10", sortOrder: 2 });
    expect(repo.byId).not.toHaveBeenCalled();
  });

  it("keeps a paid invoice's lines as paid: no change of what it bills, no unticking Received, no delete", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved", paidOn: "2026-11-10" }));
    await expect(service.beforeLineChange(actor, line(), { realAmount: "1100.00" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/FV-1 is marked paid \(10\.11\.2026\)/) });
    await expect(service.beforeLineChange(actor, line(), { received: false })).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.beforeLineChange(actor, line(), "delete")).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.beforeLineChange(actor, line(), { invoiceNumber: "FV-2" })).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(service.beforeLineChange(actor, line(), { supplierCustomerId: null })).rejects.toMatchObject({ code: "failed_precondition" });
    // What it does not bill stays open.
    await service.beforeLineChange(actor, line(), { description: "Ocean freight Hamburg", sortOrder: 3, estAmount: "950.00" });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("sends an approved invoice back to be approved before a change of what it bills", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved", decidedByUserId: "u-boss" }));
    await service.beforeLineChange(actor, line(), { realAmount: "1100.00", realCurrency: "EUR" });
    expect(repo.byId).toHaveBeenCalledWith(COMPANY, INV, undefined);
    expect(lastDecision().values).toEqual({ status: "booked", decidedByUserId: null, decidedBy: "", decidedAt: null, decisionReason: "", selfDecision: false });
    expect(lastDecision().event).toMatchObject({ action: "line_changed", fromStatus: "approved", toStatus: "booked", byUserId: "u-clerk", by: "u-clerk@test.cz", payload: { line: LINE, changed: ["realAmount"] } });
  });

  // System-21 mock council review: a billed job's late real cost put right while its invoice waited - approved since
  // the rule read it, the approval stands and the change is refused, never sent back to be approved by it.
  it("keeps an approved invoice approved and refuses the change when the line's late real cost is put right (keepDecided)", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved", decidedByUserId: "u-boss" }));
    await expect(service.beforeLineChange(actor, line(), { realAmount: "1100.00" }, { keepDecided: true })).rejects.toMatchObject({
      code: "failed_precondition",
      message: expect.stringMatching(/approved or paid, so the real cost stays as it is/),
    });
    expect(repo.decide).not.toHaveBeenCalled();
    // Still booked: it goes on as before.
    repo.byId.mockResolvedValue(header({ status: "booked" }));
    await service.beforeLineChange(actor, line(), { realAmount: "1100.00" }, { keepDecided: true });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  // Auth asked here would be asked while the write holds the company's supplier-invoice lock (services/lineEditor).
  it("sends it back when a line goes, noted under the name it is given: it asks auth for none", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    await service.beforeLineChange({ userID: "", companyID: COMPANY, email: "" }, line(), "delete");
    expect(lastDecision().event).toMatchObject({ byUserId: null, by: "", payload: { changed: ["deleted"] } });
    await service.beforeLineChange(actor, line(), "delete", {}, TX as unknown as Parameters<typeof service.beforeLineChange>[4]);
    expect(lastDecision().event).toMatchObject({ byUserId: "u-clerk", by: "u-clerk@test.cz" });
    expect(users.userEmailOf).not.toHaveBeenCalled();
  });

  it("leaves an approved invoice approved when only Received is unticked or nothing it bills changes", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    await service.beforeLineChange(actor, line(), { received: false });
    expect(repo.byId).toHaveBeenCalledTimes(1);
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("does nothing when the values given are the ones the line has", async () => {
    await service.beforeLineChange(actor, line(), { realAmount: "1000.00", realCurrency: "EUR", invoiceNumber: "FV-1", vendor: "MSC", supplierCustomerId: SUPPLIER, haulierId: null, received: true });
    // A supplier picked as none and one never set are the same.
    await service.beforeLineChange(actor, line({ supplierCustomerId: null }), { supplierCustomerId: "" });
    expect(repo.byId).not.toHaveBeenCalled();
  });

  it("leaves a booked or a refused invoice as it is", async () => {
    repo.byId.mockResolvedValue(header({ status: "booked" }));
    await service.beforeLineChange(actor, line(), { realAmount: "1100.00" });
    repo.byId.mockResolvedValue(header({ status: "refused" }));
    await service.beforeLineChange(actor, line(), "delete");
    repo.byId.mockResolvedValue(null);
    await service.beforeLineChange(actor, line(), "delete");
    expect(repo.decide).not.toHaveBeenCalled();
  });

  // The invoice changed meanwhile (another edit bumped its version) and is still approved: the line write waits.
  it("does not let the line change go on when the invoice could not be sent back (changed meanwhile)", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    repo.decide.mockResolvedValue(null);
    await expect(service.beforeLineChange(actor, line(), { realAmount: "1100.00" })).rejects.toMatchObject({ code: "aborted" });
  });

  // Amounts are compared as numbers: "1000" from a reading is the stored "1000.00".
  it("takes the same amount written another way as no change", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    await service.beforeLineChange(actor, line(), { realAmount: "1000" });
    expect(repo.decide).not.toHaveBeenCalled();
  });

  it("asks about the credit note of the number for a credit note's row, never the invoice beside it", async () => {
    repo.idOf.mockImplementation((async (_c: string, _k: string, _n: string, kind: string) => (kind === "invoice" ? INV : null)) as never);
    repo.byId.mockResolvedValue(header({ status: "approved", paidOn: "2026-11-10" }));
    const fresh = { supplierInvoiceId: null, shipmentId: SHIP_A } as Parameters<typeof service.beforeLineChange>[1];
    await service.beforeLineChange(actor, fresh, { invoiceNumber: "FV-1", vendor: "MSC" }, { creditNote: true });
    expect(repo.byId).not.toHaveBeenCalled();
    await expect(service.beforeLineChange(actor, fresh, { invoiceNumber: "FV-1", vendor: "MSC" })).rejects.toMatchObject({ message: expect.stringMatching(/marked paid already/) });
  });

  // The line write's transaction (repositories masterJobCost update, invoiceCost updateLineAfter): the approval is
  // taken back in it, so a write refused there keeps it.
  it("sends it back in the line write's transaction when given one, read again there when it changed meanwhile", async () => {
    const tx = TX as unknown as Parameters<typeof service.beforeLineChange>[4];
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    await service.beforeLineChange(actor, line(), { realAmount: "1100.00" }, {}, tx);
    expect(repo.decide.mock.calls.at(-1)![5]).toBe(TX);
    repo.decide.mockResolvedValueOnce(null);
    repo.byId.mockResolvedValueOnce(header({ status: "approved" })).mockResolvedValueOnce(header({ status: "approved", version: 4 }));
    await service.beforeLineChange(actor, line(), { realAmount: "1100.00" }, {}, tx);
    expect(repo.byId).toHaveBeenLastCalledWith(COMPANY, INV, TX);
    expect(repo.decide.mock.calls.at(-1)![5]).toBe(TX);
    expect(lastDecision().current).toMatchObject({ version: 4 });
    // A line joining an approved invoice: the same.
    repo.idOf.mockResolvedValue(OTHER_INV as never);
    repo.byId.mockResolvedValue(header({ id: OTHER_INV, status: "approved" }));
    await service.beforeLineChange(actor, { supplierInvoiceId: null, shipmentId: SHIP_A } as Parameters<typeof service.beforeLineChange>[1], { invoiceNumber: "FV-9", vendor: "MSC" }, {}, tx);
    expect(lastDecision().current).toMatchObject({ id: OTHER_INV });
    expect(repo.decide.mock.calls.at(-1)![5]).toBe(TX);
    repo.idOf.mockResolvedValue(null as never);
  });

  it("only checks when asked to: an approval is not taken back", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    await service.beforeLineChange(actor, line(), { realAmount: "1200" }, { checkOnly: true });
    expect(repo.decide).not.toHaveBeenCalled();
    await service.beforeLineChange(actor, line(), { realAmount: "1200" });
    expect(repo.decide).toHaveBeenCalledTimes(1);
  });

  // On a second connection each of these would wait for one while the write holds its locks (and the invoice's row).
  it("reads and writes everything in the line write's transaction when given one", async () => {
    const tx = TX as unknown as Parameters<typeof service.beforeLineChange>[4];
    // A master job's line has no shipment: it is what makes it look for its siblings' invoice first.
    const master = { id: LINE, supplierInvoiceId: INV, masterJobId: "mj1", vendor: "MSC", invoiceNumber: "FV-1", realAmount: "50.00" } as Parameters<typeof service.beforeLineChange>[1];
    repo.byId.mockResolvedValue(header({ status: "booked" }));
    repo.approvalUndone.mockResolvedValue(true);
    repo.otherLines.mockResolvedValue(true);
    await service.beforeLineChange(actor, master, { invoiceNumber: "FV-2" }, {}, tx);
    for (const read of [repo.byId, repo.approvalUndone, repo.otherLines, repo.touchBooked, repo.idOfMasterSibling, repo.idOf]) {
      expect(read).toHaveBeenCalled();
      for (const call of read.mock.calls as unknown[][]) expect(call.at(-1)).toBe(TX);
    }
  });

  // A master job's line names its supplier by text: once its invoice is linked, a new line of it joins it there.
  describe("a new line of a master job whose invoice is linked to a supplier", () => {
    const masterLine = { supplierInvoiceId: null, masterJobId: "mj1" } as Parameters<typeof service.beforeLineChange>[1];
    const values = { category: "thc", vendor: "MSC", invoiceNumber: "fv 1", realAmount: "50.00" };

    it("can't join it once it is paid", async () => {
      repo.idOfMasterSibling.mockResolvedValue(INV);
      repo.byId.mockResolvedValue(header({ status: "approved", paidOn: "2026-11-10" }));
      await expect(service.beforeLineChange(actor, masterLine, values)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/marked paid already/) });
      expect(repo.idOfMasterSibling).toHaveBeenCalledWith(COMPANY, "mj1", "MSC", "FV1", "invoice", undefined);
      expect(repo.idOf).not.toHaveBeenCalled();
    });

    it("sends it back to be approved when approved, as any line joining it does", async () => {
      repo.idOfMasterSibling.mockResolvedValue(INV);
      repo.byId.mockResolvedValue(header({ status: "approved" }));
      await service.beforeLineChange(actor, masterLine, values);
      expect(lastDecision().event).toMatchObject({ action: "line_changed", payload: { changed: ["line added"] } });
    });

    it("can't be moved by a corrected supplier onto a paid invoice of that supplier (MJ30-1626)", async () => {
      const typo = { ...masterLine, id: "m1", supplierInvoiceId: OTHER_INV, vendor: "TEST Redeerei", invoiceNumber: "FV-1", realAmount: "50.00" } as typeof masterLine;
      const byName = header({ id: OTHER_INV, supplierKey: "n:test redeerei" });
      const paid = header({ status: "approved", paidOn: "2026-11-10" });
      repo.byId.mockImplementation(async (_company: string, id: string) => (id === OTHER_INV ? byName : paid));
      repo.idOf.mockResolvedValue(INV as never);
      await expect(service.beforeLineChange(actor, typo, { vendor: "TEST Reederei" })).rejects.toMatchObject({ message: expect.stringMatching(/marked paid already \(10\.11\.2026\)/) });
      // On an invoice linked to its supplier the line stays whatever its text says: nothing joins anything.
      const linked = header({ id: OTHER_INV, supplierKey: "c:cust-1" });
      repo.byId.mockImplementation(async (_company: string, id: string) => (id === OTHER_INV ? linked : paid));
      await service.beforeLineChange(actor, typo, { vendor: "TEST Reederei" });
    });

    it("goes by its supplier text when no sibling's invoice is linked", async () => {
      await service.beforeLineChange(actor, masterLine, values);
      expect(repo.idOf).toHaveBeenCalledWith(COMPANY, expect.objectContaining({ vendor: "MSC", supplierCustomerId: null, ownerId: "mj1" }), "FV1", "invoice", undefined);
    });
  });
});

describe("afterLineWrite", () => {
  const actor = { userID: "u-clerk", companyID: COMPANY, email: "u-clerk@test.cz" };

  it("matches the lines again, as who wrote them, and answers the invoices it touched", async () => {
    repo.sync.mockResolvedValue({ touched: [INV, OTHER_INV], gained: [] });
    await expect(service.afterLineWrite(actor, { shipmentIds: [SHIP_A] }, "reading")).resolves.toEqual([INV, OTHER_INV]);
    expect(repo.sync).toHaveBeenCalledWith(COMPANY, { shipmentIds: [SHIP_A] }, { source: "reading", userId: "u-clerk", userEmail: "u-clerk@test.cz" });
  });

  it("never fails the write: an error is logged and nothing is answered", async () => {
    repo.sync.mockRejectedValue(new Error("deadlock"));
    await expect(service.afterLineWrite(actor, { masterJobIds: ["m1"] }, "master_job")).resolves.toEqual([]);
    expect(log.error).toHaveBeenCalled();
    repo.sync.mockResolvedValue({ touched: [INV], gained: [INV] });
    repo.byId.mockRejectedValue(new Error("db down"));
    await expect(service.afterLineWrite(actor, { shipmentIds: [SHIP_A] }, "typed")).resolves.toEqual([]);
  });

  it("matches still when who wrote it could not be read, and when nobody is known", async () => {
    await service.afterLineWrite({ ...actor, email: "" }, { shipmentIds: [SHIP_A] }, "typed");
    expect(repo.sync).toHaveBeenLastCalledWith(COMPANY, { shipmentIds: [SHIP_A] }, { source: "typed", userId: "u-clerk", userEmail: "" });
    await service.afterLineWrite({ userID: "", companyID: COMPANY, email: "" }, { shipmentIds: [SHIP_A] }, "typed");
    expect(users.userEmailOf).not.toHaveBeenCalled();
    expect(repo.sync).toHaveBeenLastCalledWith(COMPANY, { shipmentIds: [SHIP_A] }, { source: "typed", userId: null, userEmail: "", jobDeleted: true });
  });

  it("sends an approved, unpaid invoice that gained a line back to be approved; a booked or paid one stays", async () => {
    repo.sync.mockResolvedValue({ touched: [INV, OTHER_INV, "x"], gained: [INV, OTHER_INV, "x"] });
    repo.byId.mockImplementation(async (_c: string, id: string) =>
      id === INV ? header({ status: "approved" }) : id === OTHER_INV ? header({ id: OTHER_INV, status: "approved", paidOn: "2026-11-10" }) : header({ id, status: "booked" }),
    );
    await service.afterLineWrite(actor, { shipmentIds: [SHIP_A] }, "typed");
    expect(repo.decide).toHaveBeenCalledTimes(1);
    expect(lastDecision().current).toMatchObject({ id: INV });
    expect(lastDecision().event).toMatchObject({ action: "line_changed", payload: { changed: ["line added"] } });
  });
});

describe("payables (the page)", () => {
  const H = (n: number) => `00000000-0000-4000-8000-0000000000a${n}`;
  beforeEach(() => {
    repo.list.mockResolvedValue([
      header({ id: H(1), status: "approved", dueDate: "2026-11-10", numberKey: "A1", invoiceNumber: "A1" }), // to pay, 7 days overdue
      header({ id: H(2), status: "booked", receivedAt: new Date("2026-11-10T09:00:00Z"), numberKey: "A2", invoiceNumber: "A2" }), // due by terms 24 Nov
      header({ id: H(3), status: "refused", decisionReason: "Wrong", numberKey: "A3", refusedLines: [{ table: "invoice_cost", lineId: "l", ownerId: SHIP_A, category: "", description: "", realQty: "2", realAmount: "25.00", realCurrency: "EUR" }] }),
      header({ id: H(4), status: "approved", paidOn: "2026-11-12", dueDate: "2026-11-01", numberKey: "A4" }), // paid: not overdue
      header({ id: H(5), status: "approved", kind: "credit_note", numberKey: "A5" }), // a credit note is not paid out
      header({ id: H(6), status: "booked", supplierCustomerId: null, supplierKey: "n:other", numberKey: "A1", invoiceNumber: "A1", vendor: "Other", receivedAt: null, createdAt: new Date("2026-11-15T09:00:00Z") }),
    ]);
    repo.withNumbers.mockResolvedValue([
      { id: H(1), supplierKey: `c:${SUPPLIER}`, vendor: "MSC", numberKey: "A1" },
      { id: H(6), supplierKey: "n:other", vendor: "Other", numberKey: "A1" },
    ]);
    repo.costLinesOf.mockResolvedValue([
      costLine({ id: "l1", supplierInvoiceId: H(1), realAmount: "500.00", realQty: "2" }),
      costLine({ id: "l2", supplierInvoiceId: H(2), realAmount: "200.00", realCurrency: "USD", estAmount: null }),
      costLine({ id: "l4", supplierInvoiceId: H(4), realAmount: "80.00" }),
      costLine({ id: "l5", supplierInvoiceId: H(5), realAmount: "-30.00", estAmount: null }),
    ]);
    repo.expectedLines.mockResolvedValue([
      costLine({ id: "e1", supplierInvoiceId: null, realAmount: null, invoiceNumber: "", estAmount: "150.00", estQty: "2", estCurrency: "CZK", createdAt: new Date("2026-11-05T09:00:00Z") }),
      costLine({ id: "e2", shipmentId: SHIP_B, supplierInvoiceId: null, realAmount: null, invoiceNumber: "", estAmount: "999.00" }), // a cancelled job
    ]);
    clients.costClaims.mockImplementation(async (q: { supplierInvoiceIds?: string[] }) => ({ claims: q.supplierInvoiceIds ? [claim({ supplierInvoiceId: H(2) })] : [] }));
  });

  it("says which invoices came on or after the day their job was first invoiced to the customer", async () => {
    // The job of every line here was billed on 5 Nov: A1 was booked on 3 Nov (before), A2 on 10 Nov (after).
    vi.mocked(invoiceRepository.firstBilledOn).mockResolvedValueOnce(new Map([[SHIP_A, "2026-11-05"]]));
    const page = await service.payables(manager);
    const row = (id: string) => page.invoices.find((i) => i.id === id)!;
    expect(row(H(1)).arrivedAfterBilling).toBe(false);
    expect(row(H(2)).arrivedAfterBilling).toBe(true);
    // A refused invoice has no lines on the job any more.
    expect(row(H(3)).arrivedAfterBilling).toBe(false);
  });

  it("owes and totals the document's full amount, while the jobs keep their cost without VAT", async () => {
    repo.list.mockResolvedValue([header({ id: H(1), status: "approved", dueDate: "2026-11-10", totalNet: "1000.00", vatAmount: "210.00", totalGross: "1210.00" })]);
    const page = await service.payables(manager);
    expect(page.invoices[0]).toMatchObject({ amounts: [{ currency: "EUR", amount: 1000 }], payable: [{ currency: "EUR", amount: 1210, withVat: true }], totalNet: "1000.00", totalGross: "1210.00" });
    expect(page.totals.toPay).toEqual([{ currency: "EUR", amount: 1210 }]);
    expect(page.totals.overdue).toEqual([{ currency: "EUR", amount: 1210 }]);
  });

  it("marks what is overdue as an estimate while an invoice in two currencies has no total of its own", async () => {
    repo.list.mockResolvedValue([header({ id: H(1), status: "booked", currency: "CZK", dueDate: "2026-11-10" })]);
    repo.costLinesOf.mockResolvedValue([
      costLine({ id: "l1", supplierInvoiceId: H(1), realAmount: "15000.00", realCurrency: "CZK" }),
      costLine({ id: "l2", supplierInvoiceId: H(1), realAmount: "200.00", realCurrency: "EUR" }),
    ]);
    clients.fxRatesOn.mockResolvedValue({ rates: [{ currency: "EUR", rate: 25 }] });
    expect((await service.payables(manager)).totals.overdue).toEqual([{ currency: "CZK", amount: 20000, estimated: true }]);
  });

  it("gathers older lines first, then counts and totals per currency what is to pay, overdue and expected", async () => {
    const page = await service.payables(manager);
    expect(repo.sync).toHaveBeenCalledWith(COMPANY, { all: true }, { source: "backfill" });
    expect(page.today).toBe("2026-11-17");
    expect(page.counts).toEqual({ all: 6, toPay: 1, overdue: 1, toApprove: 2, refused: 1, claimed: 1, paid: 1, expected: 1 });
    expect(page.totals).toEqual({ toPay: [{ currency: "EUR", amount: 1000 }], overdue: [{ currency: "EUR", amount: 1000 }], expected: [{ currency: "CZK", amount: 300 }] });
    expect(page.dueThisWeek).toBe(1);
    expect(page.truncated).toBe(false);
    expect(page.canDecide).toBe(true);

    const row = (id: string) => page.invoices.find((i) => i.id === id)!;
    expect(row(H(1))).toMatchObject({ due: "2026-11-10", dueSource: "invoice", daysOverdue: 7, bookedOn: "2026-11-03", paidNotBefore: "2026-11-03", amounts: [{ currency: "EUR", amount: 1000 }], jobs: ["CZFCL00000023"], mine: true, aboveEstimate: true });
    expect(row(H(1)).lines[0]).toMatchObject({ kind: "job", jobNumber: "CZFCL00000023", estimate: 900, amount: 1000, difference: 100 });
    expect(row(H(2))).toMatchObject({ due: "2026-11-24", dueSource: "terms", daysOverdue: 0, claimed: true, amounts: [{ currency: "USD", amount: 200 }] });
    expect(row(H(2)).claims).toEqual([expect.objectContaining({ id: "claim-1", linked: true, status: "open" })]);
    // A refused invoice shows what it billed when refused; its lines are off the jobs.
    expect(row(H(3))).toMatchObject({ amounts: [{ currency: "EUR", amount: 50 }], daysOverdue: 0, jobs: ["CZFCL00000023"], mine: true, lines: [], claimJobs: [] });
    expect(row(H(1)).claimJobs).toEqual([{ shipmentId: SHIP_A, jobNumber: "CZFCL00000023" }]);
    expect(page).toMatchObject({ factsRead: true, claimsRead: true, expectedTruncated: false, dueThisWeekTrucking: 0 });
    // Every line has its amount (mock council M2: the page greys Approve / Mark paid by this); a refused one says nothing.
    expect(row(H(1)).missingAmount).toBe("");
    expect(row(H(3)).missingAmount).toBe("");
    expect(row(H(4))).toMatchObject({ paidOn: "2026-11-12", daysOverdue: 0 });
    expect(row(H(5))).toMatchObject({ due: null, dueSource: "none", amounts: [{ currency: "EUR", amount: -30 }] });
    // The same number from two suppliers among the live invoices: both marked; the unlinked one has no terms.
    expect(row(H(1)).marks).toEqual(["same_number_other_supplier"]);
    expect(row(H(6)).marks).toEqual(["not_linked", "no_terms", "same_number_other_supplier"]);
    expect(row(H(6))).toMatchObject({ supplier: "Other", bookedOn: "2026-11-15", paidNotBefore: null, lines: [] });

    expect(page.expected).toEqual([
      expect.objectContaining({ lineId: "e1", jobNumber: "CZFCL00000023", estimate: 300, currency: "CZK", createdOn: "2026-11-05", mine: true, jobStatus: "Booked" }),
    ]);
  });

  it("still answers the page when the lines could not be gathered, or the supplier facts or claims not read", async () => {
    repo.sync.mockRejectedValue(new Error("lock timeout"));
    clients.supplierFacts.mockRejectedValue(new Error("customers down"));
    clients.costClaims.mockRejectedValue(new Error("shipments down"));
    const page = await service.payables(clerk);
    expect(log.error).toHaveBeenCalled();
    expect(page.counts.all).toBe(6);
    expect(page.counts.claimed).toBe(0);
    expect(page.canDecide).toBe(false);
    // Without the facts the due day is the invoice's own or none.
    expect(page.invoices.find((i) => i.id === H(2))).toMatchObject({ supplier: "MSC", due: null, marks: [], vatStop: "", supplierGone: false });
    expect(page).toMatchObject({ factsRead: false, claimsRead: false });
  });

  it("counts and totals every expected line, though it lists only the newest (fault 102)", async () => {
    repo.expectedGroups.mockResolvedValue({
      jobs: [
        { ownerId: SHIP_A, currency: "CZK", fromTrucking: false, amount: "50000.50", lines: 1200 },
        { ownerId: SHIP_A, currency: "CZK", fromTrucking: true, amount: "9000.00", lines: 1 },
        { ownerId: SHIP_B, currency: "CZK", fromTrucking: false, amount: "7.00", lines: 1 }, // cancelled
        { ownerId: "gone", currency: "EUR", fromTrucking: false, amount: "7.00", lines: 1 },
      ],
      masters: [],
    });
    const page = await service.payables(manager);
    expect(page.counts.expected).toBe(1201);
    expect(page.totals.expected).toEqual([{ currency: "CZK", amount: 50000.5 }]);
    expect(page.expectedTruncated).toBe(true);
  });

  it("expects a master job's estimate, and a real cost with no invoice number (faults 105, 106)", async () => {
    clients.masterJobBasics.mockResolvedValue({ masterJobs: [{ id: "mj1", mczNumber: "MCZ00000001", personInCharge: "", holidayCover: "u-boss@test.cz", shipmentIds: [SHIP_A] }] });
    repo.expectedLines.mockResolvedValue([costLine({ id: "r1", supplierInvoiceId: null, invoiceNumber: "", estAmount: "900.00", realAmount: "800.00", realCurrency: "CZK" })]);
    repo.expectedMasterLines.mockResolvedValue([costLine({ id: "m1", masterJobId: "mj1", supplierInvoiceId: null, invoiceNumber: "", estAmount: "5000.00", realAmount: null, createdAt: new Date("2026-11-08T09:00:00Z") })]);
    const page = await service.payables(manager);
    expect(page.expected).toEqual([
      expect.objectContaining({ lineId: "m1", shipmentId: "", masterJobId: "mj1", jobNumber: "MCZ00000001", masterShipmentJobs: ["CZFCL00000023"], estimate: 5000, currency: "EUR", realCostIn: false, mine: true }),
      expect.objectContaining({ lineId: "r1", shipmentId: SHIP_A, masterJobId: null, estimate: 800, currency: "CZK", realCostIn: true }),
    ]);
    expect(page.totals.expected).toEqual(expect.arrayContaining([{ currency: "EUR", amount: 5000 }, { currency: "CZK", amount: 800 }]));
  });

  it("tells a job invoiced in part from one not billed yet, a master job's shipments too (faults 114, 168)", async () => {
    clients.masterJobBasics.mockResolvedValue({ masterJobs: [{ id: "mj1", mczNumber: "MCZ00000001", personInCharge: "", holidayCover: "", shipmentIds: [SHIP_B] }] });
    repo.masterLinesOf.mockResolvedValue([costLine({ id: "m6", masterJobId: "mj1", supplierInvoiceId: H(6) })]);
    vi.mocked(invoiceRepository.firstBilledOn).mockResolvedValue(new Map([[SHIP_B, "2026-11-15"]]));
    const row = (await service.payables(manager)).invoices.find((i) => i.id === H(6))!;
    expect(row).toMatchObject({ jobBilled: false, jobPartlyBilled: true, arrivedAfterBilling: true, jobs: ["MCZ00000001"], claimJobs: [{ shipmentId: SHIP_B, jobNumber: "CZFCL00000030" }] });
  });

  it("names a billed shipment that left the master job but still carries its share, with no claim to raise on it (MJ30-2093)", async () => {
    clients.masterJobBasics.mockResolvedValue({ masterJobs: [{ id: "mj1", mczNumber: "MCZ00000001", personInCharge: "", holidayCover: "", shipmentIds: [SHIP_B] }] });
    repo.masterLinesOf.mockResolvedValue([costLine({ id: "m6", masterJobId: "mj1", supplierInvoiceId: H(6) })]);
    repo.shareShipmentsOf.mockResolvedValue(new Map([["m6", [SHIP_A, SHIP_B]]]));
    const { invoices } = await service.payables(manager);
    expect(invoices.find((i) => i.id === H(6))).toMatchObject({ claimJobs: [{ shipmentId: SHIP_B, jobNumber: "CZFCL00000030" }], shareJobs: ["CZFCL00000023"], sharesSplit: true, jobs: ["MCZ00000001"] });
    expect(invoices.find((i) => i.id === H(3))!.shareJobs).toEqual([]);
  });

  it("says a master job's invoice has no share on any shipment while the split was never processed (fault 53)", async () => {
    clients.masterJobBasics.mockResolvedValue({ masterJobs: [{ id: "mj1", mczNumber: "MCZ00000001", personInCharge: "", holidayCover: "", shipmentIds: [SHIP_B] }] });
    repo.masterLinesOf.mockResolvedValue([costLine({ id: "m6", masterJobId: "mj1", supplierInvoiceId: H(6) })]);
    expect((await service.payables(manager)).invoices.find((i) => i.id === H(6))).toMatchObject({ jobs: ["MCZ00000001"], sharesSplit: false });
  });

  it("counts neither a refused nor a paid invoice's open claim as one that holds a payment (faults 113, 135)", async () => {
    clients.costClaims.mockResolvedValue({ claims: [claim({ id: "c3", supplierInvoiceId: H(3) }), claim({ id: "c4", supplierInvoiceId: H(4) })] });
    const page = await service.payables(manager);
    expect(page.counts.claimed).toBe(0);
    expect(page.invoices.find((i) => i.id === H(3))!.claims).toHaveLength(1);
  });

  it("says when there are more invoices than the list holds", async () => {
    repo.list.mockResolvedValue(Array.from({ length: 2001 }, (_, i) => header({ id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, numberKey: `N${i}` })));
    repo.costLinesOf.mockResolvedValue([]);
    const page = await service.payables(manager);
    expect(repo.list).toHaveBeenCalledWith(COMPANY, 2001);
    expect(page.truncated).toBe(true);
    expect(page.invoices).toHaveLength(2000);
  });

  it("expects Trucking's haulier rows not invoiced yet, marked, (Owl Council 3, F1 · M6)", async () => {
    repo.expectedLines.mockResolvedValue([
      costLine({ id: "e1", supplierInvoiceId: null, realAmount: null, invoiceNumber: "", estAmount: "150.00", estQty: "2", estCurrency: "CZK", createdAt: new Date("2026-11-05T09:00:00Z") }),
      costLine({ id: "t1", supplierInvoiceId: null, realAmount: null, invoiceNumber: "", estAmount: "9000.00", estQty: "1", estCurrency: "CZK", sourceTruckingRef: "trucking:trip:x", vendor: "Bravo" }),
    ]);
    const root = await service.payables(superadmin);
    expect(root.expected.map((e) => [e.lineId, e.fromTrucking])).toEqual([
      ["e1", false],
      ["t1", true],
    ]);
    // Changed for Test Council S11-03 (it pinned 9,300: Trucking's 9,000 counted here and in Trucking's month-end): the
    // haulier row is listed and marked, but accrued in Trucking → Month-end, so it is not in this total.
    expect(root.totals.expected).toEqual([{ currency: "CZK", amount: 300 }]);
    expect(root.counts.expected).toBe(2);
    expect((await service.payables(manager)).expected.map((e) => e.lineId)).toEqual(["e1", "t1"]);
  });

  it("lists the Trucking Expected rows for a company never switched on", async () => {
    repo.expectedLines.mockResolvedValue([
      costLine({ id: "e1", supplierInvoiceId: null, realAmount: null, invoiceNumber: "", estAmount: "150.00", estQty: "2", estCurrency: "CZK" }),
      costLine({ id: "t1", supplierInvoiceId: null, realAmount: null, invoiceNumber: "", estAmount: "9000.00", estQty: "1", estCurrency: "CZK", sourceTruckingRef: "trucking:trip:x", vendor: "Bravo" }),
    ]);
    for (const actor of [manager, clerk, superadmin]) {
      expect((await service.payables(actor)).expected.map((e) => [e.lineId, e.fromTrucking])).toEqual([
        ["e1", false],
        ["t1", true],
      ]);
    }
  });

  it("lists Trucking's haulier invoices for everyone who sees Accounts Payable (D17)", async () => {
    clients.haulierInvoices.mockResolvedValue({
      truncated: false,
      invoices: [
        {
          id: "h1", haulierCustomerId: "hc", haulierName: "Haulier XY", invoiceNumber: "2611004", issueDate: "2026-11-05", dueDate: "2026-11-12", currency: "CZK", net: 100, vat: 21, gross: 121,
          status: "APPROVED", paidOn: null, paymentTracked: true, daysOverdue: 5, claimed: 0, refs: ["TCZ1"], payReasons: ["The VAT register was last checked on 01.11.2026, more than 7 days before the payment: check it again"],
        },
        { id: "h2", haulierCustomerId: "hc", haulierName: "Haulier XY", invoiceNumber: "2611005", issueDate: null, dueDate: "2026-11-01", currency: "CZK", net: 1, vat: 0, gross: 1, status: "REJECTED", paidOn: null, paymentTracked: true, daysOverdue: 0, claimed: 0, refs: [] },
        // Waiting for approval and past its due date: Trucking does not call it overdue, so neither does Accounts Payable (Council Outlay 16, F7).
        { id: "h3", haulierCustomerId: "hc", haulierName: "Haulier XY", invoiceNumber: "2611006", issueDate: null, dueDate: "2026-11-01", currency: "CZK", net: 1, vat: 0, gross: 1, status: "NEEDS_APPROVAL", paidOn: null, paymentTracked: true, daysOverdue: 0, claimed: 0, refs: [] },
      ],
    });
    expect((await service.payables(manager)).haulier.status).toBe("included");
    expect((await service.payables(clerk)).haulier.status).toBe("included");
    // The one approved is due on 12 Nov: past, so not in the next seven days (fault 118); seen from the 10th, it is.
    expect((await service.payables(clerk)).dueThisWeekTrucking).toBe(0);
    vi.setSystemTime(new Date("2026-11-10T10:00:00Z"));
    expect((await service.payables(clerk)).dueThisWeekTrucking).toBe(1);
    vi.setSystemTime(new Date("2026-11-17T10:00:00Z"));

    const asRoot = await service.payables(superadmin);
    expect(asRoot.haulier.status).toBe("included");
    expect(asRoot.haulier.invoices.map((i) => [i.id, i.daysOverdue])).toEqual([
      ["h1", 5],
      ["h2", 0],
      ["h3", 0],
    ]);
    // Why Trucking says an approved one may not be paid today goes with it (Owl Council 3, H1); none from an older Trucking.
    expect(asRoot.haulier.invoices.map((i) => i.payReasons)).toEqual([["The VAT register was last checked on 01.11.2026, more than 7 days before the payment: check it again"], [], []]);
    // An invoice from a Trucking that does not say its kind is an invoice.
    expect(asRoot.haulier.invoices.map((i) => [i.kind, i.creditsInvoiceNumber])).toEqual([["INVOICE", ""], ["INVOICE", ""], ["INVOICE", ""]]);
    // Never added to the totals: they are with VAT, the lines without.
    expect(asRoot.totals.toPay).toEqual([{ currency: "EUR", amount: 1000 }]);

    clients.haulierInvoices.mockRejectedValue(new Error("trucking down"));
    expect((await service.payables(superadmin)).haulier).toEqual({ status: "unavailable", invoices: [], truncated: false });
  });
});

describe("detail", () => {
  it("shows that its number is used twice, as the list does (faults 107, 131)", async () => {
    repo.withNumbers.mockResolvedValue([{ id: INV, supplierKey: `c:${SUPPLIER}`, vendor: "MSC", numberKey: "FV-1" }, { id: OTHER_INV, supplierKey: "n:druhy", vendor: "Druhy", numberKey: "FV-1" }]);
    expect((await service.detail(manager, INV)).invoice.marks).toEqual(["same_number_other_supplier"]);
    expect(repo.withNumbers).toHaveBeenCalledWith(COMPANY, ["FV-1"]);
  });

  it("says so when the supplier's facts or the claims could not be read, and when the supplier is gone (faults 136, 141, 152)", async () => {
    clients.supplierFacts.mockRejectedValueOnce(new Error("customers down"));
    clients.costClaims.mockRejectedValue(new Error("shipments down"));
    expect(await service.detail(manager, INV)).toMatchObject({ factsRead: false, claimsRead: false, invoice: { supplierGone: false } });
    clients.supplierFacts.mockResolvedValue({ suppliers: [] });
    expect((await service.detail(manager, INV)).invoice.supplierGone).toBe(true);
  });

  it("answers the invoice with its history, newest first as kept, and a refused invoice's lines as they were", async () => {
    repo.byId.mockResolvedValue(
      header({
        status: "refused",
        decisionReason: "Wrong rate",
        refusedLines: [
          { table: "invoice_cost", lineId: "l1", ownerId: SHIP_A, category: "ocean_freight", description: "Sea", realQty: "2", realAmount: "100.00", realCurrency: "EUR" },
          { table: "master_job_cost", lineId: "m1", ownerId: "mj1", category: "thc", description: "", realQty: null, realAmount: null, realCurrency: "EUR" },
        ],
      }),
    );
    repo.costLinesOf.mockResolvedValue([]);
    repo.events.mockResolvedValue([{ id: "e1", action: "refused", fromStatus: "booked", toStatus: "refused", by: "u-boss@test.cz", reason: "Wrong rate", payload: {}, createdAt: new Date("2026-11-16T10:00:00Z") }]);
    const answer = await service.detail(clerk, INV);
    expect(answer.events).toEqual([{ id: "e1", action: "refused", fromStatus: "booked", toStatus: "refused", by: "u-boss@test.cz", reason: "Wrong rate", payload: {}, at: "2026-11-16T10:00:00.000Z" }]);
    expect(answer.refusedLines).toEqual([
      { kind: "job", ownerId: SHIP_A, category: "ocean_freight", description: "Sea", amount: 200, currency: "EUR" },
      { kind: "master_job", ownerId: "mj1", category: "thc", description: "", amount: null, currency: "EUR" },
    ]);
    expect(answer.invoice.amounts).toEqual([{ currency: "EUR", amount: 200 }]);
    expect(answer.canDecide).toBe(false);
    // No document read for it: nothing is looked up.
    expect(answer).toMatchObject({ documentFile: null, documentGone: false });
    expect(clients.attachmentLink).not.toHaveBeenCalled();
  });

  describe("the read document", () => {
    const withDocument = () => repo.byId.mockResolvedValue(header({ documentShipmentId: SHIP_A, documentAttachmentId: "att-1", documentName: "msc.pdf" }));
    const file = { fileName: "msc.pdf", fileType: "application/pdf", contentUrl: "/shipments/a/attachments/att-1/content?t=x" };

    it("carries the file's link from the shipment that keeps it, so the drawer asks for nothing more", async () => {
      withDocument();
      clients.attachmentLink.mockResolvedValue({ file });
      const answer = await service.detail(clerk, INV);
      expect(clients.attachmentLink).toHaveBeenCalledWith({ shipmentId: SHIP_A, attachmentId: "att-1" });
      expect(answer).toMatchObject({ documentFile: file, documentGone: false });
    });

    it("says the document is gone when the shipment no longer has it", async () => {
      withDocument();
      clients.attachmentLink.mockResolvedValue({ file: null });
      expect(await service.detail(clerk, INV)).toMatchObject({ documentFile: null, documentGone: true });
    });

    it("still opens the invoice when the shipments service can't be reached, without calling the file gone", async () => {
      withDocument();
      clients.attachmentLink.mockRejectedValue(new Error("down"));
      expect(await service.detail(clerk, INV)).toMatchObject({ documentFile: null, documentGone: false });
      expect(log.warn).toHaveBeenCalled();
    });
  });
});

// system-31 fault 49: a claim tied to no invoice held a payment by its number, and only Accounts Payable said so.
describe("the claims that hold an invoice by their number", () => {
  const ON_JOB = "00000000-0000-4000-8000-0000000000d1";
  const ON_MASTER = "00000000-0000-4000-8000-0000000000d2";
  const claim = (id: string, invoiceNumber: string) => ({ id, invoiceNumber, createdAt: "2026-12-01T00:00:00.000Z" });

  it("are told with the unpaid invoice of the job, or of its Master Job, however the number is written", async () => {
    costs.listByShipmentId.mockResolvedValue([costLine({ supplierInvoiceId: ON_JOB })]);
    repo.idsOnMasterJob.mockResolvedValue([ON_MASTER]);
    const list = [header({ id: ON_JOB, invoiceNumber: "FV-TEST-002", numberKey: "FV-TEST-002" }), header({ id: ON_MASTER, invoiceNumber: "MJ-9", numberKey: "MJ-9" })];
    repo.byId.mockImplementation(async (_c: string, id: string) => list.find((h) => h.id === id) ?? null);
    const asked = [claim("a", "fv test/002"), claim("b", "MJ-9"), claim("c", "OTHER")];
    expect(await service.claimedByNumber(COMPANY, SHIP_A, ON_MASTER, asked)).toEqual([{ claimId: "a", supplierInvoiceId: ON_JOB }, { claimId: "b", supplierInvoiceId: ON_MASTER }]);
    expect(repo.idsOnMasterJob).toHaveBeenCalledWith(COMPANY, ON_MASTER);
    // Paid: there is no payment left to hold.
    list[0] = header({ id: ON_JOB, numberKey: "FV-TEST-002", status: "approved", paidOn: "2026-12-10" });
    expect(await service.claimedByNumber(COMPANY, SHIP_A, null, asked)).toEqual([]);
  });
});

describe("a deleted job (shipment-deleted)", () => {
  const H = (n: number) => `00000000-0000-4000-8000-0000000000b${n}`;
  const onJob = (...invoiceIds: (string | null)[]) => costs.listByShipmentId.mockResolvedValue(invoiceIds.map((id, i) => costLine({ id: `l${i}`, supplierInvoiceId: id })));
  const headers = (...list: Header[]) => repo.byId.mockImplementation(async (_c: string, id: string) => list.find((h) => h.id === id) ?? null);

  it("names the paid and the approved invoices that bill it, so it is not deleted", async () => {
    onJob(H(1), H(2), H(2), H(3), H(4), null);
    headers(
      header({ id: H(1), status: "approved", paidOn: "2026-11-10", invoiceNumber: "PAID-1" }),
      header({ id: H(2), status: "approved", invoiceNumber: "APPROVED-1" }),
      header({ id: H(3), status: "booked", invoiceNumber: "WAITS-1" }),
      header({ id: H(4), status: "refused", invoiceNumber: "REFUSED-1" }),
    );
    expect(await service.decidedInvoicesOfShipment(COMPANY, SHIP_A)).toEqual({ paid: ["PAID-1"], approved: ["APPROVED-1"] });
    expect(costs.listByShipmentId).toHaveBeenCalledWith(SHIP_A, COMPANY);
    expect(await service.decidedInvoicesOfShipment(COMPANY, "not-a-uuid")).toEqual({ paid: [], approved: [] });
  });

  it("sends an approved invoice it was on back to be approved, and leaves booked, refused and paid ones as they are", async () => {
    onJob(H(1), H(2), H(3), H(4));
    headers(
      header({ id: H(1), status: "approved" }),
      header({ id: H(2), status: "booked" }),
      header({ id: H(3), status: "refused" }),
      header({ id: H(4), status: "approved", paidOn: "2026-11-10" }),
    );
    await service.beforeShipmentRetired(COMPANY, SHIP_A);
    expect(repo.decide).toHaveBeenCalledTimes(1);
    expect(repo.decide.mock.calls[0]![1]).toMatchObject({ id: H(1) });
    expect(lastDecision()).toMatchObject({ values: { status: "booked" }, event: { action: "line_changed", byUserId: null, payload: { changed: ["job deleted"], shipmentId: SHIP_A } } });
    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/marked paid/), expect.objectContaining({ invoiceId: H(4) }));
  });
});

describe("attachDocument", () => {
  const doc = { shipmentId: SHIP_A, attachmentId: "5d0c7a1e-3b2f-4e6d-9a8c-1f2e3d4c5b70", name: " msc.pdf " };
  const clerk = { userID: "u-clerk", companyID: COMPANY, role: "user" } as Parameters<typeof service.attachDocument>[0];
  beforeEach(() => {
    clients.attachmentLink.mockResolvedValue({ file: { fileName: "msc.pdf", fileType: "application/pdf", contentUrl: "/x" } });
  });

  it("keeps only a file that is among the shipment's documents (faults 133, 304)", async () => {
    clients.attachmentLink.mockResolvedValue({ file: null });
    await expect(service.attachDocument(clerk, INV, doc)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(clients.attachmentLink).toHaveBeenCalledWith({ shipmentId: SHIP_A, attachmentId: doc.attachmentId });
    clients.attachmentLink.mockRejectedValue(new Error("down"));
    await expect(service.attachDocument(clerk, INV, doc)).rejects.toMatchObject({ code: "unavailable" });
    expect(repo.setDocument).not.toHaveBeenCalled();
  });

  it("tells the history when it takes another file's place", async () => {
    repo.byId.mockResolvedValue(header({ documentShipmentId: SHIP_A, documentAttachmentId: OTHER_INV, documentName: "old.pdf" }));
    repo.setDocument.mockResolvedValue(true);
    await service.attachDocument(clerk, INV, doc);
    expect(repo.setDocument).toHaveBeenCalledWith(COMPANY, INV, expect.anything(), expect.anything(), expect.objectContaining({ action: "details_changed", by: "u-clerk@test.cz", payload: { document: { from: "old.pdf", to: "msc.pdf" } } }));
  });

  it("keeps the read document with an invoice that waits or is approved", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved" }));
    repo.setDocument.mockResolvedValue(true);
    await service.attachDocument(clerk, INV, doc);
    // Written only while it is still approved and has no file, as read.
    expect(repo.setDocument).toHaveBeenCalledWith(COMPANY, INV, { documentShipmentId: SHIP_A, documentAttachmentId: doc.attachmentId, documentName: "msc.pdf" }, { status: "approved", documentAttachmentId: null }, null);
  });

  it("lets only a manager put another file in the place of an approved invoice's document", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved", documentShipmentId: SHIP_A, documentAttachmentId: OTHER_INV, documentName: "old.pdf" }));
    repo.setDocument.mockResolvedValue(true);
    await expect(service.attachDocument(clerk, INV, doc)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringMatching(/only a manager/) });
    expect(repo.setDocument).not.toHaveBeenCalled();
    await service.attachDocument(manager as typeof clerk, INV, doc);
    expect(repo.setDocument).toHaveBeenCalledWith(COMPANY, INV, expect.objectContaining({ documentAttachmentId: doc.attachmentId }), { status: "approved", documentAttachmentId: OTHER_INV }, expect.objectContaining({ action: "details_changed" }));
  });

  it("leaves a paid or a refused invoice's document as it was", async () => {
    repo.byId.mockResolvedValue(header({ status: "approved", paidOn: "2026-11-10" }));
    await expect(service.attachDocument(clerk, INV, doc)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/marked paid/) });
    repo.byId.mockResolvedValue(header({ status: "refused" }));
    await expect(service.attachDocument(clerk, INV, doc)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/refused/) });
    expect(repo.setDocument).not.toHaveBeenCalled();
  });

  it("says it was paid meanwhile when the payment came between the read and the write", async () => {
    repo.byId.mockResolvedValueOnce(header({ status: "approved" })).mockResolvedValueOnce(header({ status: "approved", paidOn: "2026-11-17" }));
    repo.setDocument.mockResolvedValue(false);
    await expect(service.attachDocument(clerk, INV, doc)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/marked paid \(17\.11\.2026\)/) });
  });

  // The write holds the status and the file the check read: a swap the check let through is not written over what came meanwhile.
  it("refuses a clerk's swap when the invoice was approved between the read and the write", async () => {
    const waiting = header({ status: "booked", documentShipmentId: SHIP_A, documentAttachmentId: OTHER_INV, documentName: "old.pdf" });
    repo.byId.mockResolvedValueOnce(waiting).mockResolvedValueOnce({ ...waiting, status: "approved", version: 4 });
    repo.setDocument.mockResolvedValue(false);
    await expect(service.attachDocument(clerk, INV, doc)).rejects.toMatchObject({ code: "permission_denied", message: expect.stringMatching(/only a manager/) });
    expect(repo.setDocument).toHaveBeenCalledWith(COMPANY, INV, expect.anything(), { status: "booked", documentAttachmentId: OTHER_INV }, expect.anything());
  });

  it("says it changed meanwhile when another file was put in its place, or it was approved for a first file", async () => {
    repo.byId.mockResolvedValueOnce(header()).mockResolvedValueOnce(header({ documentShipmentId: SHIP_A, documentAttachmentId: OTHER_INV, documentName: "theirs.pdf" }));
    repo.setDocument.mockResolvedValue(false);
    await expect(service.attachDocument(clerk, INV, doc)).rejects.toMatchObject({ code: "aborted", message: expect.stringMatching(/changed meanwhile/) });
    repo.byId.mockResolvedValueOnce(header()).mockResolvedValueOnce(header({ status: "approved", version: 4 }));
    await expect(service.attachDocument(clerk, INV, doc)).rejects.toMatchObject({ code: "aborted" });
    repo.byId.mockResolvedValueOnce(header()).mockResolvedValueOnce(null);
    await expect(service.attachDocument(clerk, INV, doc)).rejects.toMatchObject({ code: "not_found" });
  });
});

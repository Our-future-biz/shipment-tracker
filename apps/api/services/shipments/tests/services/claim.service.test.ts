import { beforeEach, describe, expect, it, vi } from "vitest";

// A shipment's claims (Council Outlay 11, D20, D21). They are changed only while the shipment is
// live, by its Handled By, Holiday Cover or a manager, and deleted by a manager; a claim on costs is
// tied to a supplier invoice, with an amount, a currency and a status Accounts Payable reads; a cargo
// claim has its own life, an owner and amounts. Creation, every change, deletion and the
// job's Claim field go into the job's history in the claim's own turn. Run against stand-ins for the
// repositories, the shipments service, the time limits and the auth service's look-ups.
const claims = vi.hoisted(() => ({
  updateClaim: vi.fn(),
  deleteClaim: vi.fn(),
  syncShipmentFlag: vi.fn(),
  insertClaim: vi.fn(),
  listByShipmentId: vi.fn(),
  findClaim: vi.fn(),
  listCostClaims: vi.fn(),
  inTransaction: vi.fn(),
  byTruckingExceptions: vi.fn(),
  byTruckingCargoException: vi.fn(),
  openCargoClaimsByShipmentIds: vi.fn(),
  openCargoClaimUnderJobLock: vi.fn(),
}));
const jobs = vi.hoisted(() => ({ getByIdForCompany: vi.fn() }));
const history = vi.hoisted(() => ({ create: vi.fn(), hasValue: vi.fn() }));
const shipments = vi.hoisted(() => ({ mayChangeDetails: vi.fn() }));
const limits = vi.hoisted(() => ({ of: vi.fn() }));
const lookup = vi.hoisted(() => ({ userEmailOf: vi.fn(), companyUsers: vi.fn() }));
const holidays = vi.hoisted(() => ({ _internalHolidaysNational: vi.fn() }));
const invoicing = vi.hoisted(() => ({ _internalLiveSupplierInvoices: vi.fn(), _internalSupplierInvoicesClaimed: vi.fn() }));
vi.mock("~encore/clients", () => ({ invoicing, holidays }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("../../repositories/shipmentClaim.repository", () => ({ shipmentClaimRepository: claims }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: jobs }));
vi.mock("../../repositories/shipmentAudit.repository", () => ({ shipmentAuditRepository: history }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: shipments }));
vi.mock("../../services/claimTimeLimits.service", () => ({ claimTimeLimitsService: limits }));
vi.mock("../../../../lib/companyUsers", () => lookup);

import { APIError } from "../../../../lib/tests/encoreApi.stub";
import { GENERAL_PRACTICE, TIME_LIMITS_OFF } from "../../lib/claimTimeLimits";
import { CLAIM_DELETE_REFUSAL, CLAIM_EDIT_REFUSAL, CARGO_ONLY_REFUSAL, CLAIM_CHANGED_MEANWHILE, COST_ONLY_REFUSAL, OWNER_NOT_A_USER, SUPPLIER_INVOICE_UNKNOWN, claimService } from "../../services/claim.service";
import { INSURER_DAY_IN_FUTURE } from "../../lib/cargoClaim";
import { TRUCKING_CLAIM_REFUSAL } from "../../lib/costClaim";

const SHIPMENT = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const CLAIM = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02";
const INVOICE = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c03";
const USER = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c04";
const JAN = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c06";
const TX = { tx: true };
const operator = { userID: USER, companyID: "c1", role: "user" };
const manager = { ...operator, role: "manager" };
const job = { id: SHIPMENT, companyId: "c1", personInCharge: "eva@firma.cz", holidayCover: "", tradeDirection: "Import", freightMode: "Sea Freight", department: "", actualDeliveryDate: "2026-11-10", actualArrival: "2026-11-08" };
const claim = {
  id: CLAIM,
  shipmentId: SHIPMENT,
  kind: "cargo",
  cargoState: "Damaged",
  note: "",
  supplier: "",
  invoiceNumber: "",
  reason: "",
  amount: "",
  noticeDate: null,
  createdAt: new Date("2026-11-06T09:00:00Z"),
  updatedAt: new Date("2026-11-06T09:00:00Z"),
  supplierInvoiceId: null,
  claimAmount: null,
  claimCurrency: "",
  status: "open",
  closedAt: null,
  closedBy: "",
  ownerUserId: USER,
  ownerName: "eva@firma.cz",
  insurerNotifiedOn: null,
  settledAmount: null,
  settledCurrency: "",
  lateNoticeConfirmedAt: null as Date | null,
  lateNoticeConfirmedBy: "",
};
const ownedByJan = { ...claim, id: "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c07", ownerUserId: JAN, ownerName: "jan@firma.cz" };
const costClaim = { ...claim, kind: "cost", cargoState: "", supplier: "Rail Cargo", invoiceNumber: "F-77", reason: "Double charge", amount: "120,50 EUR", ownerUserId: null, ownerName: "" };

const written = () => claims.updateClaim.mock.calls.at(-1)![3];
const created = () => claims.insertClaim.mock.calls.at(-1)![1];
const lines = () => history.create.mock.calls.map(([entry]) => entry);

beforeEach(() => {
  vi.clearAllMocks();
  jobs.getByIdForCompany.mockResolvedValue(job);
  history.hasValue.mockResolvedValue(false);
  holidays._internalHolidaysNational.mockResolvedValue({ dates: [] });
  invoicing._internalSupplierInvoicesClaimed.mockResolvedValue({ held: [] });
  shipments.mayChangeDetails.mockResolvedValue(true);
  limits.of.mockResolvedValue(TIME_LIMITS_OFF);
  claims.inTransaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => work(TX));
  claims.findClaim.mockResolvedValue(claim);
  // The claim as it was last read, with the change.
  claims.updateClaim.mockImplementation(async (_id: string, _s: string, _c: string, data: object) => ({ ...(await claims.findClaim.mock.results.at(-1)!.value), ...data }));
  claims.insertClaim.mockImplementation(async (_company: string, row: object) => ({ ...claim, status: "open", ...row }));
  claims.deleteClaim.mockResolvedValue(claim);
  claims.syncShipmentFlag.mockResolvedValue({ before: "Yes", after: "Yes" });
  claims.listByShipmentId.mockResolvedValue([claim, costClaim]);
  claims.listCostClaims.mockResolvedValue([]);
  claims.byTruckingExceptions.mockResolvedValue([]);
  claims.byTruckingCargoException.mockResolvedValue(null);
  claims.openCargoClaimsByShipmentIds.mockResolvedValue([]);
  lookup.userEmailOf.mockResolvedValue("eva@firma.cz");
  lookup.companyUsers.mockResolvedValue([{ id: JAN, email: "jan@firma.cz", displayName: "Jan" }]);
  // Every invoice asked about is a live one of the company, unless a test says otherwise.
  invoicing._internalLiveSupplierInvoices.mockImplementation(async ({ ids }: { ids: string[] }) => ({ ids }));
});

describe("who may", () => {
  it("add and change a claim: the job's people or a manager, as its details; nothing is written otherwise", async () => {
    shipments.mayChangeDetails.mockResolvedValue(false);
    // Somebody else's claim: its owner's door (below) is not this user's.
    claims.findClaim.mockResolvedValue(ownedByJan);
    await expect(claimService.create(operator, SHIPMENT, "cargo", { cargoState: "Damaged" })).rejects.toMatchObject({ code: "permission_denied", message: CLAIM_EDIT_REFUSAL });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { note: "Wet" })).rejects.toMatchObject({ code: "permission_denied", message: CLAIM_EDIT_REFUSAL });
    expect(shipments.mayChangeDetails).toHaveBeenCalledWith(job, USER, "user");
    expect(claims.insertClaim).not.toHaveBeenCalled();
    expect(claims.updateClaim).not.toHaveBeenCalled();
    expect(history.create).not.toHaveBeenCalled();
  });

  it("add and change a claim on costs: anyone of the company (D15, Accounts Payable's \"Raise claim\") - the stored claim's kind decides", async () => {
    shipments.mayChangeDetails.mockResolvedValue(false);
    claims.findClaim.mockResolvedValue(costClaim);
    await expect(claimService.create(operator, SHIPMENT, "cost", { supplier: "Rail Cargo", claimAmount: "80" })).resolves.toMatchObject({ kind: "cost" });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { reason: "Double charge", status: "withdrawn" })).resolves.toMatchObject({ status: "withdrawn" });
    expect(shipments.mayChangeDetails).not.toHaveBeenCalled();
    // A cargo claim on the same job stays the job's people's (and its owner's).
    claims.findClaim.mockResolvedValue(ownedByJan);
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { note: "Wet" })).rejects.toMatchObject({ code: "permission_denied", message: CLAIM_EDIT_REFUSAL });
  });

  it("change a cargo claim: also its named owner, who need not be on the job - that one claim only; adding and deleting stay closed (K23)", async () => {
    shipments.mayChangeDetails.mockResolvedValue(false);
    // The claim is the operator's own (the fixture's owner is USER).
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { note: "Wet", status: "notified", noticeDate: "2026-11-11" })).resolves.toMatchObject({ status: "notified" });
    expect(written()).toMatchObject({ note: "Wet", status: "notified" });
    // Its owner as stored decides: named in any case.
    claims.findClaim.mockResolvedValue({ ...claim, ownerUserId: USER.toUpperCase() });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { note: "Dry" })).resolves.toBeTruthy();
    // Not a new claim, and not a delete.
    await expect(claimService.create(operator, SHIPMENT, "cargo", { cargoState: "Damaged" })).rejects.toMatchObject({ code: "permission_denied" });
    await expect(claimService.delete(operator, SHIPMENT, CLAIM)).rejects.toMatchObject({ code: "permission_denied", message: CLAIM_DELETE_REFUSAL });
    // A claim nobody owns is nobody's door.
    claims.findClaim.mockResolvedValue({ ...claim, ownerUserId: null, ownerName: "" });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { note: "Wet" })).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("are told on the list: the claims the user owns, where they are not on the job", async () => {
    shipments.mayChangeDetails.mockResolvedValue(false);
    claims.listByShipmentId.mockResolvedValue([claim, ownedByJan, costClaim]);
    await expect(claimService.list(operator, SHIPMENT)).resolves.toMatchObject({ mayEdit: false, ownedClaimIds: [CLAIM] });
    // Whoever may change all of them is given none apart.
    shipments.mayChangeDetails.mockResolvedValue(true);
    await expect(claimService.list(operator, SHIPMENT)).resolves.toMatchObject({ mayEdit: true, ownedClaimIds: [] });
  });

  // system-31 fault 49: Accounts Payable held the payment and the tab said nothing.
  it("say on the list which supplier invoice an open claim holds by its number alone; the list opens when Invoicing can't", async () => {
    const other = (id: string, over: Record<string, unknown>) => ({ ...costClaim, id, status: "open", supplierInvoiceId: null, ...over });
    claims.listByShipmentId.mockResolvedValue([other(CLAIM, {}), other(JAN, { supplierInvoiceId: INVOICE }), other(USER, { status: "withdrawn" }), other("blank", { invoiceNumber: " " }), ownedByJan]);
    invoicing._internalSupplierInvoicesClaimed.mockResolvedValue({ held: [{ claimId: CLAIM, supplierInvoiceId: INVOICE }] });
    const held = async () => (await claimService.list(operator, SHIPMENT)).claims.map((c) => c.heldInvoiceId);
    expect(await held()).toEqual([INVOICE, undefined, undefined, undefined, undefined]);
    expect(invoicing._internalSupplierInvoicesClaimed).toHaveBeenCalledWith({ shipmentId: SHIPMENT, claims: [{ id: CLAIM, invoiceNumber: "F-77", createdAt: expect.any(String) }] });
    invoicing._internalSupplierInvoicesClaimed.mockRejectedValue(new Error("down"));
    expect(await held()).toEqual([undefined, undefined, undefined, undefined, undefined]);
  });

  it("delete a claim on costs too: a manager only", async () => {
    claims.deleteClaim.mockResolvedValue(costClaim);
    await expect(claimService.delete(operator, SHIPMENT, CLAIM)).rejects.toMatchObject({ code: "permission_denied", message: CLAIM_DELETE_REFUSAL });
    await claimService.delete(manager, SHIPMENT, CLAIM);
    expect(lines()[0]).toMatchObject({ field: "claimDeleted", oldValue: "Claim on costs (Rail Cargo, F-77) · 120,50 EUR · Open · Double charge" });
  });

  it("delete one: a manager only, asked before anything is read", async () => {
    await expect(claimService.delete(operator, SHIPMENT, CLAIM)).rejects.toMatchObject({ code: "permission_denied", message: CLAIM_DELETE_REFUSAL });
    expect(jobs.getByIdForCompany).not.toHaveBeenCalled();
    expect(claims.deleteClaim).not.toHaveBeenCalled();
  });

  it("is told on the list, with whether the time limits are on", async () => {
    shipments.mayChangeDetails.mockResolvedValue(false);
    await expect(claimService.list(operator, SHIPMENT)).resolves.toMatchObject({ mayEdit: false, mayEditCost: true, mayDelete: false, timeLimitsOn: false });
    shipments.mayChangeDetails.mockResolvedValue(true);
    await expect(claimService.list(manager, SHIPMENT)).resolves.toMatchObject({ mayEdit: true, mayDelete: true });
  });
});

describe("a claim", () => {
  it("of a deleted or unknown shipment is neither changed nor deleted, and nothing is written", async () => {
    jobs.getByIdForCompany.mockResolvedValue(null);
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { note: "Wet" })).rejects.toMatchObject({ code: "not_found" });
    await expect(claimService.delete(manager, SHIPMENT, CLAIM)).rejects.toMatchObject({ code: "not_found" });
    await expect(claimService.list(operator, "not-an-id")).rejects.toMatchObject({ code: "not_found" });
    expect(claims.updateClaim).not.toHaveBeenCalled();
    expect(claims.deleteClaim).not.toHaveBeenCalled();
    expect(claims.syncShipmentFlag).not.toHaveBeenCalled();
  });

  it("keeps its free-text fields as sent, in one turn with the job's Claim field; the history says what changed", async () => {
    await claimService.update(operator, SHIPMENT, CLAIM, { note: "Wet", noticeDate: "" });
    expect(written()).toEqual({ note: "Wet", noticeDate: null });
    expect(claims.updateClaim.mock.calls.at(-1)![4]).toBe(TX);
    expect(claims.syncShipmentFlag).toHaveBeenCalledWith(SHIPMENT, "c1", TX);
    expect(lines()).toEqual([expect.objectContaining({ field: "claimChanged", oldValue: "Cargo claim (Damaged): note: none", newValue: "Cargo claim (Damaged): note: Wet" })]);
  });

  it("deleted by a manager is kept in the job's history as what it was", async () => {
    await claimService.delete(manager, SHIPMENT, CLAIM);
    expect(lines()).toEqual([{ companyId: "c1", shipmentId: SHIPMENT, userId: USER, field: "claimDeleted", oldValue: "Cargo claim (Damaged) · Open", newValue: null }]);
    expect(history.create.mock.calls[0]![1]).toBe(TX);
  });

  it("added is in the job's history, and so is the job's Claim field turning", async () => {
    claims.syncShipmentFlag.mockResolvedValue({ before: "No", after: "Yes" });
    await claimService.create(operator, SHIPMENT, "cargo", { cargoState: "Lost", claimAmount: "1200", claimCurrency: "eur" });
    expect(lines().map((l) => [l.field, l.oldValue, l.newValue])).toEqual([
      ["claimCreated", null, "Cargo claim (Lost) · 1200 EUR · Open"],
      ["claim", "No", "Yes"],
    ]);
  });

  it("deleted when it is not there is not found, and nothing is written", async () => {
    claims.deleteClaim.mockResolvedValue(null);
    await expect(claimService.delete(manager, SHIPMENT, CLAIM)).rejects.toMatchObject({ code: "not_found" });
    expect(history.create).not.toHaveBeenCalled();
  });

  it("saved answers no error when the time limits can't be read: read before its turn, the answer then has no deadlines", async () => {
    limits.of.mockRejectedValue(new Error("down"));
    await expect(claimService.create(operator, SHIPMENT, "cargo", { cargoState: "Lost" })).resolves.toMatchObject({ cargoState: "Lost", noticeDeadline: null });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { note: "Wet" })).resolves.toMatchObject({ note: "Wet", noticeDeadline: null });
    // Read before the transaction, never after its commit.
    const [readFirst, readSecond] = limits.of.mock.invocationCallOrder;
    const [turnFirst, turnSecond] = claims.inTransaction.mock.invocationCallOrder;
    expect(readFirst).toBeLessThan(turnFirst!);
    expect(readSecond).toBeLessThan(turnSecond!);
    expect(readSecond).toBeGreaterThan(turnFirst!);
  });

  it("changed meanwhile by somebody else is not written over", async () => {
    claims.findClaim.mockResolvedValueOnce(claim).mockResolvedValueOnce({ ...claim, status: "notified", noticeDate: "2026-11-11" });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { status: "withdrawn" })).rejects.toMatchObject({ code: "aborted" });
    expect(claims.updateClaim).not.toHaveBeenCalled();
  });

  it("saved from a window opened before a colleague's save is refused, not written over it (SHP-1141)", async () => {
    claims.findClaim.mockResolvedValueOnce(claim).mockResolvedValueOnce({ ...claim, note: "theirs", updatedAt: new Date("2026-11-07T10:00:00Z") });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { note: "mine" }, "2026-11-06T09:00:00.000Z")).rejects.toMatchObject({ code: "aborted", message: CLAIM_CHANGED_MEANWHILE });
    expect(claims.updateClaim).not.toHaveBeenCalled();
  });
});

// System-31 fault 47: a claim lowered from 5 000 to 200 EUR could not be traced to anybody.
describe("a claim's change in the job's history", () => {
  const figures = { ...claim, claimAmount: "5000.00", claimCurrency: "EUR" };
  const change = async (stored: object, input: object) => {
    claims.findClaim.mockResolvedValue(stored);
    history.create.mockClear();
    await claimService.update(manager, SHIPMENT, CLAIM, input);
    return lines();
  };

  it("is one line a save, naming only what changed, old and new, in the claim's own turn", async () => {
    const written = await change(figures, { claimAmount: "3000.00", cargoState: "Lost", note: "Two pallets", insurerNotifiedOn: "2026-11-12" });
    expect(written).toEqual([
      {
        companyId: "c1",
        shipmentId: SHIPMENT,
        userId: USER,
        field: "claimChanged",
        oldValue: "Cargo claim (Damaged): claimed amount: 5000.00 EUR · insurer notified: none · cargo state: Damaged · note: none",
        newValue: "Cargo claim (Lost): claimed amount: 3000.00 EUR · insurer notified: 12.11.2026 · cargo state: Lost · note: Two pallets",
      },
    ]);
    expect(history.create.mock.calls[0]![1]).toBe(TX);
  });

  it("says the settled amount and the currency", async () => {
    expect(await change({ ...figures, settledAmount: "500.00", settledCurrency: "EUR" }, { claimCurrency: "CZK", settledAmount: "200.00" })).toEqual([
      expect.objectContaining({ oldValue: "Cargo claim (Damaged): claimed amount: 5000.00 EUR · settled amount: 500.00 EUR", newValue: "Cargo claim (Damaged): claimed amount: 5000.00 CZK · settled amount: 200.00 EUR" }),
    ]);
  });

  it("says which supplier invoice a claim on costs moved to, or that it is linked to none", async () => {
    const linked = { ...costClaim, supplierInvoiceId: INVOICE };
    expect(await change(linked, { supplierInvoiceId: JAN, invoiceNumber: "F-78" })).toEqual([
      expect.objectContaining({
        oldValue: "Claim on costs (Rail Cargo, F-77): Accounts Payable invoice: linked · invoice number: F-77",
        newValue: "Claim on costs (Rail Cargo, F-78): Accounts Payable invoice: another one linked · invoice number: F-78",
      }),
    ]);
    expect((await change(linked, { supplierInvoiceId: "" }))[0].newValue).toBe("Claim on costs (Rail Cargo, F-77): Accounts Payable invoice: none");
  });

  it("says that a late notice is to be confirmed again when its day moved", async () => {
    const late = { ...claim, noticeDate: "2026-11-20", insurerNotifiedOn: "2026-11-21", lateNoticeConfirmedAt: new Date(), lateNoticeConfirmedBy: "eva@firma.cz" };
    expect(await change(late, { noticeDate: "2026-11-22" })).toEqual([
      expect.objectContaining({
        oldValue: "Cargo claim (Damaged): carrier notified: 20.11.2026 · late notice, insurer knows: confirmed by eva@firma.cz",
        newValue: "Cargo claim (Damaged): carrier notified: 22.11.2026 · late notice, insurer knows: not confirmed",
      }),
    ]);
  });

  it("is not written when nothing changed", async () => {
    expect(await change({ ...figures, note: "Wet" }, { note: "Wet", claimAmount: "5000.00", cargoState: "Damaged" })).toEqual([]);
  });
});

describe("a cargo claim's life", () => {
  it("is raised open, owned by whoever raised it, with a claimed amount", async () => {
    await claimService.create(operator, SHIPMENT, "cargo", { cargoState: "Damaged", claimAmount: "80", claimCurrency: "EUR" });
    expect(created()).toEqual({ shipmentId: SHIPMENT, kind: "cargo", cargoState: "Damaged", claimAmount: "80", claimCurrency: "EUR", ownerUserId: USER, ownerName: "eva@firma.cz" });
  });

  it("is owned by nobody when who raised it can't be read, and by an active user of the company when named", async () => {
    lookup.userEmailOf.mockRejectedValue(APIError.unavailable("down"));
    await claimService.create(operator, SHIPMENT, "cargo", { cargoState: "Damaged" });
    expect(created()).toMatchObject({ ownerUserId: USER, ownerName: "" });
    await claimService.create(operator, SHIPMENT, "cargo", { cargoState: "Damaged", ownerUserId: JAN.toUpperCase() });
    expect(created()).toMatchObject({ ownerUserId: JAN, ownerName: "jan@firma.cz" });
    await expect(claimService.create(operator, SHIPMENT, "cargo", { ownerUserId: INVOICE })).rejects.toMatchObject({ code: "invalid_argument", message: OWNER_NOT_A_USER });
    lookup.companyUsers.mockRejectedValue(new Error("down"));
    await expect(claimService.create(operator, SHIPMENT, "cargo", { ownerUserId: JAN })).rejects.toMatchObject({ code: "unavailable" });
  });

  it("moves through its statuses, each move in the job's history; closing is stamped", async () => {
    await claimService.update(operator, SHIPMENT, CLAIM, { status: "notified", noticeDate: "2026-11-11" });
    expect(written()).toEqual({ status: "notified", noticeDate: "2026-11-11", closedAt: null, closedBy: "", lateNoticeConfirmedAt: null, lateNoticeConfirmedBy: "" });
    expect(lines()).toEqual([
      expect.objectContaining({ field: "claimStatus", oldValue: "Cargo claim (Damaged): Open", newValue: "Cargo claim (Damaged): Carrier notified" }),
      expect.objectContaining({ field: "claimChanged", oldValue: "Cargo claim (Damaged): carrier notified: none", newValue: "Cargo claim (Damaged): carrier notified: 11.11.2026" }),
    ]);

    history.create.mockClear();
    claims.findClaim.mockResolvedValue({ ...claim, status: "with_insurer", insurerNotifiedOn: "2026-11-12" });
    await claimService.update(operator, SHIPMENT, CLAIM, { status: "settled", settledAmount: "500", settledCurrency: "eur" });
    expect(written()).toEqual({ status: "settled", settledAmount: "500", settledCurrency: "EUR", closedAt: expect.any(Date), closedBy: "eva@firma.cz" });
    expect(lines()[0]).toMatchObject({ oldValue: "Cargo claim (Damaged): With the insurer", newValue: "Cargo claim (Damaged): Settled" });
  });

  it("asks for what its status needs: the carrier's day, the insurer's day, the settled amount", async () => {
    const asked = [
      [{ status: "notified" }, "Say when the carrier was notified: fill in the notice date"],
      [{ status: "with_insurer" }, "Say when the insurer was notified: fill in the day"],
      [{ status: "settled", settledAmount: "500" }, "Say what was settled: the settled amount and its currency"],
    ] as const;
    for (const [input, message] of asked) {
      await expect(claimService.update(operator, SHIPMENT, CLAIM, input)).rejects.toMatchObject({ code: "invalid_argument", message });
    }
    // Already notified, the day stands: no need to send it again.
    claims.findClaim.mockResolvedValue({ ...claim, noticeDate: "2026-11-11" });
    await claimService.update(operator, SHIPMENT, CLAIM, { status: "notified" });
    expect(written()).toMatchObject({ status: "notified" });
  });

  it("has its own statuses and fields, and none of a claim on costs'", async () => {
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { status: "accepted" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "The status of a claim on the shipment must be one of: open, notified, with_insurer, settled, rejected, withdrawn",
    });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { supplierInvoiceId: INVOICE })).rejects.toMatchObject({ message: COST_ONLY_REFUSAL });
    await expect(claimService.create(operator, SHIPMENT, "cost", { settledAmount: "5" })).rejects.toMatchObject({ message: CARGO_ONLY_REFUSAL });
    await expect(claimService.create(operator, SHIPMENT, "cost", { status: "settled" })).rejects.toMatchObject({ message: "The claim status must be one of: open, accepted, rejected, withdrawn" });
    expect(claims.updateClaim).not.toHaveBeenCalled();
    expect(claims.insertClaim).not.toHaveBeenCalled();
  });

  it("changes owner in the job's history", async () => {
    await claimService.update(operator, SHIPMENT, CLAIM, { ownerUserId: JAN });
    expect(written()).toEqual({ ownerUserId: JAN, ownerName: "jan@firma.cz" });
    expect(lines()).toEqual([expect.objectContaining({ field: "claimOwner", oldValue: "Cargo claim (Damaged): eva@firma.cz", newValue: "Cargo claim (Damaged): jan@firma.cz" })]);
    history.create.mockClear();
    await claimService.update(operator, SHIPMENT, CLAIM, { ownerUserId: "" });
    expect(written()).toEqual({ ownerUserId: null, ownerName: "" });
    expect(lines()[0]).toMatchObject({ newValue: "Cargo claim (Damaged): nobody" });
  });

  it("shows its deadlines only while the time limits are on", async () => {
    const [cargo] = (await claimService.list(operator, SHIPMENT)).claims;
    expect(cargo).toMatchObject({ isOpen: true, deadlineFrom: null, noticeDeadline: null, suitDeadline: null });
    limits.of.mockResolvedValue({ enabled: true, limits: GENERAL_PRACTICE });
    const answer = await claimService.list(operator, SHIPMENT);
    expect(answer.timeLimitsOn).toBe(true);
    // Sea: 3 days and 1 year from the actual delivery (10.11.).
    expect(answer.claims[0]).toMatchObject({ deadlineFrom: "delivery", noticeDeadline: "2026-11-13", suitDeadline: "2027-11-10" });
    // A claim on costs has none.
    expect(answer.claims[1]).toMatchObject({ isOpen: true, deadlineFrom: null, noticeDeadline: null, suitDeadline: null });
    expect(answer.claims[0]).not.toHaveProperty("noticeDeadlineOff");
  });

  it("says beside a deadline that its day is no working day, the date unmoved (system-31 fault 48)", async () => {
    limits.of.mockResolvedValue({ enabled: true, limits: GENERAL_PRACTICE });
    jobs.getByIdForCompany.mockResolvedValue({ ...job, actualDeliveryDate: "2026-12-24" });
    const [cargo, cost] = (await claimService.list(operator, SHIPMENT)).claims;
    expect(cargo).toMatchObject({ noticeDeadline: "2026-12-27", noticeDeadlineOff: "Sunday", suitDeadline: "2027-12-24", suitDeadlineOff: "public holiday" });
    expect(cost).not.toHaveProperty("noticeDeadlineOff");
    expect(holidays._internalHolidaysNational).not.toHaveBeenCalled();
    // The company's own day off, read around the deadline; not read: only weekends and the statutory days are known.
    jobs.getByIdForCompany.mockResolvedValue(job);
    holidays._internalHolidaysNational.mockResolvedValue({ dates: ["2026-11-13"] });
    expect((await claimService.list(operator, SHIPMENT)).claims[0]).toMatchObject({ noticeDeadline: "2026-11-13", noticeDeadlineOff: "public holiday" });
    holidays._internalHolidaysNational.mockRejectedValue(new Error("down"));
    expect((await claimService.list(operator, SHIPMENT)).claims[0]).not.toHaveProperty("noticeDeadlineOff");
  });
});

// Owl Council 4, K26.
describe("a notice given too late", () => {
  const late = { ...claim, status: "notified", noticeDate: "2026-11-20", insurerNotifiedOn: "2026-11-21" };
  const AS_SHOWN = "2026-11-06T09:00:00.000Z";
  beforeEach(() => {
    limits.of.mockResolvedValue({ enabled: true, limits: GENERAL_PRACTICE });
    claims.findClaim.mockResolvedValue(late);
  });

  it("is open on the claim until a manager confirms that the insurer knows; the history says so", async () => {
    claims.listByShipmentId.mockResolvedValue([late, { ...late, noticeDate: "2026-11-13" }]);
    expect((await claimService.list(manager, SHIPMENT)).claims.map((c) => c.lateNoticeOpen)).toEqual([true, false]);
    const confirmed = await claimService.confirmLateNotice(manager, SHIPMENT, CLAIM, AS_SHOWN);
    expect(written()).toEqual({ lateNoticeConfirmedAt: expect.any(Date), lateNoticeConfirmedBy: "eva@firma.cz" });
    expect(confirmed).toMatchObject({ lateNoticeOpen: false, lateNoticeConfirmed: { by: "eva@firma.cz" } });
    expect(lines()).toContainEqual(expect.objectContaining({ field: "claimLateNotice", newValue: expect.stringContaining("notified 2026-11-20, deadline 2026-11-13; the insurer knows since 2026-11-21") }));
  });

  it("is not confirmed by a user, without the insurer's day, twice, or on a claim changed meanwhile", async () => {
    const confirm = (who = manager, shown = AS_SHOWN) => claimService.confirmLateNotice(who, SHIPMENT, CLAIM, shown);
    await expect(confirm(operator)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(confirm(manager, "2026-11-05T09:00:00.000Z")).rejects.toMatchObject({ code: "aborted" });
    for (const over of [{ insurerNotifiedOn: null }, { noticeDate: null }, { lateNoticeConfirmedAt: new Date() }, { status: "settled" }]) {
      claims.findClaim.mockResolvedValue({ ...late, ...over });
      await expect(confirm(), JSON.stringify(over)).rejects.toMatchObject({ code: "failed_precondition" });
    }
    claims.findClaim.mockResolvedValue({ ...late, kind: "cost" });
    await expect(confirm()).rejects.toMatchObject({ code: "not_found" });
    expect(claims.updateClaim).not.toHaveBeenCalled();
  });

  // Review of system-29: "Late in Trucking? Insurer knows" recorded a late notice on a claim that was never late.
  it("on a claim in time by the job's deadline, only for Trucking's count on a road job - and the history says so", async () => {
    const inTime = { ...late, noticeDate: "2026-11-10" };
    claims.findClaim.mockResolvedValue(inTime);
    const confirm = () => claimService.confirmLateNotice(manager, SHIPMENT, CLAIM, AS_SHOWN);
    // A sea job: nobody counts it late anywhere.
    await expect(confirm()).rejects.toMatchObject({ code: "failed_precondition", message: "This claim was notified in time: there is no late notice to confirm" });
    // A road job with the time limits off: neither does Trucking.
    jobs.getByIdForCompany.mockResolvedValue({ ...job, freightMode: "Road Freight" });
    limits.of.mockResolvedValue(TIME_LIMITS_OFF);
    await expect(confirm()).rejects.toMatchObject({ code: "failed_precondition" });
    expect(claims.updateClaim).not.toHaveBeenCalled();
    // A road job with them on: Trucking counts from each consignment's own delivery, which the job does not know.
    limits.of.mockResolvedValue({ enabled: true, limits: GENERAL_PRACTICE });
    await confirm();
    expect(written()).toEqual({ lateNoticeConfirmedAt: expect.any(Date), lateNoticeConfirmedBy: "eva@firma.cz" });
    const line = lines().find((l) => l.field === "claimLateNotice")!.newValue as string;
    expect(line).toMatch(/: notified 2026-11-10, in time by the job's deadline \d{4}-\d{2}-\d{2}; confirmed for Trucking's notice deadline, counted from each consignment's own delivery; the insurer knows since 2026-11-21$/);
    expect(line).not.toMatch(/notified late/);
  });

  it("asks for the confirmation again when the day changes, and only then", async () => {
    claims.findClaim.mockResolvedValue({ ...late, lateNoticeConfirmedAt: new Date(), lateNoticeConfirmedBy: "eva@firma.cz" });
    await claimService.update(manager, SHIPMENT, CLAIM, { noticeDate: "2026-11-20", note: "Wet" });
    expect(written()).not.toHaveProperty("lateNoticeConfirmedAt");
    await claimService.update(manager, SHIPMENT, CLAIM, { noticeDate: "2026-11-22" });
    expect(written()).toMatchObject({ lateNoticeConfirmedAt: null, lateNoticeConfirmedBy: "" });
  });

  it("asks for the confirmation again when the day the insurer was told is taken back or changed", async () => {
    claims.findClaim.mockResolvedValue({ ...late, lateNoticeConfirmedAt: new Date(), lateNoticeConfirmedBy: "eva@firma.cz" });
    await claimService.update(manager, SHIPMENT, CLAIM, { insurerNotifiedOn: "2026-11-21", note: "Wet" });
    expect(written()).not.toHaveProperty("lateNoticeConfirmedAt");
    for (const insurerNotifiedOn of ["", "2026-11-19"]) {
      await claimService.update(manager, SHIPMENT, CLAIM, { insurerNotifiedOn });
      expect(written()).toMatchObject({ insurerNotifiedOn: insurerNotifiedOn || null, lateNoticeConfirmedAt: null, lateNoticeConfirmedBy: "" });
    }
  });

  it("is told to the insurer on no day to come either: refused, and one stored so before is not confirmed", async () => {
    const refused = { code: "invalid_argument", message: INSURER_DAY_IN_FUTURE };
    await expect(claimService.update(manager, SHIPMENT, CLAIM, { insurerNotifiedOn: "2099-01-01" })).rejects.toMatchObject(refused);
    await expect(claimService.create(manager, SHIPMENT, "cargo", { cargoState: "Damaged", insurerNotifiedOn: "2099-01-01" })).rejects.toMatchObject(refused);
    claims.findClaim.mockResolvedValue({ ...late, insurerNotifiedOn: "2099-01-01" });
    await expect(claimService.update(manager, SHIPMENT, CLAIM, { insurerNotifiedOn: "2099-01-01", note: "Wet" })).resolves.toBeTruthy();
    await expect(claimService.confirmLateNotice(manager, SHIPMENT, CLAIM, AS_SHOWN)).rejects.toMatchObject({ code: "failed_precondition", message: INSURER_DAY_IN_FUTURE });
  });

  it("cannot be on a day to come; one stored so before stays saveable", async () => {
    await expect(claimService.update(manager, SHIPMENT, CLAIM, { noticeDate: "2099-01-01" })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(claimService.create(manager, SHIPMENT, "cargo", { cargoState: "Damaged", noticeDate: "2099-01-01" })).rejects.toMatchObject({ code: "invalid_argument" });
    claims.findClaim.mockResolvedValue({ ...late, noticeDate: "2099-01-01" });
    await expect(claimService.update(manager, SHIPMENT, CLAIM, { noticeDate: "2099-01-01", note: "Wet" })).resolves.toBeTruthy();
  });
});

describe("a claim on costs", () => {
  beforeEach(() => {
    claims.findClaim.mockResolvedValue(costClaim);
  });

  it("is tied to a supplier invoice with an amount and a currency, stored as the columns take them", async () => {
    await claimService.update(operator, SHIPMENT, CLAIM, { supplierInvoiceId: INVOICE, claimAmount: "120.50", claimCurrency: "eur" });
    expect(written()).toEqual({ supplierInvoiceId: INVOICE, claimAmount: "120.50", claimCurrency: "EUR" });
    await claimService.update(operator, SHIPMENT, CLAIM, { supplierInvoiceId: "", claimAmount: "", claimCurrency: "" });
    expect(written()).toEqual({ supplierInvoiceId: null, claimAmount: null, claimCurrency: "" });
  });

  it("refuses a supplier invoice that is not a live one of the company, and asks only about a newly named one (SHP-2375)", async () => {
    invoicing._internalLiveSupplierInvoices.mockResolvedValue({ ids: [] });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { supplierInvoiceId: INVOICE })).rejects.toMatchObject({ code: "invalid_argument", message: SUPPLIER_INVOICE_UNKNOWN });
    await expect(claimService.create(operator, SHIPMENT, "cost", { supplierInvoiceId: INVOICE.toUpperCase() })).rejects.toMatchObject({ code: "invalid_argument", message: SUPPLIER_INVOICE_UNKNOWN });
    expect(invoicing._internalLiveSupplierInvoices).toHaveBeenCalledWith({ ids: [INVOICE] });
    expect(claims.updateClaim).not.toHaveBeenCalled();
    expect(claims.insertClaim).not.toHaveBeenCalled();
    // The invoice the claim names already (gone since) stays named while its other fields are saved.
    invoicing._internalLiveSupplierInvoices.mockClear();
    claims.findClaim.mockResolvedValue({ ...costClaim, supplierInvoiceId: INVOICE });
    await claimService.update(operator, SHIPMENT, CLAIM, { supplierInvoiceId: INVOICE, reason: "Charged twice" });
    expect(invoicing._internalLiveSupplierInvoices).not.toHaveBeenCalled();
    // Invoicing not answering: refused as unavailable, not saved unchecked.
    claims.findClaim.mockResolvedValue(costClaim);
    invoicing._internalLiveSupplierInvoices.mockRejectedValue(new Error("down"));
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { supplierInvoiceId: INVOICE })).rejects.toMatchObject({ code: "unavailable" });
  });

  it("refuses a bad invoice id, amount, currency or status before anything is read or written", async () => {
    const bad = [
      [{ supplierInvoiceId: "F-77" }, "The supplier invoice must be given by its id"],
      [{ claimAmount: "120,50" }, "The claimed amount must be a number with at most 2 decimal places, like 120.50"],
      [{ claimCurrency: "EURO" }, "The currency must be a 3-letter code, like EUR"],
      [{ settledAmount: "1,5" }, "The settled amount must be a number with at most 2 decimal places, like 120.50"],
    ] as const;
    for (const [input, message] of bad) {
      await expect(claimService.update(operator, SHIPMENT, CLAIM, input)).rejects.toMatchObject({ code: "invalid_argument", message });
      await expect(claimService.create(operator, SHIPMENT, "cost", input)).rejects.toMatchObject({ code: "invalid_argument", message });
    }
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { status: "closed" })).rejects.toMatchObject({ code: "invalid_argument" });
    expect(jobs.getByIdForCompany).not.toHaveBeenCalled();
    expect(claims.updateClaim).not.toHaveBeenCalled();
    expect(claims.insertClaim).not.toHaveBeenCalled();
  });

  it("of an unknown claim is not found", async () => {
    claims.findClaim.mockResolvedValue(null);
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { status: "accepted" })).rejects.toMatchObject({ code: "not_found" });
    expect(claims.updateClaim).not.toHaveBeenCalled();
  });

  it("closed is stamped when and by whom (by e-mail); reopened, the stamps are cleared", async () => {
    await claimService.update(operator, SHIPMENT, CLAIM, { status: "accepted" });
    expect(lookup.userEmailOf).toHaveBeenCalledWith(USER);
    expect(written()).toEqual({ status: "accepted", closedAt: expect.any(Date), closedBy: "eva@firma.cz" });
    expect(lines()[0]).toMatchObject({ field: "claimStatus", oldValue: "Claim on costs (Rail Cargo, F-77): Open", newValue: "Claim on costs (Rail Cargo, F-77): Accepted" });

    claims.findClaim.mockResolvedValue({ ...costClaim, status: "accepted", closedAt: new Date(), closedBy: "eva@firma.cz" });
    lookup.userEmailOf.mockClear();
    await claimService.update(operator, SHIPMENT, CLAIM, { status: "open" });
    expect(written()).toEqual({ status: "open", closedAt: null, closedBy: "" });
    expect(lookup.userEmailOf).not.toHaveBeenCalled();
  });

  it("saved again in the status it has keeps its stamps, and no history line of its status", async () => {
    claims.findClaim.mockResolvedValue({ ...costClaim, status: "rejected", closedAt: new Date(), closedBy: "jan@firma.cz" });
    await claimService.update(operator, SHIPMENT, CLAIM, { status: "rejected", reason: "Too late" });
    expect(written()).toEqual({ reason: "Too late", status: "rejected" });
    expect(lookup.userEmailOf).not.toHaveBeenCalled();
    expect(lines().map((l) => l.field)).toEqual(["claimChanged"]);
  });

  it("is created open without stamps or owner, or closed with stamps", async () => {
    await claimService.create(operator, SHIPMENT, "cost", { supplierInvoiceId: INVOICE, claimAmount: "80" });
    expect(created()).toEqual({ shipmentId: SHIPMENT, kind: "cost", supplierInvoiceId: INVOICE, claimAmount: "80" });
    await claimService.create(operator, SHIPMENT, "cost", { status: "withdrawn" });
    expect(created()).toEqual({ shipmentId: SHIPMENT, kind: "cost", status: "withdrawn", closedAt: expect.any(Date), closedBy: "eva@firma.cz" });
    expect(claims.syncShipmentFlag).toHaveBeenCalledTimes(2);
  });

  it("is not closed when who closes it can't be read", async () => {
    lookup.userEmailOf.mockRejectedValue(APIError.unavailable("Who you are could not be read just now — try again in a moment"));
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { status: "accepted" })).rejects.toMatchObject({ code: "unavailable" });
    expect(claims.updateClaim).not.toHaveBeenCalled();
  });
});

describe("the claims on costs Accounts Payable reads", () => {
  const OTHER = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c05";

  it("are read for the shipments or the supplier invoices asked about, each id once, non-ids left out", async () => {
    await claimService.costClaims("c1", [SHIPMENT, SHIPMENT.toUpperCase(), "nope"], [INVOICE]);
    expect(claims.listCostClaims).toHaveBeenCalledWith("c1", [SHIPMENT], [INVOICE]);
    await claimService.costClaims("c1", [], [INVOICE, OTHER]);
    expect(claims.listCostClaims).toHaveBeenLastCalledWith("c1", [], [INVOICE, OTHER]);
  });

  it("are none, without a query, when nothing (or nothing that is an id) is asked about", async () => {
    await expect(claimService.costClaims("c1", [], [])).resolves.toEqual([]);
    await expect(claimService.costClaims("c1", ["x"], [""])).resolves.toEqual([]);
    await expect(claimService.costClaims("c1")).resolves.toEqual([]);
    expect(claims.listCostClaims).not.toHaveBeenCalled();
  });

  it("are refused beyond 2000 ids of a kind", async () => {
    const many = Array.from({ length: 2001 }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, "0")}`);
    await expect(claimService.costClaims("c1", many, [])).rejects.toMatchObject({ code: "invalid_argument" });
    expect(claims.listCostClaims).not.toHaveBeenCalled();
  });

  it("tell the invoice, both amounts, the currency, the status and the notice day", async () => {
    claims.listCostClaims.mockResolvedValue([
      { ...costClaim, supplierInvoiceId: INVOICE, claimAmount: "120.50", claimCurrency: "EUR", noticeDate: "2026-11-10", status: "open" },
    ]);
    await expect(claimService.costClaims("c1", [], [INVOICE])).resolves.toEqual([
      {
        id: CLAIM,
        shipmentId: SHIPMENT,
        supplierInvoiceId: INVOICE,
        supplier: "Rail Cargo",
        invoiceNumber: "F-77",
        reason: "Double charge",
        amount: "120,50 EUR",
        claimAmount: "120.50",
        claimCurrency: "EUR",
        status: "open",
        noticeDate: "2026-11-10",
        createdAt: "2026-11-06T09:00:00.000Z",
      },
    ]);
  });
});

describe("a claim against a haulier decided in Trucking (Owl Council 3, D15)", () => {
  const EXCEPTION = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c08";
  const HAULIER = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c09";
  const input = (over = {}) => ({
    truckingExceptionId: EXCEPTION,
    shipmentId: SHIPMENT,
    haulierCustomerId: HAULIER,
    supplier: "Bravo Trans",
    reason: "Damage: 2 pallets crushed (TCZ2026000017, Trip LCZ2026000012): photos on the POD",
    amount: 1200,
    currency: "czk",
    ...over,
  });

  it("is filed on its job as a claim on costs, open, with no invoice number, in the job's history, by whoever decided it", async () => {
    // The trucking user who decided it is on no job: a claim on costs is anyone's (D15).
    shipments.mayChangeDetails.mockResolvedValue(false);
    expect(await claimService.fileTruckingClaim(operator, input())).toEqual({ claimId: CLAIM, filed: true });
    expect(created()).toEqual({
      shipmentId: SHIPMENT,
      kind: "cost",
      supplier: "Bravo Trans",
      reason: "Damage: 2 pallets crushed (TCZ2026000017, Trip LCZ2026000012): photos on the POD",
      invoiceNumber: "",
      amount: "1200.00 CZK",
      claimAmount: "1200.00",
      claimCurrency: "CZK",
      status: "open",
      truckingExceptionId: EXCEPTION,
      haulierCustomerId: HAULIER,
    });
    expect(lines()).toEqual([expect.objectContaining({ field: "claimCreated", oldValue: null, newValue: expect.stringContaining("1200.00 CZK") })]);
  });

  it("is filed once: a send repeated finds it - even one a manager deleted since, which stays deleted", async () => {
    claims.byTruckingExceptions.mockResolvedValue([{ ...costClaim, truckingExceptionId: EXCEPTION, deletedAt: new Date() }]);
    expect(await claimService.fileTruckingClaim(operator, input())).toEqual({ claimId: CLAIM, filed: false });
    expect(claims.insertClaim).not.toHaveBeenCalled();
    expect(history.create).not.toHaveBeenCalled();
  });

  it("filed by a send at the same moment, that one stands", async () => {
    claims.byTruckingExceptions.mockResolvedValueOnce([]).mockResolvedValueOnce([{ ...costClaim, id: "other", truckingExceptionId: EXCEPTION }]);
    claims.inTransaction.mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { code: "23505" }));
    expect(await claimService.fileTruckingClaim(operator, input())).toEqual({ claimId: "other", filed: false });
  });

  it("is refused with a bad id, amount or currency, or on a job that is gone", async () => {
    for (const bad of [{ truckingExceptionId: "x" }, { amount: 0 }, { amount: Number.NaN }, { currency: "koruna" }]) {
      await expect(claimService.fileTruckingClaim(operator, input(bad))).rejects.toMatchObject({ code: "invalid_argument" });
    }
    jobs.getByIdForCompany.mockResolvedValue(null);
    await expect(claimService.fileTruckingClaim(operator, input())).rejects.toBeInstanceOf(APIError);
    expect(claims.insertClaim).not.toHaveBeenCalled();
  });

  it("stands where the claims file has it: its status, its amount now, and whether it was deleted", async () => {
    claims.byTruckingExceptions.mockResolvedValue([
      { ...costClaim, truckingExceptionId: EXCEPTION, status: "accepted", claimAmount: "900.00", claimCurrency: "CZK", deletedAt: null },
    ]);
    expect(await claimService.truckingClaimStates("c1", [EXCEPTION, EXCEPTION.toUpperCase(), "not-an-id"])).toEqual([
      { truckingExceptionId: EXCEPTION, claimId: CLAIM, shipmentId: SHIPMENT, status: "accepted", claimAmount: 900, claimCurrency: "CZK", deleted: false, decisionByUserId: null },
    ]);
    expect(claims.byTruckingExceptions).toHaveBeenCalledWith("c1", [EXCEPTION]);
    expect(await claimService.truckingClaimStates("c1", [])).toEqual([]);
  });

  it("is shown on the job's claims tab as raised in Trucking", async () => {
    claims.listByShipmentId.mockResolvedValue([{ ...costClaim, truckingExceptionId: EXCEPTION }]);
    expect((await claimService.list(operator, SHIPMENT)).claims).toEqual([expect.objectContaining({ truckingExceptionId: EXCEPTION, kind: "cost" })]);
  });

  // Test Council S7-02: a manager raised it; closed or lowered in the claims file, the haulier is paid in full.
  const filed = { ...costClaim, supplier: "Bravo Trans", invoiceNumber: "", reason: "Damage", amount: "1200.00 CZK", claimAmount: "1200.00", claimCurrency: "CZK", status: "open", truckingExceptionId: EXCEPTION };

  it("is not withdrawn, rejected, accepted, lowered or moved to another currency by a user who is no manager: refused on the server, nothing written (S7-02)", async () => {
    claims.findClaim.mockResolvedValue(filed);
    for (const change of [{ status: "withdrawn" }, { status: "rejected" }, { status: "accepted" }, { claimAmount: "0.01" }, { claimAmount: "" }, { claimCurrency: "EUR" }, { amount: "1 CZK" }, { reason: "Tidied", status: "withdrawn" }]) {
      await expect(claimService.update(operator, SHIPMENT, CLAIM, change), JSON.stringify(change)).rejects.toMatchObject({ code: "permission_denied", message: TRUCKING_CLAIM_REFUSAL });
    }
    expect(claims.updateClaim).not.toHaveBeenCalled();
    expect(history.create).not.toHaveBeenCalled();
  });

  it("keeps its reason and notes open to everyone, and a save that sends its status and amount as they are (S7-02)", async () => {
    claims.findClaim.mockResolvedValue(filed);
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { reason: "Damage: photos sent to the haulier", note: "Asked 12.11." })).resolves.toMatchObject({ status: "open", claimAmount: "1200.00" });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { reason: "Damage", status: "open", claimAmount: "1200", claimCurrency: "czk", amount: "1200.00 CZK" })).resolves.toMatchObject({ status: "open" });
    expect(claims.updateClaim).toHaveBeenCalledTimes(2);
  });

  it("is decided in the claims file by a manager: withdrawn, or accepted at what the haulier agreed to, in the job's history under the manager's name (S7-02)", async () => {
    claims.findClaim.mockResolvedValue(filed);
    await expect(claimService.update(manager, SHIPMENT, CLAIM, { status: "accepted", claimAmount: "900.00" })).resolves.toMatchObject({ status: "accepted", claimAmount: "900.00" });
    expect(lines()).toEqual([
      expect.objectContaining({ field: "claimStatus", userId: USER }),
      expect.objectContaining({ field: "claimChanged", userId: USER, oldValue: "Claim on costs (Bravo Trans): claimed amount: 1200.00 CZK", newValue: "Claim on costs (Bravo Trans): claimed amount: 900.00 CZK" }),
    ]);
    await expect(claimService.update(manager, SHIPMENT, CLAIM, { status: "withdrawn" })).resolves.toMatchObject({ status: "withdrawn" });
  });

  // Review of system-26: one manager gave a claim up here and approved the haulier's full payment in Trucking alone.
  it("keeps who changed its decision - its status or amount, or deleted it - and says so to Trucking (S7-02)", async () => {
    claims.findClaim.mockResolvedValue(filed);
    await claimService.update(manager, SHIPMENT, CLAIM, { claimAmount: "600.00" });
    expect(written()).toMatchObject({ claimAmount: "600.00", decisionByUserId: USER });
    // Its reason and notes are no decision: nobody is named for them.
    await claimService.update(manager, SHIPMENT, CLAIM, { note: "Photos sent" });
    expect(written()).not.toHaveProperty("decisionByUserId");
    // Nor on a claim Trucking did not raise.
    claims.findClaim.mockResolvedValue({ ...filed, truckingExceptionId: null });
    await claimService.update(manager, SHIPMENT, CLAIM, { status: "withdrawn" });
    expect(written()).not.toHaveProperty("decisionByUserId");
    await claimService.delete(manager, SHIPMENT, CLAIM);
    expect(claims.deleteClaim).toHaveBeenCalledWith(CLAIM, SHIPMENT, expect.anything(), expect.anything(), USER);
    claims.byTruckingExceptions.mockResolvedValue([{ ...filed, deletedAt: new Date(), decisionByUserId: USER }]);
    expect(await claimService.truckingClaimStates("c1", [EXCEPTION])).toEqual([expect.objectContaining({ deleted: true, decisionByUserId: USER })]);
  });

  it("is judged on the claim as it is under the lock: a user's save sending the old amount 'as it is' does not write over a manager's change of the same moment (Review 3)", async () => {
    // Read before the turn: 1200. Under the lock: a manager has lowered it to 900 meanwhile (status and owner as they were).
    claims.findClaim.mockResolvedValueOnce(filed).mockResolvedValueOnce({ ...filed, claimAmount: "900.00", amount: "900.00 CZK" });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { reason: "Tidied", claimAmount: "1200.00" })).rejects.toMatchObject({ code: "permission_denied", message: TRUCKING_CLAIM_REFUSAL });
    expect(claims.updateClaim).not.toHaveBeenCalled();
  });

  it("leaves a claim on costs that Trucking did not raise as open as it was: anyone closes it (D15)", async () => {
    claims.findClaim.mockResolvedValue({ ...filed, truckingExceptionId: null });
    await expect(claimService.update(operator, SHIPMENT, CLAIM, { status: "withdrawn", claimAmount: "10" })).resolves.toMatchObject({ status: "withdrawn" });
  });

  it("tells the claims tab who may decide it: a manager only (S7-02)", async () => {
    await expect(claimService.list(operator, SHIPMENT)).resolves.toMatchObject({ mayEditCost: true, mayDecideTruckingClaims: false });
    await expect(claimService.list(manager, SHIPMENT)).resolves.toMatchObject({ mayDecideTruckingClaims: true });
    await expect(claimService.list({ ...operator, role: "admin" }, SHIPMENT)).resolves.toMatchObject({ mayDecideTruckingClaims: true });
  });
});

describe("a damage or shortage recorded in Trucking (Owl Council 3, S5)", () => {
  const EXCEPTION = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c0a";
  const EVA = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c0b";
  const input = (over = {}) => ({ truckingExceptionId: EXCEPTION.toUpperCase(), shipmentId: SHIPMENT, cargoState: "Damaged", note: "Damage on TCZ2026000017, 2 colli: crushed", ...over });

  beforeEach(() => {
    lookup.companyUsers.mockResolvedValue([
      { id: JAN, email: "jan@firma.cz", displayName: "Jan" },
      { id: EVA, email: "eva@firma.cz", displayName: "Eva" },
    ]);
  });

  it("opens a cargo claim on the job, open, looked after by its Person in Charge, in the job's history", async () => {
    // The dispatcher who recorded it is on no job: Trucking opens it for the job.
    shipments.mayChangeDetails.mockResolvedValue(false);
    expect(await claimService.truckingCargoClaim(operator, input(), false)).toEqual({ claimId: CLAIM, opened: true });
    expect(created()).toEqual({
      shipmentId: SHIPMENT,
      kind: "cargo",
      cargoState: "Damaged",
      note: "Damage on TCZ2026000017, 2 colli: crushed",
      status: "open",
      ownerUserId: EVA,
      ownerName: "eva@firma.cz",
      truckingCargoExceptionId: EXCEPTION,
    });
    expect(lines()).toEqual([expect.objectContaining({ field: "claimCreated", oldValue: null })]);
  });

  it("is added to the job's open cargo claim instead, and opens nothing", async () => {
    claims.openCargoClaimsByShipmentIds.mockResolvedValue([{ id: "open-one" }]);
    claims.findClaim.mockResolvedValue({ ...claim, id: "open-one", note: "Photos at the depot\n" });
    expect(await claimService.truckingCargoClaim(operator, input({ cargoState: "Incomplete" }), false)).toEqual({ claimId: "open-one", opened: false });
    // Really added (system-31 fault 51): under what a person wrote, their cargo state left as it is, in one turn with the history.
    expect(claims.findClaim).toHaveBeenCalledWith("open-one", SHIPMENT, "c1", TX, true);
    expect(claims.updateClaim).toHaveBeenCalledWith("open-one", SHIPMENT, "c1", { note: "Photos at the depot\nDamage on TCZ2026000017, 2 colli: crushed" }, TX);
    expect(lines()).toEqual([
      { companyId: "c1", shipmentId: SHIPMENT, userId: USER, field: "claimFromTrucking", oldValue: EXCEPTION, newValue: "Cargo claim (Damaged): Damage on TCZ2026000017, 2 colli: crushed" },
    ]);
    expect(claims.openCargoClaimsByShipmentIds).toHaveBeenCalledWith("c1", [SHIPMENT]);
    expect(claims.insertClaim).not.toHaveBeenCalled();
  });

  it("joins the cargo claim another damage of the job opened at the same moment (Test Council S12-14)", async () => {
    // Nothing open when first looked; with the job locked, the other one's claim is there.
    claims.openCargoClaimsByShipmentIds.mockResolvedValue([]);
    claims.openCargoClaimUnderJobLock.mockResolvedValueOnce({ id: "opened-meanwhile" });
    claims.findClaim.mockResolvedValue({ ...claim, id: "opened-meanwhile", note: "Shortage on TCZ2026000018" });
    expect(await claimService.truckingCargoClaim(operator, input(), false)).toEqual({ claimId: "opened-meanwhile", opened: false });
    expect(claims.openCargoClaimUnderJobLock).toHaveBeenCalledWith("c1", SHIPMENT, TX);
    expect(claims.insertClaim).not.toHaveBeenCalled();
    expect(written()).toEqual({ note: "Shortage on TCZ2026000018\nDamage on TCZ2026000017, 2 colli: crushed" });
    expect(lines().map((l) => l.field)).toEqual(["claimFromTrucking"]);
  });

  it("fills in the cargo state of an open claim that has none, and says so", async () => {
    claims.openCargoClaimsByShipmentIds.mockResolvedValue([{ id: CLAIM }]);
    claims.findClaim.mockResolvedValue({ ...claim, cargoState: "" });
    await claimService.truckingCargoClaim(operator, input({ cargoState: "Incomplete", note: "Shortage on TCZ2026000017" }), false);
    expect(written()).toEqual({ note: "Shortage on TCZ2026000017", cargoState: "Incomplete" });
    expect(lines()[0]).toMatchObject({ newValue: "Cargo claim: cargo state set to Incomplete · Shortage on TCZ2026000017" });
  });

  it("is added once: sent again, or twice at the same moment, it adds nothing more - nor when told before this was built", async () => {
    claims.openCargoClaimsByShipmentIds.mockResolvedValue([{ id: CLAIM }]);
    history.hasValue.mockResolvedValue(true);
    expect(await claimService.truckingCargoClaim(operator, input(), true)).toEqual({ claimId: CLAIM, opened: false });
    expect(history.hasValue).toHaveBeenCalledWith("c1", SHIPMENT, "claimFromTrucking", EXCEPTION);
    // Not there at the first look, there once the claim is locked: the other delivery added it.
    history.hasValue.mockResolvedValueOnce(false);
    expect(await claimService.truckingCargoClaim(operator, input(), false)).toEqual({ claimId: CLAIM, opened: false });
    expect(history.hasValue).toHaveBeenLastCalledWith("c1", SHIPMENT, "claimFromTrucking", EXCEPTION, TX);
    // Added, and the claim closed since: no new one is opened for it.
    claims.openCargoClaimsByShipmentIds.mockResolvedValue([]);
    expect(await claimService.truckingCargoClaim(operator, input(), false)).toEqual({ claimId: null, opened: false });
    history.hasValue.mockResolvedValue(false);
    claims.openCargoClaimsByShipmentIds.mockResolvedValue([{ id: CLAIM }]);
    expect(await claimService.truckingCargoClaim(operator, input(), true)).toBeNull();
    expect(claims.updateClaim).not.toHaveBeenCalled();
    expect(claims.insertClaim).not.toHaveBeenCalled();
  });

  it("opens a claim of its own when the open one was closed at the same moment", async () => {
    claims.openCargoClaimsByShipmentIds.mockResolvedValue([{ id: "closing" }]);
    claims.findClaim.mockResolvedValue({ ...claim, status: "withdrawn" });
    expect(await claimService.truckingCargoClaim(operator, input(), false)).toEqual({ claimId: CLAIM, opened: true });
    expect(claims.updateClaim).not.toHaveBeenCalled();
  });

  it("is opened once: a send repeated finds it, even one deleted since; told before, nothing new is opened", async () => {
    claims.byTruckingCargoException.mockResolvedValueOnce({ ...claim, deletedAt: new Date() });
    expect(await claimService.truckingCargoClaim(operator, input(), false)).toEqual({ claimId: CLAIM, opened: true });
    expect(await claimService.truckingCargoClaim(operator, input(), true)).toBeNull();
    expect(claims.insertClaim).not.toHaveBeenCalled();
  });

  it("opened by a send at the same moment, that one stands; a Person in Charge who is no user leaves it nobody's", async () => {
    jobs.getByIdForCompany.mockResolvedValue({ ...job, personInCharge: "gone@firma.cz" });
    claims.byTruckingCargoException.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...claim, id: "other" });
    claims.inTransaction.mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { code: "23505" }));
    expect(await claimService.truckingCargoClaim(operator, input(), false)).toEqual({ claimId: "other", opened: true });
    claims.inTransaction.mockImplementation(async (work: (tx: unknown) => Promise<unknown>) => work(TX));
    await claimService.truckingCargoClaim(operator, input(), false);
    expect(created()).toMatchObject({ ownerUserId: null, ownerName: "" });
  });

  it("the same exception delivered twice at once: the second finds the claim it opened under the job's lock, and says it opened it", async () => {
    // Nothing known nor open when first looked; with the job locked, the first delivery's claim is there - this exception's own.
    claims.openCargoClaimsByShipmentIds.mockResolvedValue([]);
    claims.openCargoClaimUnderJobLock.mockResolvedValueOnce({ id: CLAIM });
    claims.byTruckingCargoException.mockResolvedValueOnce(null).mockResolvedValueOnce(claim);
    expect(await claimService.truckingCargoClaim(operator, input(), false)).toEqual({ claimId: CLAIM, opened: true });
    expect(claims.byTruckingCargoException).toHaveBeenLastCalledWith("c1", EXCEPTION, TX);
    expect(claims.insertClaim).not.toHaveBeenCalled();
  });

  it("opens nothing while the company's users cannot be read: Trucking sends it again, and the claim then gets its owner", async () => {
    lookup.companyUsers.mockRejectedValue(new Error("auth is down"));
    await expect(claimService.truckingCargoClaim(operator, input(), false)).rejects.toMatchObject({
      code: "unavailable",
      message: "The company's users could not be read to give the cargo claim its owner: nothing was opened. Trucking sends the exception again.",
    });
    expect(claims.inTransaction).not.toHaveBeenCalled();
    expect(claims.insertClaim).not.toHaveBeenCalled();
  });

  it("is refused with a bad id or cargo state, or on a job that is gone", async () => {
    await expect(claimService.truckingCargoClaim(operator, input({ truckingExceptionId: "x" }), false)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(claimService.truckingCargoClaim(operator, input({ cargoState: "Lost" }), false)).rejects.toMatchObject({ code: "invalid_argument" });
    jobs.getByIdForCompany.mockResolvedValue(null);
    await expect(claimService.truckingCargoClaim(operator, input(), false)).rejects.toBeInstanceOf(APIError);
    expect(claims.insertClaim).not.toHaveBeenCalled();
  });
});

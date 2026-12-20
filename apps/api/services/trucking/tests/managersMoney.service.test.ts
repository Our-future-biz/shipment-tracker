import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /trucking/managers-money (Council Outlay 16, step 5): who may read it, and that a part that cannot be read is named
// and null. The rules themselves are managersMoney.test.ts.
const me = vi.hoisted(() => ({ userID: "m1", companyID: "c1", role: "manager" }));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => me }));
vi.mock("../lib/czHolidays", () => ({ czHolidays: vi.fn(async () => []) }));
vi.mock("../repositories/consignment.repository", () => ({ consignmentRepository: { findMany: vi.fn(async () => []) } }));
vi.mock("../repositories/trip.repository", () => ({ tripRepository: { findMany: vi.fn(async () => []) } }));
vi.mock("../repositories/event.repository", () => ({ priceChangesAfterOrder: vi.fn() }));
vi.mock("../repositories/exception.repository", () => ({ exceptionRepository: { forMoney: vi.fn() } }));
vi.mock("../repositories/accrualMonth.repository", () => ({ accrualMonthRepository: { find: vi.fn(async () => null) } }));
vi.mock("../repositories/reports.repository", () => ({ reportsRepository: { accrualSources: vi.fn() } }));
vi.mock("../services/consignment.service", () => ({ haulierNames: vi.fn() }));
vi.mock("../services/haulierInvoice.service", () => ({ haulierInvoiceService: { forMoney: vi.fn(), unsettledOfJobs: vi.fn() } }));
vi.mock("../services/internalMonth.service", () => ({ internalMonthService: { open: vi.fn() } }));

import { truckingManagersMoney } from "../controllers/truckingManagersMoney.controller";
import { czHolidays } from "../lib/czHolidays";
import { accrualMonthRepository } from "../repositories/accrualMonth.repository";
import { consignmentRepository } from "../repositories/consignment.repository";
import { priceChangesAfterOrder } from "../repositories/event.repository";
import { exceptionRepository } from "../repositories/exception.repository";
import { reportsRepository } from "../repositories/reports.repository";
import { haulierNames } from "../services/consignment.service";
import { haulierInvoiceService } from "../services/haulierInvoice.service";
import { internalMonthService } from "../services/internalMonth.service";
import { truckingManagersMoneyService } from "../services/managersMoney.service";

const NOW = new Date("2026-12-16T09:00:00Z"); // a Wednesday
const read = () => truckingManagersMoneyService.money(me as never, null, NOW);
const ask = truckingManagersMoney as unknown as (r: { signal?: string }) => Promise<unknown>;
const approved = (over: object) => ({
  id: "i", invoiceNumber: "FV1", haulierName: "Bravo", kind: "INVOICE", status: "APPROVED", currency: "CZK", totalGross: 1210, dueDate: "2027-01-31", daysOverdue: 0, paymentTracked: true, payment: null,
  payReasons: [], blockReasons: [], holdReasons: [], creditOwed: [], differenceDecision: null, approval: { at: "2026-12-15T08:00:00.000Z" }, pohodaExportedAt: "2026-12-15", createdAt: "2026-12-15T08:00:00.000Z", ...over,
});
const invoices = (list: object[], over: object = {}) => vi.mocked(haulierInvoiceService.forMoney).mockResolvedValue({ invoices: list, claimsRead: true, cut: false, ...over } as never);

beforeEach(() => {
  vi.clearAllMocks();
  me.role = "manager";
  invoices([]);
  vi.mocked(exceptionRepository.forMoney).mockResolvedValue([]);
  vi.mocked(priceChangesAfterOrder).mockResolvedValue([]);
  vi.mocked(internalMonthService.open).mockResolvedValue([]);
  vi.mocked(reportsRepository.accrualSources).mockResolvedValue([]);
  vi.mocked(consignmentRepository.findMany).mockResolvedValue([]);
});

describe("who may read it, and what they may ask", () => {
  it.each(["user", "warehouse"])("not a %s account", async (role) => {
    me.role = role;
    await expect(ask({})).rejects.toMatchObject({ code: "permission_denied" });
    expect(haulierInvoiceService.forMoney).not.toHaveBeenCalled();
  });

  it("an unknown signal is refused, never read as all", async () => {
    await expect(ask({ signal: "overdue" })).resolves.toBeTruthy();
    await expect(ask({ signal: "late" })).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("the figures", () => {
  it("count what is to pay, and apart what may have been paid before payments were noted", async () => {
    invoices([approved({}), approved({ currency: "EUR", totalGross: 100 }), approved({ paymentTracked: false }), approved({ kind: "CREDIT_NOTE" }), approved({ payment: {} })]);
    expect((await read()).figures).toMatchObject({ toPay: { count: 2, sums: [{ currency: "CZK", amount: 1210 }, { currency: "EUR", amount: 100 }] }, paymentNotTracked: 1, notInPohoda: 0 });
  });

  it("this month's decisions on differences, from the 1st in Prague", async () => {
    const decision = (at: string) => approved({ differenceDecision: { action: "ABSORB", at, amount: 50, currency: "CZK" } });
    invoices([decision("2026-11-30T22:59:00.000Z"), decision("2026-11-30T23:00:00.000Z")]);
    expect((await read()).thisMonth).toMatchObject({ month: "2026-12", absorbed: { count: 1, sums: [{ currency: "CZK", amount: 50 }] }, claimed: { count: 0 } });
  });

  it("a price change names the partner when it can, and leaves out an order sent again at the same price", async () => {
    const event = (id: string, after: number) => ({ id, at: new Date("2026-12-15T08:00:00Z"), tripId: null, consignmentId: "c", customerId: "h", byName: "Eva", payload: { reason: "", facts: { priceBefore: { total: 100, currency: "CZK" }, priceAfter: { total: after, currency: "CZK" } } } });
    vi.mocked(priceChangesAfterOrder).mockResolvedValue([event("a", 120), event("b", 100)] as never);
    vi.mocked(consignmentRepository.findMany).mockResolvedValue([{ id: "c", ref: "TCZ1" }] as never);
    vi.mocked(haulierNames).mockResolvedValueOnce(new Map([["h", "Bravo"]]));
    const a = await read();
    expect(a.attention.rows).toEqual([expect.objectContaining({ ref: "TCZ1", who: "Bravo" })]);
    expect(a.thisMonth.repriced).toBe(1);
    vi.mocked(haulierNames).mockRejectedValueOnce(new Error("down"));
    expect((await read()).attention.rows[0]).toMatchObject({ who: "" });
  });
});

describe("what could not be read", () => {
  it("is named and null, and the rest still answers", async () => {
    vi.mocked(haulierInvoiceService.forMoney).mockRejectedValue(new Error("down"));
    vi.mocked(exceptionRepository.forMoney).mockRejectedValue(new Error("down"));
    const a = await read();
    expect(a.figures).toMatchObject({ toPay: null, toApprove: null, creditOwed: null, exceptionCharged: null, notInPohoda: null, monthEnd: { month: "2026-12" } });
    expect(a.signals).toMatchObject({ overdue: null, notInPohoda: null, exceptionCharged: null, internalMonth: { count: 0 } });
    expect(a.notKnown).toHaveLength(2);
  });

  it("the month's accrual is the stored one once it is closed", async () => {
    vi.mocked(accrualMonthRepository.find).mockResolvedValueOnce({ rows: [{ amount: 100, currency: "CZK", invoice: null }], unpriced: [{}] } as never);
    expect((await read()).figures.monthEnd).toMatchObject({ month: "2026-12", closed: true, unpriced: 1, noInvoice: { count: 1, sums: [{ currency: "CZK", amount: 100 }] } });
    expect(reportsRepository.accrualSources).not.toHaveBeenCalled();
  });

  it("without the claims only the credit owed is unknown; a list cut short is said", async () => {
    invoices([approved({})], { claimsRead: false, cut: true });
    const a = await read();
    expect([a.figures.creditOwed, a.signals.creditOwed, a.figures.toPay?.count]).toEqual([null, null, 1]);
    expect(a.notKnown).toHaveLength(2);
  });
});

describe("the jobs' invoices, for Shipments → Managers → Money", () => {
  const [a, b] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];

  it("asks for each real id once, and tells an invoice on two jobs on both", async () => {
    const late = approved({ daysOverdue: 3 });
    vi.mocked(haulierInvoiceService.unsettledOfJobs).mockResolvedValue(new Map([[a, [late]], [b, [late, approved({ status: "BLOCKED" })]]]) as never);
    const { jobs, holidaysRead } = await truckingManagersMoneyService.forJobs("c1", "m1", [a, ` ${a.toUpperCase()} `, b, "not-a-job"], NOW);
    expect(haulierInvoiceService.unsettledOfJobs).toHaveBeenCalledWith("c1", [a, b]);
    expect(jobs).toEqual([expect.objectContaining({ shipmentId: a, overdue: 1, blocked: 0 }), expect.objectContaining({ shipmentId: b, overdue: 1, blocked: 1 })]);
    expect(holidaysRead).toBe(true);
  });

  it("says when the company's holidays could not be read: what waits for approval was counted on weekends and public holidays only (review of system-29)", async () => {
    vi.mocked(haulierInvoiceService.unsettledOfJobs).mockResolvedValue(new Map([[a, [approved({ daysOverdue: 3 })]]]) as never);
    vi.mocked(czHolidays).mockRejectedValueOnce(new Error("down"));
    expect(await truckingManagersMoneyService.forJobs("c1", "m1", [a], NOW)).toEqual({ jobs: [expect.objectContaining({ shipmentId: a, overdue: 1 })], holidaysRead: false });
    // Nothing to judge: nothing was read, nothing is missing.
    vi.mocked(haulierInvoiceService.unsettledOfJobs).mockResolvedValue(new Map());
    expect(await truckingManagersMoneyService.forJobs("c1", "m1", [a], NOW)).toEqual({ jobs: [], holidaysRead: true });
  });
});

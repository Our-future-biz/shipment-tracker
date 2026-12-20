import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

// Closing a month's haulier accrual (Owl Council 4, F8): who may and when, what is stored, that the app does it on the 3rd
// working day, and that a closed month stays as it was. The table itself is tests/db/monthEnd.db.test.ts.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ customers: { _internalHaulierList: vi.fn(async () => ({ hauliers: [{ id: "h9", companyName: "Partner" }] })) } }));
vi.mock("../../../lib/outbox/serviceIdentity", () => ({ serviceActor: vi.fn(async (companyID: string) => ({ userID: "svc", companyID, role: "admin" })) }));
vi.mock("../db/db", () => ({ inTx: (work: (tx: unknown) => Promise<unknown>) => work({}) }));
vi.mock("../lib/czHolidays", () => ({ czHolidays: vi.fn(async () => ["2027-01-01"]) }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Eva") }));
const months = vi.hoisted(() => ({ find: vi.fn(), insert: vi.fn(), companiesToClose: vi.fn() }));
vi.mock("../repositories/accrualMonth.repository", () => ({ accrualMonthRepository: months }));
const events = vi.hoisted(() => ({ appendEvent: vi.fn() }));
vi.mock("../repositories/event.repository", () => events);
const reports = vi.hoisted(() => ({ accrualSources: vi.fn() }));
vi.mock("../repositories/reports.repository", () => ({ reportsRepository: reports }));

import { accrualMonthService } from "../services/accrualMonth.service";

const manager = { userID: "m1", companyID: "c1", role: "manager" } as never;
const NOW = new Date("2027-01-04T09:00:00Z");
const source = (over: object = {}) => ({
  kind: "TRIP", id: "t1", ref: "LCZ1", haulierId: "h1", haulierName: "Bravo", buy: { total: 9_000, currency: "CZK", totalCzk: 9_000 }, cancelledAt: null, charges: null, extras: [],
  doneAt: new Date("2026-12-20T10:00:00Z"), consignmentRef: "TCZ1", jobNumber: "J1", shipmentId: "s1", internal: false, invoice: null, ...over,
});
const stored = () => months.insert.mock.calls.at(-1)![1];

beforeEach(() => {
  vi.clearAllMocks();
  months.find.mockResolvedValue(null);
  months.insert.mockImplementation(async (_tx: unknown, v: object) => v);
  months.companiesToClose.mockResolvedValue(["c1"]);
  reports.accrualSources.mockResolvedValue([source(), source({ id: "t2", ref: "LCZ2", buy: null, haulierId: "h9", haulierName: "" })]);
});

describe("Close month", () => {
  it("stores the list, the sums, what had no price, who and when, and says so in the history", async () => {
    await accrualMonthService.close(manager, "2026-12", NOW);
    expect(stored()).toMatchObject({ companyId: "c1", month: "2026-12", monthEnd: "2026-12-31", closedBy: "Eva", closedByUserId: "m1", totals: { czk: 9_000 } });
    expect([stored().rows.map((r: { ref: string }) => r.ref), stored().unpriced]).toEqual([["LCZ1"], [expect.objectContaining({ ref: "LCZ2", haulierName: "Partner" })]]);
    expect(events.appendEvent).toHaveBeenCalledWith(expect.anything(), "c1", expect.objectContaining({ kind: "accrual_month_closed", byUserId: "m1", payload: expect.objectContaining({ facts: { month: "2026-12" } }) }));
  });

  it("is a manager's, of a month that is over, once", async () => {
    await expect(accrualMonthService.close({ userID: "u", companyID: "c1", role: "user" } as never, "2026-12", NOW)).rejects.toMatchObject({ code: "permission_denied" });
    await expect(accrualMonthService.close(manager, "2027-01", NOW)).rejects.toMatchObject({ code: "failed_precondition" });
    await expect(accrualMonthService.close(manager, "December", NOW)).rejects.toMatchObject({ code: "invalid_argument" });
    months.insert.mockResolvedValueOnce(null);
    await expect(accrualMonthService.close(manager, "2026-12", NOW)).rejects.toMatchObject({ code: "aborted" });
    expect(events.appendEvent).not.toHaveBeenCalled();
    months.find.mockResolvedValue({ month: "2026-12" });
    await expect(accrualMonthService.close(manager, "2026-12", NOW)).rejects.toMatchObject({ code: "failed_precondition" });
  });
});

describe("the app", () => {
  it("closes last month on its 3rd working day, not before; one company that fails does not stop the next", async () => {
    // 1 January is a holiday and 2-3 a weekend: working days are the 4th, 5th and 6th.
    expect(await accrualMonthService.closeDue(new Date("2027-01-05T19:00:00Z"))).toMatchObject({ closed: 0 });
    months.companiesToClose.mockResolvedValue(["bad", "c1"]);
    reports.accrualSources.mockImplementation(async (company: string) => {
      if (company === "bad") throw new Error("down");
      return [source()];
    });
    const missed: string[] = [];
    expect(await accrualMonthService.closeDue(new Date("2027-01-06T19:00:00Z"), missed)).toEqual({ closed: 1, companies: 2 });
    expect(missed).toEqual(["bad"]);
    expect(stored()).toMatchObject({ companyId: "c1", month: "2026-12", closedBy: "the app", closedByUserId: null });
  });
});

describe("a closed month", () => {
  const closed = () => ({ rows: [{ kind: "TRIP", id: "t1", ref: "LCZ1", haulierName: "Bravo", doneOn: "2026-12-20", consignmentRef: "TCZ1", jobNumber: "J1", amount: 9_000, currency: "CZK", amountCzk: 9_000, invoice: null }], totals: { byCurrency: [{ currency: "CZK", amount: 9_000 }], czk: 9_000, byState: [] }, unpriced: [], closedAt: NOW, closedBy: "Eva", closedByUserId: "m1" });
  it("is shown as stored, each row with where it stands now", async () => {
    months.find.mockResolvedValue(closed());
    reports.accrualSources.mockResolvedValue([source({ buy: { total: 1, currency: "CZK", totalCzk: 1 }, invoice: { number: "FV1", approved: false, amount: 1, currency: "CZK" } })]);
    expect(await accrualMonthService.of("c1", "2026-12", "2026-12-31")).toMatchObject({ accruals: [{ amount: 9_000, invoice: null, now: "WAITING" }], closed: { by: "Eva", byApp: false } });
  });

  it("goes to Excel as stored; an open one is named as not closed", async () => {
    months.find.mockResolvedValue(closed());
    const file = await accrualMonthService.exportMonth("c1", "2026-12", NOW);
    expect(file.fileName).toBe("haulier-accrual-2026-12.xlsx");
    expect(reports.accrualSources).not.toHaveBeenCalled();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(file.fileBase64, "base64") as never);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["To accrue", "Sums", "Without a price"]);
    expect(JSON.stringify(wb.getWorksheet("To accrue")!.getRow(2).values)).toContain("LCZ1");
    months.find.mockResolvedValue(null);
    expect((await accrualMonthService.exportMonth("c1", "2026-12", NOW)).fileName).toBe("haulier-accrual-2026-12-not-closed.xlsx");
  });
});

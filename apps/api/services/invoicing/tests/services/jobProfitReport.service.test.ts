import { beforeEach, describe, expect, it, vi } from "vitest";

// Who gets which jobs in Job Profit (owner's decision, 22 Dec 2026), against stand-ins for the repositories
// and the other services: the rule is asked on the server, whatever the menu shows.
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
const costs = vi.hoisted(() => ({ listByShipmentIds: vi.fn() }));
vi.mock("../../repositories/invoiceCost.repository", () => ({ invoiceCostRepository: costs }));
const selling = vi.hoisted(() => ({ listByShipmentIds: vi.fn() }));
vi.mock("../../repositories/sellingCost.repository", () => ({ sellingCostRepository: selling }));
const invoices = vi.hoisted(() => ({ documentedSellingRows: vi.fn() }));
vi.mock("../../repositories/invoice.repository", () => ({ invoiceRepository: invoices }));
const clients = vi.hoisted(() => ({ usersList: vi.fn(), departmentList: vi.fn(), shipmentList: vi.fn(), fxAverages: vi.fn() }));
vi.mock("~encore/clients", () => ({
  auth: { usersList: clients.usersList, departmentList: clients.departmentList },
  shipments: { shipmentList: clients.shipmentList },
  fx: { fxAverages: clients.fxAverages },
}));

// What no shipment carries of the master jobs' costs has its own tests (masterJobMoney.db.test.ts); here, who sees it.
const masters = vi.hoisted(() => ({ withCosts: vi.fn(), money: vi.fn() }));
vi.mock("../../repositories/masterJobCost.repository", () => ({ masterJobCostRepository: { masterJobsWithCosts: masters.withCosts } }));
vi.mock("../../services/masterJobCostStates.service", () => ({ moneyOfMasterJobs: masters.money }));

import { jobProfitReportService } from "../../services/jobProfitReport.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const actor = (role: string) => ({ userID: "u1", companyID: COMPANY, role });
const job = (id: string, salesPerson: string, status = "Billing") => ({ id, jobNumber: id, customer: "Alfa", tradeDirection: "Import", actualArrival: "2026-11-09", salesPerson, status });
const inDepartment = (name: string | null) => {
  clients.usersList.mockResolvedValue({ users: [{ id: "u1", email: "Jana@alfa.cz", displayName: "Jana", role: "user", departmentId: name === null ? null : "d1" }] });
  clients.departmentList.mockResolvedValue({ departments: [{ id: "d1", name }] });
};
const report = (role: string) => jobProfitReportService.build(actor(role), "2026-11", "2026-11");

beforeEach(() => {
  vi.clearAllMocks();
  const data = [job("MINE", "jana@alfa.cz"), job("OLD", "jana@alfa.cz — Jana"), job("PETR", "petr@alfa.cz"), job("NOBODY", ""), job("CANCELLED", "petr@alfa.cz", "Cancelled Shipment")];
  clients.shipmentList.mockResolvedValue({ data, pagination: { total: data.length } });
  clients.fxAverages.mockResolvedValue({ periods: [] });
  costs.listByShipmentIds.mockResolvedValue([]);
  selling.listByShipmentIds.mockResolvedValue([]);
  invoices.documentedSellingRows.mockResolvedValue({ billed: new Set(), credited: new Set() });
  inDepartment(null);
  masters.withCosts.mockResolvedValue(["mj"]);
  masters.money.mockResolvedValue([
    {
      masterJob: { id: "mj", mczNumber: "MCZ00000001", tradeDirection: "Import", estimatedDeparture: null, actualDeparture: null, estimatedArrival: null, actualArrival: "2026-11-20", houses: [] },
      leftOver: [{ lineId: "l", category: "ocean_freight", description: "", amount: "1500.00", currency: "CZK", estimate: false, why: "nobody" }],
    },
  ]);
});

describe("jobProfitReportService.build", () => {
  it("gives a manager every job, the cancelled one listed but in no number of jobs", async () => {
    const all = await report("manager");
    expect(all.scope).toBe("all");
    expect(all.rows.map((r) => r.jobNumber).sort()).toEqual(["CANCELLED", "MINE", "NOBODY", "OLD", "PETR"]);
    expect(all.months.map((m) => m.jobs)).toEqual([4]);
    expect(clients.usersList).not.toHaveBeenCalled();
    expect(all.masterCosts).toEqual([expect.objectContaining({ masterJobId: "mj", month: "2026-11", costCzk: 1500, why: ["nobody"] })]);
    // Beside the jobs' own figures, never in them.
    expect(all.months[0]).toMatchObject({ costCzk: 0, profitCzk: 0, masterCostCzk: 1500 });
  });

  it("works out the master jobs of the months asked only, and those without a date", async () => {
    await report("manager");
    const wanted = masters.money.mock.calls[0]![2] as (m: object) => boolean;
    const at = (day: string | null) => ({ tradeDirection: "Import", estimatedDeparture: null, actualDeparture: null, estimatedArrival: null, actualArrival: day });
    expect(["2026-11-05", "2020-01-05", null].map((day) => wanted(at(day)))).toEqual([true, false, true]);
  });

  it("has a month for what no shipment carries though no job falls in it", async () => {
    clients.shipmentList.mockResolvedValue({ data: [], pagination: { total: 0 } });
    expect((await report("manager")).months).toEqual([expect.objectContaining({ month: "2026-11", jobs: 0, masterCostCzk: 1500 })]);
  });

  it("gives Sales only the jobs naming them as Sales Person, and reads the money of no other", async () => {
    inDepartment("Sales");
    const own = await report("user");
    expect(own.scope).toBe("own");
    expect(own).toMatchObject({ masterCosts: [], masterCostsUndated: 0 });
    expect(masters.withCosts).not.toHaveBeenCalled();
    expect(own.rows.map((r) => r.jobNumber).sort()).toEqual(["MINE", "OLD"]);
    for (const read of [costs.listByShipmentIds, selling.listByShipmentIds]) expect(read).toHaveBeenCalledWith(COMPANY, ["MINE", "OLD"]);
  });

  it("refuses Operations and a user with no department, reading no job", async () => {
    for (const department of ["Operations", null]) {
      inDepartment(department);
      await expect(report("user")).rejects.toMatchObject({ code: "permission_denied", message: "Job Profit is for managers, and for Sales with their own jobs" });
    }
    expect(clients.shipmentList).not.toHaveBeenCalled();
  });

  it("shows nothing while who the user is can't be read", async () => {
    clients.usersList.mockRejectedValue(new Error("auth is down"));
    await expect(report("user")).rejects.toThrow("auth is down");
    expect(clients.shipmentList).not.toHaveBeenCalled();
  });
});

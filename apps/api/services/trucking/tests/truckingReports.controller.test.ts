import { beforeEach, describe, expect, it, vi } from "vitest";

// The Encore runtime isn't loaded under vitest: api() hands back the handler.
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
const auth = vi.hoisted(() => ({ role: "user" }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "co", role: auth.role }) }));
vi.mock("../services/reports.service", () => ({ reportsService: { reportFor: vi.fn(async () => ({})), exportReport: vi.fn(async () => ({})), monthEnd: vi.fn(async () => ({})) } }));

import { truckingMonthEnd, truckingReport, truckingReportExport } from "../controllers/truckingReports.controller";
import { reportsService } from "../services/reports.service";

const call = <T>(endpoint: unknown, req: T) => (endpoint as (r: T) => Promise<unknown>)(req);

// Council Outlay 16, D20: margin, department result and month-end for managers only.
describe("Trucking → Reports by role", () => {
  beforeEach(() => vi.clearAllMocks());

  it("refuses the month-end to anyone but a manager", async () => {
    auth.role = "user";
    await expect(call(truckingMonthEnd, { month: "2026-11" })).rejects.toMatchObject({ code: "permission_denied", message: "Only a manager can see Trucking's month-end" });
    expect(reportsService.monthEnd).not.toHaveBeenCalled();
    auth.role = "manager";
    await call(truckingMonthEnd, { month: "2026-11" });
    expect(reportsService.monthEnd).toHaveBeenCalledWith("co", "2026-11");
  });

  it("answers the report and its export as the signed-in role may see them", async () => {
    auth.role = "user";
    const q = { from: "2026-11-01", to: "2026-11-30" };
    await call(truckingReport, q);
    await call(truckingReportExport, q);
    expect(reportsService.reportFor).toHaveBeenCalledWith("co", "user", q);
    expect(reportsService.exportReport).toHaveBeenCalledWith("co", "user", q);
  });
});

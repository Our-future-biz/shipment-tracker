import { beforeEach, describe, expect, it, vi } from "vitest";

// GET /trucking/managers-result (Owl Council 4, K28): managers only, and what was not measured is never a 0.
const auth = vi.hoisted(() => ({ role: "manager" }));
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: auth.role }) }));
vi.mock("../services/managersCockpit.service", () => ({ truckingManagersCockpitService: {} }));
vi.mock("../services/managersAudit.service", () => ({ lastDays: () => "the audit's days" }));
vi.mock("../repositories/event.repository", () => ({ marginsApproved: vi.fn(async () => ({ consignments: 4, marginCzk: -4700 })) }));
vi.mock("../services/reports.service", () => ({ reportsService: { headline: vi.fn() } }));

import { truckingManagersResult } from "../controllers/truckingManagersCockpit.controller";
import { firstAttemptKpi, marginKpi, onTimeKpi, type DeliveredGroup } from "../lib/reportCalc";
import { marginsApproved } from "../repositories/event.repository";
import { reportsService } from "../services/reports.service";

const read = () => (truckingManagersResult as unknown as () => ReturnType<typeof truckingManagersResult>)().then((r) => r.result);
const period = { from: "2026-12-13", to: "2026-12-19" };
const group = (over: object): DeliveredGroup =>
  ({ scope: "FTL", serviceLevel: "D1", internal: false, delivered: 4, promised: 4, onTime: 3, failed: 1, margined: 4, marginSellCzk: 1000, marginBuyCzk: 900, belowFloor: 0, ...over }) as unknown as DeliveredGroup;
const headline = (groups: DeliveredGroup[]) =>
  vi.mocked(reportsService.headline).mockResolvedValue({ period, delivered: groups.reduce((n, g) => n + g.delivered, 0), onTime: onTimeKpi(groups, new Map()), firstAttempt: firstAttemptKpi(groups, []), margin: marginKpi(groups) });

beforeEach(() => {
  auth.role = "manager";
  headline([group({})]);
});

describe("the result line", () => {
  it("is for managers", async () => {
    auth.role = "user";
    await expect(read()).rejects.toMatchObject({ code: "permission_denied" });
  });

  it("gives Reports' figures of the last 7 days, and what was approved below the floor in the audit's", async () => {
    expect(await read()).toMatchObject({ ...period, delivered: 4, marginCzk: 100, marginPercent: 10, belowFloor: { consignments: 4, marginCzk: -4700 } });
    expect(marginsApproved).toHaveBeenCalledWith("c1", "the audit's days");
  });

  it("says nothing was measured when nothing was delivered", async () => {
    headline([]);
    expect(await read()).toMatchObject({ delivered: 0, marginCzk: null, marginPercent: null, onTimePercent: null, firstAttemptPercent: null });
  });
});

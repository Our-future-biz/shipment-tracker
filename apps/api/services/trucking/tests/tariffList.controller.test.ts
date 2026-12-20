import { describe, expect, it, vi } from "vitest";

// The tariffs list says "Ends soon" by the server's number of days (re-review of system-29): the page has none of its own.
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: "user" }) }));
vi.mock("../services/tariff.service", () => ({ tariffService: { list: vi.fn(async () => []) } }));

import { truckingTariffList } from "../controllers/truckingTariffList.controller";
import { LIST_WARN_DAYS } from "../lib/truckingBell";
import { tariffService } from "../services/tariff.service";

describe("the tariffs list", () => {
  it("comes with the days within which a version's end is said, the bell's and the managers' own", async () => {
    const list = truckingTariffList as unknown as (req: object) => Promise<{ tariffs: unknown[]; endsSoonDays: number }>;
    expect(await list({ side: "SELL" })).toEqual({ tariffs: [], endsSoonDays: LIST_WARN_DAYS });
    expect(tariffService.list).toHaveBeenCalledWith("c1", { side: "SELL", ownerCustomerId: undefined });
    expect(LIST_WARN_DAYS).toBe(30);
  });
});

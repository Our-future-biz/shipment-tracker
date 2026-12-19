import { beforeEach, describe, expect, it, vi } from "vitest";

// The Encore runtime isn't loaded under vitest: api() hands back the handler.
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "co", role: "user" }) }));
vi.mock("../services/rate.service", () => ({ rateService: { rate: vi.fn(async () => ({ results: [] })), rateOffered: vi.fn(async () => ({ results: [] })) } }));

import { _internalTruckingRate } from "../controllers/_internalTruckingRate.controller";
import { truckingRate } from "../controllers/truckingRate.controller";
import { rateService } from "../services/rate.service";
import type { TruckingRateRequest } from "../interfaces/interfaces";

const call = _internalTruckingRate as unknown as (req: TruckingRateRequest & { quoteNumber?: string }) => Promise<unknown>;
const callPublic = truckingRate as unknown as (req: TruckingRateRequest) => Promise<unknown>;
const REQ = { fromPostcode: "11000", toPostcode: "60200", pickupDate: "2026-12-15", serviceLevels: ["D1"] } as unknown as TruckingRateRequest;

describe("Trucking's internal rating for Sales", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rates only the offered levels for Sales' road pricing (offeredOnly)", async () => {
    await call({ ...REQ, offeredOnly: true, quoteNumber: "Q1" });
    // With its quote: a lane nobody prices counts it once (Owl Council 4, F10).
    expect(rateService.rateOffered).toHaveBeenCalledWith("co", expect.objectContaining({ serviceLevels: ["D1"] }), "Q1");
    expect(rateService.rate).not.toHaveBeenCalled();
  });

  it("rates every named level for the nightly tariff check, even one switched off since", async () => {
    await call(REQ);
    expect(rateService.rate).toHaveBeenCalledWith("co", REQ);
    expect(rateService.rateOffered).not.toHaveBeenCalled();
  });
});

describe("POST /trucking/rate", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rates only the offered levels for the rate calculator and Sales' road pricing (offeredOnly)", async () => {
    await callPublic({ ...REQ, offeredOnly: true });
    expect(rateService.rateOffered).toHaveBeenCalledWith("co", expect.objectContaining({ serviceLevels: ["D1"] }));
    expect(rateService.rate).not.toHaveBeenCalled();
  });

  it("prices Plan trip's consignment on its own level, even one switched off since", async () => {
    await callPublic(REQ);
    expect(rateService.rate).toHaveBeenCalledWith("co", REQ);
    expect(rateService.rateOffered).not.toHaveBeenCalled();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

// The internal read of OS&D exceptions for Trucking's consignment page: every company's exceptions are read, with
// no switch asked. The Encore runtime isn't loaded: api() hands back the handler and the signed-in user comes from
// a stubbed getAuthData.
vi.mock("encore.dev/api", () => ({ api: (_opts: unknown, handler: unknown) => handler, APIError: {} }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: "user" }) }));
const { forShipments } = vi.hoisted(() => ({ forShipments: vi.fn() }));
vi.mock("./truckingExceptions.service", () => ({ truckingExceptionsService: { forShipments } }));
vi.mock("./truckingExpect.service", () => ({ truckingExpectService: {} }));

import { _internalWarehouseExceptionsForShipments } from "../controllers/_internalWarehouseTrucking.controller";

const run = _internalWarehouseExceptionsForShipments as unknown as (req: { shipmentIds: string[] }) => Promise<unknown>;
const S1 = "11111111-1111-4111-8111-111111111111";

describe("the internal exceptions-for-shipments read", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reads the exceptions of the caller's own company, with no switch asked", async () => {
    const exceptions = [{ id: "x1", shipmentId: S1, kind: "Damaged", pieces: 1, note: "", status: "open", createdAt: "" }];
    forShipments.mockResolvedValue(exceptions);
    await expect(run({ shipmentIds: [S1] })).resolves.toEqual({ exceptions });
    expect(forShipments).toHaveBeenCalledWith("c1", [S1]);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

// The internal read of OS&D exceptions for Trucking's consignment page (mock tests WHC-2364 / WHC-1096): a company
// still in Live gets nothing of the Concept's prototype records. The Encore runtime isn't loaded: api() hands back
// the handler and the signed-in user comes from a stubbed getAuthData.
vi.mock("encore.dev/api", () => ({ api: (_opts: unknown, handler: unknown) => handler, APIError: {} }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: "user" }) }));
const { forShipments, switched } = vi.hoisted(() => ({ forShipments: vi.fn(), switched: vi.fn() }));
vi.mock("./truckingExceptions.service", () => ({ truckingExceptionsService: { forShipments } }));
vi.mock("./truckingExpect.service", () => ({ truckingExpectService: {} }));
vi.mock("./warehouseSwitch.service", () => ({ warehouseSwitchService: { switched } }));
vi.mock("./switchOver", () => ({ TRIP_NOT_SWITCHED: "not switched" }));

import { _internalWarehouseExceptionsForShipments } from "../controllers/_internalWarehouseTrucking.controller";

const run = _internalWarehouseExceptionsForShipments as unknown as (req: { shipmentIds: string[] }) => Promise<unknown>;
const S1 = "11111111-1111-4111-8111-111111111111";

describe("the internal exceptions-for-shipments read", () => {
  beforeEach(() => vi.clearAllMocks());

  it("answers nothing, and reads no exception, for a company that is not switched to Warehouse Concept", async () => {
    switched.mockResolvedValue(false);
    await expect(run({ shipmentIds: [S1] })).resolves.toEqual({ exceptions: [] });
    expect(switched).toHaveBeenCalledWith("c1");
    expect(forShipments).not.toHaveBeenCalled();
  });

  it("reads the exceptions of the caller's own company once it is switched", async () => {
    switched.mockResolvedValue(true);
    const exceptions = [{ id: "x1", shipmentId: S1, kind: "Damaged", pieces: 1, note: "", status: "open", createdAt: "" }];
    forShipments.mockResolvedValue(exceptions);
    await expect(run({ shipmentIds: [S1] })).resolves.toEqual({ exceptions });
    expect(forShipments).toHaveBeenCalledWith("c1", [S1]);
  });
});

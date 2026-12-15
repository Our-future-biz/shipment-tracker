import { beforeEach, describe, expect, it, vi } from "vitest";

// The internal operations-facts read for Shipments → Managers (mock test WHC-2364): a company still in
// Live gets nothing of the Concept's prototype records. The Encore runtime isn't loaded: api() hands
// back the handler and the signed-in user comes from a stubbed getAuthData.
vi.mock("encore.dev/api", () => ({ api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: "manager" }) }));
const { forShipments, switched } = vi.hoisted(() => ({ forShipments: vi.fn(), switched: vi.fn() }));
vi.mock("./operationsFacts.service", () => ({ operationsFactsService: { forShipments } }));
vi.mock("./warehouseSwitch.service", () => ({ warehouseSwitchService: { switched } }));

import { _internalWarehouseOperationsFacts } from "../controllers/_internalOperationsFacts.controller";

const run = _internalWarehouseOperationsFacts as unknown as (req: { shipmentIds: string[] }) => Promise<unknown>;
const S1 = "11111111-1111-4111-8111-111111111111";

describe("the internal operations-facts read", () => {
  beforeEach(() => vi.clearAllMocks());

  it("answers nothing, and reads no record, for a company that is not switched to Warehouse Concept", async () => {
    switched.mockResolvedValue(false);
    await expect(run({ shipmentIds: [S1] })).resolves.toEqual({ shipments: [], notKnown: [] });
    expect(switched).toHaveBeenCalledWith("c1");
    expect(forShipments).not.toHaveBeenCalled();
  });

  it("reads the facts of the caller's own company once it is switched", async () => {
    switched.mockResolvedValue(true);
    const facts = { shipments: [{ shipmentId: S1 }], notKnown: [] };
    forShipments.mockResolvedValue(facts);
    await expect(run({ shipmentIds: [S1] })).resolves.toBe(facts);
    expect(forShipments).toHaveBeenCalledWith("c1", [S1]);
  });
});

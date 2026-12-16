import { beforeEach, describe, expect, it, vi } from "vitest";

// The internal operations-facts read for Shipments → Managers: every company's facts are read, with
// no switch asked. The Encore runtime isn't loaded: api() hands back the handler and the signed-in
// user comes from a stubbed getAuthData.
vi.mock("encore.dev/api", () => ({ api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: "manager" }) }));
const { forShipments } = vi.hoisted(() => ({ forShipments: vi.fn() }));
vi.mock("./operationsFacts.service", () => ({ operationsFactsService: { forShipments } }));

import { _internalWarehouseOperationsFacts } from "../controllers/_internalOperationsFacts.controller";

const run = _internalWarehouseOperationsFacts as unknown as (req: { shipmentIds: string[] }) => Promise<unknown>;
const S1 = "11111111-1111-4111-8111-111111111111";

describe("the internal operations-facts read", () => {
  beforeEach(() => vi.clearAllMocks());

  it("reads the facts of the caller's own company, with no switch asked", async () => {
    const facts = { shipments: [{ shipmentId: S1 }], notKnown: [] };
    forShipments.mockResolvedValue(facts);
    await expect(run({ shipmentIds: [S1] })).resolves.toBe(facts);
    expect(forShipments).toHaveBeenCalledWith("c1", [S1]);
  });
});

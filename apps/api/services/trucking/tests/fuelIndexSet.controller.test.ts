import { describe, expect, it, vi } from "vitest";

// The Encore runtime isn't loaded under vitest: api() hands back the handler, and the signed-in user
// comes from a stubbed getAuthData - a plain user of the pilot.
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "co", role: "user" }) }));
vi.mock("../repositories/fuelIndex.repository", () => ({ fuelIndexRepository: { list: vi.fn(async () => []), set: vi.fn() } }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "") }));

import { truckingFuelIndexSet } from "../controllers/truckingFuelIndex.controller";

const call = truckingFuelIndexSet as unknown as (req: { month: string; percent: number }) => Promise<unknown>;

describe("a plain user setting the fuel index (TRC-1862)", () => {
  it("is refused with the fuel index's own sentence, not the generic one", async () => {
    await expect(call({ month: "2027-03", percent: 9 })).rejects.toMatchObject({ code: "permission_denied", message: "Only a manager can set the fuel index" });
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

// The Encore runtime isn't loaded under vitest: api() hands back the handler.
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
const auth = vi.hoisted(() => ({ role: "user" }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "co", role: auth.role }) }));
vi.mock("../services/haulier.service", () => ({ haulierService: { openWorkList: vi.fn(async () => []), block: vi.fn(), unblock: vi.fn() } }));

import { truckingHaulierOpenWork } from "../controllers/truckingHaulierBlock.controller";
import { haulierService } from "../services/haulier.service";

const call = <T>(endpoint: unknown, req: T) => (endpoint as (r: T) => Promise<unknown>)(req);

// The list serves the block dialog, which is a manager's (Council Outlay 16, F3).
describe("a haulier's open work for the block dialog", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is refused to anyone but a manager, and read in the caller's company", async () => {
    auth.role = "user";
    await expect(call(truckingHaulierOpenWork, { customerId: "h1" })).rejects.toMatchObject({ code: "permission_denied", message: "Only a manager can see what a block leaves running" });
    expect(haulierService.openWorkList).not.toHaveBeenCalled();
    for (const role of ["manager", "admin", "superadmin"]) {
      auth.role = role;
      expect(await call(truckingHaulierOpenWork, { customerId: "h1" })).toEqual({ work: [] });
    }
    expect(haulierService.openWorkList).toHaveBeenCalledWith("co", "h1");
  });
});

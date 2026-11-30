import { beforeEach, describe, expect, it, vi } from "vitest";

// The main search's endpoint itself (Test Council W12): the Encore runtime isn't loaded, api() hands
// back the handler and the signed-in user comes from a stubbed getAuthData. Whether the company is
// switched is the service's guard's (encore.service.ts, conceptGuardCall.test.ts); this is the
// endpoint's own role check.
const signedIn = vi.hoisted(() => ({ role: "superadmin" }));
vi.mock("encore.dev/api", () => ({
  api: (_opts: unknown, handler: unknown) => handler,
  APIError: {
    permissionDenied: (msg: string) => Object.assign(new Error(msg), { code: "permission_denied" }),
    unauthenticated: (msg: string) => Object.assign(new Error(msg), { code: "unauthenticated" }),
  },
}));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: signedIn.role }) }));
const search = vi.hoisted(() => vi.fn(async () => ({ items: [], total: 0 })));
vi.mock("../services/gateSearch.service", () => ({ searchGateRecords: search }));

import { searchWarehouseConcept } from "../controllers/gateSearch.controller";

const run = searchWarehouseConcept as unknown as (req: { q: string; limit?: number }) => Promise<unknown>;

describe("the main search's Warehouse Concept endpoint", () => {
  beforeEach(() => vi.clearAllMocks());

  it("answers a superadmin and a switched company's admins, managers and users, in their own company", async () => {
    for (const role of ["superadmin", "admin", "manager", "user"]) {
      signedIn.role = role;
      await expect(run({ q: "WCZ2026000003", limit: 5 }), role).resolves.toEqual({ items: [], total: 0 });
      expect(search).toHaveBeenLastCalledWith("c1", expect.any(String), expect.any(Number));
    }
  });

  it("refuses a warehouse account before anything is searched", async () => {
    signedIn.role = "warehouse";
    await expect(run({ q: "WCZ2026000003", limit: 5 })).rejects.toMatchObject({ code: "permission_denied" });
    expect(search).not.toHaveBeenCalled();
  });
});

import { describe, expect, it, vi } from "vitest";

// Council Outlay 16, F13: a plain user is told who may do it ("Only a manager can …") and not the
// generic "You do not have permission…", through the real endpoints. Nothing is read or written.
const untouched = vi.hoisted(() => () =>
  new Proxy(
    {},
    {
      get: (_target, key) => {
        throw new Error(`reached past the role check: ${String(key)}`);
      },
    },
  ),
);
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: "user" }) }));
vi.mock("../db/db", () => ({ db: untouched(), inTx: vi.fn() }));

vi.mock("~encore/clients", () => ({ customers: untouched(), auth: untouched(), shipments: untouched(), holidays: untouched() }));
vi.mock("../storage/documentBucket", () => ({ truckingDocumentBucket: untouched() }));

import { truckingHaulierApprovalCheck, truckingHaulierApprove, truckingHaulierVatCheck } from "../controllers/truckingHaulierApproval.controller";
import { truckingHaulierBlock, truckingHaulierUnblock } from "../controllers/truckingHaulierBlock.controller";
import { truckingRetentionRun } from "../controllers/truckingSettings.controller";

const call = (endpoint: unknown, req: unknown) => (endpoint as (r: unknown) => Promise<unknown>)(req);

const haulier = { customerId: "00000000-0000-4000-8000-000000000001", version: 1, reason: "Insurance ended" };

describe("what a plain user is told", () => {
  it.each([
    ["approve a haulier", truckingHaulierApprove],
    ["approve a haulier", truckingHaulierApprovalCheck],
    ["check the VAT register", truckingHaulierVatCheck],
    ["block a haulier", truckingHaulierBlock],
    ["unblock a haulier", truckingHaulierUnblock],
    ["clear old personal data", truckingRetentionRun],
  ])("only a manager can %s", async (what, endpoint) => {
    await expect(call(endpoint, haulier)).rejects.toMatchObject({ code: "permission_denied", message: `Only a manager can ${what}` });
  });
});

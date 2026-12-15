import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock test WHC-2132: the settings PATCH hands every supplier e-mail type it was sent to the service,
// whose check refuses an unknown one ("Unknown message type") - none is dropped on the way. The Encore
// runtime isn't loaded: api() hands back the handler; the service is replaced.
vi.mock("encore.dev/api", () => ({ api: (_o: unknown, h: unknown) => h, APIError: {} }));
vi.mock("../../../lib/rbac", () => ({ requireRole: () => ({ userID: "u1", companyID: "c1", role: "manager" }) }));
vi.mock("~encore/auth", () => ({ getAuthData: () => ({ userID: "u1", companyID: "c1", role: "manager" }) }));
const { update } = vi.hoisted(() => ({ update: vi.fn(async () => ({ version: 2 })) }));
vi.mock("./settings.service", () => ({ settingsService: { update } }));

import { warehouseSettingsUpdate } from "../controllers/settings.controller";

const run = warehouseSettingsUpdate as unknown as (req: unknown) => Promise<unknown>;

describe("the warehouse settings PATCH", () => {
  beforeEach(() => vi.clearAllMocks());

  it("passes an unknown supplier e-mail type on to the service's check, beside the known ones", async () => {
    const invoice = { enabled: false, to: [], cc: [] };
    const vgm = { enabled: true, to: ["a@example.com"], cc: [] };
    await run({ expectedVersion: 1, supplierEmail: { vgm, invoice } });
    expect(update).toHaveBeenCalledWith("c1", "u1", "manager", 1, { supplierEmail: { vgm, invoice }, docks: undefined, tolerancePct: undefined });
  });
});

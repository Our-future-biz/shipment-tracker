import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock test WHC-2132: a supplier e-mail type the settings do not know is refused by the service ("Unknown message
// type"), beside known ones too, and nothing of that save is kept. The controller passes the types it is sent on as
// a map; Encore's request decoding is not run here, so this tests the service's own check. Its reads are replaced:
// no database, no Encore runtime.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("../../../lib/email", () => ({ emailConfigured: () => false }));
const { find, save } = vi.hoisted(() => ({ find: vi.fn(async () => null), save: vi.fn() }));
vi.mock("../repositories/settings.repository", () => ({ settingsRepository: { find, save } }));
vi.mock("./users", () => ({ isManager: (role: string) => ["superadmin", "admin", "manager"].includes(role), userName: vi.fn(async () => "Eva") }));

import { settingsService } from "./settings.service";

describe("a supplier e-mail type the warehouse settings do not know", () => {
  beforeEach(() => vi.clearAllMocks());

  it("is refused with the types there are, and the known one sent beside it is not saved either", async () => {
    const vgm = { enabled: true, to: ["ops@supplier.cz"], cc: [] };
    const invoice = { enabled: false, to: [], cc: [] };
    await expect(settingsService.update("c1", "u1", "manager", 0, { supplierEmail: { vgm, invoice } as never })).rejects.toMatchObject({
      code: "invalid_argument",
      message: 'Unknown message type "invoice" — use vgm, survey, remeasurement',
    });
    expect(find).toHaveBeenCalledWith("c1");
    expect(save).not.toHaveBeenCalled();
  });
});

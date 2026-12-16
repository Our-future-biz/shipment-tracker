import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock test WHC-2062: a month that does not exist (?month=2026-13) is refused as not a month, instead of being
// answered with this month's list under the month typed. None asked is this month in Prague. Reads replaced: no
// database, no Encore runtime.
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("~encore/clients", () => ({}));
const { withEventKind, listForCompany } = vi.hoisted(() => ({ withEventKind: vi.fn(async () => []), listForCompany: vi.fn(async () => []) }));
vi.mock("../repositories/gateMovement.repository", () => ({ gateMovementRepository: { withEventKind } }));
vi.mock("../repositories/warehouseRecords.repository", () => ({ containerRepository: { listForCompany } }));
vi.mock("../repositories/stockCount.repository", () => ({ stockCountRepository: {} }));
vi.mock("../repositories/warehouseStock.repository", () => ({ stockLineRepository: {} }));
vi.mock("../repositories/shipmentOutbox.repository", () => ({ shipmentOutboxRepository: {} }));
vi.mock("../repositories/gateEventOutbox.repository", () => ({ gateEventOutboxRepository: {} }));
vi.mock("./shipmentOutbox.service", () => ({ STALE_PENDING_MINUTES: 30 }));

import { managersListsService, monthOf } from "./managersLists.service";

// 15 Dec 2026, 10:00 in Prague.
const NOW = new Date("2026-12-15T09:00:00Z");
const NOT_A_MONTH = { code: "invalid_argument", message: "Month must be YYYY-MM, 01–12" };

describe("the month of the Managers lists", () => {
  beforeEach(() => vi.clearAllMocks());

  it("takes a real month as asked, and none asked as this month in Prague", () => {
    expect(monthOf("2026-11", NOW)).toBe("2026-11");
    expect(monthOf("2026-01", NOW)).toBe("2026-01");
    expect(monthOf("", NOW)).toBe("2026-12");
    expect(monthOf(undefined, NOW)).toBe("2026-12");
  });

  it("refuses a month that is malformed or out of range", () => {
    for (const bad of ["2026-13", "2026-00", "2026-1", "abc", "2026-11-01"]) expect(() => monthOf(bad, NOW), bad).toThrow(expect.objectContaining(NOT_A_MONTH));
  });

  it("refuses the waivers and the gate-out overrides of ?month=2026-13, reading nothing", async () => {
    await expect(managersListsService.waivers("c1", "2026-13", NOW)).rejects.toMatchObject(NOT_A_MONTH);
    await expect(managersListsService.gateOutOverrides("c1", "2026-13", NOW)).rejects.toMatchObject(NOT_A_MONTH);
    expect(withEventKind).not.toHaveBeenCalled();
    expect(listForCompany).not.toHaveBeenCalled();
  });

  it("answers no month asked with this month's lists", async () => {
    await expect(managersListsService.waivers("c1", undefined, NOW)).resolves.toMatchObject({ month: "2026-12", rows: [] });
    await expect(managersListsService.gateOutOverrides("c1", "", NOW)).resolves.toMatchObject({ month: "2026-12", rows: [] });
  });
});

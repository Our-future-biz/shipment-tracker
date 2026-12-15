import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock test WHC-2062: a month that does not exist (?month=2026-13) is read as this month in Prague,
// as "abc" is, instead of failing on an impossible day. Reads replaced: no database, no Encore runtime.
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("encore.dev/api", () => ({ api: (_o: unknown, h: unknown) => h, APIError: {} }));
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

describe("the month of the Managers lists", () => {
  beforeEach(() => vi.clearAllMocks());

  it("takes a real month as asked, and anything else as this month in Prague", () => {
    expect(monthOf("2026-11", NOW)).toBe("2026-11");
    expect(monthOf("2026-01", NOW)).toBe("2026-01");
    for (const bad of ["2026-13", "2026-00", "2026-1", "abc", "", undefined]) expect(monthOf(bad, NOW), String(bad)).toBe("2026-12");
  });

  it("answers the waivers and the gate-out overrides of ?month=2026-13 for this month, without failing", async () => {
    await expect(managersListsService.waivers("c1", "2026-13", NOW)).resolves.toMatchObject({ month: "2026-12", rows: [] });
    await expect(managersListsService.gateOutOverrides("c1", "2026-13", NOW)).resolves.toMatchObject({ month: "2026-12", rows: [] });
  });
});

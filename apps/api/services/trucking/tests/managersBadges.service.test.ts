import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../services/managersMoney.service", () => ({ truckingManagersMoneyService: { money: vi.fn() } }));
vi.mock("../services/managersHauliers.service", () => ({ truckingManagersHauliersService: { hauliers: vi.fn() } }));

import type { Actor } from "../../../lib/rbac";
import { tabUrgent, truckingManagersBadgesService } from "../services/managersBadges.service";
import { truckingManagersHauliersService } from "../services/managersHauliers.service";
import { truckingManagersMoneyService } from "../services/managersMoney.service";

// Every tab of Trucking → Managers shows the Money and the Hauliers and prices badges: the browser reads them as two
// figures, not the two whole tabs.

const actor = { companyID: "c1", userID: "u1", role: "manager" } as Actor;
const NOW = new Date("2026-12-21T09:00:00Z");
const tab = (urgent: number, signals: Record<string, number | null> = { a: 1 }) => ({ signals, urgent: { total: urgent, rows: [] } }) as never;

beforeEach(() => vi.resetAllMocks());

describe("a tab's badge", () => {
  it("is its URGENT rows, and partial when a part of the tab was not read", () => {
    expect(tabUrgent({ signals: { a: 2, b: 0 }, urgent: { total: 3 } })).toEqual({ urgent: 3, partial: false });
    expect(tabUrgent({ signals: { a: 2, b: null }, urgent: { total: 0 } })).toEqual({ urgent: 0, partial: true });
  });
});

describe("the badges of Money and Hauliers and prices", () => {
  it("are the tabs' own figures, not narrowed to a signal", async () => {
    vi.mocked(truckingManagersMoneyService.money).mockResolvedValue(tab(3));
    vi.mocked(truckingManagersHauliersService.hauliers).mockResolvedValue(tab(1, { a: null }));
    expect(await truckingManagersBadgesService.badges(actor, NOW)).toEqual({ money: { urgent: 3, partial: false }, hauliers: { urgent: 1, partial: true } });
    expect(truckingManagersMoneyService.money).toHaveBeenCalledWith(actor, null, NOW);
    expect(truckingManagersHauliersService.hauliers).toHaveBeenCalledWith(actor, null, NOW);
  });

  it("names a tab that could not be read as not known, never 0, and still gives the other", async () => {
    vi.mocked(truckingManagersMoneyService.money).mockRejectedValue(new Error("database down"));
    vi.mocked(truckingManagersHauliersService.hauliers).mockResolvedValue(tab(0));
    expect(await truckingManagersBadgesService.badges(actor, NOW)).toEqual({ money: null, hauliers: { urgent: 0, partial: false } });
  });
});

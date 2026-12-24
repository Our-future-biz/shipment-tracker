import { beforeEach, describe, expect, it, vi } from "vitest";

// The page's figures over stand-ins for the fx tables.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("~encore/clients", () => ({ auth: { usersList: vi.fn(async () => ({ users: [] })) }, shipments: {} }));
vi.mock("../../../lib/superadminNames", () => ({ withSuperadminNames: async (names: unknown) => names }));
const cnb = vi.hoisted(() => ({ between: vi.fn(), datesWithAll: vi.fn(), currencies: vi.fn(async () => ["EUR", "USD"]), latestOnOrBefore: vi.fn(async () => []), latestValidDate: vi.fn(async () => "2026-10-13") }));
vi.mock("../repositories/cnbRate.repository", () => ({ cnbRateRepository: cnb }));
vi.mock("../repositories/cnbImportRun.repository", () => ({ cnbImportRunRepository: { recent: vi.fn(async () => []) } }));
const roe = vi.hoisted(() => ({ history: vi.fn(), addOnce: vi.fn() }));
vi.mock("../repositories/roeSetting.repository", () => ({ roeSettingRepository: roe }));
vi.mock("../services/fxAlert.service", () => ({ openAlerts: vi.fn(async () => []) }));
vi.mock("../services/fxImport.service", () => ({ BACKFILL_FROM: "2024-01-01" }));
vi.mock("../lib/dates", async (original) => ({
  ...(await original<typeof import("../lib/dates")>()),
  pragueToday: () => "2026-10-14",
  expectedLatestFixing: () => "2026-10-13",
}));

import { fixingDaysBetween } from "../lib/dates";
import { fxRatesService } from "../services/fxRates.service";

const change = (id: string, effectiveFrom: string, pct: string, createdAt: string) => ({ id, effectiveFrom, pct, note: "n", changedBy: "u", createdAt: new Date(createdAt) });

beforeEach(() => vi.clearAllMocks());

describe("the scheduled ROE % on the card", () => {
  it("is the last change made for the next day one takes effect", async () => {
    // As the repository lists them: the newest effective day first, then the latest change of the day.
    roe.history.mockResolvedValue([
      change("feb", "2026-11-01", "104", "2026-10-10T08:00:00Z"),
      change("corrected", "2026-10-20", "101", "2026-10-12T08:00:00Z"),
      change("wrong", "2026-10-20", "103", "2026-10-11T08:00:00Z"),
      change("now", "2026-10-01", "100", "2026-10-01T08:00:00Z"),
    ]);
    cnb.between.mockResolvedValue([]);
    const { scheduledRoe, sync } = await fxRatesService.overview("c", { currencies: ["EUR"] });
    expect(scheduledRoe).toMatchObject({ id: "corrected", pct: 101, scheduled: true });
    expect(sync.nextPullTime).toMatch(/^1[56]:[03]0$/);
  });
});

describe("a period's average", () => {
  const september = fixingDaysBetween("2026-01-01", "2026-10-13");
  const rowsOf = (days: string[]) => days.flatMap((validDate) => ["EUR", "USD"].map((currency) => ({ validDate, currency, amount: 1, rate: "24" })));

  it("is final only with every fixing of it stored", async () => {
    const days = september.filter((d) => d !== "2026-06-18");
    cnb.between.mockResolvedValue(rowsOf(days));
    cnb.datesWithAll.mockResolvedValue(days);
    const { periods } = await fxRatesService.averages(2026, false);
    const of = (key: string) => periods.find((p) => p.key === key);
    expect(of("2026-05")).toMatchObject({ final: true, missingDays: 0 });
    expect(of("2026-06")).toMatchObject({ final: false, missingDays: 1 });
    expect(of("2026-Q2")).toMatchObject({ final: false, missingDays: 1 });
    // The month still running misses nothing: its next fixings are not published yet.
    expect(of("2026-10")).toMatchObject({ final: false, missingDays: 0 });
  });
});

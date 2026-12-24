import { beforeEach, describe, expect, it, vi } from "vitest";

// What an import stores and reads again: the days missing behind the newest fixing (fault 253).
const cnb = vi.hoisted(() => ({ fetchDaily: vi.fn(), fetchYear: vi.fn() }));
const repo = vi.hoisted(() => ({ latestValidDate: vi.fn(), datesWithAll: vi.fn(), insertNew: vi.fn() }));
const runs = vi.hoisted(() => ({ start: vi.fn(async () => ({ id: "run-1" })), finish: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("../lib/cnb", async (original) => ({ ...(await original<typeof import("../lib/cnb")>()), ...cnb }));
vi.mock("../repositories/cnbRate.repository", () => ({ cnbRateRepository: repo }));
vi.mock("../repositories/cnbImportRun.repository", () => ({ cnbImportRunRepository: runs }));
vi.mock("../services/fxAlert.service", () => ({ resolveAlertsUpTo: vi.fn() }));

import { fixingDaysBetween, nextPull } from "../lib/dates";
import { INTERRUPTED, shownRun } from "../lib/importRun";
import { syncNow } from "../services/fxImport.service";
import type { CnbImportRunRecord } from "../schemas/cnbImportRun.schema";

const row = (validDate: string, currency = "EUR") => ({ validDate, currency, amount: 1, rate: 24, fixingNo: null });
const storedDays = fixingDaysBetween("2024-01-01", "2026-10-13");

beforeEach(() => {
  vi.clearAllMocks();
  repo.latestValidDate.mockResolvedValue("2026-10-13");
  repo.datesWithAll.mockResolvedValue(storedDays);
  repo.insertNew.mockImplementation(async (rows: unknown[]) => rows.length);
  cnb.fetchDaily.mockResolvedValue([row("2026-10-14")]);
  cnb.fetchYear.mockResolvedValue([]);
});

describe("an import", () => {
  it("reads only the day's list while no day is missing", async () => {
    await expect(syncNow("manual", undefined, true)).resolves.toMatchObject({ status: "ok", rowsAdded: 1 });
    expect(cnb.fetchYear).not.toHaveBeenCalled();
  });

  it("reads the year of a day missing among the stored ones again", async () => {
    repo.datesWithAll.mockResolvedValue(storedDays.filter((d) => d !== "2025-06-18"));
    cnb.fetchYear.mockResolvedValue([row("2025-06-18")]);
    await syncNow("manual", undefined, true);
    expect(cnb.fetchYear.mock.calls).toEqual([[2025]]);
    expect(repo.insertNew.mock.calls[0]![0]).toEqual(expect.arrayContaining([expect.objectContaining({ validDate: "2025-06-18" }), expect.objectContaining({ validDate: "2026-10-14" })]));
  });

  it("stores the day's fixing although the missing days could not be read, and says so", async () => {
    repo.datesWithAll.mockResolvedValue(storedDays.filter((d) => d !== "2025-06-18"));
    cnb.fetchYear.mockRejectedValue(new Error("ČNB answered 503 for /exrates/daily-year"));
    const res = await syncNow("manual", undefined, true);
    expect(repo.insertNew).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ status: "failed", rowsAdded: 1, error: expect.stringContaining("The days missing from 2025 could not be read") });
  });
});

describe("an import run the server never finished", () => {
  const run = (startedAt: Date, status = "running") => ({ id: "r", startedAt, status, error: "" }) as CnbImportRunRecord;
  const now = Date.parse("2026-10-14T13:30:00Z");
  it("reads as failed once no import can still be running", () => {
    expect(shownRun(run(new Date(now - 60_000)), now).status).toBe("running");
    expect(shownRun(run(new Date(now - 11 * 60_000)), now)).toMatchObject({ status: "failed", error: INTERRUPTED });
    expect(shownRun(run(new Date(now - 11 * 60_000), "ok"), now).status).toBe("ok");
  });
});

describe("when the tool asks ČNB next", () => {
  it("is today's next slot, else 15:00 of the next fixing day", () => {
    expect(nextPull(new Date("2026-12-23T08:00:00Z"))).toEqual({ date: "2026-12-23", time: "15:00" });
    expect(nextPull(new Date("2026-12-23T14:05:00Z"))).toEqual({ date: "2026-12-23", time: "15:30" });
    // After the last pull of 23 December: the holidays and the weekend have none.
    expect(nextPull(new Date("2026-12-23T15:30:00Z"))).toEqual({ date: "2026-12-28", time: "15:00" });
  });
});

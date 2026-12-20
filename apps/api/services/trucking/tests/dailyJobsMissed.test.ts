import { beforeEach, describe, expect, it, vi } from "vitest";

// The daily jobs that go company by company (retention, the accrual close): one company that fails is that company's,
// told to it alone (jobWatch), never the whole job stopping for every company. None of them done is no run at all.
vi.mock("encore.dev/api", async () => ({ ...(await import("../../../lib/tests/encoreApi.stub")), api: (_opts: unknown, handler: unknown) => handler }));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("../services/jobWatch.service", () => ({ runWatched: vi.fn() }));
vi.mock("../services/retention.service", () => ({ clearPersonalData: vi.fn() }));
vi.mock("../services/accrualMonth.service", () => ({ accrualMonthService: { closeDue: vi.fn() } }));

import { _cronTruckingAccrualMonth } from "../controllers/_cronTruckingAccrualMonth.controller";
import { _cronTruckingRetention } from "../controllers/_cronTruckingRetention.controller";
import { accrualMonthService } from "../services/accrualMonth.service";
import { runWatched } from "../services/jobWatch.service";
import { clearPersonalData } from "../services/retention.service";
import type { RetentionRun } from "../interfaces/interfaces";

const retention = _cronTruckingRetention as unknown as () => Promise<void>;
const accrual = _cronTruckingAccrualMonth as unknown as () => Promise<void>;
/** What the job's run answered the watch: the companies it missed. */
let answered: readonly string[] | void;
const RUN: RetentionRun = { at: "2026-12-18T02:00:00.000Z", by: "the daily job", consignments: 0, trips: 0, events: 0, sessions: 0, updates: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  answered = undefined;
  vi.mocked(runWatched).mockImplementation(async (_job, run) => {
    answered = await run();
  });
});

describe("the daily removal of old personal data", () => {
  it("that missed one company is a good run, which answers the company missed", async () => {
    vi.mocked(clearPersonalData).mockImplementation(async (_now, _only, _by, missed = []) => {
      missed.push("c2");
      return new Map([["c1", RUN]]);
    });
    await retention();
    expect(answered).toEqual(["c2"]);
  });

  it("that did no company at all fails", async () => {
    vi.mocked(clearPersonalData).mockImplementation(async (_now, _only, _by, missed = []) => {
      missed.push("c1", "c2");
      return new Map();
    });
    await expect(retention()).rejects.toThrow("not done for any of the companies (2)");
  });
});

describe("the evening close of last month's accrual", () => {
  it("that missed one company is a good run, which answers the company missed", async () => {
    vi.mocked(accrualMonthService.closeDue).mockImplementation(async (_now, missed = []) => {
      missed.push("c2");
      return { closed: 1, companies: 2 };
    });
    await accrual();
    expect(answered).toEqual(["c2"]);
  });

  it("that closed for no company it went through fails", async () => {
    vi.mocked(accrualMonthService.closeDue).mockImplementation(async (_now, missed = []) => {
      missed.push("c2");
      return { closed: 0, companies: 1 };
    });
    await expect(accrual()).rejects.toThrow("not closed for any of the companies (1)");
  });
});

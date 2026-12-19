import { beforeEach, describe, expect, it, vi } from "vitest";

// The watch over Trucking's scheduled jobs (Owl Council 4, K35): when one counts as stopped, and that the admins are
// told once, each company's apart.
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ auth: { adminContacts: vi.fn() } }));
vi.mock("../../../lib/email", () => ({ sendEmail: vi.fn(async () => ({ sent: false, error: "off" })) }));
vi.mock("../repositories/retention.repository", () => ({ retentionRepository: { companiesWithData: vi.fn(async () => ["c1", "c2"]) } }));
vi.mock("../repositories/jobRun.repository", () => ({ jobRunRepository: { all: vi.fn(), expect: vi.fn(), ok: vi.fn(), failed: vi.fn(), claimTelling: vi.fn(async () => true) } }));

import { auth } from "~encore/clients";
import { sendEmail } from "../../../lib/email";
import { stuckJobs, type JobRun } from "../lib/jobWatch";
import { jobRunRepository } from "../repositories/jobRun.repository";
import { runWatched, tellOfStuck } from "../services/jobWatch.service";

const NOW = new Date("2026-12-18T08:00:00Z");
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
const run = (job: JobRun["job"], lastOkAt: Date | null, watchedSince = ago(900)): JobRun => ({ job, lastOkAt, watchedSince });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(jobRunRepository.all).mockResolvedValue([]);
  vi.mocked(auth.adminContacts).mockResolvedValue({
    admins: [
      { email: "a@one.cz", companyId: "c1", role: "admin" },
      { email: "b@two.cz", companyId: "c2", role: "admin" },
      { email: "c@none.cz", companyId: "c3", role: "admin" },
      { email: "root@app.cz", companyId: "c3", role: "superadmin" },
    ],
  } as never);
});

describe("a job counts as stopped", () => {
  it("after two missed days, or a quarter of an hour for the one of every minute", () => {
    const keys = (...runs: JobRun[]) => stuckJobs(runs, NOW).map((j) => j.key);
    expect(keys(run("vat", ago(48)), run("updates", ago(0.2)))).toEqual([]);
    expect(keys(run("vat", ago(49)), run("updates", ago(0.25)))).toEqual(["updates", "vat"]);
  });

  it("when it never ran since it was expected; one not expected anywhere is none", () => {
    expect(stuckJobs([run("accrual", null, ago(50)), run("retention", null, ago(3))], NOW)).toMatchObject([{ key: "accrual", lastOkAt: null }]);
    expect(stuckJobs([], NOW)).toEqual([]);
  });
});

describe("telling the admins", () => {
  it("writes to each company that uses Trucking apart, and to the superadmins, once for each stop", async () => {
    vi.mocked(jobRunRepository.all).mockResolvedValue([run("vat", ago(60))] as never);
    await tellOfStuck(NOW);
    expect(vi.mocked(sendEmail).mock.calls.map(([m]) => m.to)).toEqual([["a@one.cz"], ["b@two.cz"], ["root@app.cz"]]);
    expect(vi.mocked(sendEmail).mock.calls[0]![0].text).toContain("Its last good run was 15 Dec 2026 21:00 (Prague time).");
    vi.mocked(jobRunRepository.claimTelling).mockResolvedValueOnce(false);
    await tellOfStuck(NOW);
    expect(sendEmail).toHaveBeenCalledTimes(3);
  });
});

describe("a watched run", () => {
  it("is noted as good, or as failed with why; the failure stays the caller's", async () => {
    await runWatched("vat", async () => {});
    expect(jobRunRepository.ok).toHaveBeenCalledWith("vat", expect.any(Date));
    await expect(runWatched("vat", async () => Promise.reject(new Error("register down")))).rejects.toThrow("register down");
    expect(jobRunRepository.failed).toHaveBeenCalledWith("vat", "register down", expect.any(Date));
    expect(jobRunRepository.ok).toHaveBeenCalledTimes(1);
  });

  it("is never failed by the noting or the telling", async () => {
    vi.mocked(jobRunRepository.ok).mockRejectedValueOnce(new Error("db"));
    vi.mocked(jobRunRepository.all).mockRejectedValueOnce(new Error("db"));
    const work = vi.fn(async () => {});
    await runWatched("updates", work);
    expect(work).toHaveBeenCalledTimes(1);
  });
});

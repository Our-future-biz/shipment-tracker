import { beforeEach, describe, expect, it, vi } from "vitest";

// The watch over Trucking's scheduled jobs (Owl Council 4, K35): when one counts as stopped, and that the admins are
// told once, each company's apart.
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ auth: { adminContacts: vi.fn() } }));
vi.mock("../../../lib/email", () => ({ EMAIL_DISABLED: "E-mail sending is disabled", sendEmail: vi.fn(async () => ({ sent: false, error: "E-mail sending is disabled" })) }));
vi.mock("../repositories/retention.repository", () => ({ retentionRepository: { companiesWithData: vi.fn(async () => ["c1", "c2"]) } }));
vi.mock("../repositories/jobRun.repository", () => ({ jobRunRepository: { all: vi.fn(), expect: vi.fn(), ok: vi.fn(), failed: vi.fn(), claimTelling: vi.fn(async () => true), untell: vi.fn() } }));
vi.mock("../repositories/jobMiss.repository", () => ({ jobMissRepository: { settle: vi.fn(), of: vi.fn(async () => []), untold: vi.fn(async () => []), claimTelling: vi.fn(async () => true), untell: vi.fn() } }));

import { auth } from "~encore/clients";
import { sendEmail } from "../../../lib/email";
import { stuckJobs, type JobRun } from "../lib/jobWatch";
import { jobMissRepository } from "../repositories/jobMiss.repository";
import { jobRunRepository } from "../repositories/jobRun.repository";
import { readStuckJobs, runWatched, tellOfStuck } from "../services/jobWatch.service";

const NOW = new Date("2026-12-18T08:00:00Z");
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
const run = (job: JobRun["job"], lastOkAt: Date | null, watchedSince = ago(900)): JobRun => ({ job, lastOkAt, watchedSince });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(jobRunRepository.all).mockResolvedValue([]);
  vi.mocked(jobMissRepository.of).mockResolvedValue([]);
  vi.mocked(jobMissRepository.untold).mockResolvedValue([]);
  vi.mocked(sendEmail).mockResolvedValue({ sent: false, error: "E-mail sending is disabled" });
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

describe("a daily job that went without one company (one company's failure is not every company's)", () => {
  const miss = (companyId: string, missedHours: number, lastOkHours: number | null, job: JobRun["job"] = "retention") => ({
    job,
    companyId,
    missedSince: ago(missedHours),
    lastOkAt: lastOkHours === null ? null : ago(lastOkHours),
    toldAt: null,
  });
  const to = () => vi.mocked(sendEmail).mock.calls.map(([m]) => m.to);

  it("is a good run of the job, and the companies it missed are noted apart, with the job's last good run before", async () => {
    vi.mocked(jobRunRepository.all).mockResolvedValue([run("retention", ago(24))] as never);
    await runWatched("retention", async () => ["c2"]);
    expect(jobRunRepository.ok).toHaveBeenCalledWith("retention", expect.any(Date));
    expect(jobRunRepository.failed).not.toHaveBeenCalled();
    expect(jobMissRepository.settle).toHaveBeenCalledWith("retention", ["c2"], ago(24), expect.any(Date));
    // A run that missed nobody takes every company's miss of the job away; a job that does not go company by company keeps none.
    await runWatched("retention", async () => []);
    expect(vi.mocked(jobMissRepository.settle).mock.calls[1]!.slice(0, 2)).toEqual(["retention", []]);
    await runWatched("updates", async () => {});
    expect(jobMissRepository.settle).toHaveBeenCalledTimes(2);
  });

  it("is told to that company's admins alone (and the superadmins) two runs later, never to every company", async () => {
    vi.mocked(jobRunRepository.all).mockResolvedValue([run("retention", ago(1))] as never);
    vi.mocked(jobMissRepository.untold).mockResolvedValue([miss("c2", 48, 72), miss("c1", 23, 47)] as never);
    await tellOfStuck(NOW);
    expect(to()).toEqual([["b@two.cz"], ["root@app.cz"]]);
    expect(vi.mocked(sendEmail).mock.calls[0]![0]).toMatchObject({
      subject: "Shipment Tracker: The daily removal of old personal data has not been done for your company",
      text: expect.stringContaining("The last run that did it was 15 Dec 2026 09:00 (Prague time)."),
    });
    expect(vi.mocked(sendEmail).mock.calls[1]![0].text).toContain("has not been done for the company c2");
    expect(jobMissRepository.claimTelling).toHaveBeenCalledTimes(1);
    expect(jobRunRepository.claimTelling).not.toHaveBeenCalled();
  });

  it("is shown on that company's Cockpit only, and not again beside the job when the job itself stopped", async () => {
    vi.mocked(jobRunRepository.all).mockResolvedValue([run("retention", ago(1)), run("accrual", ago(60))] as never);
    vi.mocked(jobMissRepository.of).mockImplementation(async (companyId) =>
      (companyId === "c2" ? [miss("c2", 48, 72), miss("c2", 50, 70, "accrual")] : []) as never,
    );
    expect(await readStuckJobs("c2", NOW)).toMatchObject([
      { key: "accrual", lastOkAt: ago(60).toISOString() },
      { key: "retention", lastOkAt: ago(72).toISOString(), thisCompanyOnly: true },
    ]);
    expect(await readStuckJobs("c1", NOW)).toEqual([expect.objectContaining({ key: "accrual" })]);
    expect((await readStuckJobs("c1", NOW))[0]).not.toHaveProperty("thisCompanyOnly");
  });
});

describe("a telling that reached nobody (the job watch claims before it tells)", () => {
  it("gives its claim back when the admins cannot be read, so the next run tells again", async () => {
    vi.mocked(jobRunRepository.all).mockResolvedValue([run("vat", ago(60))] as never);
    vi.mocked(auth.adminContacts).mockRejectedValueOnce(new Error("auth down"));
    await expect(tellOfStuck(NOW)).rejects.toThrow("auth down");
    expect(jobRunRepository.untell).toHaveBeenCalledWith("vat");
  });

  it("gives it back when every e-mail failed, but keeps it once one went out, or while e-mail is off", async () => {
    vi.mocked(jobRunRepository.all).mockResolvedValue([run("vat", ago(60))] as never);
    vi.mocked(sendEmail).mockResolvedValue({ sent: false, error: "provider down" });
    await tellOfStuck(NOW);
    expect(jobRunRepository.untell).toHaveBeenCalledTimes(1);
    vi.mocked(sendEmail).mockResolvedValueOnce({ sent: true, error: "" });
    await tellOfStuck(NOW);
    expect(jobRunRepository.untell).toHaveBeenCalledTimes(1);
    vi.mocked(sendEmail).mockResolvedValue({ sent: false, error: "E-mail sending is disabled" });
    await tellOfStuck(NOW);
    expect(jobRunRepository.untell).toHaveBeenCalledTimes(1);
  });

  it("gives a company's claim back the same way", async () => {
    vi.mocked(jobMissRepository.untold).mockResolvedValue([{ job: "retention", companyId: "c2", missedSince: ago(50), lastOkAt: null, toldAt: null }] as never);
    vi.mocked(auth.adminContacts).mockRejectedValueOnce(new Error("auth down"));
    await expect(tellOfStuck(NOW)).rejects.toThrow("auth down");
    expect(jobMissRepository.untell).toHaveBeenCalledWith("retention", "c2");
  });
});

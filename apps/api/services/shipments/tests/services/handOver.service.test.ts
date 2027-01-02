import { beforeEach, describe, expect, it, vi } from "vitest";

const shipments = vi.hoisted(() => ({ getByIdForCompany: vi.fn(), handledByCounts: vi.fn() }));
const service = vi.hoisted(() => ({ update: vi.fn() }));
const personJobs = vi.hoisted(() => ({ ofPerson: vi.fn(), masterJobCounts: vi.fn(), openMasterJobs: vi.fn() }));
const masters = vi.hoisted(() => ({ getByIdForCompany: vi.fn(), update: vi.fn(), add: vi.fn(), ofMasterJobs: vi.fn() }));
vi.mock("../../repositories/handOverJobs.repository", () => ({ handOverJobsRepository: personJobs }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ auth: { usersList: vi.fn() } }));
vi.mock("../../repositories/shipment.repository", () => ({ shipmentRepository: shipments }));
vi.mock("../../services/shipment.service", () => ({ shipmentService: service }));

vi.mock("../../db/db", () => ({ db: {} }));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: masters }));
vi.mock("../../repositories/masterJobHistory.repository", () => ({ masterJobHistoryRepository: masters }));
vi.mock("../../repositories/masterJobHouseKinds.repository", () => ({ masterJobHouseKindsRepository: masters }));
vi.mock("../../services/masterJob.service", () => ({ masterJobService: masters }));

import { auth } from "~encore/clients";
import { APIError } from "../../../../lib/tests/encoreApi.stub";
import { handOverService } from "../../services/handOver.service";

// Handing many jobs over, against stand-ins for the shipment repository and service: every job
// goes through the shipment service's update as the manager (the single edit's own write), with
// the hand-over's history line riding along; one job's failure never stops the others.

const manager = { userID: "5a7c9e11-3b2d-4f6a-8c0e-1d2f3a4b5c02", companyID: "c1", role: "manager" };
const id = (n: number) => `7b0e4d53-08a5-4e5e-9a0b-${String(n).padStart(12, "0")}`;
const job = (n: number, over = {}) => ({ id: id(n), jobNumber: `CZFCL${String(n).padStart(8, "0")}`, personInCharge: "jan@firma.cz", holidayCover: "", ...over });
let jobs: Map<string, ReturnType<typeof job>>;

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(auth.usersList).mockResolvedValue({
    users: [
      { id: "u-jan", email: "jan@firma.cz", displayName: "Jan Novák" },
      { id: "u-eva", email: "Eva@Firma.cz", displayName: "Eva Malá" },
    ],
  } as never);
  jobs = new Map([1, 2, 3].map((n) => [id(n), job(n)]));
  shipments.getByIdForCompany.mockImplementation(async (shipmentId: string) => jobs.get(shipmentId) ?? null);
  service.update.mockResolvedValue({});
  personJobs.openMasterJobs.mockResolvedValue([]);
});

describe("handing jobs over", () => {
  it("changes each job through the shipment's own update, as the manager, with the hand-over's line in the same write", async () => {
    const result = await handOverService.handOver(manager, { shipmentIds: [id(1), id(2)], handledBy: " EVA@firma.cz ", reason: " Jan is ill " });
    expect(result).toEqual({ changed: 2, skipped: [], masterJobsChanged: 0, masterJobsSkipped: [] });
    expect(service.update).toHaveBeenCalledTimes(2);
    expect(service.update).toHaveBeenCalledWith(id(1), "c1", { personInCharge: "eva@firma.cz" }, manager.userID, "manager", undefined, expect.any(Function), {
      history: [{ field: "handOver", oldValue: null, newValue: "jan@firma.cz → eva@firma.cz: Jan is ill" }],
    });
  });

  it("writes the change and its line only while the job, as its write turn finds it, still has the people it was read with", async () => {
    // The shipment's update runs the check on the row its turn reads, before it writes anything.
    let turnFinds = job(1);
    service.update.mockImplementation(async (_id: string, _company: string, _data: unknown, _user: string, _role: string, _origin: unknown, stillHolds: (row: unknown) => void) => {
      stillHolds(turnFinds);
      return {};
    });
    await expect(handOverService.handOver(manager, { shipmentIds: [id(1)], handledBy: "eva@firma.cz", reason: "Jan is ill" })).resolves.toEqual({ changed: 1, skipped: [], masterJobsChanged: 0, masterJobsSkipped: [] });

    // Handed over by somebody else meanwhile - to Eva already, or to Petr: nothing written, no line saying "jan → eva".
    for (const meanwhile of ["eva@firma.cz", "petr@firma.cz"]) {
      turnFinds = job(1, { personInCharge: meanwhile });
      const result = await handOverService.handOver(manager, { shipmentIds: [id(1)], handledBy: "eva@firma.cz", reason: "Jan is ill" });
      expect(result).toEqual({ changed: 0, skipped: [{ shipmentId: id(1), jobNumber: "CZFCL00000001", why: "Changed by somebody else meanwhile: left as they made it" }], masterJobsChanged: 0, masterJobsSkipped: [] });
    }
  });

  it("sets a Holiday Cover, clears one with \"\", and leaves Handled By when it is not named", async () => {
    await handOverService.handOver(manager, { shipmentIds: [id(1)], holidayCover: "eva@firma.cz", reason: "Jan on holiday" });
    expect(service.update.mock.lastCall![2]).toEqual({ holidayCover: "eva@firma.cz" });
    expect(service.update.mock.lastCall![7]).toEqual({ history: [{ field: "handOver", oldValue: null, newValue: "Holiday Cover nobody → eva@firma.cz: Jan on holiday" }] });

    jobs.set(id(1), job(1, { holidayCover: "eva@firma.cz" }));
    await handOverService.handOver(manager, { shipmentIds: [id(1)], handledBy: "", holidayCover: "", reason: "Jan is back" });
    expect(service.update.mock.lastCall![2]).toEqual({ holidayCover: "" });
  });

  it("names the jobs it left as they are, each with why, and goes on with the others", async () => {
    jobs.set(id(2), job(2, { personInCharge: "eva@firma.cz" }));
    service.update.mockImplementation(async (shipmentId: string) => {
      if (shipmentId === id(3)) throw APIError.failedPrecondition("The tax date (ATA / ATD) can't change once the job is invoiced");
      return {};
    });
    const result = await handOverService.handOver(manager, { shipmentIds: [id(1), id(2), id(3), id(9), "not-an-id"], handledBy: "eva@firma.cz", reason: "Jan is ill" });
    expect(result).toEqual({
      changed: 1,
      skipped: [
        { shipmentId: id(2), jobNumber: "CZFCL00000002", why: "Already so: nothing to change" },
        { shipmentId: id(3), jobNumber: "CZFCL00000003", why: "The tax date (ATA / ATD) can't change once the job is invoiced" },
        { shipmentId: id(9), jobNumber: "", why: "Job not found" },
        { shipmentId: "not-an-id", jobNumber: "", why: "Job not found" },
      ],
      masterJobsChanged: 0,
      masterJobsSkipped: [],
    });
  });

  it("does not let a failure that is no refusal stop the rest, and gives it plain words", async () => {
    service.update.mockImplementation(async (shipmentId: string) => {
      if (shipmentId === id(1)) throw new Error("connection reset");
      return {};
    });
    const result = await handOverService.handOver(manager, { shipmentIds: [id(1), id(2), id(3)], handledBy: "eva@firma.cz", reason: "Jan is ill" });
    expect(result).toEqual({ changed: 2, skipped: [{ shipmentId: id(1), jobNumber: "CZFCL00000001", why: "Could not be changed just now: try this job again" }], masterJobsChanged: 0, masterJobsSkipped: [] });
  });

  it("leaves a job somebody changed after the dialog showed it as they made it - an \"already so\" one too - and hands over the rest (mock test S20-123)", async () => {
    // The preview showed Jan on all three; meanwhile job 2 went to Petr, and job 3 - shown as already Eva's cover - was given to Petr.
    jobs.set(id(2), job(2, { personInCharge: "petr@firma.cz" }));
    jobs.set(id(3), job(3, { holidayCover: "petr@firma.cz" }));
    const shown = {
      [id(1)]: { handledBy: "jan@firma.cz", holidayCover: "" },
      [id(2)]: { handledBy: "jan@firma.cz", holidayCover: "" },
      [id(3)]: { handledBy: "jan@firma.cz", holidayCover: "eva@firma.cz" },
    };
    const meanwhile = "Changed by somebody else meanwhile: left as they made it";
    const handed = await handOverService.handOver(manager, { shipmentIds: [id(1), id(2)], handledBy: "eva@firma.cz", reason: "Jan is ill", shown });
    expect(handed).toEqual({ changed: 1, skipped: [{ shipmentId: id(2), jobNumber: "CZFCL00000002", why: meanwhile }], masterJobsChanged: 0, masterJobsSkipped: [] });
    expect(service.update).toHaveBeenCalledTimes(1);
    expect(service.update.mock.lastCall![0]).toBe(id(1));

    service.update.mockClear();
    const covered = await handOverService.handOver(manager, { shipmentIds: [id(3)], holidayCover: "eva@firma.cz", reason: "Jan on holiday", shown });
    expect(covered).toEqual({ changed: 0, skipped: [{ shipmentId: id(3), jobNumber: "CZFCL00000003", why: meanwhile }], masterJobsChanged: 0, masterJobsSkipped: [] });
    expect(service.update).not.toHaveBeenCalled();
  });

  it("finds its own work when it is sent again after a lost answer: already so, not changed by somebody else", async () => {
    jobs.set(id(1), job(1, { personInCharge: "eva@firma.cz" }));
    const again = await handOverService.handOver(manager, { shipmentIds: [id(1)], handledBy: "eva@firma.cz", reason: "Jan is ill", shown: { [id(1)]: { handledBy: "jan@firma.cz", holidayCover: "" } } });
    expect(again.skipped[0]!.why).not.toContain("meanwhile");
    expect(service.update).not.toHaveBeenCalled();
  });

  it("takes a job named twice once", async () => {
    const result = await handOverService.handOver(manager, { shipmentIds: [id(1), id(1)], handledBy: "eva@firma.cz", reason: "Jan is ill" });
    expect(result.changed).toBe(1);
    expect(service.update).toHaveBeenCalledTimes(1);
  });

  it("refuses the whole hand-over to somebody who is no user of the company - the single edit's rule - before any job is touched", async () => {
    await expect(handOverService.handOver(manager, { shipmentIds: [id(1)], handledBy: "nobody@else.cz", reason: "Jan is ill" })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "Handled By: pick a user of the company (by e-mail)",
    });
    await expect(handOverService.handOver(manager, { shipmentIds: [id(1)], holidayCover: "Eva Malá", reason: "Jan is ill" })).rejects.toThrow("Holiday Cover: pick a user of the company (by e-mail)");
    expect(shipments.getByIdForCompany).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
  });

  it("wants jobs (1 to 200), a reason, and a new Handled By or a Holiday Cover", async () => {
    const ok = { handledBy: "eva@firma.cz", reason: "Jan is ill" };
    await expect(handOverService.handOver(manager, { ...ok, shipmentIds: [] })).rejects.toThrow("Choose at least one job to hand over");
    await expect(handOverService.handOver(manager, { ...ok, shipmentIds: Array.from({ length: 201 }, (_, n) => id(n)) })).rejects.toThrow("At most 200 jobs can be handed over at once");
    await expect(handOverService.handOver(manager, { ...ok, shipmentIds: [id(1)], reason: " . " })).rejects.toThrow("Say why the jobs are handed over");
    await expect(handOverService.handOver(manager, { ...ok, shipmentIds: [id(1)], reason: "x".repeat(501) })).rejects.toThrow("too long");
    await expect(handOverService.handOver(manager, { shipmentIds: [id(1)], reason: "Jan is ill" })).rejects.toThrow("Choose a new Handled By, a Holiday Cover, or both");
    // Handled By "" names nobody to hand over to: alone, it asks for nothing.
    await expect(handOverService.handOver(manager, { shipmentIds: [id(1)], handledBy: " ", reason: "Jan is ill" })).rejects.toThrow("Choose a new Handled By, a Holiday Cover, or both");
    expect(service.update).not.toHaveBeenCalled();
  });

  it("bounds the list as it was sent, before anything is done with it: more than 1,000 entries are refused, the same job named over and over too", async () => {
    const tooMany = { code: "invalid_argument", message: "At most 200 jobs can be handed over at once" };
    await expect(handOverService.handOver(manager, { shipmentIds: Array.from({ length: 1001 }, () => id(1)), handledBy: "eva@firma.cz", reason: "Jan is ill" })).rejects.toMatchObject(tooMany);
    expect(auth.usersList).not.toHaveBeenCalled();
    expect(shipments.getByIdForCompany).not.toHaveBeenCalled();
    // Up to 1,000 entries are looked at: one job named 1,000 times is one job …
    await expect(handOverService.handOver(manager, { shipmentIds: Array.from({ length: 1000 }, () => id(1)), handledBy: "eva@firma.cz", reason: "Jan is ill" })).resolves.toEqual({ changed: 1, skipped: [], masterJobsChanged: 0, masterJobsSkipped: [] });
    expect(service.update).toHaveBeenCalledTimes(1);
    // … and 201 different ones are still too many.
    await expect(handOverService.handOver(manager, { shipmentIds: Array.from({ length: 201 }, (_, n) => id(n)), handledBy: "eva@firma.cz", reason: "Jan is ill" })).rejects.toMatchObject(tooMany);
    // What is no list at all asks for no job.
    await expect(handOverService.handOver(manager, { shipmentIds: "all" as never, handledBy: "eva@firma.cz", reason: "Jan is ill" })).rejects.toThrow("Choose at least one job to hand over");
  });

  // Review of system-22: only the jobs asked for are read from what the preview showed, but its entries had no bound at all.
  it("bounds what the preview showed as the list is bounded: more than 1,000 entries are refused before anything is done", async () => {
    const tooMany = { code: "invalid_argument", message: "At most 200 jobs can be handed over at once" };
    const shownFor = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, k) => [id(k + 1), { handledBy: "jan@firma.cz", holidayCover: "" }]));
    await expect(handOverService.handOver(manager, { shipmentIds: [id(1)], handledBy: "eva@firma.cz", reason: "Jan is ill", shown: shownFor(1001) })).rejects.toMatchObject(tooMany);
    expect(auth.usersList).not.toHaveBeenCalled();
    expect(shipments.getByIdForCompany).not.toHaveBeenCalled();
    // Up to 1,000 are taken; only the jobs asked for are looked at.
    await expect(handOverService.handOver(manager, { shipmentIds: [id(1)], handledBy: "eva@firma.cz", reason: "Jan is ill", shown: shownFor(1000) })).resolves.toEqual({ changed: 1, skipped: [], masterJobsChanged: 0, masterJobsSkipped: [] });
  });

  it("takes 200 jobs in one request", async () => {
    const many = Array.from({ length: 200 }, (_, n) => id(n + 100));
    for (const [n, shipmentId] of many.entries()) jobs.set(shipmentId, job(n + 100));
    const result = await handOverService.handOver(manager, { shipmentIds: many, handledBy: "eva@firma.cz", reason: "Jan left" });
    expect(result).toEqual({ changed: 200, skipped: [], masterJobsChanged: 0, masterJobsSkipped: [] });
    // The users are read once for the whole hand-over.
    expect(auth.usersList).toHaveBeenCalledTimes(1);
  });

  it("counts, for the Users page, the active jobs and master jobs a person is named on - by e-mail in any case; nobody is no person", async () => {
    shipments.handledByCounts.mockResolvedValue({ handledBy: 2, covers: 1 });
    personJobs.masterJobCounts.mockResolvedValue({ handledBy: 1, covers: 0 });
    await expect(handOverService.handledByCount("c1", " Jan@Firma.cz ")).resolves.toEqual({ handledBy: 2, covers: 1, masterHandledBy: 1, masterCovers: 0 });
    expect(personJobs.masterJobCounts).toHaveBeenCalledWith("c1", "jan@firma.cz");
    expect(shipments.handledByCounts).toHaveBeenCalledWith("c1", "jan@firma.cz");
    await expect(handOverService.handledByCount("c1", " ")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(handOverService.handledByCount("c1", "Nobody")).rejects.toMatchObject({ code: "invalid_argument" });
    expect(shipments.handledByCounts).toHaveBeenCalledTimes(1);
  });

  it("lists a person's active jobs to hand over all at once - at most 200, with how many there are - in the mode and direction asked (X9)", async () => {
    personJobs.ofPerson.mockResolvedValue({ jobs: [job(1), job(2, { personInCharge: "Jan@firma.cz — Jan Novák", holidayCover: "eva@firma.cz" })], total: 240 });
    await expect(handOverService.jobsOf("c1", " Jan@Firma.cz ", { mode: "sea", direction: "export" })).resolves.toEqual({
      jobs: [
        { id: id(1), jobNumber: "CZFCL00000001", handledBy: "jan@firma.cz", holidayCover: "" },
        { id: id(2), jobNumber: "CZFCL00000002", handledBy: "Jan@firma.cz — Jan Novák", holidayCover: "eva@firma.cz" },
      ],
      total: 240,
      masterJobs: [],
      masterJobsTotal: 0,
    });
    expect(personJobs.ofPerson).toHaveBeenCalledExactlyOnceWith("c1", { handledBy: "jan@firma.cz" }, { mode: "sea", direction: "export" }, 200, null);
  });

  it("lists, once a hand-over is chosen, only the jobs it changes (n25) - and the jobs a person covers, to replace them as the cover (P12)", async () => {
    personJobs.ofPerson.mockResolvedValue({ jobs: [], total: 0 });
    await handOverService.jobsOf("c1", "jan@firma.cz", {}, { to: { holidayCover: "Eva@firma.cz" } });
    expect(personJobs.ofPerson).toHaveBeenLastCalledWith("c1", { handledBy: "jan@firma.cz" }, {}, 200, { handledBy: null, holidayCover: "eva@firma.cz" });
    await handOverService.jobsOf("c1", " Eva@Firma.cz ", {}, { as: "holidayCover", to: { holidayCover: "petr@firma.cz" } });
    expect(personJobs.ofPerson).toHaveBeenLastCalledWith("c1", { holidayCover: "eva@firma.cz" }, {}, 200, { handledBy: null, holidayCover: "petr@firma.cz" });
    await expect(handOverService.jobsOf("c1", " ", {}, { as: "holidayCover" })).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringMatching(/^coveredBy is required/) });
  });

  it("lists nobody's jobs for nobody: those are handed over one by one or ticked", async () => {
    await expect(handOverService.jobsOf("c1", " ")).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(handOverService.jobsOf("c1", "Nobody")).rejects.toMatchObject({ code: "invalid_argument" });
    expect(personJobs.ofPerson).not.toHaveBeenCalled();
  });

  it("is refused, to be tried again, when the company's users can't be read", async () => {
    vi.mocked(auth.usersList).mockRejectedValue(new Error("auth is unreachable"));
    await expect(handOverService.handOver(manager, { shipmentIds: [id(1)], handledBy: "eva@firma.cz", reason: "Jan is ill" })).rejects.toMatchObject({ code: "unavailable" });
    expect(service.update).not.toHaveBeenCalled();
  });
});

// Council Outlay 17, S7: a colleague's master jobs go with their jobs.
describe("handing master jobs over", () => {
  const mid = (n: number) => `1b0e4d53-08a5-4e5e-9a0b-${String(n).padStart(12, "0")}`;
  const master = (n: number, over = {}) => ({ id: mid(n), mczNumber: `MCZ${n}`, personInCharge: "jan@firma.cz", holidayCover: "", freightMode: "Sea Freight", tradeDirection: "Import", ...over });
  const ask = { handledBy: "eva@firma.cz", reason: "Jan is ill" };
  let there: ReturnType<typeof master>[];
  beforeEach(() => {
    there = [master(1), master(2), master(3)];
    masters.getByIdForCompany.mockImplementation(async (one: string, companyId: string) => (companyId === "c1" ? (there.find((m) => m.id === one) ?? null) : null));
  });

  it("changes each through its own update, held to the people read, with the hand-over's line in the same write", async () => {
    masters.update.mockImplementation(async (...args: unknown[]) => (args[5] as { alsoWrite: (tx: string) => Promise<void> }).alsoWrite("tx"));
    const result = await handOverService.handOver(manager, { shipmentIds: [id(1)], masterJobIds: [mid(1), mid(1)], ...ask });
    expect(result).toEqual({ changed: 1, skipped: [], masterJobsChanged: 1, masterJobsSkipped: [] });
    expect(masters.update).toHaveBeenCalledExactlyOnceWith(mid(1), "c1", { personInCharge: "eva@firma.cz" }, manager.userID, manager, { expected: { personInCharge: "jan@firma.cz" }, alsoWrite: expect.any(Function) });
    expect(masters.add).toHaveBeenCalledExactlyOnceWith("tx", { companyId: "c1", masterJobId: mid(1), userId: manager.userID }, [{ field: "handOver", oldValue: null, newValue: "jan@firma.cz → eva@firma.cz: Jan is ill" }]);
  });

  it("goes by itself, and names each left as it was with why", async () => {
    there[1] = master(2, { personInCharge: "eva@firma.cz" });
    masters.update.mockImplementation(async (one: string) => {
      if (one === mid(1)) throw APIError.aborted("MCZ1 was changed by somebody else meanwhile");
      if (one === mid(3)) throw new Error("connection reset");
    });
    there.push(master(4), master(5));
    const shown = { [mid(4)]: { handledBy: "petr@firma.cz", holidayCover: "" } };
    const { changed, masterJobsChanged, masterJobsSkipped } = await handOverService.handOver(manager, { shipmentIds: [], masterJobIds: [1, 2, 3, 4, 5, 9].map(mid), ...ask, shown });
    expect([changed, masterJobsChanged]).toEqual([0, 1]);
    expect(masterJobsSkipped).toEqual([
      { masterJobId: mid(1), mczNumber: "MCZ1", why: "Changed by somebody else meanwhile: left as they made it" },
      { masterJobId: mid(2), mczNumber: "MCZ2", why: "Already so: nothing to change" },
      { masterJobId: mid(3), mczNumber: "MCZ3", why: "Could not be changed just now: try this master job again" },
      { masterJobId: mid(4), mczNumber: "MCZ4", why: "Changed by somebody else meanwhile: left as they made it" },
      { masterJobId: mid(9), mczNumber: "", why: "Master job not found" },
    ]);
  });

  it("takes at most 200", async () => {
    await expect(handOverService.handOver(manager, { shipmentIds: [], masterJobIds: Array.from({ length: 201 }, (_, n) => mid(n)), ...ask })).rejects.toThrow("At most 200 master jobs can be handed over at once");
    expect(masters.update).not.toHaveBeenCalled();
  });

  it("lists the person's, by the mode and direction they go by, and only those a chosen hand-over changes", async () => {
    personJobs.ofPerson.mockResolvedValue({ jobs: [], total: 0 });
    personJobs.openMasterJobs.mockResolvedValue([master(1, { personInCharge: "Jan@firma.cz — Jan Novák" }), master(2, { freightMode: "", tradeDirection: "" }), master(3, { holidayCover: "jan@firma.cz", personInCharge: "eva@firma.cz" })]);
    masters.ofMasterJobs.mockResolvedValue(new Map([[mid(2), [{ freightMode: "Air Freight", tradeDirection: "Export", status: "" }]]]));
    const listed = async (...args: [string, object?, object?]) => (await handOverService.jobsOf("c1", args[0], args[1] ?? {}, args[2] ?? {})).masterJobs.map((m) => m.jobNumber);
    expect(await listed("jan@firma.cz")).toEqual(["MCZ1", "MCZ2"]);
    expect(await listed("jan@firma.cz", { mode: "air" })).toEqual(["MCZ2"]);
    expect(await listed("jan@firma.cz", { mode: "sea", direction: "Import" })).toEqual(["MCZ1"]);
    expect(await listed("jan@firma.cz", {}, { as: "holidayCover" })).toEqual(["MCZ3"]);
    expect(await listed("jan@firma.cz", {}, { to: { handledBy: "jan@firma.cz" } })).toEqual([]);
  });
});

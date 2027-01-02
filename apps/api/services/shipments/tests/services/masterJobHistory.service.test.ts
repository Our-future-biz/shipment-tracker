import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
const userLookup = vi.hoisted(() => vi.fn());
vi.mock("~encore/clients", () => ({ auth: { userLookup } }));
const history = vi.hoisted(() => ({ find: vi.fn(), page: vi.fn(), addTold: vi.fn(), setNote: vi.fn() }));
vi.mock("../../repositories/masterJobHistory.repository", () => ({ masterJobHistoryRepository: history }));
const { NoteChangedMeanwhile } = vi.hoisted(() => ({
  NoteChangedMeanwhile: class extends Error {
    constructor(readonly by: string) {
      super();
    }
  },
}));
vi.mock("../../repositories/coLoadingLog.repository", () => ({ NoteChangedMeanwhile }));
const sailingOf = vi.hoisted(() => vi.fn());
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: { sailingOfMasterJob: sailingOf } }));
const getMasterJob = vi.hoisted(() => vi.fn());
const serviceOf = vi.hoisted(() => vi.fn());
vi.mock("../../repositories/coLoadingService.repository", () => ({ coLoadingServiceRepository: { get: serviceOf } }));
vi.mock("../../repositories/masterJob.repository", () => ({ masterJobRepository: { getByIdForCompany: getMasterJob } }));
const sailingNote = vi.hoisted(() => vi.fn());
vi.mock("../../services/coLoadingLog.service", () => ({ coLoadingLogService: { setNote: sailingNote } }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jan Novák" }));

import { masterJobHistoryService } from "../../services/masterJobHistory.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const JOB = "3d55a500-d6f8-4def-8e95-82e77493cabb";
const JAN = "0d5f0a43-52a1-4d0e-9a39-0c6f3b1f6a03";
const actor = (role: string) => ({ userID: JAN, companyID: COMPANY, role });
const AT = new Date("2026-12-30T10:00:00.000Z");
const row = (id: string, over: Record<string, unknown> = {}) => ({ id, field: "vessel", subject: "", oldValue: null, newValue: "MSC ANNA", userId: JAN, changedAt: AT, ...over });
const masterJob = { id: JOB, companyId: COMPANY, note: "Mine", noteByName: "Eva", noteAt: AT };

beforeEach(() => {
  vi.clearAllMocks();
  history.find.mockResolvedValue({ mczNumber: "MCZ00000001", deletedAt: null });
  history.page.mockResolvedValue([]);
  userLookup.mockResolvedValue({ users: [{ id: JAN, name: "Jan Novák", email: "jan@firm.cz" }] });
  getMasterJob.mockResolvedValue(masterJob);
  sailingOf.mockResolvedValue(null);
  serviceOf.mockResolvedValue({ name: "Ningbo", closedAt: null });
});

describe("a master job's history", () => {
  it("is read by everyone, its cost lines by managers only (D11)", async () => {
    expect((await masterJobHistoryService.page(JOB, actor("user"))).costsShown).toBe(false);
    expect((await masterJobHistoryService.page(JOB, actor("manager"))).costsShown).toBe(true);
    expect(history.page.mock.calls.map((c) => c[4])).toEqual([["cost", "split"], []]);
  });

  it("names who made each change: a user, one deactivated since too, one who can't be found, the app itself", async () => {
    history.page.mockResolvedValue([row("a"), row("b", { userId: "gone" }), row("c", { userId: null })]);
    expect((await masterJobHistoryService.page(JOB, actor("user"))).entries.map((e) => e.userName)).toEqual(["Jan Novák", "former user", "The app"]);
    expect(userLookup).toHaveBeenCalledWith({ ids: [JAN, "gone"], orSuperadmin: true, withDeactivated: true });
    // The names could not be read: the history comes all the same.
    userLookup.mockRejectedValue(new Error("down"));
    expect((await masterJobHistoryService.page(JOB, actor("user"))).entries.map((e) => e.userName)).toEqual(["", "", "The app"]);
  });

  it("goes on with an older page while there is one, and is a deleted master job's too", async () => {
    history.find.mockResolvedValue({ mczNumber: "MCZ00000001", deletedAt: AT });
    history.page.mockResolvedValue([row("a"), row("b"), row("c")]);
    expect(await masterJobHistoryService.page(JOB, actor("user"), { limit: 2 })).toMatchObject({ deleted: true, nextBefore: "b", entries: [{ id: "a" }, { id: "b" }] });
  });

  it("is not found for another company's master job", async () => {
    history.find.mockResolvedValue(null);
    await expect(masterJobHistoryService.page(JOB, actor("manager"))).rejects.toMatchObject({ code: "not_found" });
    expect(history.page).not.toHaveBeenCalled();
  });
});

describe("the hand-over note", () => {
  it("is the sailing's where the master job is on one, and what was written before is still said", async () => {
    sailingOf.mockResolvedValue({ id: "sail", note: "Theirs", noteByName: "Petr", noteAt: null });
    expect(await masterJobHistoryService.noteOf(masterJob as never)).toEqual({ note: "Theirs", byName: "Petr", at: null, ofSailing: true, ownNote: "Mine", locked: "" });
    await masterJobHistoryService.setNote(JOB, " New ", "Theirs", actor("user"));
    expect(sailingNote).toHaveBeenCalledExactlyOnceWith("sail", "New", "Theirs", actor("user"));
    expect(history.setNote).not.toHaveBeenCalled();
  });

  it("says it can't be written once the sailing's service is closed", async () => {
    sailingOf.mockResolvedValue({ id: "sail", serviceId: "srv", note: "", noteByName: "", noteAt: null });
    serviceOf.mockResolvedValue({ name: "Ningbo", closedAt: AT });
    expect((await masterJobHistoryService.noteOf(masterJob as never)).locked).toContain('"Ningbo" is closed');
    expect(serviceOf).toHaveBeenCalledWith("srv", COMPANY);
  });

  it("is written on the master job otherwise, with who wrote it", async () => {
    history.setNote.mockResolvedValue({ ...masterJob, note: "New", noteByName: "Jan Novák" });
    expect(await masterJobHistoryService.setNote(JOB, " New ", "Mine", actor("user"))).toMatchObject({ note: "New", byName: "Jan Novák", ofSailing: false });
    expect(history.setNote).toHaveBeenCalledExactlyOnceWith(JOB, COMPANY, "New", "Mine", { id: JAN, name: "Jan Novák" });
  });

  it("is refused over a colleague's change, naming who, and when it is too long", async () => {
    history.setNote.mockRejectedValue(new NoteChangedMeanwhile("Eva"));
    await expect(masterJobHistoryService.setNote(JOB, "New", "Old", actor("user"))).rejects.toMatchObject({ code: "aborted", message: expect.stringContaining("by Eva") });
    await expect(masterJobHistoryService.setNote(JOB, "x".repeat(2001), "", actor("user"))).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

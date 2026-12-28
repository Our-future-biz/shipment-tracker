import { beforeEach, describe, expect, it, vi } from "vitest";

// The Encore runtime isn't loaded under vitest; the repositories are stand-ins.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn() } }));
vi.mock("~encore/auth", () => ({ getAuthData: () => null }));
const posts = vi.hoisted(() => ({
  createForCompany: vi.fn(),
  listForAudience: vi.fn(),
  getByIdForCompany: vi.fn(),
  listReads: vi.fn(),
  countForAudience: vi.fn(),
  findByPostKey: vi.fn(),
  saveEdit: vi.fn(),
  getVersion: vi.fn(),
  listAnnouncedBefore: vi.fn(),
  waive: vi.fn(),
  markRead: vi.fn(),
}));
vi.mock("../repositories/announcement.repository", () => ({ announcementRepository: posts, BOARD_LIMIT: 2 }));
const files = vi.hoisted(() => ({ listMeta: vi.fn(async () => []), createForCompany: vi.fn() }));
vi.mock("../repositories/announcementAttachment.repository", () => ({ announcementAttachmentRepository: files }));
const org = vi.hoisted(() => ({
  countries: { listByName: vi.fn(), namesByCodes: vi.fn() },
  branches: { listByName: vi.fn(), namesByIds: vi.fn(), getByIdForCompany: vi.fn(), listForCompany: vi.fn() },
  departments: { listByName: vi.fn(), namesByIds: vi.fn(), getByIdForCompany: vi.fn() },
}));
vi.mock("../repositories/orgUnit.repository", () => ({
  countryRepository: org.countries,
  branchRepository: org.branches,
  departmentRepository: org.departments,
}));
const users = vi.hoisted(() => ({ getByIdInCompany: vi.fn(), listByCompany: vi.fn() }));
vi.mock("../repositories/user.repository", () => ({ userRepository: users }));

import { announcementService } from "../services/announcement.service";

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const BRNO = "11111111-1111-4111-8111-111111111111";
const MUNICH = "22222222-2222-4222-8222-222222222222";
const FCL = "33333333-3333-4333-8333-333333333333";
const LCL = "44444444-4444-4444-8444-444444444444";
const ELSEWHERE = "55555555-5555-4555-8555-555555555555";
const manager = { userID: "66666666-6666-4666-8666-666666666666", companyID: COMPANY, role: "manager" };

// The organization as its pickers offer it: live rows only.
const COUNTRIES = [
  { code: "CZ", name: "Czechia" },
  { code: "DE", name: "Germany" },
];
const BRANCHES = [
  { id: BRNO, name: "Brno", country: "Czechia", countryCode: "CZ" },
  { id: MUNICH, name: "Munich", country: "Germany", countryCode: "DE" },
];
const DEPARTMENTS = [
  { id: FCL, name: "FCL" },
  { id: LCL, name: "LCL" },
];

const POSTED = new Date("2026-12-01T10:00:00.123Z");
const post = (input: Record<string, unknown>) => announcementService.create(manager, { title: "Port closed", ...input } as never);
const stored = () => posts.createForCompany.mock.calls[0]![1] as Record<string, unknown>;

beforeEach(() => {
  vi.clearAllMocks();
  org.countries.listByName.mockResolvedValue(COUNTRIES);
  org.branches.listByName.mockResolvedValue(BRANCHES);
  org.departments.listByName.mockResolvedValue(DEPARTMENTS);
  posts.createForCompany.mockImplementation(async () => ({ id: "post-1", createdAt: POSTED }));
  users.getByIdInCompany.mockResolvedValue({ departmentId: null, branchId: null, reportsToUserId: null });
});

describe("an audience notice from a page loaded before several could be chosen (review of system-23)", () => {
  it("takes its one branch as a list of one, not as a notice to everyone", async () => {
    const created = await post({ scope: "audience", branchId: BRNO });
    expect(stored()).toMatchObject({ scope: "audience", countryCodes: [], branchIds: [BRNO], departmentIds: [] });
    expect(created).toEqual({ id: "post-1", target: "Brno", updatedAt: POSTED.toISOString() });
  });

  it("takes its one country and department too, merged with any lists, each once", async () => {
    await post({ scope: "audience", countryCodes: ["CZ", "cz"], countryCode: " de ", branchIds: [BRNO], branchId: MUNICH, departmentIds: [FCL, LCL], departmentId: FCL });
    expect(stored()).toMatchObject({ scope: "audience", countryCodes: ["CZ", "DE"], branchIds: [BRNO, MUNICH], departmentIds: [FCL, LCL] });
    await post({ scope: "audience", countryCode: "CZ", departmentId: LCL });
    expect(posts.createForCompany.mock.calls[1]![1]).toMatchObject({ scope: "audience", countryCodes: ["CZ"], branchIds: [], departmentIds: [LCL] });
  });

  it("refuses an audience with nothing chosen instead of making it a company notice", async () => {
    for (const nothing of [{}, { countryCodes: [], branchIds: [], departmentIds: [] }, { countryCode: " ", branchId: "" }]) {
      await expect(post({ scope: "audience", ...nothing })).rejects.toMatchObject({ code: "invalid_argument" });
    }
    expect(posts.createForCompany).not.toHaveBeenCalled();
  });
});

describe("whom an audience notice is for", () => {
  it("is the organization's own countries, branches and departments, each once, named as on the board", async () => {
    const created = await post({ scope: "audience", countryCodes: ["cz", "CZ", "DE"], branchIds: [BRNO, BRNO, MUNICH], departmentIds: [LCL, FCL, LCL] });
    expect(stored()).toMatchObject({
      scope: "audience",
      countryCodes: ["CZ", "DE"],
      branchIds: [BRNO, MUNICH],
      departmentIds: [LCL, FCL],
      // The older scopes' single columns stay empty.
      departmentId: null,
      branchId: null,
      country: null,
      countryCode: null,
    });
    expect(created.target).toBe("Czechia, Germany · Brno, Munich · FCL, LCL");
  });

  it("refuses a country, branch or department the organization doesn't have (or has removed)", async () => {
    await expect(post({ scope: "audience", countryCodes: ["CZ", "PL"] })).rejects.toThrow("Choose the organization's own countries");
    await expect(post({ scope: "audience", branchIds: [BRNO, ELSEWHERE] })).rejects.toThrow("Choose the organization's own branches");
    await expect(post({ scope: "audience", departmentIds: [ELSEWHERE] })).rejects.toThrow("Choose the organization's own departments");
    expect(posts.createForCompany).not.toHaveBeenCalled();
  });

  it("refuses a branch outside the countries chosen", async () => {
    await expect(post({ scope: "audience", countryCodes: ["DE"], branchIds: [MUNICH, BRNO] })).rejects.toThrow("Brno is not in the countries chosen");
    await expect(post({ scope: "audience", countryCodes: ["DE"], branchId: BRNO })).rejects.toThrow("Brno is not in the countries chosen");
    expect(posts.createForCompany).not.toHaveBeenCalled();
  });

  it("takes branches of any country when no country is chosen", async () => {
    await post({ scope: "audience", branchIds: [BRNO, MUNICH] });
    expect(stored()).toMatchObject({ scope: "audience", countryCodes: [], branchIds: [BRNO, MUNICH] });
  });

  it("is everyone for a company notice, which keeps no lists", async () => {
    const created = await post({ scope: "company", branchIds: [BRNO] });
    expect(stored()).toMatchObject({ scope: "company", countryCodes: [], branchIds: [], departmentIds: [] });
    expect(created.target).toBe("All");
    expect(org.branches.listByName).not.toHaveBeenCalled();
  });
});

describe("the board names an audience notice's countries, branches and departments", () => {
  const audiencePost = {
    id: "post-1",
    scope: "audience",
    departmentId: null,
    branchId: null,
    country: null,
    countryCode: null,
    countryCodes: ["AT", "CZ"],
    branchIds: [BRNO],
    departmentIds: [FCL, ELSEWHERE],
    severity: "info",
    title: "Port closed",
    body: "",
    authorId: manager.userID,
    createdAt: new Date("2026-11-22T10:00:00Z"),
    updatedAt: new Date("2026-11-22T10:00:00Z"),
    announcedAt: new Date("2026-11-22T10:00:00Z"),
    editedAt: null,
    editorName: null,
    editorEmail: null,
    waived: null,
    authorName: "Eva",
    authorEmail: "eva@firma.cz",
    departmentName: null,
    branchName: null,
    branchCountryCode: null,
    readAt: null,
  };

  it("by name even when one was removed since, its key only when it is not there at all (review of system-23)", async () => {
    posts.listForAudience.mockResolvedValue([audiencePost]);
    // Austria and the Brno branch were removed from the organization after the notice was posted.
    org.countries.listByName.mockResolvedValue([{ code: "CZ", name: "Czechia" }]);
    org.branches.listByName.mockResolvedValue([]);
    org.countries.namesByCodes.mockResolvedValue([
      { code: "AT", name: "Austria" },
      { code: "CZ", name: "Czechia" },
      // A country removed and picked again: the live row comes first and names it.
      { code: "CZ", name: "Czech Republic" },
    ]);
    org.branches.namesByIds.mockResolvedValue([{ id: BRNO, name: "Brno" }]);
    org.departments.namesByIds.mockResolvedValue([{ id: FCL, name: "FCL" }]);
    const { announcements } = await announcementService.list(manager);
    expect(announcements[0]!.target).toBe(`Austria, Czechia · Brno · ${ELSEWHERE}, FCL`);
    // Looked up once for the whole list, by the keys the notices carry, for the reader's company.
    expect(org.countries.namesByCodes).toHaveBeenCalledWith(COMPANY, ["AT", "CZ"]);
    expect(org.branches.namesByIds).toHaveBeenCalledWith(COMPANY, [BRNO]);
    expect(org.departments.namesByIds).toHaveBeenCalledWith(COMPANY, [FCL, ELSEWHERE]);
  });

  it("by the app's own name of a country edited into another one, which leaves no row under its old code (OR30-0974)", async () => {
    posts.listForAudience.mockResolvedValue([{ ...audiencePost, countryCodes: ["EE", "XX"], branchIds: [], departmentIds: [] }]);
    org.countries.namesByCodes.mockResolvedValue([]);
    org.branches.namesByIds.mockResolvedValue([]);
    org.departments.namesByIds.mockResolvedValue([]);
    const { announcements } = await announcementService.list(manager);
    // A code no country has stays as it is.
    expect(announcements[0]!.target).toBe("Estonia, XX");
  });

  it("looks nothing up when no notice on the board is an audience one", async () => {
    posts.listForAudience.mockResolvedValue([{ ...audiencePost, scope: "company", countryCodes: [], branchIds: [], departmentIds: [] }]);
    const { announcements, total } = await announcementService.list(manager);
    expect(total).toBe(1);
    expect(announcements[0]!.target).toBe("All");
    expect(org.countries.namesByCodes).not.toHaveBeenCalled();
    expect(org.branches.namesByIds).not.toHaveBeenCalled();
  });
});

describe("a notice of the older country kind", () => {
  it("is for one of the organization's own countries, stored by its name there", async () => {
    const created = await post({ scope: "country", country: " czechia " });
    expect(stored()).toMatchObject({ scope: "country", country: "Czechia" });
    expect(created.target).toBe("Czechia");
  });

  it("is refused for any other text, which nobody would see (OR30-0996)", async () => {
    await expect(post({ scope: "country", country: "Atlantis" })).rejects.toThrow("Choose the organization's own countries");
    await expect(post({ scope: "country", country: " " })).rejects.toThrow("Choose a country");
    expect(posts.createForCompany).not.toHaveBeenCalled();
  });
});

describe("who has read a notice", () => {
  const user = (id: string, role = "user") => ({ id, displayName: id, email: `${id}@firma.cz`, role, departmentId: null, branchId: null });
  const readAt = new Date("2026-12-01T10:00:00Z");

  it("leaves out warehouse accounts, which have no noticeboard, unless one read it before (OR30-0926)", async () => {
    posts.getByIdForCompany.mockResolvedValue({ id: "post-1", scope: "company", authorId: manager.userID, countryCodes: [], branchIds: [], departmentIds: [] });
    org.branches.listForCompany.mockResolvedValue([]);
    users.listByCompany.mockResolvedValue([user("jana"), user("hand", "warehouse"), user("moved", "warehouse"), user("petr")]);
    posts.listReads.mockResolvedValue([
      { userId: "jana", readAt },
      { userId: "moved", readAt },
    ]);
    const receipts = await announcementService.readReceipts(manager, "post-1");
    expect(receipts.read.map((r) => r.name)).toEqual(["jana", "moved"]);
    expect(receipts.unread.map((r) => r.name)).toEqual(["petr"]);
  });

  it("does not count who need not confirm it, sorts the Czech way and tells namesakes apart by e-mail (DA30, faults 30, 31, 53)", async () => {
    posts.getByIdForCompany.mockResolvedValue({ id: "post-1", scope: "company", authorId: manager.userID, countryCodes: [], branchIds: [], departmentIds: [] });
    org.branches.listForCompany.mockResolvedValue([]);
    users.listByCompany.mockResolvedValue([user("Chládek"), user("Hana"), user("Cyril"), user("Čech"), user("Nový")]);
    posts.listReads.mockResolvedValue([{ userId: "Nový", readAt, waived: true }]);
    const receipts = await announcementService.readReceipts(manager, "post-1");
    expect(receipts.unread.map((r) => r.name)).toEqual(["Cyril", "Čech", "Hana", "Chládek"]);
    expect(receipts.unread[0]!.email).toBe("Cyril@firma.cz");
    expect(receipts.read).toEqual([]);
  });
});

describe("the same press of Post sent twice (DA30, fault 39)", () => {
  const postKey = "77777777-7777-4777-8777-777777777777";

  it("gives back the notice already stored", async () => {
    // Changed by a colleague since: the version given back is the one it was posted as, so an edit over it is refused.
    posts.findByPostKey.mockResolvedValue({ id: "stored", scope: "company", countryCodes: [], branchIds: [], departmentIds: [], createdAt: POSTED, updatedAt: new Date("2026-12-01T11:00:00Z") });
    expect(await post({ scope: "company", postKey })).toEqual({ id: "stored", target: "All", updatedAt: POSTED.toISOString() });
    expect(posts.findByPostKey).toHaveBeenCalledWith(COMPANY, manager.userID, postKey);
    expect(posts.createForCompany).not.toHaveBeenCalled();
  });

  it("also when the branch it went to was removed since", async () => {
    posts.findByPostKey.mockResolvedValue({ id: "stored", scope: "audience", countryCodes: [], branchIds: [BRNO], departmentIds: [], createdAt: POSTED });
    org.branches.listByName.mockResolvedValue([]);
    org.branches.namesByIds.mockResolvedValue([BRANCHES[0]]);
    org.countries.namesByCodes.mockResolvedValue([]);
    org.departments.namesByIds.mockResolvedValue([]);
    expect(await post({ scope: "audience", branchIds: [BRNO], postKey })).toMatchObject({ id: "stored", target: "Brno" });
  });

  it("also when both arrive at once, and stores a first one with its key", async () => {
    posts.findByPostKey.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "twin", createdAt: POSTED });
    posts.createForCompany.mockRejectedValue(Object.assign(new Error("duplicate"), { code: "23505" }));
    expect(await post({ scope: "company", postKey })).toEqual({ id: "twin", target: "All", updatedAt: POSTED.toISOString() });
    expect(stored()).toMatchObject({ postKey });
    await expect(post({ scope: "company", postKey: "nonsense" })).rejects.toMatchObject({ code: "invalid_argument" });
  });
});

describe("editing a notice (DA30, faults 9, 10 and 50)", () => {
  const opened = new Date("2026-12-01T10:00:00.123Z");
  const current = { id: "post-1", authorId: manager.userID, title: "Port closed", body: "Until Monday", severity: "info", updatedAt: opened };
  const saved = new Date("2026-12-02T10:00:00Z");
  // The notice as a colleague left it meanwhile.
  const theirs = {
    severity: "warning",
    title: "Port open",
    body: "From Tuesday",
    updatedAt: new Date("2026-12-01T11:00:00.456Z"),
    editedAt: new Date("2026-12-01T11:00:00.450Z"),
    editorName: "",
    editorEmail: "eva@firma.cz",
  };
  beforeEach(() => {
    posts.getByIdForCompany.mockResolvedValue(current);
    posts.saveEdit.mockResolvedValue({ ...current, updatedAt: saved });
    posts.getVersion.mockResolvedValue(theirs);
  });
  const edit = (patch: Record<string, unknown>) => announcementService.update(manager, "post-1", patch);

  it("notes who changed it and when, and hands back the new version", async () => {
    expect(await edit({ title: "Port open", seenUpdatedAt: opened.toISOString() })).toEqual({ updatedAt: saved.toISOString() });
    expect(posts.saveEdit).toHaveBeenCalledWith("post-1", COMPANY, { title: "Port open", editedAt: expect.any(Date), editedById: manager.userID }, { seenUpdatedAt: opened, readAgain: false });
  });

  it("is refused once somebody else changed it, before the write or during it", async () => {
    await expect(edit({ title: "Port open", seenUpdatedAt: "2026-12-01T09:00:00.000Z" })).rejects.toThrow("changed after you opened it");
    expect(posts.saveEdit).not.toHaveBeenCalled();
    posts.saveEdit.mockResolvedValue(null);
    await expect(edit({ title: "Port open", seenUpdatedAt: opened.toISOString() })).rejects.toThrow("changed after you opened it");
    posts.getVersion.mockResolvedValueOnce(null);
    await expect(edit({ title: "Port open" })).rejects.toThrow("The notice was deleted");
  });

  it("says with the refusal how the notice is now, so the dialog can keep the editor's text or take that one", async () => {
    const now = {
      current: { severity: "warning", title: "Port open", body: "From Tuesday", updatedAt: "2026-12-01T11:00:00.456Z", editedAt: "2026-12-01T11:00:00.450Z", editedByName: "eva@firma.cz" },
    };
    // Before the write: the version seen is not the stored one.
    await expect(edit({ title: "Port shut", seenUpdatedAt: "2026-12-01T09:00:00.000Z" })).rejects.toMatchObject({ code: "failed_precondition", details: now });
    expect(posts.saveEdit).not.toHaveBeenCalled();
    // During it: the write found another version.
    posts.saveEdit.mockResolvedValue(null);
    await expect(edit({ title: "Port shut", seenUpdatedAt: opened.toISOString() })).rejects.toMatchObject({ code: "failed_precondition", details: now });
    // Read again for the refusal, in the editor's company.
    expect(posts.getVersion).toHaveBeenCalledTimes(2);
    expect(posts.getVersion).toHaveBeenCalledWith("post-1", COMPANY);
    // Its text never edited, only asked to be read again: nobody is named.
    posts.getVersion.mockResolvedValue({ ...theirs, editedAt: null, editorName: null, editorEmail: null });
    await expect(edit({ title: "Port shut", seenUpdatedAt: opened.toISOString() })).rejects.toMatchObject({ details: { current: { editedAt: null, editedByName: null } } });
  });

  it("is not found, not changed, when the notice was deleted meanwhile, before the write or during it", async () => {
    posts.getVersion.mockResolvedValue(null);
    await expect(edit({ title: "Port shut", seenUpdatedAt: "2026-12-01T09:00:00.000Z" })).rejects.toMatchObject({ code: "not_found" });
    posts.saveEdit.mockResolvedValue(null);
    await expect(edit({ title: "Port shut", seenUpdatedAt: opened.toISOString() })).rejects.toMatchObject({ code: "not_found" });
  });

  it("takes the same save sent again, its first answer lost, for the one already stored", async () => {
    const seenUpdatedAt = "2026-12-01T09:00:00.000Z";
    await expect(edit({ title: "Port closed", seenUpdatedAt })).resolves.toEqual({ updatedAt: opened.toISOString() });
    posts.getByIdForCompany.mockResolvedValue({ ...current, announcedAt: new Date(opened) });
    await expect(edit({ title: "Port closed", readAgain: true, seenUpdatedAt })).resolves.toEqual({ updatedAt: opened.toISOString() });
    // Asked for by nobody yet: the text is the same, but it was not announced since.
    posts.getByIdForCompany.mockResolvedValue({ ...current, announcedAt: new Date("2026-12-01T08:00:00.000Z") });
    await expect(edit({ title: "Port closed", readAgain: true, seenUpdatedAt })).rejects.toThrow("changed after you opened it");
    expect(posts.saveEdit).not.toHaveBeenCalled();
  });

  it("writes nothing when nothing changed, and only announces it again when that is all that is asked", async () => {
    expect(await edit({ title: " Port closed ", body: "Until Monday", severity: "info" })).toEqual({ updatedAt: opened.toISOString() });
    expect(posts.saveEdit).not.toHaveBeenCalled();
    await edit({ title: "Port closed", readAgain: true });
    expect(posts.saveEdit).toHaveBeenCalledWith("post-1", COMPANY, {}, { seenUpdatedAt: undefined, readAgain: true });
  });
});

describe("what the board says about each reader", () => {
  const row = {
    id: "post-1", scope: "company", departmentId: null, branchId: null, country: null, countryCode: null, countryCodes: [], branchIds: [], departmentIds: [],
    severity: "info", title: "Port closed", body: "", authorId: "eva", authorName: "Eva", authorEmail: "eva@firma.cz", departmentName: null, branchName: null, branchCountryCode: null,
    createdAt: new Date("2026-12-01T10:00:00Z"), updatedAt: new Date("2026-12-01T10:00:00Z"), announcedAt: new Date("2026-12-01T10:00:00Z"),
    editedAt: null, editorName: null, editorEmail: null, readAt: null, waived: null,
  };

  it("asks one of the company's people to confirm it, not a superadmin working as that company (DA30, fault 73)", async () => {
    posts.listForAudience.mockResolvedValue([row]);
    expect((await announcementService.list(manager)).announcements[0]!.unread).toBe(true);
    users.getByIdInCompany.mockResolvedValue(null);
    expect((await announcementService.list({ ...manager, role: "superadmin" })).announcements[0]).toMatchObject({ unread: false, readAt: null });
  });

  it("does not ask about an earlier notice, and doesn't call it read either (DA30, fault 53)", async () => {
    posts.listForAudience.mockResolvedValue([{ ...row, readAt: new Date(), waived: true }]);
    expect((await announcementService.list(manager)).announcements[0]).toMatchObject({ unread: false, readAt: null });
  });

  it("names who edited it, counts them all only for a full list, and says whether the role may post", async () => {
    posts.listForAudience.mockResolvedValue([{ ...row, editedAt: new Date("2026-12-02T10:00:00Z"), editorName: "", editorEmail: "adam@firma.cz" }, row]);
    posts.countForAudience.mockResolvedValue(431);
    const board = await announcementService.list(manager);
    expect(board.announcements[0]).toMatchObject({ editedByName: "adam@firma.cz", editedAt: "2026-12-02T10:00:00.000Z" });
    expect(board).toMatchObject({ total: 431, viewer: { canPost: true } });
    posts.listForAudience.mockResolvedValue([row]);
    expect(await announcementService.list({ ...manager, role: "user" })).toMatchObject({ total: 1, viewer: { canPost: false } });
    expect(posts.countForAudience).toHaveBeenCalledTimes(1);
  });

  it("puts an older post for one branch in that branch's country, also when it is saved without its code", async () => {
    posts.listForAudience.mockResolvedValue([{ ...row, scope: "branch", branchId: BRNO, branchName: "Brno", branchCountry: "Czechia", branchCountryCode: null }]);
    expect((await announcementService.list(manager)).announcements[0]).toMatchObject({ target: "Brno", countryCodes: ["CZ"] });
  });

  it("takes the country of a branch saved without its code from the name (DA30, fault 55)", async () => {
    posts.listForAudience.mockResolvedValue([]);
    users.getByIdInCompany.mockResolvedValue({ departmentId: null, branchId: BRNO, reportsToUserId: null });
    org.branches.getByIdForCompany.mockResolvedValue({ id: BRNO, name: "Brno", country: "Czechia", countryCode: null });
    expect((await announcementService.list(manager)).viewer.countryCode).toBe("CZ");
  });
});

describe("a Read", () => {
  it("counts for the text it was pressed under, not for one everyone was asked to read again since", async () => {
    const announcedAt = new Date("2026-12-02T10:00:00.123Z");
    posts.getByIdForCompany.mockResolvedValue({ id: "post-1", scope: "company", authorId: "eva", announcedAt });
    await expect(announcementService.markRead(manager, "post-1", "2026-12-01T10:00:00.000Z")).rejects.toThrow("changed meanwhile and is to be read again");
    expect(posts.markRead).not.toHaveBeenCalled();
    await announcementService.markRead(manager, "post-1", announcedAt.toISOString());
    // A page loaded before the time was sent.
    await announcementService.markRead(manager, "post-1");
    expect(posts.markRead).toHaveBeenCalledTimes(2);
  });
});

describe("the older notices of somebody new (DA30, fault 53)", () => {
  const old = (id: string, departmentIds: string[]) => ({ id, scope: "audience", countryCodes: [], branchIds: [], departmentIds });

  it("waives those they did not see before, all of them for a new user", async () => {
    posts.listAnnouncedBefore.mockResolvedValue([old("all", []), old("fcl", [FCL]), old("lcl", [LCL])]);
    await announcementService.waiveEarlier(COMPANY, "jana", null);
    expect(posts.waive).toHaveBeenLastCalledWith(COMPANY, "jana", ["all", "fcl", "lcl"]);
    await announcementService.waiveEarlier(COMPANY, "jana", { departmentId: FCL, branchId: null });
    expect(posts.waive).toHaveBeenLastCalledWith(COMPANY, "jana", ["lcl"]);
    const before = posts.listAnnouncedBefore.mock.calls[0]![1] as Date;
    expect(Math.round((Date.now() - before.getTime()) / 86_400_000)).toBe(14);
  });

  it("waives at a moved branch those for its new country, for its own people only", async () => {
    const inCountry = (id: string, countryCodes: string[]) => ({ ...old(id, []), countryCodes });
    posts.listAnnouncedBefore.mockResolvedValue([inCountry("cz", ["CZ"]), inCountry("de", ["DE"]), old("fcl", [FCL])]);
    users.listByCompany.mockResolvedValue([
      { id: "jana", branchId: BRNO, departmentId: FCL },
      { id: "petr", branchId: BRNO, departmentId: null },
      { id: "hans", branchId: MUNICH, departmentId: null },
    ]);
    await announcementService.waiveEarlierAtBranch(COMPANY, BRANCHES[0]!);
    expect(posts.waive.mock.calls).toEqual([
      [COMPANY, "jana", ["de"]],
      [COMPANY, "petr", ["de", "fcl"]],
    ]);
  });

  it("never fails the change of the user it goes with", async () => {
    posts.listAnnouncedBefore.mockRejectedValue(new Error("lost the database"));
    await expect(announcementService.waiveEarlier(COMPANY, "jana", null)).resolves.toBeUndefined();
  });
});

describe("a document of a notice", () => {
  const attach = (fileName: string) =>
    announcementService.addAttachment(manager, "post-1", { fileName, fileType: "", fileSize: 3, fileData: "data:;base64,YWJj" } as never);

  it("may have a name of 255 letters, whatever their size, and no more (DA30, fault 41)", async () => {
    posts.getByIdForCompany.mockResolvedValue({ id: "post-1", authorId: manager.userID });
    files.createForCompany.mockResolvedValue({ id: "file-1", fileName: "", fileType: "", fileSize: 3 });
    await attach("ž".repeat(251) + ".pdf");
    expect(files.createForCompany).toHaveBeenCalled();
    await expect(attach("ž".repeat(252) + ".pdf")).rejects.toThrow("The file's name is too long");
  });

  it("is never a program (DA30, fault 42)", async () => {
    posts.getByIdForCompany.mockResolvedValue({ id: "post-1", authorId: manager.userID });
    for (const name of ["setup.exe", "Invoice.pdf.SCR", "run.bat "]) await expect(attach(name)).rejects.toThrow("Programs and scripts");
  });
});

describe("where the reader sits", () => {
  it("names the manager they report to, by e-mail without a name", async () => {
    posts.listForAudience.mockResolvedValue([]);
    users.getByIdInCompany.mockImplementation(async (id: string) =>
      id === manager.userID ? { departmentId: null, branchId: null, reportsToUserId: "boss" } : { displayName: "", email: "boss@firma.cz" },
    );
    expect((await announcementService.list(manager)).viewer.reportsToName).toBe("boss@firma.cz");
    expect(users.getByIdInCompany).toHaveBeenCalledWith("boss", COMPANY);
    users.getByIdInCompany.mockResolvedValue({ departmentId: null, branchId: null, reportsToUserId: null });
    expect((await announcementService.list(manager)).viewer.reportsToName).toBeNull();
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

// The company switch (Owl Council 3, T6 · D5): who gets into Trucking, and how a superadmin sets it.
const repo = vi.hoisted(() => ({ find: vi.fn(), set: vi.fn() }));
const users = vi.hoisted(() => ({ companyUsersWithRoles: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("../repositories/truckingSwitch.repository", () => ({ truckingSwitchRepository: repo }));
vi.mock("../../../lib/companyUsers", () => users);
vi.mock("../lib/users", () => ({ userName: vi.fn(async (id: string) => (id ? "Lukas Slavik" : "")) }));

import { NOT_OPEN, OFF_SWITCH, jobBeforeCutoverRefusal, onPilot, switchRefusal, truckingCallRefusal, truckingOpen } from "../lib/switchOver";
import { truckingSwitchService } from "../services/truckingSwitch.service";

const JANA = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c01";
const PETR = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c02";
const EVA = "7b0e4d53-08a5-4e5e-9a0b-0e2f6a1f1c03";
const on = (over = {}) => ({ mode: "on" as const, cutoverDay: "2027-01-11", pilotUserIds: [JANA], ...over });

describe("who gets into Trucking", () => {
  it("a superadmin always; nobody else while the company is off", () => {
    expect(truckingCallRefusal("superadmin", "", OFF_SWITCH, "2026-11-27")).toBeNull();
    for (const role of ["admin", "manager", "user", "warehouse", undefined, null]) expect(truckingCallRefusal(role, JANA, OFF_SWITCH, "2027-02-01")).toBe(NOT_OPEN);
  });

  it("a named pilot person from the cut-over day; not before it, not anybody else", () => {
    expect(truckingOpen(on(), "2027-01-10")).toBe(false);
    expect(truckingCallRefusal("user", JANA, on(), "2027-01-10")).toBe(NOT_OPEN);
    expect(truckingCallRefusal("user", JANA.toUpperCase(), on(), "2027-01-11")).toBeNull();
    expect(truckingCallRefusal("manager", PETR, on(), "2027-01-11")).toBe(NOT_OPEN);
    // A role that does not work in Trucking does not get in, even when named.
    expect(onPilot(on({ pilotUserIds: [JANA] }), JANA, "warehouse")).toBe(false);
  });

  it("nobody named: every admin, manager and user of the company; no day: from now", () => {
    const all = on({ pilotUserIds: [], cutoverDay: "" });
    for (const role of ["admin", "manager", "user"]) expect(truckingCallRefusal(role, PETR, all, "2026-11-27")).toBeNull();
    expect(truckingCallRefusal("warehouse", PETR, all, "2026-11-27")).toBe(NOT_OPEN);
  });

  it("refuses a setting that is not one", () => {
    expect(switchRefusal({ mode: "live", cutoverDay: "", pilotUserIds: [] })).toBe("Trucking is Off or On");
    expect(switchRefusal({ mode: "on", cutoverDay: "11.01.2027", pilotUserIds: [] })).toMatch(/must be a date/);
    expect(switchRefusal({ mode: "on", cutoverDay: "2027-01-11", pilotUserIds: Array.from({ length: 31 }, (_, i) => `${i}`) })).toBe("At most 30 pilot people");
    expect(switchRefusal({ mode: "on", cutoverDay: "2027-01-11", pilotUserIds: [JANA] })).toBeNull();
  });
});

describe("a job opened before the cut-over day", () => {
  it("finishes the old way once the company is on; nothing is refused while it is off", () => {
    expect(jobBeforeCutoverRefusal(on(), { jobNumber: "CZ1", createdDay: "2027-01-08" })).toBe(
      "Job CZ1 was opened before Trucking started here (11.01.2027): it finishes the old way. Book the road transport on a new job.",
    );
    expect(jobBeforeCutoverRefusal(on(), { jobNumber: "CZ1", createdDay: "2027-01-11" })).toBeNull();
    expect(jobBeforeCutoverRefusal(OFF_SWITCH, { jobNumber: "CZ1", createdDay: "2020-01-01" })).toBeNull();
    expect(jobBeforeCutoverRefusal(on(), { jobNumber: "CZ1", createdDay: "" })).toBeNull();
  });
});

describe("the switch", () => {
  const row = (over = {}) => ({ mode: "on", cutoverDay: "2027-01-11", pilotUserIds: [JANA], updatedBy: "Lukas Slavik", updatedAt: new Date("2026-11-27T10:00:00Z"), events: [], ...over });

  beforeEach(() => {
    vi.clearAllMocks();
    truckingSwitchService.forget();
    repo.find.mockResolvedValue(null);
    repo.set.mockResolvedValue(row());
    users.companyUsersWithRoles.mockResolvedValue([
      { id: JANA, email: "jana@firma.cz", displayName: "Jana", role: "user" },
      { id: PETR, email: "petr@firma.cz", displayName: "Petr", role: "warehouse" },
      { id: EVA, email: "eva@firma.cz", displayName: "Eva", role: "manager" },
    ]);
  });

  it("is set by a superadmin only, with the pilot people by name in its history", async () => {
    await expect(truckingSwitchService.set("c1", "u0", "admin", { mode: "on" })).rejects.toMatchObject({ code: "permission_denied" });
    repo.find.mockResolvedValue(row());
    const item = await truckingSwitchService.set("c1", "u0", "superadmin", { mode: "on", cutoverDay: "2027-01-11", pilotUserIds: [JANA.toUpperCase(), JANA], note: "Pilot desk" });
    expect(repo.set).toHaveBeenCalledWith("c1", { mode: "on", cutoverDay: "2027-01-11", pilotUserIds: [JANA], financeUserIds: [] }, "Lukas Slavik", expect.objectContaining({ mode: "on", people: ["Jana"], note: "Pilot desk" }));
    expect(item).toMatchObject({ mode: "on", open: false, pilot: [{ id: JANA, name: "Jana", gone: false }] });
  });

  // Test Council X-Q2 (a).
  it("names who of the pilot people does the finance work; a finance person must be on the pilot list", async () => {
    await expect(truckingSwitchService.set("c1", "u0", "superadmin", { mode: "on", pilotUserIds: [JANA], financeUserIds: [EVA] })).rejects.toMatchObject({
      code: "invalid_argument",
      message: "Each finance person must be on the pilot list: add them to the pilot people first",
    });
    await expect(truckingSwitchService.set("c1", "u0", "superadmin", { mode: "on", financeUserIds: [PETR] })).rejects.toMatchObject({ code: "invalid_argument" });
    repo.find.mockResolvedValue(row({ pilotUserIds: [JANA, EVA], financeUserIds: [EVA] }));
    const item = await truckingSwitchService.set("c1", "u0", "superadmin", { mode: "on", cutoverDay: "2027-01-11", pilotUserIds: [JANA, EVA], financeUserIds: [EVA.toUpperCase()] });
    expect(repo.set).toHaveBeenCalledWith(
      "c1",
      { mode: "on", cutoverDay: "2027-01-11", pilotUserIds: [JANA, EVA], financeUserIds: [EVA] },
      "Lukas Slavik",
      expect.objectContaining({ people: ["Jana", "Eva"], finance: ["Eva"] }),
    );
    expect(item.pilot).toEqual([
      { id: JANA, name: "Jana", gone: false, finance: false },
      { id: EVA, name: "Eva", gone: false, finance: true },
    ]);
    expect(item.finance).toEqual([{ id: EVA, name: "Eva", gone: false, finance: true }]);
    // Off drops the finance people with the desk.
    await truckingSwitchService.set("c1", "u0", "superadmin", { mode: "off", pilotUserIds: [JANA, EVA], financeUserIds: [EVA] });
    expect(repo.set).toHaveBeenLastCalledWith("c1", { mode: "off", cutoverDay: "", pilotUserIds: [], financeUserIds: [] }, "Lukas Slavik", expect.objectContaining({ finance: [] }));
  });

  it("On \"from now\" is kept as today, so the jobs opened before it are known", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-27T10:00:00Z"), toFake: ["Date"] });
    await truckingSwitchService.set("c1", "u0", "superadmin", { mode: "on", cutoverDay: "" });
    vi.useRealTimers();
    expect(repo.set).toHaveBeenCalledWith("c1", { mode: "on", cutoverDay: "2026-11-27", pilotUserIds: [], financeUserIds: [] }, "Lukas Slavik", expect.objectContaining({ cutoverDay: "2026-11-27" }));
  });

  it("refuses a pilot person who is no admin, manager or user of the company; Off drops the day and the desk", async () => {
    await expect(truckingSwitchService.set("c1", "u0", "superadmin", { mode: "on", pilotUserIds: [PETR] })).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(truckingSwitchService.set("c1", "u0", "superadmin", { mode: "on", pilotUserIds: ["x"] })).rejects.toMatchObject({ code: "invalid_argument" });
    await truckingSwitchService.set("c1", "u0", "superadmin", { mode: "off", cutoverDay: "2027-01-11", pilotUserIds: [JANA] });
    expect(repo.set).toHaveBeenLastCalledWith("c1", { mode: "off", cutoverDay: "", pilotUserIds: [], financeUserIds: [] }, "Lukas Slavik", expect.objectContaining({ mode: "off", people: [] }));
  });

  it("answers the guard and the menu: a superadmin without a read, a pilot person from the day", async () => {
    expect(await truckingSwitchService.callRefusal({ userID: "u0", companyID: "c1", role: "superadmin" })).toBeNull();
    expect(repo.find).not.toHaveBeenCalled();
    repo.find.mockResolvedValue(row());
    const day = new Date("2027-01-11T08:00:00Z");
    expect(await truckingSwitchService.callRefusal({ userID: JANA, companyID: "c1", role: "user" }, day)).toBeNull();
    expect(await truckingSwitchService.callRefusal({ userID: PETR, companyID: "c1", role: "user" }, day)).toBe(NOT_OPEN);
    expect(await truckingSwitchService.callRefusal(null, day)).toBe(NOT_OPEN);
    expect(await truckingSwitchService.access({ userID: PETR, companyID: "c1", role: "user" }, day)).toEqual({ allowed: false, open: true, mode: "on", cutoverDay: "2027-01-11" });
    // Kept a while: one read for all those calls.
    expect(repo.find).toHaveBeenCalledTimes(1);
  });

  it("marks a pilot person who is no longer a user who can work in Trucking", async () => {
    repo.find.mockResolvedValue(row({ pilotUserIds: [JANA, PETR] }));
    expect((await truckingSwitchService.get("c1")).pilot).toEqual([
      { id: JANA, name: "Jana", gone: false, finance: false },
      { id: PETR, name: "Petr", gone: true, finance: false },
    ]);
  });
});

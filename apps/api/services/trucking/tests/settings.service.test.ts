import { beforeEach, describe, expect, it, vi } from "vitest";

// The service runs for real against a stand-in repository (no database under vitest).
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const repo = vi.hoisted(() => ({ find: vi.fn(), save: vi.fn() }));
vi.mock("../repositories/settings.repository", () => ({ settingsRepository: repo }));
const runs = vi.hoisted(() => ({ lastRun: vi.fn() }));
vi.mock("../repositories/retention.repository", () => ({ retentionRepository: runs }));
vi.mock("../lib/users", () => ({ userName: vi.fn(async () => "Jana Nováková") }));

import { RETENTION_LINES } from "../lib/retention";
import { settingsService } from "../services/settings.service";
import { DEFAULT_SETTINGS } from "../lib/settingsRules";
import type { TruckingSettingsInput } from "../interfaces/interfaces";

const C = "00000000-0000-0000-0000-000000000001";
const U = "00000000-0000-0000-0000-000000000002";
const clone = (): TruckingSettingsInput => JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
const row = (version: number, values = clone()) => ({ ...values, id: "r", companyId: C, version, updatedBy: "Petr", updatedAt: new Date("2026-10-01T08:00:00Z") });

beforeEach(() => {
  vi.resetAllMocks();
  repo.find.mockResolvedValue(null);
  runs.lastRun.mockResolvedValue(null);
});

describe("trucking settings", () => {
  it("gives the defaults at version 0 before anything is saved", async () => {
    // emailConfigured: the server has no e-mail key (lib/email), so a transport order is recorded only.
    // retention: the periods in words and no run yet (Owl Council 3, D29).
    expect(await settingsService.get(C)).toEqual({
      ...DEFAULT_SETTINGS,
      retention: { lines: [...RETENTION_LINES], lastRun: null },
      version: 0,
      updatedAt: null,
      updatedBy: null,
      emailConfigured: false,
    });
  });

  it("lets only a manager, admin or superadmin save", async () => {
    await expect(settingsService.update(C, U, "user", clone(), 0)).rejects.toMatchObject({ code: "permission_denied" });
    expect(repo.save).not.toHaveBeenCalled();
    const next = clone();
    next.marginFloor.percent = 10;
    for (const role of ["manager", "admin", "superadmin"]) {
      repo.save.mockResolvedValueOnce(row(1, next));
      expect((await settingsService.update(C, U, role, next, 0)).marginFloor.percent).toBe(10);
    }
  });

  it("saves with the version read and writes one event with before and after", async () => {
    const next = clone();
    next.factors.kgPerLdm = 1850;
    repo.save.mockResolvedValue(row(1, next));
    const s = await settingsService.update(C, U, "manager", next, 0);
    expect(s).toMatchObject({ version: 1, updatedBy: "Petr", updatedAt: "2026-10-01T08:00:00.000Z" });
    expect(repo.save).toHaveBeenCalledWith(C, 0, next, "Jana Nováková", {
      kind: "settings_updated",
      customerId: null,
      byUserId: U,
      byName: "Jana Nováková",
      payload: { changes: { factors: { before: DEFAULT_SETTINGS.factors, after: next.factors } } },
    });
  });

  it("refuses a stale version with 409 and the plain message", async () => {
    repo.find.mockResolvedValue(row(3));
    const next = clone();
    next.factors.kgPerCbm = 300;
    await expect(settingsService.update(C, U, "manager", next, 2)).rejects.toMatchObject({
      code: "aborted",
      message: "Settings were changed by someone else. Reload and try again.",
    });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("refuses when the conditional write finds no row at the version (a save in between)", async () => {
    repo.find.mockResolvedValue(row(3));
    repo.save.mockResolvedValue(null);
    const next = clone();
    next.factors.kgPerCbm = 300;
    await expect(settingsService.update(C, U, "admin", next, 3)).rejects.toMatchObject({ code: "aborted" });
    expect(repo.save).toHaveBeenCalledWith(C, 3, expect.anything(), expect.anything(), expect.anything());
  });

  it("refuses invalid settings before reading or writing anything", async () => {
    const next = clone();
    next.serviceLevels[2].cutoff = "25:00";
    await expect(settingsService.update(C, U, "manager", next, 0)).rejects.toMatchObject({ code: "invalid_argument", message: "Service level D3: the cut-off must be a time like 12:00" });
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("does not save (nor bump the version) when nothing changed", async () => {
    repo.find.mockResolvedValue(row(2));
    expect((await settingsService.update(C, U, "manager", clone(), 2)).version).toBe(2);
    expect(repo.save).not.toHaveBeenCalled();
  });

  it("shows a \"Clear now\" run in a company that never saved its settings, and keeps them unconfirmed", async () => {
    const run = { at: "2026-11-30T09:00:00.000Z", by: "Jana Nováková", consignments: 2, trips: 1, events: 3, sessions: 0 };
    runs.lastRun.mockResolvedValue(run);
    expect(await settingsService.forScreen(C)).toMatchObject({ retention: { lastRun: run }, version: 0, updatedAt: null });
  });

  it("still shows a run recorded on the settings row before runs had their own table", async () => {
    const old = { at: "2026-10-02T03:00:00.000Z", by: "the daily job", consignments: 0, trips: 0, events: 0, sessions: 1 };
    repo.find.mockResolvedValue({ ...row(2), retentionRun: old });
    expect((await settingsService.forScreen(C)).retention.lastRun).toEqual(old);
  });

  // Review of system-27: the settings are read on every booking, trip and price - only the Settings screen reads the run's table.
  it("reads the retention run's own table only for the Settings screen", async () => {
    await settingsService.get(C);
    expect(runs.lastRun).not.toHaveBeenCalled();
    await settingsService.forScreen(C);
    expect(runs.lastRun).toHaveBeenCalledWith(C);
  });
});

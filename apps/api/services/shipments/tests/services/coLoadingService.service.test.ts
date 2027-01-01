import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn(), waitingOn: vi.fn(), byName: vi.fn(), setClosed: vi.fn(), setInlandWeight: vi.fn(), setTransit: vi.fn(), setHandlingAgent: vi.fn(), setMoney: vi.fn(), create: vi.fn(), update: vi.fn() }));
const settings = vi.hoisted(() => ({ get: vi.fn(), savePlanningPct: vi.fn(), saveChecklist: vi.fn(), saveWaitingFrom: vi.fn(), saveScreeningDays: vi.fn() }));
vi.mock("encore.dev/api", () => import("../../../../lib/tests/encoreApi.stub"));
const customers = vi.hoisted(() => ({ _internalCustomerRefs: vi.fn(), _internalCompaniesWithRole: vi.fn() }));
vi.mock("encore.dev/log", () => ({ default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));
vi.mock("~encore/clients", () => ({ customers }));
vi.mock("../../lib/userName", () => ({ userNameOf: async () => "Jana Nová" }));
vi.mock("../../repositories/coLoadingService.repository", () => ({ coLoadingServiceRepository: repo }));
const changes = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("../../repositories/coLoadingChange.repository", () => ({ coLoadingChangeRepository: changes }));
vi.mock("../../repositories/coLoadingSetting.repository", () => ({ coLoadingSettingRepository: settings }));
// What a service's sailings are decides whether its lane may change on an edit (update).
const sailingRepo = vi.hoisted(() => ({ listByService: vi.fn(async () => [] as unknown[]) }));
vi.mock("../../repositories/coLoadingSailing.repository", () => ({ coLoadingSailingRepository: sailingRepo }));

import { ChangedMeanwhile } from "../../lib/coLoadingMeanwhile";
import { coLoadingServiceService as service } from "../../services/coLoadingService.service";

// Co-Loading's services against a stand-in for the database: a name taken by a closed service
// or an open one, closing and reopening twice, and what a closed service still refuses.

const COMPANY = "86f202b1-7449-441b-9c5b-5bf4d89f8d88";
const SERVICE = "11111111-1111-4111-8111-111111111111";
const MANAGER = { userID: "u-manager", companyID: COMPANY, role: "manager" };
// Who a change is kept under in the history.
const JANA = { id: "u-manager", name: "Jana Nová" };

const row = (more = {}) => ({
  id: SERVICE,
  companyId: COMPANY,
  name: "Import from Shanghai",
  serviceName: "ISHA",
  frequency: "weekly",
  direction: "import",
  mode: "sea_lcl",
  origin: "",
  destination: "",
  note: "",
  inlandWeightKg: null as number | null,
  handlingAgentId: null as string | null,
  createdById: "u-manager",
  createdByName: "Jana Nová",
  createdAt: new Date("2026-11-20T08:00:00Z"),
  updatedAt: new Date("2026-11-20T08:00:00Z"),
  deletedAt: null,
  closedAt: null as Date | null,
  closedById: null as string | null,
  closedByName: "",
  ...more,
});
const input = { name: "Import from Shanghai", serviceName: "ISHA", frequency: "weekly", direction: "import", mode: "sea_lcl" };

beforeEach(() => {
  vi.clearAllMocks();
  repo.get.mockResolvedValue(row());
  repo.list.mockResolvedValue([]);
});

describe("a new service", () => {
  it("is refused with a name the company has: reopen a closed one, or pick another", async () => {
    repo.create.mockResolvedValue(null);
    repo.byName.mockResolvedValue(row({ name: "IMPORT FROM SHANGHAI", closedAt: new Date() }));
    await expect(service.create(input, MANAGER)).rejects.toMatchObject({ code: "already_exists", message: 'There is a closed service called "IMPORT FROM SHANGHAI" already. Reopen it instead.' });
    repo.byName.mockResolvedValue(row());
    await expect(service.create(input, MANAGER)).rejects.toMatchObject({ code: "already_exists", message: 'There is a service called "Import from Shanghai" already.' });
    expect(repo.byName).toHaveBeenCalledWith("Import from Shanghai", COMPANY);
    // Typed in other letters: the service is named as it is stored, so it is found.
    await expect(service.create({ ...input, name: "import from SHANGHAI" }, MANAGER)).rejects.toMatchObject({ message: 'There is a service called "Import from Shanghai" already.' });
  });

  it("is made in the caller's company, by them", async () => {
    repo.create.mockImplementation(async (values: object) => row(values));
    await service.create({ ...input, name: "  Import  from Shanghai " }, MANAGER);
    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ companyId: COMPANY, name: "Import from Shanghai", createdById: "u-manager", createdByName: "Jana Nová" }));
  });
});

describe("one open service per Service Name, direction and kind of freight (Owl Council 2, M2)", () => {
  const OTHER = "22222222-2222-4222-8222-222222222222";
  const second = { ...input, name: "Shanghai second box" };

  it("refuses a second open one: both would claim the same shipments, and nothing is written", async () => {
    repo.list.mockResolvedValue([row()]);
    await expect(service.create(second, MANAGER)).rejects.toMatchObject({
      code: "already_exists",
      message: '"Import from Shanghai" is open and already takes the ISHA import shipments by sea freight. A second open service would claim the same shipments: use that one, or close it first.',
    });
    // Sea FCL takes sea freight too, and the Service Name is read in any case.
    await expect(service.create({ ...second, mode: "sea_fcl" }, MANAGER)).rejects.toMatchObject({ code: "already_exists" });
    repo.list.mockResolvedValue([row({ serviceName: " isha " })]);
    await expect(service.create(second, MANAGER)).rejects.toMatchObject({ code: "already_exists" });
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.list).toHaveBeenCalledWith(COMPANY);
  });

  it("lets through another Service Name, another kind of freight, and a lane whose service is closed", async () => {
    repo.create.mockImplementation(async (values: object) => row(values));
    repo.list.mockResolvedValue([row()]);
    await service.create({ ...second, serviceName: "Domestic" }, MANAGER);
    await service.create({ ...second, mode: "air" }, MANAGER);
    repo.list.mockResolvedValue([row({ closedAt: new Date() })]);
    await service.create(second, MANAGER);
    expect(repo.create).toHaveBeenCalledTimes(3);
  });

  it("lets an export service open beside the import one of the same Service Name, and refuses a second export one (owner's decision, 29 Dec 2026)", async () => {
    repo.create.mockImplementation(async (values: object) => row(values));
    repo.list.mockResolvedValue([row()]);
    await service.create({ ...second, name: "Export to Shanghai", direction: "export" }, MANAGER);
    expect(repo.create).toHaveBeenCalledTimes(1);
    repo.list.mockResolvedValue([row(), row({ id: OTHER, name: "Export to Shanghai", direction: "export" })]);
    await expect(service.create({ ...second, name: "Export 2", direction: "export" }, MANAGER)).rejects.toMatchObject({
      code: "already_exists",
      message: expect.stringContaining('"Export to Shanghai" is open and already takes the ISHA export shipments'),
    });
    // Beside each other on the list, neither names the other.
    expect((await service.list(COMPANY, "manager")).every((s) => !("sameLaneAs" in s))).toBe(true);
  });

  it("names the lane when another service opened on it at the same moment, which the database's rule stopped (Test Council S1-13)", async () => {
    // Create: no service of the name, but the insert was stopped - the lane was taken a moment ago.
    repo.list.mockResolvedValueOnce([]).mockResolvedValueOnce([row({ id: OTHER, name: "Shanghai second box" })]);
    repo.create.mockResolvedValue(null);
    repo.byName.mockResolvedValue(null);
    await expect(service.create(second, MANAGER)).rejects.toMatchObject({ code: "already_exists", message: expect.stringContaining('"Shanghai second box" is open and already takes the ISHA import shipments') });
    // Reopen: the update is stopped by the index.
    repo.get.mockResolvedValue(row({ closedAt: new Date() }));
    repo.list.mockResolvedValueOnce([row({ closedAt: new Date() })]).mockResolvedValueOnce([row({ closedAt: new Date() }), row({ id: OTHER, name: "Shanghai second box" })]);
    repo.setClosed.mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { code: "23505" }));
    await expect(service.reopen(SERVICE, MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining('"Shanghai second box" is open') });
  });

  it("refuses to reopen a service whose lane another open one took meanwhile, and reopens it when it is the only one", async () => {
    repo.get.mockResolvedValue(row({ closedAt: new Date() }));
    repo.list.mockResolvedValue([row({ closedAt: new Date() }), row({ id: OTHER, name: "Shanghai second box" })]);
    await expect(service.reopen(SERVICE, MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining('"Shanghai second box" is open and already takes the ISHA import shipments') });
    expect(repo.setClosed).not.toHaveBeenCalled();
    // Itself in the list is no clash.
    repo.list.mockResolvedValue([row({ closedAt: new Date() })]);
    repo.setClosed.mockResolvedValue(row());
    await service.reopen(SERVICE, MANAGER);
    expect(repo.setClosed).toHaveBeenCalledWith(SERVICE, COMPANY, false, JANA);
  });

  it("names, on the list, the other open service of a lane that two already share - made before the rule or at the same moment (Test Council S1-13)", async () => {
    const SECOND = "33333333-3333-4333-8333-333333333333";
    const THIRD = "44444444-4444-4444-8444-444444444444";
    repo.list.mockResolvedValue([row(), row({ id: SECOND, name: "Shanghai second box", mode: "sea_fcl" }), row({ id: THIRD, name: "Old Shanghai", closedAt: new Date() })]);
    const listed = await service.list(COMPANY, "manager");
    expect(listed.map((s) => [s.name, s.sameLaneAs])).toEqual([
      ["Import from Shanghai", "Shanghai second box"],
      ["Shanghai second box", "Import from Shanghai"],
      // A closed one takes nothing new: no clash.
      ["Old Shanghai", undefined],
    ]);
    repo.list.mockResolvedValue([row(), row({ id: SECOND, name: "Domestic box", serviceName: "Domestic" })]);
    expect((await service.list(COMPANY, "user")).every((s) => !("sameLaneAs" in s))).toBe(true);
  });
});

describe("the history of a service and of the settings (owner's decision, 29 Dec 2026)", () => {
  const kept = (kind: string, more = {}) => ({ id: `c-${kind}`, kind, oldValue: "", newValue: "", changedAt: new Date("2026-12-29T09:00:00Z"), changedByName: "Eva Malá", ...more });

  it("is read by everyone down to the service's making, its money changes by managers only", async () => {
    changes.list.mockResolvedValue([kept("money"), kept("reopened"), kept("closed")]);
    expect((await service.history(SERVICE, COMPANY, "manager")).map((e) => e.text)).toEqual(["Money settings changed", "Service reopened", "Service closed", "Service created"]);
    const seen = await service.history(SERVICE, COMPANY, "user");
    expect(seen.map((e) => e.text)).toEqual(["Service reopened", "Service closed", "Service created"]);
    expect(seen.at(-1)).toMatchObject({ by: "Jana Nová", at: "2026-11-20T08:00:00.000Z" });
    expect(changes.list).toHaveBeenCalledWith(COMPANY, SERVICE);
  });

  it("says a closing from before the history was kept", async () => {
    changes.list.mockResolvedValue([]);
    repo.get.mockResolvedValue(row({ closedAt: new Date("2026-12-01T09:00:00Z"), closedByName: "Petr" }));
    expect((await service.history(SERVICE, COMPANY, "user")).map((e) => [e.text, e.by])).toEqual([["Service closed", "Petr"], ["Service created", "Jana Nová"]]);
  });

  it("does not read a service of another company, and reads the settings' own", async () => {
    repo.get.mockResolvedValue(null);
    await expect(service.history(SERVICE, COMPANY, "manager")).rejects.toMatchObject({ code: "not_found" });
    expect(changes.list).not.toHaveBeenCalled();
    changes.list.mockResolvedValue([kept("planning_pct", { oldValue: "85", newValue: "90" })]);
    expect(await service.settingsHistory(COMPANY)).toEqual([{ id: "c-planning_pct", at: "2026-12-29T09:00:00.000Z", by: "Eva Malá", text: "Planning share: 85% → 90%" }]);
    expect(changes.list).toHaveBeenCalledWith(COMPANY, null);
  });
});

describe("closing and reopening a service", () => {
  it("keeps who closed it first when it is closed again", async () => {
    const closedAt = new Date("2026-11-21T10:00:00Z");
    repo.get.mockResolvedValue(row({ closedAt, closedById: "u-first", closedByName: "Eva Malá" }));
    expect(await service.close(SERVICE, MANAGER)).toMatchObject({ closedAt: closedAt.toISOString(), closedByName: "Eva Malá" });
    expect(repo.setClosed).not.toHaveBeenCalled();
  });

  it("closes an open one as the manager who does it", async () => {
    repo.setClosed.mockResolvedValue(row({ closedAt: new Date(), closedByName: "Jana Nová" }));
    await service.close(SERVICE, MANAGER);
    expect(repo.setClosed).toHaveBeenCalledWith(SERVICE, COMPANY, true, JANA, expect.any(Function));
  });

  it("is refused while bookings of its handling agent wait: the agent could not follow them any more", async () => {
    repo.setClosed.mockImplementationOnce(async (...args: unknown[]) => (args[4] as (waiting: number) => void)(2));
    await expect(service.close(SERVICE, MANAGER)).rejects.toMatchObject({ code: "failed_precondition", message: "This service has 2 requests or files of its handling agent waiting: accept or refuse them first." });
    repo.setClosed.mockImplementationOnce(async (...args: unknown[]) => ((args[4] as (waiting: number) => void)(0), row({ closedAt: new Date() })));
    await expect(service.close(SERVICE, MANAGER)).resolves.toMatchObject({ id: SERVICE });
  });

  it("reopens a closed one, and leaves an open one as it is", async () => {
    expect(await service.reopen(SERVICE, MANAGER)).toMatchObject({ closedAt: null });
    expect(repo.setClosed).not.toHaveBeenCalled();
    repo.get.mockResolvedValue(row({ closedAt: new Date() }));
    repo.setClosed.mockResolvedValue(row());
    await service.reopen(SERVICE, MANAGER);
    expect(repo.setClosed).toHaveBeenCalledWith(SERVICE, COMPANY, false, JANA);
  });

  it("does not find a service of another company", async () => {
    repo.get.mockResolvedValue(null);
    await expect(service.close(SERVICE, MANAGER)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.get("not-an-id", COMPANY)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.page("not-an-id", COMPANY)).rejects.toMatchObject({ code: "not_found" });
  });

  it("says on its own page how much of its agent waits, to whoever opens it", async () => {
    repo.get.mockResolvedValue(row());
    repo.waitingOn.mockResolvedValue(4);
    expect(await service.page(SERVICE, COMPANY)).toMatchObject({ id: SERVICE, agentWaiting: 4 });
    expect(repo.waitingOn).toHaveBeenCalledWith(SERVICE, COMPANY);
  });
});

describe("a service's inland weight", () => {
  it("is refused while the service is closed: nothing is written", async () => {
    repo.get.mockResolvedValue(row({ closedAt: new Date() }));
    await expect(service.setInlandWeight(SERVICE, 20000, COMPANY)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(repo.setInlandWeight).not.toHaveBeenCalled();
  });

  it("is refused outside 1,000 to 50,000 kg, and taken off with null", async () => {
    await expect(service.setInlandWeight(SERVICE, 500, COMPANY)).rejects.toMatchObject({ code: "invalid_argument" });
    repo.setInlandWeight.mockResolvedValue(row());
    await service.setInlandWeight(SERVICE, null, COMPANY, undefined, "u-manager");
    expect(repo.setInlandWeight).toHaveBeenCalledWith(SERVICE, COMPANY, null, undefined, JANA);
  });
});

describe("the company's planning share", () => {
  it("is 85% until a manager changes it, and saved for the caller's company only", async () => {
    settings.get.mockResolvedValue(null);
    expect(await service.settings(COMPANY, "user")).toMatchObject({ planningVolumePct: 85, changed: false, canEdit: false });
    await expect(service.saveSettings(49, MANAGER)).rejects.toMatchObject({ code: "invalid_argument" });
    settings.get.mockResolvedValue({ companyId: COMPANY, planningVolumePct: 80 });
    expect(await service.saveSettings(80, MANAGER)).toMatchObject({ planningVolumePct: 80, changed: true, canEdit: true });
    expect(settings.savePlanningPct).toHaveBeenCalledWith(COMPANY, 80, JANA, undefined);
  });

  it("keeps the company's own checklist per direction, tidied, and the six steps where none is set (C5)", async () => {
    settings.get.mockResolvedValue(null);
    expect((await service.settings(COMPANY, "user")).checklistImport).toHaveLength(6);
    await expect(service.saveChecklist("sideways", ["A"], MANAGER)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.saveChecklist("import", ["A", "a"], MANAGER)).rejects.toMatchObject({ code: "invalid_argument" });
    settings.get.mockResolvedValue({ companyId: COMPANY, planningVolumePct: 85, checklistImport: ["Booking confirmed", "Devanned"], checklistExport: null });
    const saved = await service.saveChecklist("import", [" Booking confirmed ", "Devanned", ""], MANAGER);
    expect(settings.saveChecklist).toHaveBeenCalledWith(COMPANY, "import", ["Booking confirmed", "Devanned"], JANA, 85, undefined, undefined);
    // A row made for the checklist alone still plans with the starting figure.
    expect(saved).toMatchObject({ changed: false, checklistImport: ["Booking confirmed", "Devanned"] });
    expect(saved.checklistExport).toHaveLength(6);
  });
});

describe("the day the waiting lists count from (Owl Council 2, L3)", () => {
  it("is none until a manager sets it, saved for the caller's company, and cleared with null", async () => {
    settings.get.mockResolvedValue(null);
    expect((await service.settings(COMPANY, "user")).waitingFrom).toBeNull();
    settings.get.mockResolvedValue({ planningVolumePct: 85, checklistImport: null, checklistExport: null, waitingFrom: "2026-12-01" });
    expect((await service.saveWaitingFrom("2026-12-01", MANAGER)).waitingFrom).toBe("2026-12-01");
    expect(settings.saveWaitingFrom).toHaveBeenLastCalledWith(COMPANY, "2026-12-01", JANA, 85, undefined);
    await service.saveWaitingFrom(null, MANAGER);
    expect(settings.saveWaitingFrom).toHaveBeenLastCalledWith(COMPANY, null, JANA, 85, undefined);
  });

  it("refuses what is not a day: nothing is written", async () => {
    // 31.02. passes the pattern and Date.parse (it rolls over to March): it must not reach the database as an error.
    for (const bad of ["1.12.2026", "2026-13-40", "", "2026-02-31", "2026-04-31"]) await expect(service.saveWaitingFrom(bad, MANAGER)).rejects.toMatchObject({ code: "invalid_argument", message: "The day the waiting lists count from is not a date." });
    expect(settings.saveWaitingFrom).not.toHaveBeenCalled();
  });

  it("refuses a day still to come and a year typed short: nothing is written", async () => {
    await expect(service.saveWaitingFrom("2999-01-01", MANAGER)).rejects.toMatchObject({ code: "invalid_argument", message: "The day the waiting lists count from can't be in the future: no shipment would wait." });
    await expect(service.saveWaitingFrom("0026-12-28", MANAGER)).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("Check the year") });
    expect(settings.saveWaitingFrom).not.toHaveBeenCalled();
  });
});

describe("how long a clear screening counts (Council Outlay 19, C8)", () => {
  it("is a year until a manager sets another, from 30 to 365 whole days", async () => {
    settings.get.mockResolvedValue(null);
    expect((await service.settings(COMPANY, "user")).screeningValidDays).toBe(365);
    settings.get.mockResolvedValue({ planningVolumePct: 85, checklistImport: null, checklistExport: null, waitingFrom: null, screeningValidDays: 180 });
    expect((await service.saveScreeningDays(180, MANAGER, 365)).screeningValidDays).toBe(180);
    expect(settings.saveScreeningDays).toHaveBeenLastCalledWith(COMPANY, 180, JANA, 85, 365);
    settings.saveScreeningDays.mockClear();
    for (const bad of [29, 366, 90.5]) await expect(service.saveScreeningDays(bad, MANAGER)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(settings.saveScreeningDays).not.toHaveBeenCalled();
  });
});

describe("a service's money settings (Council Outlay 14, B4)", () => {
  const defaults = [{ kind: "ocean", amount: 2100, currency: "usd", note: " tariff " }];

  it("reads them from the service of the caller's company, and none where it has none", async () => {
    repo.get.mockResolvedValue(row({ defaultBoxCosts: null, minEarningPerWm: "85.50" }));
    expect(await service.money(SERVICE, COMPANY)).toEqual({ defaultBoxCosts: null, minEarningPerWm: 85.5, updatedByName: "", updatedAt: null });
    expect(repo.get).toHaveBeenCalledWith(SERVICE, COMPANY);
  });

  it("saves them tidied, as the three costs of one container", async () => {
    repo.setMoney.mockImplementation(async (_id: string, _company: string, money: { defaultBoxCosts: unknown; minEarningPerWm: number | null }) => row({ defaultBoxCosts: money.defaultBoxCosts, minEarningPerWm: String(money.minEarningPerWm) }));
    const saved = await service.saveMoney(SERVICE, { defaultBoxCosts: defaults, minEarningPerWm: 80 }, COMPANY);
    expect(repo.setMoney).toHaveBeenCalledWith(SERVICE, COMPANY, {
      defaultBoxCosts: [
        { kind: "origin", amount: null, currency: "EUR", note: "" },
        { kind: "ocean", amount: 2100, currency: "USD", note: "tariff" },
        { kind: "destination", amount: null, currency: "EUR", note: "" },
      ],
      minEarningPerWm: 80,
    }, { id: null, name: "" }, undefined);
    // With who saves them, kept by name (Owl Council 2, F11).
    await service.saveMoney(SERVICE, { defaultBoxCosts: null, minEarningPerWm: 60 }, COMPANY, "u-manager");
    expect(repo.setMoney).toHaveBeenLastCalledWith(SERVICE, COMPANY, { defaultBoxCosts: null, minEarningPerWm: 60 }, JANA, undefined);
    expect(saved.minEarningPerWm).toBe(80);
  });

  it("refuses a cost or a minimum that is none: nothing is written", async () => {
    await expect(service.saveMoney(SERVICE, { defaultBoxCosts: [{ kind: "ocean", amount: -5, currency: "EUR", note: "" }], minEarningPerWm: null }, COMPANY)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(service.saveMoney(SERVICE, { defaultBoxCosts: null, minEarningPerWm: 0 }, COMPANY)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repo.setMoney).not.toHaveBeenCalled();
  });

  it("does not find the service of another company, nor one gone by the time it is written", async () => {
    repo.get.mockResolvedValue(null);
    await expect(service.money(SERVICE, COMPANY)).rejects.toMatchObject({ code: "not_found" });
    await expect(service.saveMoney(SERVICE, { defaultBoxCosts: null, minEarningPerWm: 50 }, COMPANY)).rejects.toMatchObject({ code: "not_found" });
    expect(repo.setMoney).not.toHaveBeenCalled();
    repo.get.mockResolvedValue(row());
    repo.setMoney.mockResolvedValue(null);
    await expect(service.saveMoney(SERVICE, { defaultBoxCosts: null, minEarningPerWm: 50 }, COMPANY)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("a save over a colleague's change since the dialog opened", () => {
  const refusal = (what: string, by = "") => ({
    code: "failed_precondition",
    message: `${what} changed meanwhile${by}. Nothing was saved: the dialog now shows what is stored, with your changes kept - check them and save again.`,
  });

  it("hands what the dialog showed to the write, and says its refusal in words", async () => {
    repo.setTransit.mockRejectedValueOnce(new ChangedMeanwhile());
    await expect(service.setTransit(SERVICE, 20, 3, COMPANY, { transitDays: 18, hubDays: 3 }, "u-manager")).rejects.toMatchObject(refusal("The transit days of this service were"));
    expect(repo.setTransit).toHaveBeenCalledWith(SERVICE, COMPANY, 20, 3, { transitDays: 18, hubDays: 3 }, JANA);
    // None is shown as null, which is not "not sent".
    repo.setInlandWeight.mockRejectedValueOnce(new ChangedMeanwhile());
    await expect(service.setInlandWeight(SERVICE, 20000, COMPANY, null, "u-manager")).rejects.toMatchObject(refusal("The inland weight of this service was"));
    expect(repo.setInlandWeight).toHaveBeenCalledWith(SERVICE, COMPANY, 20000, null, JANA);
    // The money settings keep who saved them last: named.
    repo.setMoney.mockRejectedValueOnce(new ChangedMeanwhile("Eva Malá"));
    await expect(service.saveMoney(SERVICE, { defaultBoxCosts: null, minEarningPerWm: 60 }, COMPANY, "u-manager", { defaultBoxCosts: null, minEarningPerWm: 80 })).rejects.toMatchObject(refusal("The money settings of this service were", " by Eva Malá"));
  });

  it("refuses each part of the settings by itself, naming it", async () => {
    settings.get.mockResolvedValue(null);
    settings.savePlanningPct.mockRejectedValueOnce(new ChangedMeanwhile());
    await expect(service.saveSettings(80, MANAGER, 85)).rejects.toMatchObject(refusal("The planning share was"));
    expect(settings.savePlanningPct).toHaveBeenCalledWith(COMPANY, 80, JANA, 85);
    settings.saveChecklist.mockRejectedValueOnce(new ChangedMeanwhile());
    await expect(service.saveChecklist("export", ["A"], MANAGER, ["B"])).rejects.toMatchObject(refusal("The checklist for export sailings was"));
    expect(settings.saveChecklist).toHaveBeenCalledWith(COMPANY, "export", ["A"], JANA, 85, ["B"], undefined);
    settings.saveWaitingFrom.mockRejectedValueOnce(new ChangedMeanwhile());
    await expect(service.saveWaitingFrom("2026-12-01", MANAGER, null)).rejects.toMatchObject(refusal("The day the waiting lists count from was"));
    expect(settings.saveWaitingFrom).toHaveBeenCalledWith(COMPANY, "2026-12-01", JANA, 85, null);
  });

  it("refuses Edit service over another name, before the write and in it", async () => {
    repo.byName.mockResolvedValue(null);
    const shown = { ...input, origin: "", destination: "", note: "" };
    repo.get.mockResolvedValueOnce(row({ name: "Shanghai weekly" }));
    await expect(service.update(SERVICE, { ...input, note: "x" }, COMPANY, shown, "u-manager")).rejects.toMatchObject(refusal("This service was"));
    expect(repo.update).not.toHaveBeenCalled();
    // Changed between the check and the write: the row's lock tells.
    repo.update.mockRejectedValueOnce(new ChangedMeanwhile());
    await expect(service.update(SERVICE, { ...input, note: "x" }, COMPANY, shown, "u-manager")).rejects.toMatchObject(refusal("This service was"));
    expect(repo.update).toHaveBeenCalledWith(SERVICE, COMPANY, expect.objectContaining({ note: "x" }), { withoutSailings: false, expected: shown, by: JANA, judge: expect.any(Function) });
  });
});

describe("editing a service", () => {
  const OTHER = "22222222-2222-4222-8222-222222222222";
  const edit = (more = {}) => service.update(SERVICE, { ...input, ...more }, COMPANY, undefined, "u-manager");
  const LOCKED = /Service Name, direction and mode can't change once the service has sailings/;

  beforeEach(() => {
    repo.byName.mockResolvedValue(null);
    repo.update.mockImplementation(async (_id: string, _companyId: string, values: object) => row(values));
  });

  it("keeps its direction while its handling agent waits for an answer: the queue it is given in would be gone", async () => {
    repo.update.mockImplementationOnce(async (...args: unknown[]) => (args[3] as { judge: (waiting: number) => void }).judge(1));
    await expect(edit({ direction: "export" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(/waiting: accept or refuse it first/) });
  });

  it("does not change the Service Name of a service with a sailing: nothing is written", async () => {
    sailingRepo.listByService.mockResolvedValueOnce([{ id: "sailing-1" }]);
    await expect(edit({ serviceName: "Domestic" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(LOCKED) });
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("writes a new lane only while the service still has no sailing, and refuses it when one was made since they were counted", async () => {
    await edit({ serviceName: "Domestic" });
    expect(repo.update).toHaveBeenLastCalledWith(SERVICE, COMPANY, expect.objectContaining({ serviceName: "Domestic" }), { withoutSailings: true, by: JANA, judge: expect.any(Function) });
    // A sailing made between the count and the write: the write changes nothing, though the service is still there.
    repo.update.mockResolvedValueOnce(null);
    await expect(edit({ serviceName: "Domestic" })).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringMatching(LOCKED) });
    // An edit that keeps the lane is not held to the sailings.
    await edit({ name: "Shanghai weekly" });
    expect(repo.update).toHaveBeenLastCalledWith(SERVICE, COMPANY, expect.objectContaining({ name: "Shanghai weekly" }), { withoutSailings: false, by: JANA, judge: expect.any(Function) });
  });

  it("refuses a name another service has, also when the database's rule stops it at the same moment", async () => {
    repo.byName.mockResolvedValueOnce(row({ id: OTHER, name: "Shanghai weekly" }));
    await expect(edit({ name: "Shanghai weekly" })).rejects.toMatchObject({ code: "already_exists", message: 'There is a service called "Shanghai weekly" already.' });
    expect(repo.update).not.toHaveBeenCalled();
    repo.update.mockRejectedValueOnce(Object.assign(new Error("duplicate key"), { code: "23505" }));
    await expect(edit({ name: "Shanghai weekly" })).rejects.toMatchObject({ code: "already_exists", message: "Another service took this name or lane just now. Reload and look again." });
  });

  it("does not find the service of another company, nor one gone by the time it is written", async () => {
    repo.get.mockResolvedValueOnce(null);
    await expect(edit()).rejects.toMatchObject({ code: "not_found" });
    expect(repo.update).not.toHaveBeenCalled();
    repo.get.mockResolvedValueOnce(row()).mockResolvedValueOnce(null);
    repo.update.mockResolvedValueOnce(null);
    await expect(edit({ serviceName: "Domestic" })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("a service's handling agent", () => {
  const AGENT = "aaaaaaaa-2222-4222-8222-222222222222";
  const OLD = "bbbbbbbb-3333-4333-8333-333333333333";
  const refs = (...found: [string, string][]) => customers._internalCustomerRefs.mockResolvedValue({ customers: found.map(([id, companyName]) => ({ id, companyName, label: "agent" })), contacts: [] });
  const handling = (...found: [string, string][]) => customers._internalCompaniesWithRole.mockResolvedValue({ companies: found.map(([id, approvalStatus]) => ({ id, approvalStatus })) });
  beforeEach(() => {
    handling([AGENT, ""]);
    repo.setHandlingAgent.mockImplementation(async (_id: string, _company: string, handlingAgentId: string | null) => row({ handlingAgentId }));
    refs([AGENT, "Shanghai Agency"], [OLD, "Old Agency"]);
  });

  it("is a company with the Handling agent role, kept with what the dialog showed and by whom", async () => {
    repo.get.mockResolvedValue(row({ handlingAgentId: OLD }));
    expect((await service.setHandlingAgent(SERVICE, AGENT.toUpperCase(), COMPANY, OLD, "u-manager")).handlingAgentId).toBe(AGENT);
    expect(customers._internalCompaniesWithRole).toHaveBeenCalledWith({ role: "handling_agent", ids: [AGENT] });
    expect(repo.setHandlingAgent).toHaveBeenCalledWith(SERVICE, COMPANY, AGENT, expect.any(Function), OLD, JANA, expect.any(Function), expect.any(Function));
    const nameOf = repo.setHandlingAgent.mock.calls[0]![3] as (id: string | null) => string;
    expect([nameOf(OLD), nameOf(AGENT), nameOf(null), nameOf("gone")]).toEqual(["Old Agency", "Shanghai Agency", "", "a company no longer in the Customer Database"]);
  });

  it("is not changed while bookings of the present one wait: they would stay in the box, seen by nobody at the other end", async () => {
    repo.get.mockResolvedValue(row({ handlingAgentId: OLD }));
    repo.setHandlingAgent.mockImplementationOnce(async (...args: unknown[]) => (args[6] as (waiting: number) => void)(1));
    await expect(service.setHandlingAgent(SERVICE, AGENT, COMPANY, OLD, "u-manager")).rejects.toMatchObject({ code: "failed_precondition", message: "This service has 1 request or file of its handling agent waiting: accept or refuse it first." });
    repo.setHandlingAgent.mockImplementationOnce(async (...args: unknown[]) => ((args[6] as (waiting: number) => void)(0), row({ handlingAgentId: AGENT })));
    expect((await service.setHandlingAgent(SERVICE, AGENT, COMPANY, OLD, "u-manager")).handlingAgentId).toBe(AGENT);
  });

  it("is not changed while shipments are still with the present one, unless that was agreed to", async () => {
    repo.get.mockResolvedValue(row({ handlingAgentId: OLD }));
    repo.setHandlingAgent.mockImplementation(async (...args: unknown[]) => ((args[7] as ((jobs: string[]) => void) | undefined)?.(["CZ1", "CZ2"]), row({ handlingAgentId: AGENT })));
    await expect(service.setHandlingAgent(SERVICE, AGENT, COMPANY, OLD, "u-manager")).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("2 shipments are still with this handling agent (CZ1, CZ2)") });
    expect((await service.setHandlingAgent(SERVICE, AGENT, COMPANY, OLD, "u-manager", true)).handlingAgentId).toBe(AGENT);
  });

  it("is refused when it is no company of ours, or is no id at all", async () => {
    refs();
    for (const id of [AGENT, "", "not-an-id"]) await expect(service.setHandlingAgent(SERVICE, id, COMPANY)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(repo.setHandlingAgent).not.toHaveBeenCalled();
  });

  it("is refused without the Handling agent role, or while the company waits for a manager's approval", async () => {
    for (const found of [[], [[AGENT, "pending"]], [[AGENT, "declined"]]] as [string, string][][]) {
      handling(...found);
      await expect(service.setHandlingAgent(SERVICE, AGENT, COMPANY)).rejects.toMatchObject({ code: "invalid_argument", message: expect.stringContaining("Handling agent role") });
    }
    customers._internalCompaniesWithRole.mockRejectedValue(new Error("down"));
    await expect(service.setHandlingAgent(SERVICE, AGENT, COMPANY)).rejects.toMatchObject({ code: "unavailable" });
    expect(repo.setHandlingAgent).not.toHaveBeenCalled();
  });

  it("stays when the company no longer has the role: saving the same one again is let through, and it can be taken off", async () => {
    handling();
    repo.get.mockResolvedValue(row({ handlingAgentId: OLD }));
    expect((await service.setHandlingAgent(SERVICE, OLD, COMPANY, OLD)).handlingAgentId).toBe(OLD);
    expect((await service.setHandlingAgent(SERVICE, null, COMPANY, OLD)).handlingAgentId).toBeNull();
  });

  it("is not named while the Customer Database cannot be read, but can be taken off", async () => {
    customers._internalCustomerRefs.mockRejectedValue(new Error("down"));
    repo.get.mockResolvedValue(row({ handlingAgentId: OLD }));
    await expect(service.setHandlingAgent(SERVICE, AGENT, COMPANY)).rejects.toMatchObject({ code: "unavailable" });
    expect(repo.setHandlingAgent).not.toHaveBeenCalled();
    expect((await service.setHandlingAgent(SERVICE, null, COMPANY, OLD)).handlingAgentId).toBeNull();
  });

  it("stays while the service is closed, and is not written over a colleague's change", async () => {
    repo.get.mockResolvedValue(row({ closedAt: new Date() }));
    await expect(service.setHandlingAgent(SERVICE, AGENT, COMPANY)).rejects.toMatchObject({ code: "failed_precondition" });
    expect(repo.setHandlingAgent).not.toHaveBeenCalled();
    repo.get.mockResolvedValue(row());
    repo.setHandlingAgent.mockRejectedValue(new ChangedMeanwhile());
    await expect(service.setHandlingAgent(SERVICE, AGENT, COMPANY, null)).rejects.toMatchObject({ code: "failed_precondition", message: expect.stringContaining("The handling agent of this service was changed meanwhile") });
  });
});

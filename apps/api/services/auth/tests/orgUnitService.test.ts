import { beforeEach, describe, expect, it, vi } from "vitest";

const org = vi.hoisted(() => ({
  departments: { getByIdForCompany: vi.fn(), updateForCompany: vi.fn(), createForCompany: vi.fn(), softDeleteForCompany: vi.fn() },
  branches: { getByIdForCompany: vi.fn(), updateForCompany: vi.fn(), createForCompany: vi.fn(), softDeleteForCompany: vi.fn(), countInCountry: vi.fn(), countNoticesLostByMove: vi.fn() },
  countries: { getByIdForCompany: vi.fn(), updateForCompany: vi.fn(), findByCode: vi.fn(), softDeleteForCompany: vi.fn() },
  users: { clearDepartment: vi.fn(), clearBranch: vi.fn() },
  locations: { getById: vi.fn(), listByCountry: vi.fn() },
}));
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
vi.mock("../repositories/orgUnit.repository", () => ({
  departmentRepository: org.departments,
  branchRepository: org.branches,
  countryRepository: org.countries,
  locationRepository: org.locations,
  inOrgUnitTurn: (_companyId: string, work: (units: typeof org) => unknown) => work(org),
}));
vi.mock("../repositories/locationPick.repository", () => ({ locationPickRepository: {} }));

const board = vi.hoisted(() => ({ waiveEarlierAtBranch: vi.fn() }));
vi.mock("../services/announcement.service", () => ({ announcementService: board }));

import { orgUnitService } from "../services/orgUnit.service";

const COMPANY = "c1";
const BRANCH = { id: "b1", name: "Brno Office", country: "Czechia", countryCode: "CZ", locationId: 7, city: "Brno" };
const SHOWN = { name: "Brno Office", countryCode: "CZ", locationId: 7 };
const saved = (row: object) => async (_id: string, _companyId: string, patch: object) => ({ ...row, ...patch });

beforeEach(() => {
  vi.resetAllMocks();
  org.departments.createForCompany.mockImplementation(async (_c: string, values: object) => ({ id: "d1", ...values }));
  org.branches.createForCompany.mockImplementation(async (_c: string, values: object) => ({ id: "b1", ...values }));
  org.branches.getByIdForCompany.mockResolvedValue(BRANCH);
  org.branches.updateForCompany.mockImplementation(saved(BRANCH));
  org.countries.findByCode.mockImplementation(async (_c: string, code: string) => (code === "CZ" ? { code, name: "Czechia" } : code === "DE" ? { code, name: "Germany" } : null));
  org.locations.getById.mockImplementation(async (id: number) => ({ 7: { id, countryCode: "CZ", name: "Brno" }, 8: { id, countryCode: "CZ", name: "Praha" }, 9: { id, countryCode: "DE", name: "Hamburg" } })[id] ?? null);
});

describe("a branch moved to another country", () => {
  it("does not put the older notices for that country on its people; any other change leaves them alone", async () => {
    await orgUnitService.updateBranch("b1", COMPANY, { ...SHOWN, name: "Moravia", locationId: 8, expected: SHOWN });
    expect(board.waiveEarlierAtBranch).not.toHaveBeenCalled();
    await expect(orgUnitService.updateBranch("b1", COMPANY, { ...SHOWN, countryCode: "DE", locationId: 9, expected: SHOWN })).resolves.toMatchObject({ countryCode: "DE" });
    expect(board.waiveEarlierAtBranch).toHaveBeenCalledWith(COMPANY, BRANCH);
  });
});

describe("a department's or a branch's name", () => {
  it("is stored with one space between its words", async () => {
    await expect(orgUnitService.createDepartment(COMPANY, { name: "  Sea   Import " })).resolves.toMatchObject({ name: "Sea Import" });
    await expect(orgUnitService.createBranch(COMPANY, { ...SHOWN, name: "Brno  Office" })).resolves.toMatchObject({ name: "Brno Office" });
  });

  it("is refused empty or over 100 characters", async () => {
    await expect(orgUnitService.createDepartment(COMPANY, { name: "  " })).rejects.toThrow("name is required");
    await expect(orgUnitService.createDepartment(COMPANY, { name: "ž".repeat(100) })).resolves.toBeTruthy();
    await expect(orgUnitService.createDepartment(COMPANY, { name: "a".repeat(101) })).rejects.toThrow("at most 100 characters");
    await expect(orgUnitService.createBranch(COMPANY, { ...SHOWN, name: "a".repeat(101) })).rejects.toThrow("at most 100 characters");
  });

  it("saved longer before the limit stays when only the city changes", async () => {
    const long = "a".repeat(150);
    org.branches.getByIdForCompany.mockResolvedValue({ ...BRANCH, name: long });
    for (const expected of [{ ...SHOWN, name: long }, undefined]) {
      await orgUnitService.updateBranch("b1", COMPANY, { name: long, countryCode: "CZ", locationId: 8, expected });
      expect(org.branches.updateForCompany.mock.lastCall![2]).toEqual({ country: "Czechia", countryCode: "CZ", locationId: 8, city: "Praha" });
    }
  });
});

it("a stored name with two spaces inside can be put right", async () => {
  org.departments.getByIdForCompany.mockResolvedValue({ id: "d1", name: "Sea  Import" });
  org.departments.updateForCompany.mockImplementation(saved({ id: "d1" }));
  for (const expected of [{ name: "Sea  Import" }, undefined]) {
    await expect(orgUnitService.updateDepartment("d1", COMPANY, { name: "Sea Import", expected })).resolves.toEqual({ id: "d1", name: "Sea Import" });
  }
  org.departments.updateForCompany.mockClear();
  await orgUnitService.updateDepartment("d1", COMPANY, { name: "Sea  Import", expected: { name: "Sea  Import" } });
  expect(org.departments.updateForCompany).not.toHaveBeenCalled();
});

describe("an edit from a dialog a colleague's change overtook", () => {
  it("of a department is refused when both renamed it, and changes nothing when its user did not", async () => {
    org.departments.getByIdForCompany.mockResolvedValue({ id: "d1", name: "Colleague's" });
    org.departments.updateForCompany.mockImplementation(saved({ id: "d1" }));
    await expect(orgUnitService.updateDepartment("d1", COMPANY, { name: "Mine", expected: { name: "Old" } })).rejects.toMatchObject({ code: "aborted" });
    await expect(orgUnitService.updateDepartment("d1", COMPANY, { name: "Old", expected: { name: "Old" } })).resolves.toEqual({ id: "d1", name: "Colleague's" });
    expect(org.departments.updateForCompany).not.toHaveBeenCalled();
    // An older page does not say what it showed: it saves as before.
    await expect(orgUnitService.updateDepartment("d1", COMPANY, { name: "Mine" })).resolves.toEqual({ id: "d1", name: "Mine" });
  });

  it("of a branch writes only what its user changed", async () => {
    org.branches.getByIdForCompany.mockResolvedValue({ ...BRANCH, country: "Germany", countryCode: "DE", locationId: 9, city: "Hamburg" });
    await orgUnitService.updateBranch("b1", COMPANY, { ...SHOWN, name: "Moravia", expected: SHOWN });
    expect(org.branches.updateForCompany.mock.lastCall![2]).toEqual({ name: "Moravia" });
    await expect(orgUnitService.updateBranch("b1", COMPANY, { ...SHOWN, locationId: 8, expected: SHOWN })).rejects.toMatchObject({ code: "aborted" });
  });

  it("of a country is refused, or leaves the colleague's country", async () => {
    org.countries.getByIdForCompany.mockResolvedValue({ id: "k1", code: "AT", name: "Austria" });
    await expect(orgUnitService.updateCountry("k1", COMPANY, { code: "PL", expected: { code: "SK" } })).rejects.toMatchObject({ code: "aborted" });
    await expect(orgUnitService.updateCountry("k1", COMPANY, { code: "SK", expected: { code: "SK" } })).resolves.toMatchObject({ code: "AT" });
    expect(org.countries.updateForCompany).not.toHaveBeenCalled();
  });
});

describe("a branch's city", () => {
  it("whose number no record can have is refused in words, without asking the database", async () => {
    for (const locationId of [99999999999, 0, -1, 1.5]) {
      await expect(orgUnitService.createBranch(COMPANY, { ...SHOWN, locationId })).rejects.toThrow("Choose a city in this country");
    }
    expect(org.locations.getById).not.toHaveBeenCalled();
  });

  it("is listed with its English name where the release gives another", async () => {
    org.locations.listByCountry.mockResolvedValue([{ id: 1, code: "CZPRG", name: "Praha" }, { id: 2, code: "CZBRQ", name: "Brno" }]);
    await expect(orgUnitService.listLocations("cz")).resolves.toEqual([{ id: 1, code: "CZPRG", name: "Praha", englishNames: ["Prague"] }, { id: 2, code: "CZBRQ", name: "Brno" }]);
  });
});

it("Lesotho can be picked", async () => {
  org.countries.getByIdForCompany.mockResolvedValue({ id: "k1", code: "ZA", name: "South Africa" });
  org.branches.countInCountry.mockResolvedValue(0);
  org.countries.updateForCompany.mockImplementation(saved({ id: "k1" }));
  await expect(orgUnitService.updateCountry("k1", COMPANY, { code: "LS" })).resolves.toEqual({ id: "k1", code: "LS", name: "Lesotho" });
});

describe("the posts a branch's users stop seeing when it moves to another country", () => {
  it("are counted between its stored country and the new one", async () => {
    org.branches.countNoticesLostByMove.mockResolvedValue(2);
    await expect(orgUnitService.countNoticesLostByMove("b1", COMPANY, "de")).resolves.toBe(2);
    expect(org.branches.countNoticesLostByMove).toHaveBeenCalledWith(COMPANY, "b1", "CZ", "DE");
  });

  it("are none when it stays in its country, or is in none that is known", async () => {
    await expect(orgUnitService.countNoticesLostByMove("b1", COMPANY, "CZ")).resolves.toBe(0);
    org.branches.getByIdForCompany.mockResolvedValue({ ...BRANCH, country: "Nowhere", countryCode: null });
    await expect(orgUnitService.countNoticesLostByMove("b1", COMPANY, "DE")).resolves.toBe(0);
    expect(org.branches.countNoticesLostByMove).not.toHaveBeenCalled();
  });

  it("are counted from the country's name for a branch saved before countries had codes", async () => {
    org.branches.getByIdForCompany.mockResolvedValue({ ...BRANCH, countryCode: null });
    org.branches.countNoticesLostByMove.mockResolvedValue(1);
    await expect(orgUnitService.countNoticesLostByMove("b1", COMPANY, "DE")).resolves.toBe(1);
    expect(org.branches.countNoticesLostByMove).toHaveBeenCalledWith(COMPANY, "b1", "CZ", "DE");
  });

  it("are not told of another company's branch", async () => {
    org.branches.getByIdForCompany.mockResolvedValue(null);
    await expect(orgUnitService.countNoticesLostByMove("b1", COMPANY, "DE")).rejects.toMatchObject({ code: "not_found" });
  });
});

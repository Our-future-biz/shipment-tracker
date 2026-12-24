import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  listAllForCompany: vi.fn(),
  addToList: vi.fn(),
  deleteBy: vi.fn(),
  listNationalOverlapping: vi.fn(),
}));
vi.mock("../repositories/publicHoliday.repository", () => ({ publicHolidayRepository: repo }));
vi.mock("../lib/userName", () => ({ userNameOf: vi.fn(async () => "Jan Novák") }));
vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn() } }));
// The Encore runtime isn't loaded under vitest; APIError only needs to carry its message here.
vi.mock("encore.dev/api", () => ({
  APIError: { notFound: (msg: string) => new Error(msg), invalidArgument: (msg: string) => new Error(msg) },
}));

import { holidaysService } from "../services/holidays.service";

const COMPANY = "00000000-0000-0000-0000-000000000001";
const USER = "00000000-0000-0000-0000-0000000000u1";
// What the list holds, and what the last save added to it.
let listed: unknown[] = [];
let saved: Record<string, unknown>[] = [];
const blank = {
  country: "", countryCode: "", nationalHoliday: "", nationalStart: "", nationalEnd: "",
  regionalHoliday: "", regionalStart: "", regionalEnd: "", regions: "",
};

beforeEach(() => {
  vi.clearAllMocks();
  listed = [];
  saved = [];
  repo.addToList.mockImplementation(async (_company: string, pick: (rows: unknown[]) => Record<string, unknown>[]) => {
    saved = pick(listed);
  });
});

describe("holidaysService.import", () => {
  it("saves usable rows with blank dates as null and the trimmed source", async () => {
    const res = await holidaysService.import(
      COMPANY,
      USER,
      [{ ...blank, country: "Austria", nationalHoliday: "Epiphany", nationalStart: "06.01.2026" }],
      "  at.xlsx ",
    );
    expect(res).toEqual({ added: 1, skipped: 0 });
    expect(saved).toEqual([
      expect.objectContaining({
        companyId: COMPANY, source: "at.xlsx", country: "Austria", countryCode: "AT", createdById: USER, createdByName: "Jan Novák",
        nationalStart: "2026-01-06", nationalEnd: "2026-01-06", regionalStart: null, regionalEnd: null,
      }),
    ]);
  });

  it("skips incomplete rows, rows already saved and repeats within the upload", async () => {
    listed = [
      {
        ...blank, id: "1", source: "", createdAt: new Date(), country: "Austria", nationalHoliday: "Epiphany",
        nationalStart: "2026-01-06", nationalEnd: "2026-01-06", regionalStart: null, regionalEnd: null,
      },
    ];
    const res = await holidaysService.import(
      COMPANY,
      USER,
      [
        { ...blank, country: "Österreich", countryCode: "AUT", nationalHoliday: "Epiphany", nationalStart: "2026-01-06" }, // the same country, called otherwise
        { ...blank, country: "austria", nationalHoliday: "Epiphany", nationalStart: "2026-01-06" }, // already saved
        { ...blank, country: "Austria", nationalHoliday: "No date" }, // incomplete
        { ...blank, country: "Germany", nationalHoliday: "Unity Day", nationalStart: "2026-10-03" },
        { ...blank, country: "Germany", nationalHoliday: "Unity Day", nationalStart: "03.10.2026" }, // repeat
      ],
      "",
    );
    expect(res).toEqual({ added: 1, skipped: 4 });
  });

  it("treats missing rows as an empty upload", async () => {
    expect(await holidaysService.import(COMPANY, USER, undefined, undefined)).toEqual({ added: 0, skipped: 0 });
  });

  it("saves nothing while a row ends before it starts, and names it", async () => {
    const rows = [
      { ...blank, country: "Germany", nationalHoliday: "Unity Day", nationalStart: "2026-10-03" },
      { ...blank, country: "Austria", nationalHoliday: "Epiphany", nationalStart: "2027-01-06", nationalEnd: "2026-01-06" },
    ];
    await expect(holidaysService.import(COMPANY, USER, rows, "a.csv")).rejects.toThrow("Epiphany (Austria): The end date 06.01.2026 is before the start date 06.01.2027. Nothing was saved.");
    expect(repo.addToList).not.toHaveBeenCalled();
  });
});

describe("holidaysService.remove", () => {
  it("keeps who deleted it", async () => {
    repo.deleteBy.mockResolvedValue({ id: "x" });
    await holidaysService.remove("x", COMPANY, USER);
    expect(repo.deleteBy).toHaveBeenCalledWith("x", COMPANY, { id: USER, name: "Jan Novák" });
  });

  it("throws not found when nothing was deleted", async () => {
    repo.deleteBy.mockResolvedValue(null);
    await expect(holidaysService.remove("x", COMPANY, USER)).rejects.toThrow("Holiday not found");
  });
});

describe("holidaysService.nationalDates", () => {
  it("spreads each holiday over its days, clipped to the range, sorted and without repeats", async () => {
    repo.listNationalOverlapping.mockResolvedValue([
      { country: "Slovakia", countryCode: "SK", nationalStart: "2026-12-31", nationalEnd: "2027-01-02" },
      { country: "", countryCode: "SK", nationalStart: "2026-12-28", nationalEnd: null },
      { country: "", countryCode: "SK", nationalStart: "2026-12-28", nationalEnd: "2026-12-28" },
      { country: "", countryCode: "SK", nationalStart: null, nationalEnd: null },
      // No code, and a three-letter one: known by the name, or by the code itself.
      { country: "Slovensko", countryCode: "", nationalStart: "2026-12-21", nationalEnd: null },
      { country: "", countryCode: "SVK", nationalStart: "2026-12-22", nationalEnd: null },
      { country: "Austria", countryCode: "AUT", nationalStart: "2026-12-23", nationalEnd: null },
      // Saved before it was refused: one day.
      { country: "", countryCode: "SK", nationalStart: "2026-12-29", nationalEnd: "2025-12-29" },
    ]);
    expect(await holidaysService.nationalDates(COMPANY, "SK", "2026-12-01", "2027-01-01")).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-28",
      "2026-12-29",
      "2026-12-31",
      "2027-01-01",
    ]);
    // Asked for all but the rows of other countries.
    const [company, others, from, to] = repo.listNationalOverlapping.mock.calls[0]!;
    expect([company, from, to]).toEqual([COMPANY, "2026-12-01", "2027-01-01"]);
    expect(others).toEqual(expect.arrayContaining(["CZ", "AT", "UK"]));
    expect(others).not.toContain("SK");
  });

  it("refuses dates that are not real or in the wrong order", async () => {
    await expect(holidaysService.nationalDates(COMPANY, "SK", "2026-02-31", "2026-03-01")).rejects.toThrow("real dates");
    await expect(holidaysService.nationalDates(COMPANY, "SK", "2026-03-02", "2026-03-01")).rejects.toThrow("after");
    await expect(holidaysService.nationalDates(COMPANY, "Slovakia", "2026-03-01", "2026-03-02")).rejects.toThrow("two-letter");
  });
});

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { otherCodesThan } from "../../lib/countries";

// The parts that only the database can show: two saves at once, who deleted a row, and which national
// holidays count. Run with the Encore runtime:
//   HOLIDAYS_DB_TESTS=1 encore test services/holidays/tests/db
describe.skipIf(!process.env.HOLIDAYS_DB_TESTS)("the company's holidays in the database", () => {
  const blank = { country: "", countryCode: "", nationalHoliday: "", nationalStart: null, nationalEnd: null, regionalHoliday: "", regionalStart: null, regionalEnd: null, regions: "", source: "t" };
  const repositories = async () => ({
    holidays: (await import("../../repositories/publicHoliday.repository")).publicHolidayRepository,
    prefs: (await import("../../repositories/holidayCountryPref.repository")).holidayCountryPrefRepository,
  });

  it("keeps one row of each when the same file is saved twice at the same moment", async () => {
    const { holidays } = await repositories();
    const companyId = randomUUID();
    const rows = Array.from({ length: 700 }, (_, i) => ({ ...blank, companyId, country: "Austria", countryCode: "AT", nationalHoliday: `Day ${i}`, nationalStart: "2027-01-06" }));
    const save = () => holidays.addToList(companyId, (listed) => rows.filter((r) => !listed.some((l) => l.nationalHoliday === r.nationalHoliday)));
    await Promise.all([save(), save(), save()]);
    expect(await holidays.listAllForCompany(companyId)).toHaveLength(700);
  });

  it("keeps who deleted a row, only in the company's own list, and tells the list changed", async () => {
    const { holidays } = await repositories();
    const companyId = randomUUID();
    const by = { id: randomUUID(), name: "Jan Novák" };
    expect(await holidays.lastChange(companyId)).toBeNull();
    await holidays.addToList(companyId, () => [{ ...blank, companyId, countryCode: "AT", nationalHoliday: "Epiphany", nationalStart: "2027-01-06" }]);
    const [row] = await holidays.listAllForCompany(companyId);
    const before = await holidays.lastChange(companyId);
    expect(await holidays.deleteBy(row!.id, randomUUID(), by)).toBeNull();
    expect(await holidays.deleteBy(row!.id, companyId, by)).toMatchObject({ deletedById: by.id, deletedByName: "Jan Novák", deletedAt: expect.any(Date) });
    expect(await holidays.deleteBy(row!.id, companyId, by)).toBeNull();
    expect((await holidays.lastChange(companyId))!.getTime()).toBeGreaterThan(before!.getTime());
  });

  it("counts a named national holiday, not one of a region only, nor a date without a name", async () => {
    const { holidays } = await repositories();
    const companyId = randomUUID();
    const row = (name: string, over: object) => ({ ...blank, companyId, countryCode: "CZ", nationalHoliday: name, nationalStart: "2027-02-01", ...over });
    await holidays.addToList(companyId, () => [
      row("plain", {}),
      row("of a region", { regions: "Praha" }),
      row("beside a regional one", { regions: "Praha", regionalHoliday: "R", regionalStart: "2027-03-01" }),
      row("", { regionalHoliday: "R", regionalStart: "2027-03-01" }),
      row("no code", { country: "Czech Republic", countryCode: "" }),
      row("a code of nobody's", { country: "Czech Republic", countryCode: "CS" }),
      row("end before start", { nationalEnd: "2026-02-01" }),
      row("Austria's", { countryCode: "AT" }),
      row("later", { nationalStart: "2027-03-01" }),
    ]);
    const found = await holidays.listNationalOverlapping(companyId, otherCodesThan("CZ"), "2027-01-15", "2027-02-15");
    expect(found.map((r) => r.nationalHoliday).sort()).toEqual(["a code of nobody's", "beside a regional one", "end before start", "no code", "plain"]);
  });

  it("makes each change of a user's countries to what the one before it left", async () => {
    const { prefs } = await repositories();
    const [companyId, userId] = [randomUUID(), randomUUID()];
    await Promise.all(["A", "B", "C", "D"].map((c) => prefs.change(companyId, userId, (kept) => [...kept, c])));
    expect((await prefs.get(companyId, userId)).sort()).toEqual(["A", "B", "C", "D"]);
  });
});

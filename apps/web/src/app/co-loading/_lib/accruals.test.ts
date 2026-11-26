import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { accrualCells, accrualFileName, accrualRemarks, lastMonth, monthChoices, monthWords, type AccrualRow } from "./accruals";
import { monthsWords, toldWords } from "./months";

// The month-end accrual list (F10) and the month view (M4) on the web (Owl Council 2).

const amount = (czk: number, eur: number | null) => ({ czk, eur });
const row = (more: Partial<AccrualRow> = {}): AccrualRow => ({
  sailingId: "s1",
  serviceId: "svc",
  serviceName: "Import from Shanghai",
  name: "WEEK 43",
  departureDate: "2026-10-23",
  stage: "departed",
  containers: 1,
  group: "part_booked",
  estimate: amount(50_000, 2000),
  costsNotSet: 0,
  missingCurrencies: [],
  ratesProvisional: false,
  booked: amount(37_500, 1500),
  toAccrue: amount(12_500, 500),
  stageBehind: false,
  ...more,
});

describe("the month-end accrual list", () => {
  it("closes the month before by default and offers the last twelve", () => {
    expect(lastMonth("2026-11-26")).toBe("2026-10");
    expect(lastMonth("2026-01-03")).toBe("2025-12");
    expect(monthChoices("2026-11-26")).toHaveLength(12);
    expect(monthChoices("2026-11-26").slice(0, 3)).toEqual(["2026-11", "2026-10", "2026-09"]);
    expect(monthChoices("2026-11-26").at(-1)).toBe("2025-12");
    expect(monthWords("2026-10")).toBe("October 2026");
  });

  it("says what else a row needs", () => {
    expect(accrualRemarks(row())).toEqual([]);
    expect(accrualRemarks(row({ costsNotSet: 2, missingCurrencies: ["USD"], ratesProvisional: true, stageBehind: true }))).toEqual(["2 costs not set", "USD left out: no rate", "rate may still move", "stage still not Departed"]);
  });

  it("goes to CSV a line a sailing, an amount not known left empty", () => {
    const list = { month: "2026-10", rows: [row(), row({ name: "WEEK 44", group: "no_costs", estimate: null, booked: amount(0, 0), toAccrue: null })] } as interfaces.MonthAccruals;
    const cells = accrualCells(list);
    expect(cells[0]).toEqual(["Month", "Group", "Service", "Sailing", "Departure", "Containers", "Estimate CZK", "Estimate EUR", "Booked CZK", "Booked EUR", "To accrue CZK", "To accrue EUR", "Remarks"]);
    expect(cells[1]).toEqual(["2026-10", "Booked less than estimated", "Import from Shanghai", "WEEK 43", "2026-10-23", "1", "50000.00", "2000.00", "37500.00", "1500.00", "12500.00", "500.00", ""]);
    const empty = cells[2]!;
    expect([empty[1], ...empty.slice(6, 12)]).toEqual(["No box costs", "", "", "0.00", "0.00", "", ""]);
    expect(accrualFileName("2026-10")).toBe("Co-Loading accruals 2026-10.csv");
  });
});

describe("a service month by month", () => {
  it("says how many sailings have left, and that too few cannot judge the service", () => {
    expect(monthsWords({ sailingsLeft: 3, enough: false, noDate: 0 })).toBe("Only 3 sailings have left so far: too few to judge the service by. Read these months once 8 have left.");
    expect(monthsWords({ sailingsLeft: 12, enough: true, noDate: 1 })).toBe("12 sailings have left so far. 1 of them has no departure date and stands in no month.");
  });

  it("says how many customers were told", () => {
    expect(toldWords({ told: 7, toTell: 8 })).toBe("7 of 8");
    expect(toldWords({ told: 8, toTell: 8 })).toBe("all 8");
    expect(toldWords({ told: 0, toTell: 0 })).toBe("—");
  });
});

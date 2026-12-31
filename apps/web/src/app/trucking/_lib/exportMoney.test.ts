import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// "12,500 CZK" is text to a spreadsheet, so a money column gives the export its amount too (AppGrid's `money`). The
// consignments' Margin stays text: it is an amount, a percentage and an approval in one.
describe("the money columns of Trucking's lists", () => {
  it.each([
    ["ReportHaulierScorecard", 3],
    ["ReportMarginSection", 3],
    ["InternalMonthDetail", 1],
    ["TruckingHaulierInvoicesTab", 3],
    ["TruckingConsignmentsTab", 2],
    ["TruckingTripsTab", 1],
  ])("%s: each gives its amount to the CSV export", (file, count) => {
    const source = readFileSync(join(__dirname, `../_components/${file}.tsx`), "utf8");
    // A column written on one line ends there; one written over several has its `money` on the line after its `text`.
    const columns = source.match(/\btext: \(\w\) => [^\n]*(formatMoney\(|perKgText\(|marginText\(\w\.|differenceText\()[^\n]*(?<!\},)(\n[^\n]*)?/g) ?? [];
    expect(columns).toHaveLength(count);
    for (const column of columns) expect(column).toMatch(/money: \(\w\) => /);
  });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildEarningsPdf } from "./earningsPdf";
import type { EarningsSheet } from "./earningsSheet";

// The Earnings page to print (Council Outlay 19, F5): one page for a full box, and no figure cut.

const shipment = (n: number): EarningsSheet["rows"][number] => ({ shipment: `CZLCL${String(n).padStart(8, "0")}`, customer: "Gama Elektro Příbram s.r.o.", wm: "12.35", revenue: "112,345.67 EUR", own: "1,234.50 EUR", before: "111,111.17 EUR", box: "1,234.50 EUR", profit: "-109,876.67 EUR", grey: false });
const sheet = (rows: number): EarningsSheet => ({
  title: "Earnings of WEEK 52",
  service: "Import z Číny",
  facts: "MSC ANNA 041E · departure 20.12.2026 · 1 x 40' HC",
  readAt: "Read 31.12.2026 14:05. The figures move with the shipments' costs and invoices. For managers only.",
  figures: ["Revenue", "Inland delivery and other costs", "Box costs", "Profit"].map((label) => ({ label, value: "1,112,345.67 EUR", under: "27,808,641.75 CZK · margin 12.0%" })),
  lines: ["Profit at invoiced costs: 1,300.00 EUR (2 of 3 costs invoiced, the rest at the estimate)."],
  warnings: ["1 shipment has no selling lines yet: the revenue is not complete."],
  costs: ["Origin Costs", "Ocean Freight", "Destination Costs"].map((cost) => ({ cost, amount: "1,850.00 USD", value: "1,480.00 EUR" })),
  rows: Array.from({ length: rows }, (_, i) => shipment(i + 1)),
  total: { shipment: `Total, ${rows} shipments`, wm: "120", revenue: "1,112,345.67 EUR", own: "1,234.50 EUR", before: "1,111,111.17 EUR", box: "1,234.50 EUR", profit: "1,109,876.67 EUR" },
});
const face = (file: string) => readFileSync(join(__dirname, "../../../../public/fonts", file)).toString("base64");
const fonts = { regular: face("DejaVuSans.ttf"), bold: face("DejaVuSans-Bold.ttf") };

describe("the earnings PDF", () => {
  it("is one page for a box of thirty shipments, with the letters a Czech name needs and without", () => {
    expect(buildEarningsPdf(sheet(30), fonts).getNumberOfPages()).toBe(1);
    expect(buildEarningsPdf(sheet(30)).getNumberOfPages()).toBe(1);
  });

  it("goes on to a second page with more, and loses none", () => {
    const doc = buildEarningsPdf(sheet(60));
    expect(doc.getNumberOfPages()).toBe(2);
    const text = (doc.internal as unknown as { pages: string[][] }).pages.flat().filter((l) => typeof l === "string").join("\n");
    expect(text).toContain("CZLCL00000060");
    expect(text).toContain("Read 31.12.2026 14:05");
    // A figure takes a smaller letter, never three dots.
    expect(text.match(/-109,876\.67 EUR/g)).toHaveLength(60);
    expect(text).toContain("1,112,345.67 EUR");
  });
});

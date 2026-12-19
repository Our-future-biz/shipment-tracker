import { describe, expect, it } from "vitest";
import { auditNote, countedAs, figureOptions, periodText } from "./audit";

const line = { days: 7, items: [{ key: "stamp_voided" as const, label: "Stamps voided", count: 2 }], notKnown: [] };

describe("the audit of Trucking → Managers", () => {
  it("says when the list is cut", () => {
    expect([auditNote({ rows: [1], capped: false }), auditNote({ rows: [1, 2], capped: true })]).toEqual(["1 row", "The newest 2 are listed: there were more. The Excel has up to 10,000"]);
  });

  it("names its period: the last days, one day, or two", () => {
    expect([periodText(null, 7), periodText({ from: "2026-12-01", to: "2026-12-01" }, 7), periodText({ from: "2026-12-01", to: "2026-12-15" }, 7)]).toEqual(["last 7 days", "01.12.2026", "01.12.2026 – 15.12.2026"]);
  });

  it("offers everything, then the figures of the period; the chosen one stays when nothing of it happened then", () => {
    const figures = [{ key: "cost_absorbed" as const, label: "Costs absorbed", count: 1 }];
    expect(figureOptions(null, line, null).map((o) => o.label)).toEqual(["Everything the audit counts", "Stamps voided (2)"]);
    expect(figureOptions({ figures }, line, "stamp_voided").map((o) => o.label)).toEqual(["Everything the audit counts", "Costs absorbed (1)", "Stamps voided (0)"]);
    expect(countedAs(["cost_absorbed"], figures)).toBe("Costs absorbed");
  });
});

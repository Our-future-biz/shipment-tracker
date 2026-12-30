import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MasterCostsTable } from "./MasterCostsTable";

type Row = Parameters<typeof MasterCostsTable>[0]["rows"][number];
const row: Row = { masterJobId: "m1", mczNumber: "MCZ00000001", month: "2026-11", date: "2026-11-20", basis: "ata", provisional: false, costCzk: 1500, unconverted: [], why: ["nobody", "not_in_split"] };
const shown = (rows: Row[], undated = 0) =>
  renderToStaticMarkup(createElement(MasterCostsTable, { rows, jobsProfitCzk: 10000, undated })).replace(/<!-- -->/g, "").replace(/\u00a0/g, " ");

describe("the master jobs' costs on no shipment, in Job Profit (Council Outlay 17, M3)", () => {
  it("names each with why, and the jobs' profit after them", () => {
    const html = shown([row]);
    for (const text of ["MCZ00000001", "No unbilled shipment to carry it; Not in the split", "8,500", "/master-jobs?open=m1&amp;tab=costs"]) expect(html).toContain(text);
  });

  it("says how many have no date, and nothing while there are none", () => {
    expect(shown([], 2)).toContain("2 master jobs with such costs and without any date not shown");
    expect(shown([])).toBe("");
  });
});

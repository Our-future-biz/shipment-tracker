import { describe, expect, it } from "vitest";
import { conceptJobsOf, notBroughtIn, switchedBannerText } from "./switchedBanner";

// Test Council S4-Q3 (c): after the cut-over, jobs nobody brought into Warehouse Concept were still
// worked in the live Warehouse, and nothing said so.
describe("the banner on the live Warehouse of a switched company", () => {
  const jobs = [
    { id: "a", jobNumber: "CZLCL00000301" },
    { id: "b", jobNumber: "CZLCL00000302" },
    { id: "c", jobNumber: "" },
  ];

  it("names the listed jobs that are not positions in Warehouse Concept", () => {
    expect(notBroughtIn(jobs, ["b"]).map((j) => j.id)).toEqual(["a", "c"]);
    const text = switchedBannerText("2026-12-01", jobs, ["b"]);
    expect(text.head).toBe("This company’s warehouse works in Warehouse Concept since 01.12.2026.");
    expect(text.detail).toBe(
      "2 of the 3 jobs listed here are not brought in there yet and are still worked here: CZLCL00000301, a job without a number. Bring them in from Warehouse Concept → Positions, so one warehouse holds the stock.",
    );
    expect(switchedBannerText("", [jobs[0]!], []).detail).toMatch(/^1 of the 1 job listed here is not brought in there yet and is still worked here: CZLCL00000301\./);
  });

  it("names at most eight and counts the rest", () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ id: `j${i}`, jobNumber: `CZ${i}` }));
    expect(switchedBannerText("", many, []).detail).toMatch(/CZ0, CZ1, CZ2, CZ3, CZ4, CZ5, CZ6, CZ7 and 3 more\./);
  });

  it("says so when every listed job is there, when nothing is listed, and when it could not be read", () => {
    expect(switchedBannerText("2026-12-01", jobs, ["a", "b", "c"]).detail).toMatch(/^Every job listed here is a position there/);
    expect(switchedBannerText("", [], []).detail).toBe("Receive and release new cargo there.");
    expect(switchedBannerText("", [], []).head).toBe("This company’s warehouse works in Warehouse Concept.");
    expect(switchedBannerText("2026-12-01", jobs, null).detail).toMatch(/could not be read just now/);
  });
});

// Review of system-26: the page read the positions with a second request from the browser, and said "could not be
// read just now" while it loaded. The list's own rows now say it.
describe("which listed jobs are positions in Warehouse Concept", () => {
  it("is read from the rows, and not known when a row does not say", () => {
    expect(conceptJobsOf([{ id: "a", inWarehouseConcept: true }, { id: "b", inWarehouseConcept: false }])).toEqual(["a"]);
    expect(conceptJobsOf([])).toEqual([]);
    expect(conceptJobsOf([{ id: "a", inWarehouseConcept: true }, { id: "b" }])).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { alreadyThere, relaidRows, severalPlan, severalRowProblem, severalRows, withCutoff, withDeparture } from "./severalSailings";

// Create several (Council Outlay 19, K9). A Monday.
const TODAY = "2027-01-04";
const sailing = (vessel: string, departureDate: string | null, more: object = {}) => ({ vessel, voyage: "", pol: "Shanghai", pod: "Hamburg", hub: "Praha", containerType: "40' HC", containerCount: 2, cutoffDate: null as string | null, cutoffTime: "", docsCutoffDate: null, docsCutoffTime: "", departureDate, createdAt: "2026-12-01", ...more });
const last = sailing("WEEK 4", "2027-01-26", { cutoffDate: "2027-01-21", cutoffTime: "14:00" });
const plan = severalPlan([last], "weekly", TODAY)!;

describe("the next sailings of a service", () => {
  it("go on from the last one, its cut-off as many days before the departure", () => {
    expect(plan).toMatchObject({ from: "WEEK 4", first: "2027-02-02", step: 7, cutoffLead: 5, docsLead: null, shared: { pol: "Shanghai", containerCount: 2, cutoffTime: "14:00" } });
    const rows = severalRows(plan, plan.first, 7, 4, [last], TODAY);
    expect(rows.map((r) => [r.vessel, r.cutoffDate, r.departureDate, r.on])).toEqual([
      ["WEEK 5", "2027-01-28", "2027-02-02", true],
      ["WEEK 6", "2027-02-04", "2027-02-09", true],
      ["WEEK 7", "2027-02-11", "2027-02-16", true],
      ["WEEK 8", "2027-02-18", "2027-02-23", true],
    ]);
  });

  it("step by two weeks for a bi-weekly service, and may for one that sails as needed", () => {
    expect(severalPlan([last], "bi_weekly", TODAY)).toMatchObject({ step: 14, first: "2027-02-09" });
    expect(severalPlan([last], "ad_hoc", TODAY)).toMatchObject({ step: 7, first: "2027-02-02" });
    expect(severalRows(plan, "2027-02-02", 14, 4, [], TODAY).map((r) => r.vessel)).toEqual(["WEEK 5", "WEEK 7", "WEEK 9", "WEEK 11"]);
  });

  it("go over the year's end, and leave a cut-off that has passed empty", () => {
    expect(severalRows(plan, "2027-12-28", 7, 4, [], TODAY).map((r) => r.vessel)).toEqual(["WEEK 52", "WEEK 1", "WEEK 2", "WEEK 3"]);
    expect(severalRows(plan, "2027-01-06", 7, 4, [], TODAY)[0]!.cutoffDate).toBeNull();
  });

  it("need a sailing to start from, and a first departure", () => {
    expect(severalPlan([], "weekly", TODAY)).toBeNull();
    expect(severalRows(plan, "", 7, 4, [], TODAY)).toEqual([]);
  });
});

describe("a week the service has", () => {
  const row = { vessel: "WEEK 5", voyage: "", cutoffDate: null, departureDate: "2027-02-02" };
  it("is skipped by its day or its name, and only offered unticked when another leaves in the same week", () => {
    expect(alreadyThere(row, [sailing("MSC Anna", "2027-02-02", { voyage: "1W" })])).toEqual({ name: "MSC Anna 1W", same: true });
    expect(alreadyThere(row, [sailing("week 5", "2027-02-04")])).toEqual({ name: "week 5", same: true });
    expect(alreadyThere(row, [sailing("MSC Anna", "2027-02-07", { voyage: "1W" })])).toEqual({ name: "MSC Anna 1W", same: false });
    expect(alreadyThere(row, [sailing("WEEK 5", "2026-02-03"), sailing("WEEK 6", "2027-02-08")])).toBeNull();
    const there = [last, sailing("MSC Anna", "2027-02-10", { voyage: "1W" })];
    expect(severalRows(plan, "2027-02-02", 7, 4, there, TODAY).map((r) => r.on)).toEqual([true, false, true, true]);
  });
});

describe("a row changed by hand", () => {
  const [a, b] = severalRows(plan, "2027-02-02", 7, 4, [], TODAY) as [Parameters<typeof withDeparture>[0], Parameters<typeof withDeparture>[0]];
  it("takes the week of its new day while it is named by its week", () => {
    expect(withDeparture(a, "2027-02-16", TODAY).vessel).toBe("WEEK 7");
    expect(withDeparture({ ...a, vessel: "MSC Anna" }, "2027-02-16", TODAY).vessel).toBe("MSC Anna");
  });
  it("takes its cut-off along, as many days before, also through an emptied date", () => {
    expect(withDeparture(a, "2027-02-16", TODAY).cutoffDate).toBe("2027-02-11");
    expect(withDeparture(withDeparture(a, null, TODAY), "2027-02-16", TODAY)).toMatchObject({ cutoffDate: "2027-02-11", vessel: "WEEK 7" });
    expect(withDeparture(withCutoff(a, "cutoffDate", "2027-01-30"), "2027-02-16", TODAY).cutoffDate).toBe("2027-02-13");
    expect(withDeparture(withCutoff(a, "cutoffDate", null), "2027-02-16", TODAY).cutoffDate).toBeNull();
  });
  it("says what is wrong with it, and with two alike", () => {
    expect(severalRowProblem(a, plan.shared, [a, b])).toBeNull();
    expect(severalRowProblem({ ...a, vessel: "MSC Anna" }, plan.shared, [])).toContain("Give the voyage");
    expect(severalRowProblem({ ...a, departureDate: null }, plan.shared, [])).toBe("Give the departure date.");
    expect(severalRowProblem({ ...a, cutoffDate: "2027-02-03" }, plan.shared, [])).toContain("cut-off cannot be after");
    expect(severalRowProblem(a, plan.shared, [a, { ...b, departureDate: a.departureDate }])).toContain("Another row");
    expect(severalRowProblem(a, plan.shared, [a, { ...b, on: false, departureDate: a.departureDate }])).toBeNull();
  });
});

describe("the rows laid anew", () => {
  const rows = severalRows(plan, "2027-02-02", 7, 4, [], TODAY);
  const typed = rows.map((r, i) => (i === 1 ? { ...r, vessel: "MSC Anna", voyage: "1W", departureDate: "2027-02-10" } : r));
  it("keep what was typed in a row when there are more of them or fewer", () => {
    const more = severalRows(plan, "2027-02-02", 7, 6, [], TODAY);
    const laid = relaidRows(more, typed, new Set([1]), false, TODAY);
    expect(laid).toEqual([more[0], typed[1], ...more.slice(2)]);
    expect(relaidRows(more.slice(0, 1), typed, new Set([1]), false, TODAY)).toEqual([more[0]]);
  });
  it("move its dates with another first departure, its name kept", () => {
    const fresh = severalRows(plan, "2027-02-09", 7, 4, [], TODAY);
    expect(relaidRows(fresh, typed, new Set([1]), true, TODAY)[1]).toMatchObject({ vessel: "MSC Anna", voyage: "1W", departureDate: "2027-02-16", cutoffDate: "2027-02-11" });
    expect(relaidRows(fresh, typed, new Set(), true, TODAY)).toEqual(fresh);
  });
});

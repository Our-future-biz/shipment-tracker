import { describe, expect, it } from "vitest";
import { DUE_IN_HEIGHT, dueInCutoffWords, dueInJobHref, dueInView, stillDue } from "./dueIn";

describe("the Due in list's state", () => {
  it("says nothing is due only when nothing more is due", () => {
    expect(dueInView(0, false).empty).toBe(true);
    expect(dueInView(0, true).empty).toBe(false);
    expect(dueInView(0, true).notice).toMatch(/more jobs are due/i);
  });

  it("marks a cut list with + and a notice, and a whole one with neither", () => {
    expect(dueInView(3, true)).toMatchObject({ title: "Due in (3+)", empty: false, notice: "More jobs are due than are listed here." });
    expect(dueInView(3, false)).toMatchObject({ title: "Due in (3)", notice: null });
  });
});

describe("a Due in row", () => {
  it("links its job number to the shipment", () => {
    expect(dueInJobHref("8a3f0c52-0000-4000-8000-000000000001")).toBe("/shipments/8a3f0c52-0000-4000-8000-000000000001");
  });

  it("scrolls inside a capped height, since one list holds up to 500 jobs", () => {
    expect(DUE_IN_HEIGHT).toBeGreaterThan(0);
    expect(DUE_IN_HEIGHT).toBeLessThanOrEqual(400);
  });
});

// Review of system-29: a failed row that left Due in stayed ticked - "Bring in (1)" with no tick to be seen.
describe("the ticks of Due in", () => {
  const jobs = [{ shipmentId: "a" }, { shipmentId: "b" }];

  it("keep only the jobs still listed", () => {
    expect(stillDue(["a", "b"], jobs)).toEqual(["a", "b"]);
    expect(stillDue(["gone"], jobs)).toEqual([]);
    expect(stillDue(["b", "gone"], jobs)).toEqual(["b"]);
    expect(stillDue([], jobs)).toEqual([]);
    expect(stillDue(["a"], [])).toEqual([]);
  });
});

it("says by when an export sailing's cargo must be in, and that it is late", () => {
  const s = { cutoffDate: "2027-01-12", cutoffTime: "14:00", late: false };
  expect(dueInCutoffWords(s, (d) => d)).toBe("cut-off 2027-01-12 14:00");
  expect(dueInCutoffWords({ ...s, cutoffTime: "", late: true }, (d) => d)).toBe("cut-off passed 2027-01-12");
});

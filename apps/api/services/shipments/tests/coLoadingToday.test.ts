import { describe, expect, it } from "vitest";
import { checklistProgress, hubDue, missingInHub, redMarks } from "../lib/coLoadingToday";

// The morning view's rules (Council Outlay 19, step 3).
const TODAY = "2027-01-04";

describe("cargo not in the hub (K6)", () => {
  it("is asked about from three days before the cut-off until the sailing leaves", () => {
    const at = (stage: string, cutoffDate: string | null) => hubDue({ stage, cutoffDate }, TODAY);
    expect([at("open", "2027-01-07"), at("closed", "2027-01-02"), at("open", "2027-01-08"), at("open", null), at("departed", "2027-01-02")]).toEqual([true, true, false, false, false]);
  });

  it("counts what is neither marked nor in our warehouse; cancelled and short-shipped cargo is not waited for", () => {
    const rows = [
      { shipmentId: "a", counted: true, loadState: "booked" },
      { shipmentId: "b", counted: true, loadState: "in_hub" },
      { shipmentId: "c", counted: true, loadState: "loaded" },
      { shipmentId: "d", counted: true, loadState: "short_shipped" },
      { shipmentId: "e", counted: false, loadState: "booked" },
      { shipmentId: "f", counted: true },
    ];
    expect(missingInHub(rows, new Map())).toEqual({ missing: 2, of: 4 });
    expect(missingInHub(rows, new Map([["a", "received"], ["f", "at_gate"]]))).toEqual({ missing: 1, of: 4 });
  });
});

it("counts the checklist by its own steps: a tick of a step no longer on the list is not one of them (K11)", () => {
  const tick = (step: string) => ({ step, doneByName: "Jana", doneAt: new Date("2027-01-02T08:00:00Z") });
  expect(checklistProgress(["Pre-alert", "B/L received"], [tick("pre-alert"), tick("Old step")])).toEqual({ done: 1, of: 2 });
});

describe("what rings the bell (K5)", () => {
  const sailing = { stage: "open" as const, departureDate: "2027-01-09", cutoffDate: "2027-01-06" };
  const meter = (state: string) => ({ state }) as never;

  it("is silent for a sailing in order, and for amber marks only", () => {
    expect(redMarks({ ...sailing, screening: { unscreened: 2, hits: 0 }, inHub: { missing: 3, of: 9 }, toPutRight: 0, shortShipped: 1 }, TODAY)).toEqual([]);
    expect(redMarks({ ...sailing, cutoffDate: "2027-01-02", inHub: { missing: 0, of: 9 } }, TODAY)).toEqual([]);
  });

  it("names each red mark", () => {
    expect(redMarks({ ...sailing, cutoffDate: "2027-01-02", inHub: { missing: 3, of: 9 }, fill: { volume: meter("over"), weight: null } as never, toPutRight: 2, screening: { unscreened: 0, hits: 1 } }, TODAY)).toEqual([
      "1 party matched in screening",
      "2 to put right by hand",
      "Over the limit",
      "Cut-off passed, 3 of 9 not in the hub",
    ]);
    expect(redMarks({ ...sailing, departureDate: "2027-01-03" }, TODAY)).toEqual(["Departure date passed, still open"]);
    expect(redMarks({ ...sailing, stage: "departed", departureDate: "2027-01-03", shortShipped: 1, inHub: { missing: 1, of: 2 } }, TODAY)).toEqual(["1 short-shipped shipment still on it"]);
  });
});

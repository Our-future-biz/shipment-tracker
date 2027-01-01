import { describe, expect, it } from "vitest";
import { checklistProgress, hubDue, hubMark, hubState, missingInHub, redMarks } from "../lib/coLoadingToday";

// The morning view's rules (Council Outlay 19, step 3).
const TODAY = "2027-01-04";

describe("cargo not in the hub (K6)", () => {
  it("is asked about from three days before the cut-off until the sailing leaves", () => {
    const at = (stage: string, cutoffDate: string | null) => hubDue({ stage, cutoffDate }, TODAY);
    expect([at("open", "2027-01-07"), at("closed", "2027-01-02"), at("open", "2027-01-08"), at("open", null), at("departed", "2027-01-02")]).toEqual([true, true, false, false, false]);
  });

  it("goes by our warehouse where it has a record of the cargo, whatever was marked; Loaded and Short-shipped stay a person's (W3)", () => {
    const shown = (mark: string, warehouse?: string) => hubMark(mark, warehouse);
    expect(shown("in_hub", "expected")).toEqual({ loadState: "booked", fromWarehouse: true });
    expect(shown("booked", "received")).toEqual({ loadState: "in_hub", fromWarehouse: true });
    expect(shown("in_hub")).toEqual({ loadState: "in_hub", fromWarehouse: false });
    expect([shown("loaded", "expected"), shown("short_shipped", "received")].map((m) => m.loadState)).toEqual(["loaded", "short_shipped"]);
    expect(missingInHub([{ shipmentId: "a", counted: true, loadState: "in_hub" }], new Map([["a", "expected"]]))).toEqual({ missing: 1, of: 1 });
    // Two deliveries, one of them still to come: not all of it is in.
    expect([hubState({ state: "received", partExpected: true }), hubState({ state: "received" }), hubState(undefined)]).toEqual(["expected", "received", undefined]);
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

  it("rings for cargo missing once the hour of the cut-off has passed, not before", () => {
    const today = { ...sailing, cutoffDate: TODAY, cutoffTime: "12:00", inHub: { missing: 3, of: 9 } };
    expect(redMarks(today, TODAY, "11:59")).toEqual([]);
    expect(redMarks(today, TODAY, "12:00")).toEqual(["Cut-off passed, 3 of 9 not in the hub"]);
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

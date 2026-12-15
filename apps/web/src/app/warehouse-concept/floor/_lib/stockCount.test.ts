import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { expectedOfScan, finishedWords, placeStart, progressWords, scanWords, STOCK_COUNT_PLACE_MAX } from "./stockCount";

// The stock count on the phone (Owl Council 2, W13).

const expected = [
  { lineId: "l1", movementId: "m1", job: "WCZ0001", customer: "Acme", pieces: 2, location: "A-01-1" },
  { lineId: "l2", movementId: null, job: "WCZ0002", customer: "Beta", pieces: 1, location: "A-02-1" },
];
const line = (more: Partial<interfaces.StockCountLineItem>): interfaces.StockCountLineItem => ({ code: "WCZ0001", lineId: "l1", movementId: "m1", job: "WCZ0001", recordedLocation: "A-01-1", foundLocation: "A-01-1", state: "found", at: "", by: "", ...more });

describe("the stock count on the phone", () => {
  it("knows what a scan is expected to be: by its gate record, else by its job", () => {
    expect(expectedOfScan({ expected }, "anything", "m1")?.lineId).toBe("l1");
    expect(expectedOfScan({ expected }, "wcz0002", null)?.lineId).toBe("l2");
    expect(expectedOfScan({ expected }, "WCZ0009", "m9")).toBeNull();
  });

  it("knows a House job with dashes from the scan without them (WHC-1531)", () => {
    const dashed = [{ lineId: "l3", movementId: null, job: "TEST-CNT-1", customer: "Acme", pieces: 1, location: "A-03-1" }];
    expect(expectedOfScan({ expected: dashed }, "TESTCNT1", null)?.lineId).toBe("l3");
    expect(expectedOfScan({ expected: dashed }, "test-cnt-1", null)?.lineId).toBe("l3");
    expect(expectedOfScan({ expected: dashed }, "", null)).toBeNull();
  });

  it("words each scan", () => {
    expect(scanWords(line({}))).toBe("WCZ0001: in its place, A-01-1");
    expect(scanWords(line({ state: "moved", foundLocation: "A-07" }))).toBe("WCZ0001: moved - recorded at A-01-1, found at A-07");
    expect(scanWords(line({ state: "extra", recordedLocation: "" , foundLocation: "A-09" }))).toBe("WCZ0001: found at A-09, recorded at no place");
    expect(scanWords(line({ state: "unknown", code: "XYZ", foundLocation: "A-09" }))).toBe("XYZ: no stock line has this label - found at A-09");
  });

  it("says how far it is, and what the finish did", () => {
    const summary = { expected: 12, counted: 3, found: 2, moved: 1, extra: 1, unknown: 0, missing: [] };
    expect(progressWords(summary)).toBe("3 of 12 counted · 1 moved · 1 found here");
    expect(finishedWords({ zone: "A", placesCorrected: 2, summary: { ...summary, missing: [expected[1]!] } })).toBe("Count of zone A finished: 3 of 12 counted, 1 line is missing, 2 places were corrected.");
    expect(finishedWords({ zone: "", placesCorrected: 0, summary })).toBe("Count of every location finished: 3 of 12 counted, nothing is missing, no place needed correcting.");
    expect(placeStart("A")).toBe("A-");
    expect(placeStart("")).toBe("");
  });
});

// Review of system-26: the count took 40 characters while a tally or a receipt stores up to 100, so a place
// recorded there could not be confirmed. The server takes 100 now; the screen agrees.
describe("the longest place the count takes", () => {
  it("is the server's (warehouseConcept services/stockCount LOCATION_MAX)", () => {
    expect(STOCK_COUNT_PLACE_MAX).toBe(100);
    expect("HALA2-REGAL14-VLEVO-U-VRAT-HORNI-POLICE-NAHORE".length).toBeLessThanOrEqual(STOCK_COUNT_PLACE_MAX);
  });
});

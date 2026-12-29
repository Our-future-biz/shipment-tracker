import { describe, expect, it } from "vitest";
import { callListText, noFillersWords } from "./fillers";

// Owl Council 2, S12: the call list of customers not seen for four weeks.
describe("the call list", () => {
  const c = (customer: string, notSeen: boolean) => ({ customer, wm: 12.5, sharePct: 10, shipments: 3, sailings: 2, lastDeparture: "2026-10-02", notSeen });
  it("names those not seen for four weeks, with what they carried and when last", () => {
    expect(callListText("Import from Shanghai", [c("Alfa", false), c("Beta GmbH", true)], (d) => d.split("-").reverse().join("."))).toBe(
      "Import from Shanghai — customers not seen for four weeks\nBeta GmbH: 12.5 W/M on 2 sailings, last 02.10.2026",
    );
    expect(callListText("X", [c("Alfa", false)], (d) => d)).toBe("");
  });
  it("says a last sailing without a departure date in words (CO31-0692)", () => {
    expect(callListText("X", [{ ...c("Beta", true), lastDeparture: "" }], (d) => d)).toContain("on 2 sailings, last one without a departure date");
  });
});

describe("the card with no customer to list", () => {
  it("says the sailings left empty", () => {
    expect(noFillersWords(1)).toBe("The sailing that left had no shipments in its box: there is no customer to list yet.");
    expect(noFillersWords(3)).toBe("The last 3 sailings that left had no shipments in their boxes: there is no customer to list yet.");
  });
});

import { describe, expect, it } from "vitest";
import { callListText } from "./fillers";

// Owl Council 2, S12: the call list of customers not seen for four weeks.
describe("the call list", () => {
  const c = (customer: string, notSeen: boolean) => ({ customer, wm: 12.5, sharePct: 10, shipments: 3, sailings: 2, lastDeparture: "2026-10-02", notSeen });
  it("names those not seen for four weeks, with what they carried and when last", () => {
    expect(callListText("Import from Shanghai", [c("Alfa", false), c("Beta GmbH", true)], (d) => d.split("-").reverse().join("."))).toBe(
      "Import from Shanghai — customers not seen for four weeks\nBeta GmbH: 12.5 W/M on 2 sailings, last 02.10.2026",
    );
    expect(callListText("X", [c("Alfa", false)], (d) => d)).toBe("");
  });
});

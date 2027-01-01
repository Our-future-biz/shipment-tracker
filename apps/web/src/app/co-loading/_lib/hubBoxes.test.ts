import { describe, expect, it } from "vitest";
import { hubBoxWords } from "./hubBoxes";

const box = (status: string, more = {}) => ({ status, gateInAt: null, gateOutAt: null, houses: 9, housesDone: 6, ...more });

describe("the box at our hub (Council Outlay 19, W6)", () => {
  it("says how far the warehouse is, on import and on export", () => {
    expect(hubBoxWords(box("Stripping"))).toBe("stripping, 6 of 9 shipments tallied");
    expect(hubBoxWords(box("Stuffing", { houses: 1, housesDone: 0 }))).toBe("stuffing, 0 of 1 shipment stuffed");
    expect(hubBoxWords(box("Arrived", { gateInAt: "2027-01-04T09:00:00Z" }))).toBe("arrived, 04.01.2027, not stripped yet");
    expect(hubBoxWords(box("Closed", { gateOutAt: "2027-01-05T09:00:00Z" }))).toBe("gone out 05.01.2027");
    expect(hubBoxWords(box("Planning"))).toBe("planned, stuffing not started");
    expect(hubBoxWords(box("Planning", { gateInAt: "2027-01-04T09:00:00Z" }))).toBe("arrived, 04.01.2027, stuffing not started");
    expect(hubBoxWords(box("Expected"))).toBe("expected");
  });
});

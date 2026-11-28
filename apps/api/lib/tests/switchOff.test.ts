import { describe, expect, it } from "vitest";
import { switchOffRefusal } from "../switchOff";

// Test Council X-Q1 (c): Trucking Off, or the warehouse back to Live, saved at once with work in flight.
describe("switching a company off", () => {
  it("takes a reason when the company was set to work there", () => {
    expect(switchOffRefusal(true, true, "", "Trucking is switched off")).toBe("Say why Trucking is switched off (at least 5 characters) — the reason is kept with the change");
    expect(switchOffRefusal(true, true, " no ", "Trucking is switched off")).not.toBeNull();
    expect(switchOffRefusal(true, true, undefined, "the company goes back to the live Warehouse")).toMatch(/Say why the company goes back to the live Warehouse/);
    expect(switchOffRefusal(true, true, "Links misbehave", "Trucking is switched off")).toBeNull();
  });

  it("asks nothing of any other save: switching on, a new cut-over day, Off saved again", () => {
    expect(switchOffRefusal(false, false, "", "x")).toBeNull();
    expect(switchOffRefusal(true, false, "", "x")).toBeNull();
    expect(switchOffRefusal(false, true, "", "x")).toBeNull();
  });
});

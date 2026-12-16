import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/log", () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { informRefusal, remeasureTotals, SAVE_LINES_FIRST } from "./remeasure";

// Owner decision D12: Inform Operations with no saved remeasured lines posted "— colli · — kg · — CBM".
describe("Inform Operations needs saved lines", () => {
  it("refuses when no line is saved", () => {
    expect(informRefusal(remeasureTotals(""))).toBe(SAVE_LINES_FIRST);
    expect(informRefusal(remeasureTotals("[]"))).toBe("Save remeasured lines first");
  });

  it("tells saved lines", () => {
    expect(informRefusal(remeasureTotals(JSON.stringify([{ pieces: "2", lengthCm: "100", widthCm: "100", heightCm: "100", weightPerPcKg: "50" }])))).toBeNull();
  });
});

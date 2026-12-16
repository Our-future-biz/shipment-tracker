import { describe, expect, it } from "vitest";
import { TRUCK_TYPE, livePositionOf } from "./useJobPosition";

const position = { id: "t-1", taskId: "WCZ2026000001", type: "LCL consolidation" };
const truck = { id: "t-2", taskId: "TCZ2026000004", type: TRUCK_TYPE };

describe("livePositionOf — whether a job is in the warehouse (its pick-up is then set up)", () => {
  it("is the job's position", () => {
    expect(livePositionOf([position])).toBe(position);
  });

  it("is none for a job with no position — a truck reference is not one", () => {
    expect(livePositionOf([])).toBeNull();
    expect(livePositionOf([truck])).toBeNull();
    expect(livePositionOf([truck, position])).toBe(position);
  });

  it("is none while nothing was read", () => {
    expect(livePositionOf(undefined)).toBeNull();
  });
});

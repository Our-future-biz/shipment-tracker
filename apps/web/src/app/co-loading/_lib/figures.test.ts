import { describe, expect, it } from "vitest";
import { afterSeaDays, containersProblem, inlandWeightProblem, planningPctProblem, transitProblem } from "./figures";

describe("Co-Loading figures", () => {
  it("takes 1 to 20 containers, and says so for none, 0, 21 or a fraction - never turning them into a limit", () => {
    expect(containersProblem(1)).toBeNull();
    expect(containersProblem(20)).toBeNull();
    for (const n of [null, 0, 21, 2.5]) expect(containersProblem(n)).toBe("Give the number of containers, from 1 to 20.");
  });

  it("takes a whole planning share from 50 to 100, and says so for 49, 100.5 or 85.5", () => {
    expect(planningPctProblem(85)).toBeNull();
    expect(planningPctProblem(null)).toBeNull();
    for (const n of [49, 100.5, 85.5]) expect(planningPctProblem(n)).toBe("The planning share must be a whole number from 50 to 100 percent.");
  });

  it("takes no inland weight, or a whole one from 1,000 to 50,000 kg", () => {
    expect(inlandWeightProblem(null)).toBeNull();
    expect(inlandWeightProblem(24000)).toBeNull();
    expect(inlandWeightProblem(999)).toBe("The inland weight must be a whole number of kg from 1,000 to 50,000, or left empty for none.");
    expect(inlandWeightProblem(50001)).not.toBeNull();
  });

  it("takes days at sea up to 120 and days to the hub up to 60", () => {
    expect(transitProblem(30, 5)).toBeNull();
    expect(transitProblem(null, null)).toBeNull();
    expect(transitProblem(121, null)).toBe("Days at sea must be a whole number from 0 to 120.");
    expect(transitProblem(30, 61)).toBe("Days to the hub must be a whole number from 0 to 60.");
    expect(transitProblem(-1, null)).not.toBeNull();
  });

  it("clears the days to the hub with the days at sea, and keeps them while there are days at sea", () => {
    expect(afterSeaDays(null, 5)).toEqual({ sea: null, hub: null });
    expect(afterSeaDays(28, 5)).toEqual({ sea: 28, hub: 5 });
  });
});

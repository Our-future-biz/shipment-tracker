import { describe, expect, it } from "vitest";
import { fmtRate } from "./fmtRate";

describe("fmtRate", () => {
  it("shows a rate per 1 unit as ČNB gives it, without a floating-point tail (JPY, seen at SA30-2208)", () => {
    expect(fmtRate(0.14153000000000002)).toBe("0.14153");
    expect(fmtRate(24.49)).toBe("24.49");
    expect(fmtRate(1.373 / 1000)).toBe("0.001373");
  });
});

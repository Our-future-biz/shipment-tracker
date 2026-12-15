import { describe, expect, it } from "vitest";
import { exceptionOpenedLabel } from "./osd";

// WHC-2410: an exception recorded after the cargo had left still said "cargo on hold" in History.
describe("the History line of a new exception", () => {
  it("says the cargo is on hold only while it is held here", () => {
    expect(exceptionOpenedLabel("Damaged", 3, true)).toBe("Exception: Damaged 3 colli — cargo on hold");
    expect(exceptionOpenedLabel("Damaged", 1, false)).toBe("Exception: Damaged 1 colli");
  });
});

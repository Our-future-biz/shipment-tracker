import { describe, expect, it } from "vitest";
import { pinControl } from "./pickupPin";

// Owner decision D2: the first pick-up PIN is made by managers only, as the server already demands.

describe("the pick-up PIN control", () => {
  it("offers Generate PIN only to a manager", () => {
    expect(pinControl({ pinSet: false, readOnly: false, manager: true })).toBe("generate");
    expect(pinControl({ pinSet: false, readOnly: false, manager: false })).toBe("askManager");
  });

  it("offers New PIN only to a manager", () => {
    expect(pinControl({ pinSet: true, readOnly: false, manager: true })).toBe("remake");
    expect(pinControl({ pinSet: true, readOnly: false, manager: false })).toBe("none");
  });

  it("shows nothing when the section is read only", () => {
    expect(pinControl({ pinSet: false, readOnly: true, manager: true })).toBe("none");
    expect(pinControl({ pinSet: true, readOnly: true, manager: true })).toBe("none");
  });
});

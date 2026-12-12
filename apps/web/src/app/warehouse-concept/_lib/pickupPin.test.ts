import { describe, expect, it } from "vitest";
import { mayMakePin, pinControl } from "./pickupPin";

// Owner decision D2, widened 9 Dec 2026: operations make the pick-up PIN, as the server allows (pickupPin.controller.ts).

describe("who makes the pick-up PIN", () => {
  it("is operations: a superadmin, admin, manager or plain user", () => {
    for (const role of ["superadmin", "admin", "manager", "user"]) expect(mayMakePin(role), role).toBe(true);
  });

  it("is never the warehouse account, nor anyone not signed in", () => {
    expect(mayMakePin("warehouse")).toBe(false);
    expect(mayMakePin(undefined)).toBe(false);
  });
});

describe("the pick-up PIN control", () => {
  it("offers Generate PIN only to someone who may make it", () => {
    expect(pinControl({ pinSet: false, readOnly: false, mayMake: true })).toBe("generate");
    expect(pinControl({ pinSet: false, readOnly: false, mayMake: false })).toBe("askOperations");
  });

  it("offers New PIN only to someone who may make it", () => {
    expect(pinControl({ pinSet: true, readOnly: false, mayMake: true })).toBe("remake");
    expect(pinControl({ pinSet: true, readOnly: false, mayMake: false })).toBe("none");
  });

  it("shows nothing when the section is read only", () => {
    expect(pinControl({ pinSet: false, readOnly: true, mayMake: true })).toBe("none");
    expect(pinControl({ pinSet: true, readOnly: true, mayMake: true })).toBe("none");
  });
});

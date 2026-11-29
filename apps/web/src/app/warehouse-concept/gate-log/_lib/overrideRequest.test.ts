import { describe, expect, it } from "vitest";
import { overrideRequestActions } from "./overrideRequest";

describe("the two-person override, as the release lines offer it", () => {
  const manager = { manager: true, canOverride: true };

  it("with no request, a manager overrides (or asks, while the B/L or PIN line is open)", () => {
    expect(overrideRequestActions(null, manager)).toEqual({ override: "ask", withdraw: false });
    expect(overrideRequestActions(null, { manager: false, canOverride: false })).toEqual({ override: null, withdraw: false });
  });

  it("who asked cannot confirm, and may take it back", () => {
    expect(overrideRequestActions({ askedByMe: true }, manager)).toEqual({ override: null, withdraw: true });
  });

  it("another manager confirms, or takes it back", () => {
    expect(overrideRequestActions({ askedByMe: false }, manager)).toEqual({ override: "confirm", withdraw: true });
  });

  it("anybody else who did not ask is offered neither", () => {
    expect(overrideRequestActions({ askedByMe: false }, { manager: false, canOverride: false })).toEqual({ override: null, withdraw: false });
  });

  it("nothing to confirm on a record released, armed or overridden already - the request can still be taken back", () => {
    expect(overrideRequestActions({ askedByMe: false }, { manager: true, canOverride: false })).toEqual({ override: null, withdraw: true });
  });
});

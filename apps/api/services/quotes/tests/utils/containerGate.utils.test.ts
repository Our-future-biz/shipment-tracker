import { describe, expect, it } from "vitest";
import { containerGateMessage } from "../../utils/containerGate.utils";

const fcl = (containers: object[], more: object = {}) => ({ serviceType: "Sea FCL", containers, ...more });

describe("containerGateMessage", () => {
  it("holds a box over what its type takes, at the limit it goes (SA30-1187)", () => {
    expect(containerGateMessage(fcl([{ qty: 1, type: "20' DC", weight: 1000 }, { qty: 1, type: "40' HC", weight: 28401 }]))).toBe(
      "28,401 kg is too heavy for a 40' HC, which takes at most 28,400 kg — split the cargo or choose another container type in Cargo details before the quote goes out",
    );
    expect(containerGateMessage(fcl([{ qty: 1, type: "40' HC", weight: 28400 }]))).toBeNull();
    // A box saved as GP is today's DC; a type without limits, or no weight, holds nothing.
    expect(containerGateMessage(fcl([{ qty: 1, type: "20' GP", weight: 28251 }]))).toMatch(/for a 20' DC/);
    expect(containerGateMessage(fcl([{ qty: 1, type: "20' HC", weight: 40000 }, { type: "40' HC" }, { weight: 99999 }]))).toBeNull();
  });

  it("asks for a reefer's set-point, and a tolerance's value once one is required (SA30-1201)", () => {
    const reefer = (more?: object) => fcl([{ qty: 1, type: "40' HRF" }], more && { reefer: more });
    expect(containerGateMessage(reefer())).toMatch(/^Enter the reefer set-point temperature/);
    expect(containerGateMessage(reefer({ setPoint: 0 }))).toBeNull();
    expect(containerGateMessage(reefer({ setPoint: 5, toleranceRequired: true }))).toMatch(/^Enter the set-point tolerance/);
    expect(containerGateMessage(reefer({ setPoint: 5, toleranceRequired: true, tolerance: 2 }))).toBeNull();
  });

  it("is about the containers of a Sea FCL quote only", () => {
    expect(containerGateMessage({ serviceType: "Sea LCL", containers: [{ type: "40' HC", weight: 99999 }] })).toBeNull();
    expect(containerGateMessage({ serviceType: "Sea FCL" })).toBeNull();
    expect(containerGateMessage(null)).toBeNull();
  });
});

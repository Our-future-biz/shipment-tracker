import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { assertVehicleInUse } from "../lib/settingsRules";
import type { VehicleTypeSetting } from "../interfaces/interfaces";

const vehicle = (code: string, active: boolean): VehicleTypeSetting => ({ code, label: code === "van" ? "Van 3.5 t" : "Tautliner 13.6 m", capacityLdm: 13.6, capacityKg: 24000, palletPlaces: 33, tailLift: false, active });

describe("a vehicle type chosen for a trip (TRC-2494)", () => {
  const types = [vehicle("tautliner_136", true), vehicle("van", false)];

  it("takes one switched on in the trucking settings", () => {
    expect(() => assertVehicleInUse(types, "tautliner_136")).not.toThrow();
  });

  it("refuses one switched off, by its name", () => {
    expect(() => assertVehicleInUse(types, "van")).toThrow(expect.objectContaining({ code: "failed_precondition", message: "Vehicle type Van 3.5 t is switched off in the trucking settings" }));
  });

  it("refuses one not in the settings", () => {
    expect(() => assertVehicleInUse(types, "rocket")).toThrow(expect.objectContaining({ code: "invalid_argument", message: "Unknown vehicle type" }));
  });
});

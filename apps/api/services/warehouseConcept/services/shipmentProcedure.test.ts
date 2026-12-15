import { describe, expect, it } from "vitest";

// The shipment's customs procedure kept with a gate record for the "differs from shipment" mark (mock test WHC-2420).
import { comparesShipmentProcedure, customsModeOf } from "./shipmentProcedure";

describe("customsModeOf", () => {
  it("takes the shipment's procedure as the gate names it, SCP when it names none", () => {
    expect(customsModeOf("T1")).toBe("T1");
    expect(customsModeOf(" t2l ")).toBe("T2L");
    expect(customsModeOf("ata carnet")).toBe("ATA Carnet");
    expect(customsModeOf("")).toBe("SCP");
    expect(customsModeOf(null)).toBe("SCP");
    expect(customsModeOf("Something else")).toBe("SCP");
  });
});

describe("comparesShipmentProcedure", () => {
  it("only a linked record that is not Domestic", () => {
    expect(comparesShipmentProcedure({ shipmentId: "s1", handling: "Import" })).toBe(true);
    expect(comparesShipmentProcedure({ shipmentId: "s1", handling: "Export" })).toBe(true);
    expect(comparesShipmentProcedure({ shipmentId: "s1", handling: "Domestic" })).toBe(false);
    expect(comparesShipmentProcedure({ shipmentId: null, handling: "Import" })).toBe(false);
  });
});

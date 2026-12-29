import { describe, expect, it } from "vitest";
import { containerDifferenceText, differencesOf } from "./containerDifferences";

const seal = {
  containerNumber: "TESU4000006",
  shipmentId: "a",
  jobNumber: "CZ00000101",
  removed: false,
  changes: [{ field: "sealNumber" as const, onMasterJob: "S1", onShipment: "S2" }],
};

describe("a container that is not the same on the shipment as on its master job", () => {
  it("says on the master job which shipment has what", () => {
    expect(containerDifferenceText(seal)).toBe("CZ00000101: seal S2");
    expect(containerDifferenceText({ ...seal, changes: [{ ...seal.changes[0]!, onShipment: "" }] })).toBe("CZ00000101: seal none");
    expect(containerDifferenceText({ ...seal, removed: true, changes: [] })).toBe("CZ00000101: no longer has this container");
  });

  it("says on the shipment what the master job has, by the number the row shows", () => {
    expect(containerDifferenceText(seal, "MCZ1")).toBe("TESU4000006: on MCZ1 seal S1");
    const corrected = { ...seal, changes: [{ field: "containerNumber" as const, onMasterJob: "TESU4000006", onShipment: "TESU4000011" }, ...seal.changes] };
    expect(containerDifferenceText(corrected, "MCZ1")).toBe("TESU4000011: on MCZ1 number TESU4000006, seal S1");
    expect(containerDifferenceText({ ...seal, removed: true, changes: [] }, "MCZ1")).toBe("TESU4000006: given by MCZ1, no longer on this shipment");
  });

  it("goes to its own row, however the number is written", () => {
    expect(differencesOf([seal], "tesu 400000-6")).toEqual([seal]);
    expect(differencesOf([seal], "TESU4000011")).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { containerChoices, housesInContainer } from "./lineContainer";

const houses = [
  { shipmentId: "a", jobNumber: "CZ1", freightTon: 3, containers: [{ containerNumber: "MSKU1234565", freightTon: 1 }, { containerNumber: "TCLU1234568", freightTon: 2 }] },
  { shipmentId: "b", jobNumber: "CZ2", freightTon: 4 },
];

describe("a cost of one container", () => {
  it("is of the shipments in it, each with what weighs there", () => {
    expect(housesInContainer("TCLU1234568", houses).map((h) => [h.shipmentId, h.freightTon])).toEqual([["a", 2]]);
    expect(housesInContainer("CAIU9876540", houses)).toEqual([]);
    expect(housesInContainer("", houses).map((h) => h.freightTon)).toEqual([3, 4]);
  });

  it("may be of a container of the master job, of its shipments, or the one it has", () => {
    expect(containerChoices(["msku 123456-5", ""], houses, "CAIU9876540")).toEqual(["CAIU9876540", "MSKU1234565", "TCLU1234568"]);
    expect(containerChoices([], [], "")).toEqual([]);
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));

import { splitHousesFrom } from "../lib/masterJobSplitHouses";

const row = (id: string, over: object = {}) => ({ id, jobNumber: `CZ0000000${id}`, houseBolNumber: "", status: "Arrived", freightMode: "Sea Freight", totalWeightTons: "3", totalVolumeCbm: "1", ...over });
const box = (id: string, shipmentId: string, containerNumber: string, over: object = {}) => ({ id, shipmentId, containerNumber, packages: "", packageType: "", type: "", teu: "", grossWeight: "", volume: "", ...over });
const dim = (shipmentId: string, containerId: string | null, volumePerPcM3: string) => ({ shipmentId, containerId, pieces: "1", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "100", volumePerPcM3 });
const sea = { freightMode: "Sea Freight" };

describe("a master job's shipments as its costs are split (Council Outlay 17, M5)", () => {
  it("say what of each is in each of its containers", () => {
    const { houses } = splitHousesFrom(sea, [row("1")], { containers: [box("x", "1", "msku 123456-5"), box("y", "1", "TCLU1234568")], dims: [dim("1", "x", "2"), dim("1", "y", "6")], items: [] });
    expect(houses[0]).toMatchObject({ freightTon: 8, containers: [{ containerNumber: "MSKU1234565", freightTon: 2 }, { containerNumber: "TCLU1234568", freightTon: 6 }] });
  });

  it("weigh whole in a container when the cargo is not told by container, and a box with no number is none", () => {
    const { houses } = splitHousesFrom(sea, [row("1")], { containers: [box("x", "1", "MSKU1234565"), box("y", "1", "")], dims: [dim("1", null, "5")], items: [] });
    expect(houses[0]!.containers).toEqual([{ containerNumber: "MSKU1234565", freightTon: 5 }]);
  });

  it("never mix two shipments' lines, and come in the order of their numbers, a cancelled one marked", () => {
    const { houses, byChargeableWeight } = splitHousesFrom(sea, [row("2", { status: "Cancelled Shipment" }), row("1")], { containers: [box("x", "1", "MSKU1234565"), box("z", "2", "MSKU1234565")], dims: [dim("1", "x", "4")], items: [] });
    expect(houses.map((h) => [h.shipmentId, h.freightTon, h.cancelled, h.containers?.[0]?.freightTon])).toEqual([["1", 4, false, 4], ["2", 3, true, 3]]);
    expect(byChargeableWeight).toBe(false);
  });

  it("say which were not in the box (Short-shipped), and nothing of the others", () => {
    const { houses } = splitHousesFrom(sea, [row("1"), row("2")], { containers: [], dims: [], items: [] }, new Set(["2"]));
    expect(houses[0]).not.toHaveProperty("leftBehind");
    expect(houses[1]).toMatchObject({ shipmentId: "2", leftBehind: true, freightTon: 3 });
  });
});

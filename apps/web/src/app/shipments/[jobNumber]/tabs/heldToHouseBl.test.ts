import { describe, expect, it } from "vitest";
import { heldToHouseBl } from "./heldToHouseBl";

// Review of system-23: only a sea consolidation's container is the master's box.
describe("heldToHouseBl", () => {
  const sea = { loadType: "Consolidation", freightMode: "Sea Freight", tradeDirection: "Import", department: "Operation Department" };

  it("holds a sea consolidation with containers against its House B/L", () => {
    expect(heldToHouseBl(sea, 1)).toBe(true);
    expect(heldToHouseBl({ ...sea, freightMode: "" }, 2)).toBe(true);
  });

  it("reads the load type in any case and spacing, as the server does", () => {
    expect(heldToHouseBl({ ...sea, loadType: "consolidation" }, 1)).toBe(true);
    expect(heldToHouseBl({ ...sea, loadType: " CONSOLIDATION " }, 1)).toBe(true);
  });

  it("checks Trucking's road consolidation as before: it has no master's box", () => {
    const road = { loadType: "Consolidation", freightMode: "Road Freight", tradeDirection: "Domestic", department: "Road Department" };
    expect(heldToHouseBl(road, 0)).toBe(false);
    expect(heldToHouseBl(road, 1)).toBe(false);
    // A Road Department job goes by road whatever its Freight Mode says.
    expect(heldToHouseBl({ ...sea, department: "Road Department" }, 1)).toBe(false);
  });

  it("checks an air consolidation as before, also one carrying container rows", () => {
    expect(heldToHouseBl({ ...sea, freightMode: "Air Freight" }, 1)).toBe(false);
  });

  it("checks a sea consolidation with no container as before", () => {
    expect(heldToHouseBl(sea, 0)).toBe(false);
  });

  it("checks every other load type as before", () => {
    expect(heldToHouseBl({ ...sea, loadType: "Full Load" }, 1)).toBe(false);
    expect(heldToHouseBl({ ...sea, loadType: "" }, 1)).toBe(false);
    expect(heldToHouseBl({ ...sea, loadType: null }, 1)).toBe(false);
  });
});

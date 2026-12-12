import { describe, expect, it } from "vitest";
import { kindFits, loadTypesOf, masterJobKindOf, masterJobModeKindOf, modeKey, shipmentFits, shipmentModeFits } from "./masterJobKind";

describe("master job filling", () => {
  it("lists the distinct Load Types of shipments, without blanks or repeats", () => {
    expect(loadTypesOf([{ loadType: "Consolidation" }, { loadType: " consolidation" }, { loadType: "" }, { loadType: "Full Load" }])).toEqual([
      "Consolidation",
      "Full Load",
    ]);
  });

  it("is the master job's own Load Type, else that of the shipments on it", () => {
    expect(masterJobKindOf("Consolidation", [{ loadType: "Full Load" }])).toBe("Consolidation");
    expect(masterJobKindOf("", [{ loadType: null }, { loadType: "Full Load" }])).toBe("Full Load");
    expect(masterJobKindOf(null, [])).toBeNull();
  });

  it("fits CZLCL jobs to a CZCONSOL master and not to a CZFULL one; a plain one with nothing on it takes any", () => {
    expect(kindFits("Consolidation", ["Consolidation"])).toBe(true);
    expect(kindFits("Full Load", ["Consolidation"])).toBe(false);
    expect(kindFits(null, ["Consolidation", "Full Load"])).toBe(true);
    expect(kindFits("Consolidation", [])).toBe(true);
  });

  it("takes nothing with a Load Type on a plain master job already holding two (from before the rule)", () => {
    expect(masterJobKindOf("", [{ loadType: "Consolidation" }, { loadType: "Full Load" }])).toBe("mixed");
    expect(kindFits("mixed", ["Consolidation"])).toBe(false);
    expect(kindFits("mixed", [])).toBe(true);
    expect(shipmentFits("mixed", { loadType: "Full Load" })).toBe(false);
    expect(shipmentFits("mixed", { loadType: "" })).toBe(true);
  });

  it("fits a shipment without a Load Type anywhere", () => {
    expect(shipmentFits("Full Load", { loadType: "" })).toBe(true);
    expect(shipmentFits("Full Load", { loadType: "Consolidation" })).toBe(false);
    expect(shipmentFits(null, { loadType: "Consolidation" })).toBe(true);
  });
});

describe("a master job's freight mode, as Link shipments offers them", () => {
  it("is its own Freight Mode, else its shipments' one, mixed when they hold several", () => {
    expect(masterJobModeKindOf("Sea Freight", [{ freightMode: "Rail Freight" }])).toBe("Sea Freight");
    expect(masterJobModeKindOf("", [{ freightMode: "Sea Freight" }, { freightMode: "sea freight" }, { freightMode: "" }])).toBe("Sea Freight");
    expect(masterJobModeKindOf(null, [{ freightMode: "Sea Freight" }, { freightMode: "Rail Freight" }])).toBe("mixed");
    expect(masterJobModeKindOf(null, [])).toBeNull();
  });

  it("offers only shipments of that mode, or without one", () => {
    expect(shipmentModeFits("Sea Freight", { freightMode: "Rail Freight" })).toBe(false);
    expect(shipmentModeFits("Sea Freight", { freightMode: "SEA FREIGHT" })).toBe(true);
    expect(shipmentModeFits("Sea Freight", { freightMode: null })).toBe(true);
    expect(shipmentModeFits(null, { freightMode: "Rail Freight" })).toBe(true);
    expect(shipmentModeFits("mixed", { freightMode: "Sea Freight" })).toBe(false);
  });
});

describe("freight modes in both spellings, as Link shipments offers them", () => {
  it("takes Sea and Sea Freight as one mode", () => {
    expect(masterJobModeKindOf(null, [{ freightMode: "Sea Freight" }, { freightMode: "Sea" }])).toBe("Sea Freight");
    expect(shipmentModeFits("Sea Freight", { freightMode: "Sea" })).toBe(true);
    expect(shipmentModeFits("Rail", { freightMode: "Rail Freight" })).toBe(true);
    expect(shipmentModeFits("Sea", { freightMode: "Rail Freight" })).toBe(false);
  });

  it("takes the stored sea spellings Sea FCL and Ocean Freight as Sea Freight, as the server does", () => {
    expect(shipmentModeFits("Sea Freight", { freightMode: "Sea FCL" })).toBe(true);
    expect(shipmentModeFits("Sea Freight", { freightMode: "Ocean Freight" })).toBe(true);
    expect(masterJobModeKindOf(null, [{ freightMode: "Sea Freight" }, { freightMode: "Ocean Freight" }])).toBe("Sea Freight");
    expect(modeKey("Sea FCL")).toBe(modeKey("Sea Freight"));
    expect(modeKey("AIR")).toBe(modeKey("Air Freight"));
    // Sea Break Bulk stays its own mode.
    expect(shipmentModeFits("Sea Freight", { freightMode: "Sea Break Bulk" })).toBe(false);
  });
});

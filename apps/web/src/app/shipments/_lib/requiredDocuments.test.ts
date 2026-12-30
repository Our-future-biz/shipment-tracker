import { describe, expect, it } from "vitest";
import { requiredDocumentTypes } from "./requiredDocuments";

describe("the documents a shipment is expected to have", () => {
  const sea = { tradeDirection: "Import", department: "Ocean Freight", freightMode: "Sea Freight" };
  const SEA = ["Invoice", "Packing list", "Bill of Lading", "Booking confirmation", "Customs document", "CMR / POD"];

  it("by sea are all six, as for a job with no freight mode yet", () => {
    expect(requiredDocumentTypes(sea)).toEqual(SEA);
    expect(requiredDocumentTypes({ ...sea, freightMode: "" })).toEqual(SEA);
  });

  // MJ31 fault 7: the Master B/L has a type of its own, and what a shipment has to have stays as it was.
  it("by sea have the Master B/L for their bill only while they have no House B/L number", () => {
    const has = (...types: string[]) => new Set(types);
    const MASTER = SEA.map((t) => (t === "Bill of Lading" ? "Master Bill of Lading" : t));
    expect(requiredDocumentTypes(sea, has("Master Bill of Lading"))).toEqual(MASTER);
    expect(requiredDocumentTypes(sea, has("Invoice"))).toEqual(SEA);
    expect(requiredDocumentTypes(sea, has("Master Bill of Lading", "Bill of Lading"))).toEqual(SEA);
    expect(requiredDocumentTypes({ ...sea, houseBolNumber: "HBL1" }, has("Master Bill of Lading"))).toEqual(SEA);
  });

  it("by air and rail have no Bill of Lading, booking confirmation or CMR / POD", () => {
    for (const freightMode of ["Air Freight", "Rail Freight"]) {
      for (const tradeDirection of ["Import", "Export"]) expect(requiredDocumentTypes({ ...sea, freightMode, tradeDirection })).toEqual(["Invoice", "Packing list", "Customs document"]);
    }
  });

  it("by road have the CMR / POD, and the customs document only once the Trucking job has customs", () => {
    expect(requiredDocumentTypes({ ...sea, freightMode: "Road Freight" })).toEqual(["Invoice", "Packing list", "Customs document", "CMR / POD"]);
    const road = { tradeDirection: "Import", department: "Road Department", freightMode: "Road Freight" };
    expect(requiredDocumentTypes(road)).toEqual(["Invoice", "Packing list", "CMR / POD"]);
    expect(requiredDocumentTypes({ ...road, mrn: "26CZ510000123456A7" })).toContain("Customs document");
    expect(requiredDocumentTypes({ tradeDirection: "Domestic" })).toEqual(["Invoice", "Packing list", "CMR / POD"]);
  });

  it("of Community goods have no customs document", () => {
    for (const customsProcedure of ["C-Goods", " c-goods "]) expect(requiredDocumentTypes({ ...sea, customsProcedure })).not.toContain("Customs document");
    expect(requiredDocumentTypes({ ...sea, customsProcedure: "T1" })).toContain("Customs document");
  });

  it("of dangerous goods have the safety paperwork as well", () => {
    expect(requiredDocumentTypes({ ...sea, dangerous: "Yes" })).toEqual([...SEA, "MSDS", "Dangerous Goods Declaration"]);
  });
});

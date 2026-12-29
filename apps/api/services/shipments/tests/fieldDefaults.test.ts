import { describe, expect, it } from "vitest";
import {
  actionStamp,
  actualDayRefusal,
  cfsDefault,
  cfsFollowingHub,
  exportBolDefaults,
  exportHouseBolDefault,
  freightModeOf,
  isCreditApproval,
  emptiesCancelReason,
  listedChoice,
  listedName,
  numberFieldsRefusal,
  startingStateDefaults,
} from "../lib/fieldDefaults";

describe("exportHouseBolDefault", () => {
  it("seeds only the House B/L's: the Master BoL Type is the master job's (MJ30-0793)", () => {
    expect(exportHouseBolDefault("Export", {})).toEqual({ houseBolType: "OBL" });
    expect(exportHouseBolDefault("Export", { houseBolType: "SWB" })).toEqual({});
    expect(exportHouseBolDefault("Import", {})).toEqual({});
  });
});

describe("cfsFollowingHub", () => {
  it("moves a CFS filled in from the HUB along with it, and leaves a picked one", () => {
    expect(cfsFollowingHub({ hub: "Praha", cfs: "Praha" }, { hub: "Brno" })).toEqual({ cfs: "Brno" });
    expect(cfsFollowingHub({ hub: "Praha", cfs: "Praha" }, { hub: "" })).toEqual({ cfs: "" });
    expect(cfsFollowingHub({ hub: "Praha", cfs: "Mělník" }, { hub: "Brno" })).toEqual({});
    expect(cfsFollowingHub({ hub: "Praha", cfs: "" }, { hub: "Brno" })).toEqual({});
    expect(cfsFollowingHub({ hub: "Praha", cfs: "Praha" }, { hub: "Brno", cfs: "Praha" })).toEqual({});
    expect(cfsFollowingHub({ hub: "Praha", cfs: "Praha" }, { status: "x" } as never)).toEqual({});
  });
});

describe("actualDayRefusal", () => {
  it("takes an ATD / ATA of tomorrow at the latest, but one stored already", () => {
    const at = (data: Record<string, unknown>, stored = {}) => actualDayRefusal(data, stored, "2026-12-24");
    expect(at({ actualDeparture: "2026-12-25" })).toBeNull();
    expect(at({ actualDeparture: "2026-12-26" })).toBe("ATD can't be later than tomorrow");
    expect(at({ actualArrival: "2036-01-01" })).toBe("ATA can't be later than tomorrow");
    expect(at({ actualArrival: "2036-01-01" }, { actualArrival: "2036-01-01" })).toBeNull();
    expect(at({ actualArrival: null, estimatedArrival: "2027-02-01" })).toBeNull();
  });
});

describe("exportBolDefaults", () => {
  it("seeds both BoL types for an export shipment", () => {
    expect(exportBolDefaults("Export", {})).toEqual({ houseBolType: "OBL", masterBolType: "OBL" });
    expect(exportBolDefaults("Export", { houseBolType: "", masterBolType: "" })).toEqual({
      houseBolType: "OBL",
      masterBolType: "OBL",
    });
  });

  it("never overwrites a type that was already chosen", () => {
    expect(exportBolDefaults("Export", { houseBolType: "SWB", masterBolType: "Telex" })).toEqual({});
    // Only the blank one is seeded.
    expect(exportBolDefaults("Export", { houseBolType: "SWB" })).toEqual({ masterBolType: "OBL" });
  });

  it("leaves non-export shipments alone", () => {
    expect(exportBolDefaults("Import", {})).toEqual({});
    expect(exportBolDefaults("", {})).toEqual({});
    expect(exportBolDefaults(null, {})).toEqual({});
  });

  // Mock test run: a new air export started with HAWB Type and MAWB Type "OBL".
  it("leaves an air or road export alone, and seeds a sea or rail one", () => {
    expect(exportBolDefaults("Export", {}, { freightMode: "Air Freight" })).toEqual({});
    expect(exportBolDefaults("Export", {}, { freightMode: "Road Freight" })).toEqual({});
    // A job of the Road Department goes by road, whatever its Freight Mode says.
    expect(exportBolDefaults("Export", {}, { freightMode: "Sea Freight", department: "Road Department" })).toEqual({});
    expect(exportBolDefaults("Export", {}, { freightMode: "Sea Freight", department: "Operation Department" })).toEqual({ houseBolType: "OBL", masterBolType: "OBL" });
    expect(exportBolDefaults("Export", {}, { freightMode: "Rail Freight" })).toEqual({ houseBolType: "OBL", masterBolType: "OBL" });
  });
});

describe("startingStateDefaults", () => {
  const fresh = {
    creditCheck: "Red",
    vgm: "Pending (Red)",
    bookingConfirmation: "Pending",
    invoicingStatus: "Not Invoiced",
    shippingInstructions: "Not Queried",
    insurance: "No",
    ams: "Not Applicable",
    isf: "Not Applicable",
    bolDraft: "Not Processed",
  };
  const compliance = {
    shippingInstructions: "Confirmed",
    insurance: "Yes",
    ams: "Pending (Red)",
    isf: "Confirmed (Green)",
    bolDraft: "Approved",
  };

  it("starts a shipment with nothing approved, confirmed, received or invoiced", () => {
    expect(startingStateDefaults({})).toEqual(fresh);
    expect(
      startingStateDefaults({
        creditCheck: "",
        vgm: null,
        bookingConfirmation: "  ",
        invoicingStatus: "",
        shippingInstructions: "",
        insurance: null,
        ams: " ",
        isf: "",
        bolDraft: "",
      }),
    ).toEqual(fresh);
  });

  it("keeps states that were already set", () => {
    expect(
      startingStateDefaults({
        creditCheck: "Green",
        vgm: "Customer",
        bookingConfirmation: "Received",
        invoicingStatus: "Invoiced",
        ...compliance,
      }),
    ).toEqual({});
    // Only the blank ones are seeded.
    expect(
      startingStateDefaults({ creditCheck: "Yellow", bookingConfirmation: "Received", invoicingStatus: "Invoiced", ...compliance, insurance: "" }),
    ).toEqual({ vgm: "Pending (Red)", insurance: "No" });
  });
});

describe("startingStateDefaults on an air job (step 3 review M1)", () => {
  it("does not seed the VGM on an air job, the other starting states as on any job", () => {
    expect(startingStateDefaults({ freightMode: "Air Freight" })).not.toHaveProperty("vgm");
    expect(startingStateDefaults({ freightMode: " air freight" })).toMatchObject({ creditCheck: "Red", bookingConfirmation: "Pending", bolDraft: "Not Processed" });
  });

  it("seeds it on a job switched to sea that has none, and on a job without a mode", () => {
    expect(startingStateDefaults({ freightMode: "Sea Freight", vgm: "" })).toMatchObject({ vgm: "Pending (Red)" });
    expect(startingStateDefaults({ freightMode: "Sea Break Bulk" })).toMatchObject({ vgm: "Pending (Red)" });
    expect(startingStateDefaults({ freightMode: "" })).toMatchObject({ vgm: "Pending (Red)" });
  });

  it("leaves a VGM an air job already holds as it is", () => {
    expect(startingStateDefaults({ freightMode: "Air Freight", vgm: "Pending (Red)" })).not.toHaveProperty("vgm");
  });
});

describe("startingStateDefaults on a road job (user council T9)", () => {
  it("does not seed the VGM on a Trucking job or one whose Freight Mode says road, the other starting states as on any job", () => {
    expect(startingStateDefaults({ freightMode: "Road Freight", tradeDirection: "Domestic" })).not.toHaveProperty("vgm");
    expect(startingStateDefaults({ freightMode: "", tradeDirection: " domestic " })).not.toHaveProperty("vgm");
    expect(startingStateDefaults({ freightMode: "Sea Freight", tradeDirection: "Import", department: "Road Department" })).not.toHaveProperty("vgm");
    expect(startingStateDefaults({ freightMode: "Road Freight", tradeDirection: "Export" })).not.toHaveProperty("vgm");
    expect(startingStateDefaults({ tradeDirection: "Domestic" })).toMatchObject({ creditCheck: "Red", bookingConfirmation: "Pending", bolDraft: "Not Processed" });
  });

  it("seeds it on a sea or rail job of another department", () => {
    expect(startingStateDefaults({ freightMode: "Sea Freight", tradeDirection: "Import", department: "Ocean Freight" })).toMatchObject({ vgm: "Pending (Red)" });
    expect(startingStateDefaults({ freightMode: "Rail Freight", tradeDirection: "Import" })).toMatchObject({ vgm: "Pending (Red)" });
  });
});

describe("isCreditApproval", () => {
  it("fires when the check moves to Green", () => {
    expect(isCreditApproval("Green", "Red")).toBe(true);
    expect(isCreditApproval("Green", "")).toBe(true);
  });

  it("does not re-fire while it stays Green", () => {
    expect(isCreditApproval("Green", "Green")).toBe(false);
  });

  it("ignores other transitions", () => {
    expect(isCreditApproval("Yellow", "Red")).toBe(false);
    expect(isCreditApproval("Red", "Green")).toBe(false);
    expect(isCreditApproval(undefined, "Red")).toBe(false);
  });
});

describe("actionStamp", () => {
  const at = new Date("2026-08-17T12:32:00Z");

  it("records who approved it and when", () => {
    const stamp = actionStamp("Jan Novák", at);
    expect(stamp.startsWith("Jan Novák — ")).toBe(true);
    expect(stamp).toContain("2026");
  });

  it("falls back to the timestamp when the approver is unknown", () => {
    expect(actionStamp("", at)).not.toContain("—");
  });
});

describe("cfsDefault", () => {
  it("fills a blank CFS with the HUB", () => {
    expect(cfsDefault("Prague", "")).toEqual({ cfs: "Prague" });
    expect(cfsDefault("Prague", undefined)).toEqual({ cfs: "Prague" });
  });

  it("never overwrites a CFS that was already chosen", () => {
    expect(cfsDefault("Prague", "Brno")).toEqual({});
  });

  it("leaves the CFS alone while there is no HUB", () => {
    expect(cfsDefault("", "")).toEqual({});
    expect(cfsDefault(null, "Vienna")).toEqual({});
  });
});

// Testers: a PATCH of a shipment or a master job took any Status or Freight Mode text; a POST with Total Weight "" answered 500.
describe("listedName", () => {
  it("holds a new Trade Direction and Service Name to the lists, in their spelling", () => {
    expect(listedName("tradeDirection", "import", "Export")).toEqual({ value: "Import" });
    expect(listedName("tradeDirection", "Sideways", "Export")).toEqual({ refusal: "Trade Direction must be one of Import, Export, Domestic" });
    expect(listedName("serviceName", "isha", "")).toEqual({ value: "ISHA" });
    expect(listedName("serviceName", "Anything", "ISHA")).toEqual({ refusal: "Service Name must be one of ISHA, Domestic" });
  });

  it("empties a Service Name, not a Trade Direction the job has; one kept from before stays", () => {
    expect(listedName("serviceName", "", "ISHA")).toEqual({ value: "" });
    expect(listedName("tradeDirection", " ", "Import")).toEqual({ refusal: "The Trade Direction can't be left empty" });
    expect(listedName("tradeDirection", "", "")).toEqual({ value: "" });
    expect(listedName("serviceName", "Old Express", "Old Express")).toEqual({ value: "Old Express" });
  });
});

describe("emptiesCancelReason", () => {
  const cancelled = { status: "Cancelled Shipment", cancelReason: "Order cancelled" };
  it("is a cancelled job's reason emptied, unless the job is taken back in the same save", () => {
    expect(emptiesCancelReason(cancelled, undefined, "")).toBe(true);
    expect(emptiesCancelReason(cancelled, "Billing [IMP]", "")).toBe(false);
    expect(emptiesCancelReason(cancelled, undefined, "Another")).toBe(false);
    expect(emptiesCancelReason({ ...cancelled, cancelReason: "" }, undefined, "")).toBe(false);
    expect(emptiesCancelReason({ ...cancelled, status: "Billing [IMP]" }, undefined, "")).toBe(false);
  });
});

describe("listedChoice", () => {
  it("holds the Invoicing Status to its two values, stored in their spelling", () => {
    expect(listedChoice("invoicingStatus", "invoiced", "Not Invoiced")).toEqual({ value: "Invoiced" });
    expect(listedChoice("invoicingStatus", "", "Invoiced")).toEqual({ value: "" });
    expect(listedChoice("invoicingStatus", "Paid", "Not Invoiced")).toEqual({ refusal: "Invoicing Status must be one of Not Invoiced, Invoiced" });
    // A value stored before, sent back as it is, passes.
    expect(listedChoice("invoicingStatus", "Partly", "Partly")).toEqual({ value: "Partly" });
  });

  it("takes a status of the list and refuses any other new one", () => {
    expect(listedChoice("status", "Billing [DOM]", "Booking Confirmation Pending [DOM]")).toEqual({ value: "Billing [DOM]" });
    expect(listedChoice("status", "Cancelled Shipment", "Billing [IMP]")).toEqual({ value: "Cancelled Shipment" });
    expect(listedChoice("status", "Lost at sea", "Billing [IMP]")).toEqual({ refusal: expect.stringMatching(/not a shipment status/) });
    expect(listedChoice("status", "", "Billing [IMP]")).toEqual({ refusal: expect.any(String) });
  });

  it("refuses a status marked for another direction than the job's (SHP-3250)", () => {
    const was = "Booking Confirmation Pending [EXP]";
    expect(listedChoice("status", "Billing [IMP]", was, "Export")).toEqual({ refusal: '"Billing [IMP]" does not fit this job: its Trade Direction is Export. Pick a status marked [EXP]' });
    expect(listedChoice("status", "Billing [EXP]", was, "Domestic")).toEqual({ refusal: expect.stringMatching(/\[DOM\]/) });
    expect(listedChoice("status", "Billing [EXP]", was, "Export")).toEqual({ value: "Billing [EXP]" });
    // No mark, no direction yet, a direction with no steps of its own, or the old stored value sent back: as before.
    expect(listedChoice("status", "Cancelled Shipment", was, "Export")).toEqual({ value: "Cancelled Shipment" });
    for (const none of ["", null, undefined, "Cross Trade"]) expect(listedChoice("status", "Billing [IMP]", was, none)).toEqual({ value: "Billing [IMP]" });
    expect(listedChoice("status", "Billing [IMP]", "Billing [IMP]", "Export")).toEqual({ value: "Billing [IMP]" });
  });

  it("saves a value kept from before the lists again as it is", () => {
    expect(listedChoice("status", "active", "active")).toEqual({ value: "active" });
    expect(listedChoice("freightMode", "Sea FCL", "Sea FCL")).toEqual({ value: "Sea FCL" });
  });

  it("stores a Freight Mode in the list's spelling, as a document or a quote words it, or none", () => {
    expect(listedChoice("freightMode", "Sea FCL", "")).toEqual({ value: "Sea Freight" });
    expect(listedChoice("freightMode", "", "Sea Freight")).toEqual({ value: "" });
    expect(listedChoice("freightMode", "Teleport", "Sea Freight")).toEqual({ refusal: expect.stringMatching(/Freight Mode must be one of/) });
  });
});

describe("freightModeOf", () => {
  it("reads a mode by its first word", () => {
    expect(["Air", "SEA", "Ocean Freight", "Sea LCL", "road freight", "Rail", "Sea Break Bulk", "Break bulk"].map(freightModeOf)).toEqual([
      "Air Freight",
      "Sea Freight",
      "Sea Freight",
      "Sea Freight",
      "Road Freight",
      "Rail Freight",
      "Sea Break Bulk",
      "Sea Break Bulk",
    ]);
    expect(freightModeOf("Seaside")).toBeNull();
    expect(freightModeOf("Courier")).toBeNull();
  });
});

describe("numberFieldsRefusal", () => {
  it("stores a blank figure as none and a number trimmed", () => {
    const data: Record<string, unknown> = { totalWeightTons: "", totalVolumeCbm: " 2.5 ", commercialInvoiceValue: "   ", pcs: "" };
    expect(numberFieldsRefusal(data)).toBeNull();
    expect(data).toEqual({ totalWeightTons: null, totalVolumeCbm: "2.5", commercialInvoiceValue: null, pcs: "" });
  });

  it("refuses what is no number or too large for its column", () => {
    expect(numberFieldsRefusal({ totalWeightTons: "1,5" })).toBe("Total Weight must be a number");
    expect(numberFieldsRefusal({ totalVolumeCbm: "abc" })).toBe("Total Volume must be a number");
    expect(numberFieldsRefusal({ totalWeightTons: "10000000000" })).toBe("Total Weight is too large");
    expect(numberFieldsRefusal({ totalWeightTons: null })).toBeNull();
    expect(numberFieldsRefusal({ totalWeightTons: "-8.45" })).toBe("Total Weight can't be negative");
    expect(numberFieldsRefusal({ totalVolumeCbm: "0" })).toBeNull();
  });
});

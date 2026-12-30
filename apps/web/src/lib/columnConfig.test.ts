import { describe, expect, it } from "vitest";
import { CLEARABLE_DROPDOWNS, cellMatchesFilter, COLUMN_MAP, computeDimensionTotals, dateTimeUpdate, getRowConditionalStyle, gridFilterOptions, incotermOptionsFor, joinDateTime, shownDate, splitDateTime, summarizeDimensions, waitsForOriginalBl, getComputedValue, getCellConditionalStyle } from "./columnConfig";

describe("summarizeDimensions", () => {
  it("writes each line in the unit it was typed in", () => {
    const rows = [
      { pieces: "2", lengthCm: "120", widthCm: "80", heightCm: "100", weightPerPcKg: "" },
      { pieces: "", lengthCm: "111.76", widthCm: "102.87", heightCm: "25.4", weightPerPcKg: "", dimensionUnit: "in" },
    ];
    expect(summarizeDimensions(rows)).toBe("2× 120×80×100 cm, 1× 44×40.5×10 in");
  });
  it("leaves out lines without sizes", () => {
    expect(summarizeDimensions([{ pieces: "3", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "5" }])).toBe("");
  });
  it("writes a line without sizes by the volume typed for it", () => {
    expect(summarizeDimensions([{ pieces: "3", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "5", volumePerPcM3: "0.4" }])).toBe("3× 0.4 m³");
  });
  it("reads the typed volume as the totals do: a decimal comma is a point, a size short still counts it", () => {
    expect(summarizeDimensions([{ pieces: "2", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", volumePerPcM3: "0,5" }])).toBe("2× 0.5 m³");
    expect(summarizeDimensions([{ pieces: "2", lengthCm: "120", widthCm: "80", heightCm: "", weightPerPcKg: "", volumePerPcM3: "0,5" }])).toBe("2× 0.5 m³");
    expect(summarizeDimensions([{ pieces: "2", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "", volumePerPcM3: "abc" }])).toBe("");
  });
});

describe("computeDimensionTotals", () => {
  it("counts a typed volume where a line has no sizes, the sizes where it has them", () => {
    const rows = [
      { pieces: "2", lengthCm: "100", widthCm: "100", heightCm: "100", weightPerPcKg: "10", volumePerPcM3: "5" },
      { pieces: "3", lengthCm: "", widthCm: "", heightCm: "", weightPerPcKg: "20", volumePerPcM3: "0.5" },
    ];
    const t = computeDimensionTotals(rows);
    expect(t.volumeCbm).toBeCloseTo(3.5, 6);
    expect(t.weightKg).toBe(80);
  });
});

describe("date + time columns", () => {
  it("join a date and its time into one value, and split it back", () => {
    expect(joinDateTime("2026-11-20", "12:00")).toBe("2026-11-20 12:00");
    expect(joinDateTime("2026-11-20", "")).toBe("2026-11-20");
    expect(joinDateTime(null, "12:00")).toBe("");
    // a time the old date-typed time columns stored is no time
    expect(joinDateTime("2026-11-20", "2026-11-05")).toBe("2026-11-20");
    expect(splitDateTime("2026-11-20 12:00")).toEqual({ date: "2026-11-20", time: "12:00" });
    expect(splitDateTime("2026-11-20")).toEqual({ date: "2026-11-20", time: "" });
    expect(splitDateTime("")).toEqual({ date: "", time: "" });
  });

  it("read as DD.MM.YYYY, a kept time after the date (SH30-4321)", () => {
    expect(shownDate("2026-12-22")).toBe("22.12.2026");
    expect(shownDate("2026-11-20 12:00")).toBe("20.11.2026 12:00");
    expect(shownDate("")).toBe("");
  });

  it("save the date and the time to their own fields", () => {
    const closing = COLUMN_MAP.get("closingDate")!;
    expect(dateTimeUpdate(closing, "2026-11-20 12:00")).toEqual({ closingDate: "2026-11-20", closingTime: "12:00" });
    // clearing the date clears its time too
    expect(dateTimeUpdate(closing, "")).toEqual({ closingDate: "", closingTime: "" });
    expect(dateTimeUpdate(COLUMN_MAP.get("isfDeadline")!, "2026-11-18")).toEqual({ isfDeadline: "2026-11-18", isfDeadlineTime: "" });
    // Pick-Up Date keeps its time in the Pickup Time field Trucking fills too
    expect(dateTimeUpdate(COLUMN_MAP.get("pickupDate")!, "2026-11-05 08:00")).toEqual({ pickupDate: "2026-11-05", pickupTime: "08:00" });
    expect(COLUMN_MAP.has("pickupTime")).toBe(false);
    expect(COLUMN_MAP.has("plannedDeliveryTime")).toBe(false);
    // a column without a time is saved as it was
    expect(dateTimeUpdate(COLUMN_MAP.get("estimatedDeparture")!, "2026-11-22")).toEqual({ estimatedDeparture: "2026-11-22" });
  });
});

describe("an OBL row in red (K28)", () => {
  const row = (over: Record<string, string>) => ({ tradeDirection: "Import", houseBolType: "", masterBolType: "", originalsReceivedDate: "", telexReleaseReceivedDate: "", ...over });

  it("is an import's only: an export's OBL is ours to release, it waits for none (mock council R20)", () => {
    expect(getRowConditionalStyle(row({ tradeDirection: "Export", houseBolType: "OBL", masterBolType: "OBL" }))).toBeNull();
    expect(waitsForOriginalBl(row({ tradeDirection: "Domestic", masterBolType: "OBL" }))).toBe(false);
    expect(waitsForOriginalBl(row({ tradeDirection: "", masterBolType: "OBL" }))).toBe(false);
    expect(waitsForOriginalBl(row({ tradeDirection: " import ", masterBolType: "OBL" }))).toBe(true);
  });

  it("is red while an OBL is not in hand, by the rule Shipments → Managers says it", () => {
    expect(getRowConditionalStyle(row({ masterBolType: "OBL" }))).toEqual({ color: "#b91c1c" });
    expect(getRowConditionalStyle(row({ houseBolType: "OBL" }))).toEqual({ color: "#b91c1c" });
    expect(waitsForOriginalBl(row({ masterBolType: " obl " }))).toBe(true);
  });

  it("is no longer red once Originals Received or Telex Release Received has a day", () => {
    expect(getRowConditionalStyle(row({ masterBolType: "OBL", originalsReceivedDate: "2026-11-16" }))).toBeNull();
    expect(getRowConditionalStyle(row({ houseBolType: "OBL", telexReleaseReceivedDate: "2026-11-17" }))).toBeNull();
    expect(getRowConditionalStyle(row({ masterBolType: "SWB" }))).toBeNull();
    expect(getRowConditionalStyle({})).toBeNull();
  });

  it("on a master job, the Master B/L waits for the carrier's release and the House B/L for the shipment's own", () => {
    const own = { originalsReceivedDate: "2026-12-16" };
    expect(waitsForOriginalBl(row({ masterBolType: "OBL", ...own, carrierBlInHand: "no" }))).toBe(true);
    expect(waitsForOriginalBl(row({ masterBolType: "OBL", carrierBlInHand: "yes" }))).toBe(false);
    expect(waitsForOriginalBl(row({ houseBolType: "OBL", carrierBlInHand: "yes" }))).toBe(true);
    expect(waitsForOriginalBl(row({ houseBolType: "OBL", ...own, carrierBlInHand: "no" }))).toBe(false);
    expect(waitsForOriginalBl(row({ houseBolType: "OBL", masterBolType: "OBL", ...own, carrierBlInHand: "yes" }))).toBe(false);
  });
});

// Mock council S4-5: a job's Incoterms as its quote's picker offers them.
describe("incotermOptionsFor", () => {
  it("offers every term by sea, or while no Freight Mode is set", () => {
    expect(incotermOptionsFor("Sea Freight")).toContain("FOB");
    expect(incotermOptionsFor("Sea Break Bulk")).toContain("CIF");
    expect(incotermOptionsFor("")).toHaveLength(11);
  });

  it("leaves out the sea-only terms on an air, rail or road job, a term already held still offered", () => {
    for (const mode of ["Air Freight", "Rail Freight", "Road Freight"]) {
      const offered = incotermOptionsFor(mode);
      for (const code of ["FAS", "FOB", "CFR", "CIF"]) expect(offered, `${mode} ${code}`).not.toContain(code);
      expect(offered).toEqual(expect.arrayContaining(["EXW", "FCA", "CPT", "CIP", "DAP", "DPU", "DDP"]));
    }
    expect(incotermOptionsFor("Air Freight", "FOB").at(-1)).toBe("FOB");
  });
});

// Review of system-23: Service Name became a list (owner's answer 22 Nov), and the values typed before it did
// still show in their cells.
describe("gridFilterOptions", () => {
  it("offers Service Name's list and the other values the loaded rows hold, each once", () => {
    const held = ["ISHA", "", "  Express Rail ", "express rail", "Domestic", "isha", "Barge"];
    expect(gridFilterOptions("serviceName", () => held)).toEqual(["ISHA", "Domestic", "Barge", "Express Rail"]);
    expect(gridFilterOptions("serviceName", () => [])).toEqual(["ISHA", "Domestic"]);
  });

  it("offers a column never typed in its list only, without reading the rows", () => {
    const rows = () => {
      throw new Error("not read");
    };
    expect(gridFilterOptions("invoicingStatus", rows)).toEqual(COLUMN_MAP.get("invoicingStatus")!.options);
    // Load Type also offers Single Shipment, an air Full Load as its cell reads.
    expect(gridFilterOptions("loadType", rows)).toContain("Single Shipment");
  });
});

describe("CLEARABLE_DROPDOWNS", () => {
  it("lets a Service Name be emptied, as when it was typed", () => {
    expect(CLEARABLE_DROPDOWNS.has("serviceName")).toBe(true);
    expect(CLEARABLE_DROPDOWNS.has("status")).toBe(false);
  });
});

describe("the money columns (fault 18)", () => {
  it("are not typed in the list, and Profit is not worked out from the shipment's stored figures", () => {
    for (const key of ["selling", "buying", "profit"]) expect(COLUMN_MAP.get(key)?.readonly).toBe(true);
    expect(getComputedValue("profit", { selling: "100", buying: "40.5" })).toBe("");
  });
});

describe("Invoice Value colour (QA SHP-0085)", () => {
  it("is green for the per-currency total the cell shows, red only when nothing shows", () => {
    expect(getCellConditionalStyle("commercialInvoiceValue", "1,200.00 EUR", {})?.backgroundColor).toBe("rgba(34, 197, 94, 0.12)");
    expect(getCellConditionalStyle("commercialInvoiceValue", "", {})?.backgroundColor).toBe("rgba(244, 63, 94, 0.12)");
  });
});

describe("Total Volume In CBM (SHP-0043)", () => {
  it("shows the stored volume without the server's trailing zeros", () => {
    expect(getComputedValue("totalVolumeCbm", { totalVolumeCbm: "12.5000" })).toBe("12.5");
    expect(getComputedValue("totalVolumeCbm", { totalVolumeCbm: "24.3350" })).toBe("24.335");
    expect(getComputedValue("totalVolumeCbm", { totalVolumeCbm: "3.0000" })).toBe("3");
    expect(getComputedValue("totalVolumeCbm", { totalVolumeCbm: "" })).toBe("");
  });
});

describe("cellMatchesFilter (SHP-0099)", () => {
  it("finds a status picked with its direction, which the cell shows without it", () => {
    expect(cellMatchesFilter("Billing", "Billing [EXP]", "Billing [EXP]")).toBe(true);
    expect(cellMatchesFilter("Billing", "Billing [IMP]", "Billing [EXP]")).toBe(false);
    expect(cellMatchesFilter("Billing", "Billing [IMP]", "billing")).toBe(true);
  });

  it("finds a date as its cell shows it, a part of it too, and as it is stored", () => {
    const date = "2026-12-22";
    for (const typed of ["22.12.2026", "22.12.", "12.2026", "2026-12", "2026-12-22"]) expect(cellMatchesFilter(shownDate(date), date, typed)).toBe(true);
    expect(cellMatchesFilter(shownDate(date), date, "23.12.2026")).toBe(false);
    expect(cellMatchesFilter(shownDate(""), "", "22.12.2026")).toBe(false);
  });

  it("matches the shown text alone when there is no stored value", () => {
    expect(cellMatchesFilter("Želený", null, "zeleny")).toBe(true);
    expect(cellMatchesFilter("Other", undefined, "zeleny")).toBe(false);
  });
});

describe("gridFilterOptions: no separator", () => {
  it("never offers the \"---\" separator of the status list as a filter value", () => {
    expect(gridFilterOptions("status", () => [])).not.toContain("---");
    expect(gridFilterOptions("status", () => []).length).toBeGreaterThan(5);
  });
});

describe("the warehouse dates", () => {
  it("are read-only in every grid: only the warehouse writes them, ETA Warehouse stays editable", () => {
    expect(COLUMN_MAP.get("warehouseReceivedDate")!.readonly).toBe(true);
    expect(COLUMN_MAP.get("warehouseReleasedDate")!.readonly).toBe(true);
    expect(COLUMN_MAP.get("etaWarehouse")!.readonly).toBeFalsy();
  });
});

// CU30 #67: the list and the opened shipment's header say the same about a passed deadline.
describe("Customs Deadline", () => {
  const urgent = { customsPriority: "Urgent", customsStatus: "Under Customs Clearance", status: "Customs Clearance Pending [IMP]" };
  const style = (value: string, row: Record<string, string>) => getCellConditionalStyle("customsDeadline", value, row);

  it("is red once it has passed, until customs released the goods", () => {
    expect(style("2020-01-02 10:00", urgent)?.color).toBe("#dc2626");
    expect(style("2999-01-02 10:00", urgent)).toBeNull();
    expect(style("2020-01-02 10:00", { ...urgent, customsStatus: "Customs Cleared/Released" })).toBeNull();
    expect(style("2020-01-02 10:00", { ...urgent, customsPriority: "Standard" })).toBeNull();
    expect(style("2020-01-02 10:00", { ...urgent, status: "Cancelled Shipment" })).toBeNull();
    expect(style("", urgent)).toBeNull();
  });
});

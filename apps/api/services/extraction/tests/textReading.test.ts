import { describe, expect, it } from "vitest";
import { filterExtracted, textReadingUsable } from "../lib/fields";

describe("filterExtracted", () => {
  it("keeps numbers and lists the reader answers with, as text", () => {
    expect(filterExtracted({ PCS: 24, "Total Weight In Tons": 10.8, "Container Number": ["MSKU1234565", "TGHU7712046"], Shipper: " ACME " }, ["PCS", "Total Weight In Tons", "Container Number", "Shipper"])).toEqual({
      PCS: "24",
      "Total Weight In Tons": "10.8",
      "Container Number": "MSKU1234565, TGHU7712046",
      Shipper: "ACME",
    });
    expect(filterExtracted({ "Container Dates": ["A | Gate Out | 2027-04-20", "B | Gate Out | 2027-04-21"] }, ["Container Dates"])).toEqual({ "Container Dates": "A | Gate Out | 2027-04-20; B | Gate Out | 2027-04-21" });
  });

  it("takes the words for nothing as nothing, but Namibia's code as a country", () => {
    expect(filterExtracted({ Shipper: "N/A", Consignee: "null", Voyage: "-", Vessel: ["", "n/a"], "Country code": "NA" }, ["Shipper", "Consignee", "Voyage", "Vessel", "Country code"])).toEqual({ "Country code": "NA" });
  });
});

describe("textReadingUsable", () => {
  it("keeps a text reading that found what it must", () => {
    expect(textReadingUsable({ total_amount: "4200.00", invoice_number: "DC4126080172" }, ["total_amount"])).toBe(true);
  });

  it("drops a scan's stamp read as text: a vendor and a ref number, but no total", () => {
    // PRIMA AIR SEA's stamp on a scanned debit note was the PDF's only text.
    expect(textReadingUsable({ vendor: "PRIMA AIR SEA, S.R.O.", invoice_number: "2026-PAS0567" }, ["total_amount"])).toBe(false);
    expect(textReadingUsable({ total_amount: " " }, ["total_amount"])).toBe(false);
  });

  it("with nothing required, keeps any reading that found something", () => {
    expect(textReadingUsable({ Shipper: "ACME" }, [])).toBe(true);
    expect(textReadingUsable({}, [])).toBe(false);
  });
});

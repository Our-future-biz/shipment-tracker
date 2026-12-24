import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import { containerRowsFromNumbers, type ExtractedField } from "./extraction";
import { customsNotRead, isDetailLabel, partyFilled, shownFromLines, withoutDetails, writeOutcome } from "./writeOutcome";

const from = (record: Record<string, string>) => (label: string) => record[label] ?? "";
const line = (pieces: string, weightPerPcKg: string) => ({ pieces, weightPerPcKg, lengthCm: "", widthCm: "", heightCm: "", volumePerPcM3: "" }) as interfaces.CargoDimensionLine;

// CU30-2456: a refused weight took the MRN down with it.
describe("what a person outside Handled By may write", () => {
  it("is the departments' own fields", () => {
    expect(["MRN Number", "Commercial Invoice Value", "Shipper", "Consignee", "Total Weight In Tons", "Container Number", "Seal Number"].filter(isDetailLabel)).toEqual([
      "Shipper",
      "Consignee",
      "Total Weight In Tons",
      "Container Number",
      "Seal Number",
    ]);
  });

  it("loses only the ticks of the rest", () => {
    const field = (column: string): ExtractedField => ({ column, extractedValue: "x", existingValue: "", hasConflict: false, approved: true });
    expect(withoutDetails([field("MRN Number"), field("Shipper")]).map((f) => f.approved)).toEqual([true, false]);
  });
});

// CU30-2433
describe("a weight the shipment shows from its Cargo Details lines", () => {
  it("is said beforehand", () => {
    expect(shownFromLines({ cargoDimensions: [line("3", "8250")] }, "Total Weight In Tons")).toContain("24,750 kg");
    expect(shownFromLines({ cargoDimensions: [line("3", "")] }, "Total Weight In Tons")).toBe("");
    expect(shownFromLines({ cargoDimensions: [line("3", "8250")] }, "Total Volume In CBM")).toBe("");
    expect(shownFromLines({}, "Total Weight In Tons")).toBe("");
  });

  it("is said of COLLI, HS Code and Cargo Description too, when a line of the shipment gives them", () => {
    const item = (pieces: string, hsCode = "", cargoDescription = "") => ({ pieces, hsCode, cargoDescription }) as interfaces.CargoItemLine;
    const box = { ...containerRowsFromNumbers(["TCLU7654320"])[0]!, packages: "7" };
    expect(shownFromLines({ cargoItems: [item("5")] }, "PCS")).toContain("5 colli of its cargo lines");
    expect(shownFromLines({ cargoItems: [item("5")], containers: [box] }, "PCS")).toContain("7 colli of its containers");
    expect(shownFromLines({ cargoItems: [item("")], cargoDimensions: [line("3", "")] }, "PCS")).toContain("3 colli");
    // No cargo line yet: the read makes one, which shows before the dimension lines.
    expect(shownFromLines({ cargoDimensions: [line("3", "")] }, "PCS")).toBe("");
    expect(shownFromLines({ cargoItems: [item("5")] }, "HS Code")).toBe("");
    expect(shownFromLines({ cargoItems: [item("5", "8471", "PUMPS")] }, "HS Code")).toContain("HS Code of its cargo lines");
    expect(shownFromLines({ cargoItems: [item("5", "8471", "PUMPS")] }, "Cargo Description")).toContain("Cargo Description of its cargo lines");
  });

  it("is not counted as written, and said", () => {
    const { written, notes } = writeOutcome({ "Total Weight In Tons": "12.5" }, from({ "Total Weight In Tons": "24.75" }), from({ "Total Weight In Tons": "24.75" }));
    expect(written).toEqual([]);
    expect(notes[0]).toContain("it stays 24.75");
  });
});

describe("writeOutcome", () => {
  it("counts what changed, and names what was there already", () => {
    const { written, notes } = writeOutcome(
      { "MRN Number": "26CZ51000087654321", "Total Weight In Tons": "12.500", Shipper: "ACME" },
      from({ "MRN Number": "26CZ51000087654321", "Total Weight In Tons": "12.5" }),
      from({ "MRN Number": "26CZ51000087654321", "Total Weight In Tons": "12.5", Shipper: "ACME" }),
    );
    expect(written).toEqual(["Shipper"]);
    expect(notes).toEqual(["There already, nothing changed: MRN Number, Total Weight In Tons."]);
  });

  it("does not count a container the shipment had (CU30-2432)", () => {
    const before = containerRowsFromNumbers(["TCLU7654320"]);
    const same = writeOutcome({ "Container Number": "TCLU7654320" }, from({}), from({}), { before, after: before });
    expect(same.written).toEqual([]);
    const after = containerRowsFromNumbers(["TCLU7654320", "MSKU1234565"]);
    expect(writeOutcome({ "Container Number": "TCLU7654320, MSKU1234565" }, from({}), from({}), { before, after }).written).toEqual(["Container Number"]);
  });

  it("tells a seal filed, there already and one that pairs with no container", () => {
    const before = containerRowsFromNumbers(["TCLU7654320"], ["S1"]);
    const seal = (value: string, after = before) => writeOutcome({ "Seal Number": value }, from({}), from({}), { before, after });
    expect(seal("S2", containerRowsFromNumbers(["TCLU7654320"], ["S2"])).written).toEqual(["Seal Number"]);
    expect(seal("S1").notes[0]).toContain("There already");
    expect(seal("S1, S2").notes[0]).toContain("was not filed");
  });
});

// N24
describe("partyFilled", () => {
  it("says the contact and the address the Customer Database gave", () => {
    expect(partyFilled({ shipper: "" }, { shipper: "ACME", shipperContact: "Jan Novák", pickupAddress: "Hlavní 1, Brno", pickupPostcode: "602 00", pickupCountry: "CZ" })).toEqual([
      "Also filled in from the Customer Database: Shipper's Contact Jan Novák; Pickup Address Hlavní 1, Brno, 602 00, CZ. Check them.",
    ]);
  });

  it("is silent when only the name changed, and for a new shipment without any", () => {
    expect(partyFilled({ pickupAddress: "A", shipperContact: "B" }, { pickupAddress: "A", shipperContact: "B" })).toEqual([]);
    expect(partyFilled(null, { shipper: "ACME" })).toEqual([]);
  });

  it("says the delivery phone and notes taken off with the consignee before", () => {
    expect(partyFilled({ deliveryPhone: "777", deliveryNotes: "ramp" }, { deliveryPhone: "", deliveryNotes: "" })).toEqual(["Delivery Phone and Delivery Notes of the consignee before were taken off."]);
  });
});

it("says the procedure and the office are not read (CU30-2437)", () => {
  expect(customsNotRead({ customsProcedure: "", customsOffice: "CZ121030" })).toContain("Customs Procedure (now empty) and Customs Office (now CZ121030)");
});

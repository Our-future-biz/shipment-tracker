import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getCellConditionalStyle } from "@/lib/columnConfig";
import { customerContactHref, dayBlocked, fillOnly } from "./EditableCell";

describe("customerContactHref", () => {
  it("picks the contact out by its id when the shipment keeps one", () => {
    expect(customerContactHref("k1", "Petr", "c1")).toBe("/customers/k1?tab=contacts&contactId=c1");
  });

  it("picks it out by name for a value stored without an id", () => {
    expect(customerContactHref("k1", " Petr Masák ", null)).toBe("/customers/k1?tab=contacts&contact=Petr%20Mas%C3%A1k");
    expect(customerContactHref("k1", "Petr")).toBe("/customers/k1?tab=contacts&contact=Petr");
  });
});

// Mock test council n34: the screens offer no day the server refuses.
describe("dayBlocked", () => {
  it("blocks a day after today in the B/L dates that say when something happened, and nothing elsewhere", () => {
    for (const field of ["originalsReceivedDate", "telexReleaseReceivedDate", "deliveryOrderDate"]) {
      expect(dayBlocked(field, "2026-11-20", "2026-11-19")).toBe(true);
      expect(dayBlocked(field, "2026-11-19", "2026-11-19")).toBe(false);
      expect(dayBlocked(field, "2026-11-01", "2026-11-19")).toBe(false);
    }
    expect(dayBlocked("estimatedArrival", "2026-12-24", "2026-11-19")).toBe(false);
  });

  it("takes an actual departure or arrival up to tomorrow, and a later day only when it is stored already", () => {
    for (const field of ["actualDeparture", "actualArrival"]) {
      expect(dayBlocked(field, "2027-01-01", "2026-12-31")).toBe(false);
      expect(dayBlocked(field, "2027-01-02", "2026-12-31")).toBe(true);
      expect(dayBlocked(field, "2027-01-02", "2026-12-31", "2027-01-02")).toBe(false);
    }
  });
});

// Test run of system-29, #31: a required field left blank is red on the job page too, as in the list.
describe("the fill of a blank value", () => {
  const blank = (key: string) => fillOnly(getCellConditionalStyle(key, "", {}) ?? undefined);

  it("is red where the column's rule asks for a value, and nothing on the other fields", () => {
    for (const key of ["commercialInvoice", "commercialInvoiceValue", "hsCode", "cargoDescription", "vgm", "ams", "isf"]) {
      expect(blank(key)).toEqual({ backgroundColor: "rgba(244, 63, 94, 0.12)" });
    }
    for (const key of ["vessel", "estimatedArrival", "houseBolType", "claim", "insurance", "creditCheck", "bolDraft", "status"]) {
      expect(blank(key)).toBeUndefined();
    }
  });

  it("never takes the text's colour: a row in red text keeps its blank fields grey", () => {
    expect(fillOnly({ color: "#b91c1c" })).toBeUndefined();
    expect(fillOnly({ color: "#b91c1c", fontWeight: 700, backgroundColor: "red" })).toEqual({ backgroundColor: "red" });
    expect(fillOnly(undefined)).toBeUndefined();
  });
});

// A Vessel typed and its field not left was lost on a reload and on the browser's Back, unsaid.
describe("what is typed in a field of the job page when the page is left without leaving the field", () => {
  const read = (file: string) => readFileSync(join(__dirname, file), "utf8");

  it("is kept in every kind of typed field: text, address, date, date with a time, party, contact, postcode", () => {
    for (const [file, times] of [["EditableCell.tsx", 2], ["DateTimeEditor.tsx", 1], ["CustomerLinkField.tsx", 1], ["PartyContactField.tsx", 1], ["StopPlaceRow.tsx", 1]] as const) {
      expect(read(file).match(/<KeepTyped\b/g), file).toHaveLength(times);
    }
    expect(read("EditableCell.tsx").match(/\{keepText\}/g)).toHaveLength(2);
  });

  it("costs a closed cell nothing: a list has thousands", () => {
    expect(read("EditableCell.tsx")).not.toMatch(/useKeepTyped\(/);
  });
});

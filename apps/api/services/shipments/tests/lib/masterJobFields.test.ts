import { describe, expect, it } from "vitest";
import { masterJobFieldsRefusal, wordsOf, yearRefusal } from "../../lib/masterJobFields";

describe("masterJobFieldsRefusal", () => {
  const refusal = (data: Record<string, unknown>, stored: Record<string, unknown> = {}) => masterJobFieldsRefusal(data, stored);

  it("takes a listed value in any case, in the list's spelling, and an empty one", () => {
    const data: Record<string, unknown> = { loadType: "full load", tradeDirection: "", incotermOrigin: "fob" };
    expect(refusal(data)).toBeNull();
    expect(data).toEqual({ loadType: "Full Load", tradeDirection: "", incotermOrigin: "FOB" });
  });

  it("refuses one off the list, naming the list, unless it is stored already", () => {
    expect(refusal({ masterBolType: "Paper" })).toBe("Master BoL Type must be one of OBL, SWB, Telex, OMBL ok, or empty");
    expect(refusal({ masterBolType: "Paper" }, { masterBolType: "Paper" })).toBeNull();
  });

  it("takes COLLI as a whole number, without its thousands separators", () => {
    const data: Record<string, unknown> = { pcs: "1 250" };
    expect(refusal(data)).toBeNull();
    expect(data.pcs).toBe("1250");
    expect(refusal({ pcs: "12,5" })).toBe('COLLI must be a whole number, not "12,5"');
    expect(refusal({ pcs: "−5" })).toBe("COLLI can't be negative");
  });

  it("takes the weight and the volume as numbers of zero or more", () => {
    expect(refusal({ totalWeightTons: "12.5", totalVolumeCbm: ".5" })).toBeNull();
    const stored = (typed: string) => {
      const data: Record<string, unknown> = { totalVolumeCbm: typed };
      return refusal(data) ?? data.totalVolumeCbm;
    };
    expect(["12,5", "1 500", "1 500,5", "1,250.5", "1.250,5", ",5"].map(stored)).toEqual(["12.5", "1500", "1500.5", "1250.5", "1250.5", ".5"]);
    expect(stored("1,2,3")).toBe('Total Volume must be a number, not "1,2,3"');
    expect(stored("2,5 x 3")).toBe('Total Volume must be a number, not "2,5 x 3"');
    expect(refusal({ totalWeightTons: "abc" })).toBe('Total Weight must be a number, not "abc"');
    expect(refusal({ totalVolumeCbm: "-1" })).toBe("Total Volume can't be negative");
  });

  it("holds the texts to their lengths", () => {
    expect(refusal({ masterBolNumber: "x".repeat(100), vessel: "x".repeat(500) })).toBeNull();
    expect(refusal({ masterBolNumber: "x".repeat(101) })).toBe("Master B/L is too long (at most 100 characters)");
    expect(refusal({ vessel: "x".repeat(501) })).toBe("Vessel is too long (at most 500 characters)");
  });
});

it("refuses a date of a year far off, as a slip of the pen", () => {
  expect(yearRefusal("ETD", "2046-12-31", "2026-12-24")).toBeNull();
  expect(yearRefusal("ETD", "2062-01-01", "2026-12-24")).toBe("ETD: 2062 is more than 20 years from today");
  expect(yearRefusal("ETA", "0026-12-24", "2026-12-24")).toBe("ETA: 26 is more than 20 years from today");
});

it("names a field as the screen does", () => {
  expect(wordsOf("bookingNumber")).toBe("Booking Number");
  expect(wordsOf("supplierPic")).toBe("Supplier's Contact");
});

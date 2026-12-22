import { describe, expect, it } from "vitest";
import { parseInquiry } from "./parseInquiry";

const measures = (text: string) => {
  const { weight, cbm } = parseInquiry(text);
  return { weight, cbm };
};

describe("the weight and volume of an inquiry", () => {
  it("does not take the next line's name for a number's unit (SA30-0558)", () => {
    expect(measures("Weight: 12500\nCBM: 14.5")).toEqual({ weight: 12500, cbm: 14.5 });
    expect(measures("Weight: 12500\r\nCBM: 14.5")).toEqual({ weight: 12500, cbm: 14.5 });
  });

  it("reads a measure whose unit is in the line's name", () => {
    expect(measures("Weight: 12500 kg\nCBM: 14.5")).toEqual({ weight: 12500, cbm: 14.5 });
    expect(measures("Gross weight (kg): 12 500\nVolume (m3): 14,5")).toEqual({ weight: 12500, cbm: 14.5 });
    expect(measures("Weight (t): 12.5\nTotal CBM: 14.500")).toEqual({ weight: 12500, cbm: 14.5 });
  });

  it("reads them with their unit as before", () => {
    expect(measures("2 pallets, 1.250 kg, 14.5 cbm")).toEqual({ weight: 1250, cbm: 14.5 });
    expect(measures("2.5 t / 3 m³")).toEqual({ weight: 2500, cbm: 3 });
  });

  it("leaves out what may mean something else", () => {
    expect(measures("Weight: 12.5\nVolume: 2 containers")).toEqual({ weight: undefined, cbm: undefined });
  });
});

import { describe, expect, it } from "vitest";
import { decimalMark, figureText, sheetColli, sheetNumber, sizeReading, weightFormatter, weightParser, weightReading } from "./cargoNumber";
import { shownSize } from "./units";

describe("a figure of the cargo, typed", () => {
  it("takes a mark before three digits for thousands", () => {
    for (const text of ["1200", "1 200", "1,200", "1.200", "1200 mm"]) expect(figureText(text)).toBe("1200");
    expect(figureText("1.200.000")).toBe("1200000");
    expect(figureText("1,200,000")).toBe("1200000");
  });
  it("takes any other mark for the decimal one", () => {
    expect(figureText("1200,5")).toBe("1200.5");
    expect(figureText("1.200,5")).toBe("1200.5");
    expect(figureText("1,200.5")).toBe("1200.5");
    expect(figureText("125,55")).toBe("125.55");
    expect(Number(figureText("0,500"))).toBe(0.5);
    expect(Number(figureText("0.500"))).toBe(0.5);
  });
  it("takes three digits after the mark for millimetres in metres", () => {
    for (const text of ["2,535", "2.535"]) expect(figureText(text, sizeReading("m"))).toBe("2.535");
    expect(Number(figureText("0,800", sizeReading("m")))).toBe(0.8);
  });
  it("takes three decimals where thousands would be over 100 m or 100 t", () => {
    expect(figureText("800.000", sizeReading("mm"))).toBe("800.000");
    expect(figureText("120,500", sizeReading("cm"))).toBe("120.500");
    expect(figureText("450.000", weightReading())).toBe("450.000");
    expect(figureText("12.500", sizeReading("mm"))).toBe("12500");
    expect(figureText("1.250", sizeReading("cm"))).toBe("1250");
    expect(figureText("12.500", weightReading())).toBe("12500");
  });
  it("takes no size for less than a millimetre", () => {
    expect(Number(figureText("0,800", sizeReading("mm")))).toBe(800);
    expect(Number(figureText("0,800", sizeReading("cm")))).toBe(0.8);
  });
  it("reads a figure as far as it is typed", () => {
    expect(["1", "1.", "1.2", "1.20", "1.200", "1.200,", "1.200,5"].map((t) => Number(figureText(t)))).toEqual([1, 1, 1.2, 1.2, 1200, 1200, 1200.5]);
  });
  it("glues no two figures together", () => {
    for (const text of ["1200 x 800", "1200x800", "1200 800", "400 2", "400\t2", "1200-800", "120 cm 80"]) expect(figureText(text)).toBe("NaN");
    expect(["1 200", "1 200 000", "1 200,5", "1'200", " 1200 ", "1200 x"].map((t) => Number(figureText(t)))).toEqual([1200, 1200000, 1200.5, 1200, 1200, 1200]);
  });
  it("is empty for nothing and for words", () => {
    expect(figureText(undefined)).toBe("");
    expect(figureText("abc")).toBe("");
  });
});

describe("a figure of the cargo, pasted", () => {
  it("is read as a typed one", () => {
    const cells: [string, number][] = [["1200", 1200], ["1 200", 1200], ["1,200", 1200], ["1.200", 1200], ["1200,5", 1200.5], ["1.200,5", 1200.5], ["1,200.5", 1200.5], ["12,5", 12.5], ["0,500", 0.5]];
    for (const [cell, value] of cells) expect(sheetNumber(cell)).toBe(value);
  });
  it("is null for anything but a number", () => {
    for (const cell of ["Pallet", "", "400 kg", "#REF!", "-"]) expect(sheetNumber(cell)).toBeNull();
  });
  it("knows a list of three decimals by the figures that cannot be thousands", () => {
    expect(decimalMark(["1,250", "0,500"], weightReading())).toBe(",");
    expect(decimalMark(["1.250", "1250.500"], weightReading())).toBe(".");
    expect(decimalMark(["25.000", "450.000"], weightReading())).toBe(".");
    expect(decimalMark(["1,250", "400,5", ""], weightReading())).toBe("");
    expect(decimalMark(["1,200", "0,800"], sizeReading("mm"))).toBe("");
  });
  it("takes colli for whole pieces", () => {
    expect(sheetColli("2.000", ".")).toBe(2);
    expect(sheetColli("1.200", ".")).toBe(1200);
    expect(sheetColli("2.000")).toBe(2000);
    expect(sheetColli("2,7")).toBe(2.7);
  });
});

describe("the figure a size field holds", () => {
  it("is the one being typed while the size is that figure rounded", () => {
    expect(shownSize(2, 1.8, "mm")).toBe(1.8);
    expect(shownSize(126, 125.55, "mm")).toBe(125.55);
  });
  it("is the size itself once it changes otherwise, or in another unit", () => {
    expect(shownSize(1200, null, "mm")).toBe(1200);
    expect(shownSize(1200, 1.8, "mm")).toBe(1200);
    expect(shownSize(1200, 1200, "m")).toBe(1.2);
    expect(shownSize(null, 1.8, "mm")).toBeNull();
  });
});

describe("the weight field", () => {
  const shown = (kg: number | undefined) => weightFormatter(kg, { userTyping: false, input: "" });
  it("shows a weight in full, and reads back the very same one when it is only left", () => {
    expect([333.333, 12.345, 1234.5, 0.5, 400, undefined].map(shown)).toEqual(["333.333", "12.3450", "1234.5", "0.5", "400", ""]);
    for (const kg of [333.333, 12.345, 1.25, 0.125, 1234.567, 176.28571428571428, 12345, 999999]) expect(Number(weightParser(shown(kg)))).toBe(kg);
  });
  it("leaves the text alone while it is typed, but shows a weight put in from elsewhere", () => {
    expect(weightFormatter(1200, { userTyping: true, input: "1.200" })).toBe("1.200");
    expect(weightFormatter(400, { userTyping: true, input: "" })).toBe("400");
  });
});

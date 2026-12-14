import { describe, expect, it } from "vitest";
import { cbmInputText } from "./cbmInput";

describe("cbmInputText", () => {
  it("reads a lone comma as the decimal mark, as an imported inquiry does (SAL-0674)", () => {
    expect(cbmInputText("3,456")).toBe("3.456");
    expect(cbmInputText("14,5")).toBe("14.5");
    expect(cbmInputText("0,125")).toBe("0.125");
  });

  it("reads everything else as the other decimal fields do", () => {
    expect(cbmInputText("3.456")).toBe("3.456");
    expect(cbmInputText("1,250.5")).toBe("1250.5");
    expect(cbmInputText("1.250,5")).toBe("1250.5");
    expect(cbmInputText("12 500")).toBe("12500");
    expect(cbmInputText("")).toBe("");
  });
});

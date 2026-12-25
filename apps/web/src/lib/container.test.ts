import { describe, expect, it } from "vitest";
import { CONTAINER_NUMBER_EXAMPLE } from "./cargo";
import { containerNumberInput, containerCheckDigitOk } from "./container";

describe("containerNumberInput", () => {
  it("keeps 4 letters, then 7 digits", () => {
    expect(containerNumberInput("MRKUDSU")).toBe("MRKU");
    expect(containerNumberInput("12ab")).toBe("AB");
    expect(containerNumberInput("MSKU12x34")).toBe("MSKU1234");
    expect(containerNumberInput("MSKU123456789")).toBe("MSKU1234567");
  });
  it("keeps the digits when a letter is deleted from a number, for the letter to be typed again (MJ30-0998)", () => {
    expect(containerNumberInput("MKU1234565", "MSKU1234565")).toBe("MKU1234565");
    expect(containerNumberInput("KU1234565", "MKU1234565")).toBe("KU1234565");
    expect(containerNumberInput("1234565", "U1234565")).toBe("1234565");
    expect(containerNumberInput("MSKU1234565", "MKU1234565")).toBe("MSKU1234565");
    expect(containerNumberInput("MKU123456", "MKU1234565")).toBe("MKU123456");
  });
  it("starts a new number typed over the old one as in an empty field", () => {
    expect(containerNumberInput("1", "MSKU1234565")).toBe("");
    expect(containerNumberInput("T", "MSKU1234565")).toBe("T");
    expect(containerNumberInput("TGHU7000036", "MSKU1234565")).toBe("TGHU7000036");
  });
  it("shows an example whose own check digit fits (MJ30-0992)", () => {
    expect(containerCheckDigitOk(CONTAINER_NUMBER_EXAMPLE)).toBe(true);
  });
  it("cleans a pasted number", () => {
    expect(containerNumberInput("msmu 272727-7")).toBe("MSMU2727277");
  });
});

describe("containerCheckDigitOk", () => {
  it("accepts numbers whose last digit fits", () => {
    expect(containerCheckDigitOk("CSQU3054383")).toBe(true);
    expect(containerCheckDigitOk("csqu 305438-3")).toBe(true);
  });

  it("catches a mistyped digit", () => {
    expect(containerCheckDigitOk("CSQU3054384")).toBe(false);
    expect(containerCheckDigitOk("CSQU3054833")).toBe(false);
  });

  it("leaves what isn't a whole number to the shape check", () => {
    expect(containerCheckDigitOk("")).toBe(true);
    expect(containerCheckDigitOk(null)).toBe(true);
    expect(containerCheckDigitOk("CSQU305")).toBe(true);
  });
});

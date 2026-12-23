import { describe, expect, it } from "vitest";
import { CZECH_PHONE_MESSAGE, SLOVAK_PHONE_MESSAGE, ZERO_PHONE_MESSAGE } from "@/lib/phone";
import { joinPhone, phoneCountry, phoneProblem, phoneRules, splitPhone } from "./ContactPhoneInput";

describe("contact phone parts", () => {
  it("splits a stored international number into country and national part", () => {
    expect(splitPhone("+420 774 237 000")).toEqual({ country: "CZ", national: "774 237 000" });
  });

  it("keeps an unreadable number whole", () => {
    expect(splitPhone("call reception")).toEqual({ country: "CZ", national: "call reception" });
  });

  it("joins country and number in international format", () => {
    expect(joinPhone({ country: "CZ", national: "774237000" })).toBe("+420 774 237 000");
    expect(joinPhone({ country: "CZ", national: " " })).toBe("");
  });

  it("takes a number typed with its own code as typed, whatever country is picked", () => {
    expect(joinPhone({ country: "CZ", national: "+44 20 7946 0958" })).toBe("+44 20 7946 0958");
    expect(joinPhone({ country: "CZ", national: "+44 1" })).toBe("+44 1");
  });
});

describe("phoneCountry", () => {
  it("starts a new number in the customer's country", () => {
    expect(phoneCountry("JP")).toBe("JP");
    expect(phoneCountry(" sk ")).toBe("SK");
  });

  it("starts in Czechia without a country, or with one that has no calling code", () => {
    expect(phoneCountry(undefined)).toBe("CZ");
    expect(phoneCountry("")).toBe("CZ");
    expect(phoneCountry("XX")).toBe("CZ");
  });
});

describe("a number as typed, up to the form's check", () => {
  const typed = (country: "CZ" | "SK" | "GB", national: string) => phoneProblem(joinPhone({ country, national }));

  it("reads 00420 and 00421 as the international code", () => {
    expect(joinPhone({ country: "CZ", national: "00420774237000" })).toBe("+420 774 237 000");
    expect(joinPhone({ country: "CZ", national: "00 421 905 123 456" })).toBe("+421 905 123 456");
    expect(joinPhone({ country: "GB", national: "00420 774 237 000" })).toBe("+420 774 237 000");
    expect(typed("CZ", "00420 774 237 00")).toBe(CZECH_PHONE_MESSAGE);
  });

  it("refuses a digit too many or an extension instead of dropping it", () => {
    expect(typed("CZ", "7742370001")).toBe(CZECH_PHONE_MESSAGE);
    expect(typed("CZ", "+420 774 237 000 1")).toBe(CZECH_PHONE_MESSAGE);
    expect(typed("CZ", "774237000 ext 12")).toBe(CZECH_PHONE_MESSAGE);
    expect(typed("CZ", "774237000 kl. 12")).toBe(CZECH_PHONE_MESSAGE);
    expect(typed("CZ", "774237000")).toBe("");
  });

  it("refuses a Slovak number switched to +420, and takes it again back under +421", () => {
    expect(typed("CZ", "0905 123 456")).toBe(CZECH_PHONE_MESSAGE);
    expect(typed("SK", "0905 123 456")).toBe("");
  });

  it("refuses a Slovak number a digit short, its leading 0 not counted", () => {
    expect(typed("SK", "0905 123 45")).toBe(SLOVAK_PHONE_MESSAGE);
  });

  it("refuses zeros only, and what is no number", () => {
    expect(typed("CZ", "000000000")).toBe(ZERO_PHONE_MESSAGE);
    expect(typed("GB", "00000000000")).not.toBe("");
    expect(phoneProblem("call reception")).toBe("Enter a valid phone number");
    expect(phoneProblem("")).toBe("");
  });

  it("lets an old number stay as it was stored", async () => {
    const [rule] = phoneRules("+421 090512345");
    await expect(rule!.validator(null, "+421 090512345")).resolves.toBeUndefined();
    await expect(rule!.validator(null, "+421 0905123")).rejects.toThrow(SLOVAK_PHONE_MESSAGE);
  });
});

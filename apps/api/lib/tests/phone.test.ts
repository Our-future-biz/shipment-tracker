import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("./encoreApi.stub"));

import { CZECH_PHONE_MESSAGE, SLOVAK_PHONE_MESSAGE, ZERO_PHONE_MESSAGE, assertContactPhone, assertCzechPhone, contactPhoneProblem, czechPhoneProblem } from "../phone";

describe("Czech phone numbers (+420)", () => {
  it("need exactly 9 digits after the code, however they are spaced", () => {
    expect(czechPhoneProblem("+420 774 237 000")).toBe("");
    expect(czechPhoneProblem("00420774237000")).toBe("");
    expect(czechPhoneProblem("+420 774 237 000 00")).toBe(CZECH_PHONE_MESSAGE);
    expect(czechPhoneProblem("+420 774 237")).toBe(CZECH_PHONE_MESSAGE);
  });

  it("leave other numbers alone", () => {
    for (const other of ["", "774 237 000 00", "+421 905 123 456", "+44 20 7946 0958"]) expect(czechPhoneProblem(other)).toBe("");
  });

  it("are refused by the API with the field named", () => {
    expect(() => assertCzechPhone("+420 1", "Driver phone")).toThrow(`Driver phone: ${CZECH_PHONE_MESSAGE}`);
    expect(() => assertCzechPhone("+420 774 237 000")).not.toThrow();
  });
});

describe("contactPhoneProblem", () => {
  it("counts a Slovak number without its leading 0", () => {
    for (const ok of ["+421 905 123 456", "+421 0905 123 456", "00421 905 123 456", "+421 905 123 456 ext. 12"]) expect(contactPhoneProblem(ok)).toBe("");
    for (const bad of ["+421 090512345", "+421 905 123 45", "+421 905 123 456 7", "+421"]) expect(contactPhoneProblem(bad)).toBe(SLOVAK_PHONE_MESSAGE);
  });

  it("refuses a number of zeros only", () => {
    for (const bad of ["+420 000000000", "00420 000 000 000", "+421 000 000 000", "000 000 000"]) expect(contactPhoneProblem(bad)).toBe(ZERO_PHONE_MESSAGE);
  });

  it("keeps the Czech rule and leaves other numbers alone", () => {
    expect(contactPhoneProblem("00420 774 237 000")).toBe("");
    expect(contactPhoneProblem("+420 774 237 000 ext. 12")).toBe(CZECH_PHONE_MESSAGE);
    for (const other of ["", undefined, null, "774 237 000", "+44 20 7946 0958", "+49 30 000000"]) expect(contactPhoneProblem(other)).toBe("");
  });
});

describe("assertContactPhone", () => {
  it("refuses a new bad number with the field named, and lets a stored one stay", () => {
    expect(() => assertContactPhone("+421 090512345", "Delivery notice phone")).toThrow(`Delivery notice phone: ${SLOVAK_PHONE_MESSAGE}`);
    expect(() => assertContactPhone("+421 090512345", "Phone", "+421 090512345")).not.toThrow();
    expect(() => assertContactPhone("+420 000000000", "Phone", "+421 090512345")).toThrow(ZERO_PHONE_MESSAGE);
  });
});

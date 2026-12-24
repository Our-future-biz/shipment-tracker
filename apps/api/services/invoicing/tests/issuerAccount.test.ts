import { describe, expect, it } from "vitest";
import { accountErrors, accountNumberError, accountWarnings, ibanError, ibanFromNumber, isOwnAccount, normaliseAccount, paymentIban, swiftError } from "../lib/issuerAccount";

const account = (accountNumber: string, iban = "", swift = "") => ({ currency: "CZK", bankName: "", accountNumber, iban, swift });

describe("ibanError / swiftError", () => {
  it("accepts valid IBANs and SWIFT codes", () => {
    for (const iban of ["CZ65 0800 0000 1920 0014 5399", "DE89370400440532013000", "SK9709000000001110000006", "NO9386011117947"]) expect(ibanError(iban)).toBeNull();
    expect(swiftError("GIBACZPX")).toBeNull();
    expect(swiftError("KOMBCZPPXXX")).toBeNull();
  });

  it("rejects a wrong check digit or format", () => {
    expect(ibanError("CZ6608000000192000145399")).toMatch(/check digits/);
    expect(ibanError("12345")).toMatch(/format/);
  });

  it("rejects a wrong length for the country, a country that is none, and a Czech account number not valid inside (78)", () => {
    expect(ibanError("CZ98010000000010000005")).toBe("IBAN of CZ has 24 characters, this one has 22");
    expect(ibanError("XX29 0100 0000 0010 0000 0005")).toBe("IBAN starts with XX, which is not a country");
    // Right check digits around the number 123456789/0800, which no Czech account can have.
    expect(ibanError("CZ7508000000000123456789")).toBe("IBAN holds an account number that is not valid");
  });

  it("says what is wrong with a SWIFT (81)", () => {
    expect(swiftError("GIBA")).toMatch(/8 or 11 characters/);
    expect(swiftError("G1BACZPX")).toMatch(/start with 6 letters/);
    expect(swiftError("GIBACZP-")).toMatch(/only letters and digits/);
  });
});

describe("accountNumberError", () => {
  it("takes a valid Czech account, alone or with its own IBAN", () => {
    expect(accountNumberError(account("19-2000145399/0800"))).toBeNull();
    expect(accountNumberError(account("19-2000145399/0800", "CZ6508000000192000145399"))).toBeNull();
    expect(accountNumberError(account("", "CZ6508000000192000145399"))).toBeNull();
  });

  it("refuses an account that is not valid, or is another one than the IBAN", () => {
    expect(accountNumberError(account("123456789/0800"))).toMatch(/not valid/);
    expect(accountNumberError(account("2000145399/0800", "CZ6508000000192000145399"))).toMatch(/two different accounts/);
    expect(accountNumberError(account("19-2000145399/0800", "DE89370400440532013000"))).toMatch(/two different accounts/);
  });

  it("leaves the way another country writes its accounts alone", () => {
    expect(accountNumberError(account("0532013000", "DE89370400440532013000"))).toBeNull();
    expect(accountNumberError(account("12345678", "", "BARCGB22"))).toBeNull();
  });

  it("finds a typo in a Czech number beside a foreign IBAN or SWIFT (79)", () => {
    expect(accountNumberError(account("1000000006/0100", "DE89370400440532013000"))).toMatch(/not valid/);
    expect(accountNumberError(account("1000000006/0100", "", "COBADEFF"))).toMatch(/not valid/);
  });

  it("is not hidden by an IBAN or a SWIFT that is not valid (82)", () => {
    expect(accountErrors(account("1000000006/0100", "12345"))).toEqual(["IBAN format is not valid", expect.stringMatching(/account number is not valid/)]);
    expect(accountErrors(account("1000000006/0100", "", "X"))).toEqual([expect.stringMatching(/8 or 11/), expect.stringMatching(/account number is not valid/)]);
    // A German number beside a German IBAN with a typo is no second fault.
    expect(accountErrors(account("0532013000", "DE88370400440532013000"))).toEqual(["IBAN check digits do not match"]);
  });
});

describe("accountWarnings", () => {
  it("notes an IBAN and a SWIFT of two countries (80), not those of one country's territories", () => {
    expect(accountWarnings(account("", "CZ6508000000192000145399", "COBADEFF"))).toHaveLength(1);
    expect(accountWarnings(account("", "CZ6508000000192000145399", "GIBACZPX"))).toEqual([]);
    expect(accountWarnings(account("", "FR1420041010050500013M02606", "BNPAREPP"))).toEqual([]);
  });

  it("asks for the IBAN when the country of the number is not certain (2)", () => {
    expect(accountWarnings(account("1110000006/0900"))).toEqual([expect.stringMatching(/fill in the IBAN/)]);
    expect(accountWarnings(account("1110000006/0900", "", "GIBASKBX"))).toEqual([]);
    expect(accountWarnings(account("19-2000145399/0800"))).toEqual([]);
  });

  it("asks for the IBAN of a number at a bank abroad, not at one in a country without IBANs", () => {
    for (const a of [account("532013000", "", "COBADEFF"), account("12345678", "", "BARCGB22"), account("12345678", "", "BARCGGSX"), account("532013000")]) {
      expect(paymentIban(a)).toBe("");
      expect(accountWarnings(a)).toEqual(["fill in the IBAN, else invoices have no QR payment"]);
    }
    expect(accountWarnings(account("000123456789", "", "CHASUS33"))).toEqual([]);
    expect(accountWarnings(account("532013000", "DE89370400440532013000", "COBADEFF"))).toEqual([]);
  });
});

describe("ibanFromNumber", () => {
  it("gives a Czech number its Czech IBAN and a Slovak one its Slovak IBAN (2)", () => {
    expect(ibanFromNumber(account("19-2000145399/0800"))).toBe("CZ6508000000192000145399");
    expect(ibanFromNumber(account("2000145399/0800", "", "GIBACZPX"))).toBe("CZ7908000000002000145399");
    expect(ibanFromNumber(account("1110000006/0900", "", "GIBASKBX"))).toBe("SK9709000000001110000006");
  });

  it("reads old numbers with padding zeros, spaces, or a whole IBAN (84)", () => {
    for (const n of ["000019-0002000145399/0800", " 19 - 2000145399 / 0800 ", "CZ65 0800 0000 1920 0014 5399"]) expect(ibanFromNumber(account(n))).toBe("CZ6508000000192000145399");
  });

  it("gives none when it is not certain", () => {
    for (const a of [account("1110000006/0900"), account("1110000006/0900", "", "GIBACZPX"), account("19-2000145399/0800", "", "GIBASKBX"), account("19-2000145399/0800", "", "COBADEFF"), account("not an account")]) {
      expect(ibanFromNumber(a)).toBe("");
    }
  });
});

describe("ibanFromNumber by the official bank lists", () => {
  it("never makes a Czech IBAN of a Slovak bank's number, or of a code on neither list", () => {
    for (const code of ["3000", "3100", "8191", "8400", "8450", "9950", "9952", "9955", "9956", "1234"]) {
      expect(ibanFromNumber(account(`2000145399/${code}`))).toBe("");
      expect(accountWarnings(account(`2000145399/${code}`))).toEqual([expect.stringMatching(/fill in the IBAN/)]);
      expect(ibanFromNumber(account(`2000145399/${code}`, "", "TATRSKBX")).slice(0, 2)).toBe("SK");
    }
  });

  it("goes by the SWIFT for a bank newer than the lists, never against them", () => {
    expect(ibanFromNumber(account("2000145399/1234", "", "NOVACZPP")).slice(0, 2)).toBe("CZ");
    expect(ibanFromNumber(account("2000145399/8450", "", "NOVACZPP"))).toBe("");
  });
});

describe("paymentIban", () => {
  it("is the account's IBAN, else the one of its number, old spellings too", () => {
    expect(paymentIban(account("", "cz65 0800 0000 1920 0014 5399"))).toBe("CZ6508000000192000145399");
    expect(paymentIban(account("000019-0002000145399 / 0800"))).toBe("CZ6508000000192000145399");
    expect(paymentIban(account("532013000", "DE89370400440532013000", "COBADEFF"))).toBe("DE89370400440532013000");
  });

  it("is none for an old account that can't be right", () => {
    expect(paymentIban(account("", "CZ6508000000192000145398"))).toBe("");
    expect(paymentIban(account("2000145399/0800", "CZ6508000000192000145399"))).toBe("");
    expect(paymentIban(account("2000145398/0800"))).toBe("");
    expect(paymentIban(account(""))).toBe("");
  });
});

describe("normaliseAccount (84)", () => {
  it("stores a number without padding, and an IBAN typed as the number as the IBAN", () => {
    expect(normaliseAccount(account("000019-0002000145399 / 0800"))).toEqual(account("19-2000145399/0800"));
    expect(normaliseAccount(account("CZ65 0800 0000 1920 0014 5399"))).toEqual(account("19-2000145399/0800", "CZ6508000000192000145399"));
    expect(normaliseAccount(account("DE89 3704 0044 0532 0130 00"))).toEqual(account("", "DE89370400440532013000"));
  });

  it("leaves a number that is not valid, or of another country, as it was written", () => {
    expect(normaliseAccount(account(" 1000000006/0100 "))).toEqual(account("1000000006/0100"));
    expect(normaliseAccount(account("0532 013 000", "de89 3704 0044 0532 0130 00", "cobadeff"))).toEqual(account("0532 013 000", "DE89370400440532013000", "COBADEFF"));
    // Two different accounts stay apart, to be refused.
    expect(accountErrors(normaliseAccount(account("DE89370400440532013000", "NO9386011117947")))).toEqual([expect.stringMatching(/two different accounts/)]);
  });
});

describe("isOwnAccount", () => {
  it("knows an account by its number or its IBAN, Slovak ones too", () => {
    const own = [account("1110000006/0900"), account("", "DE89 3704 0044 0532 0130 00"), account("", "CZ6508000000192000145399")];
    for (const a of ["SK9709000000001110000006", "DE89370400440532013000", "19-2000145399/0800"]) expect(isOwnAccount(a, own)).toBe(true);
    expect(isOwnAccount("CZ7908000000002000145399", own)).toBe(false);
    expect(isOwnAccount("CZ6508000000192000145399", [])).toBe(false);
    expect(isOwnAccount("CZ6508000000192000145399", [account("")])).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  accountProblems,
  dicError,
  icoError,
  missingForIssue,
  normaliseProfile,
  profileChanges,
  profileWarnings,
  validateProfile,
  type InvoiceProfileInput,
} from "../lib/invoiceProfile";

const base: InvoiceProfileInput = {
  companyName: "Test Logistics s.r.o.",
  street: "Na Příkopě 1",
  city: "Praha 1",
  postalCode: "110 00",
  country: "CZ",
  ico: "27082440",
  dic: "CZ27082440",
  vatPayer: true,
  registerEntry: "",
  email: "",
  phone: "",
  web: "",
  logoData: "",
  bankAccounts: [{ currency: "CZK", bankName: "Test banka", accountNumber: "", iban: "CZ6508000000192000145399", swift: "GIBACZPX" }],
  defaultDueDays: 14,
  footerNote: "",
};

describe("icoError", () => {
  it("accepts IČO with a valid check digit", () => {
    expect(icoError("27082440")).toBeNull();
    expect(icoError("25596641")).toBeNull();
  });

  it("rejects wrong length or check digit", () => {
    expect(icoError("2708244")).toMatch(/8 digits/);
    expect(icoError("27082441")).toMatch(/check digit/);
  });
});

describe("dicError", () => {
  it("accepts Czech and foreign DIČ", () => {
    expect(dicError("CZ27082440")).toBeNull();
    expect(dicError("CZ7001011234")).toBeNull();
    expect(dicError("SK2020317068")).toBeNull();
    expect(dicError("DE123456789")).toBeNull();
  });

  it("rejects malformed DIČ", () => {
    expect(dicError("CZ123")).not.toBeNull();
    expect(dicError("27082440")).toMatch(/2-letter country code/);
    // With its prefix, but too long or with dots: said as what it is.
    expect(dicError("SK20203170681234")).toBe("DIČ must have 2 to 13 letters or digits after SK, without dots or other signs");
    expect(dicError("SK2020.317.068")).toMatch(/without dots/);
  });
});

describe("normaliseProfile", () => {
  it("trims and normalises codes", () => {
    const p = normaliseProfile({
      ...base,
      ico: " 270 824 40 ",
      dic: " cz27082440",
      country: "cz",
      bankAccounts: [{ currency: "eur", bankName: " B ", accountNumber: "", iban: "de89 3704 0044 0532 0130 00", swift: "cobadeffxxx" }],
    });
    expect(p.ico).toBe("27082440");
    expect(p.dic).toBe("CZ27082440");
    expect(p.country).toBe("CZ");
    expect(p.bankAccounts[0]).toEqual({ currency: "EUR", bankName: "B", accountNumber: "", iban: "DE89370400440532013000", swift: "COBADEFFXXX" });
  });
});

describe("validateProfile", () => {
  it("passes a complete profile", () => {
    expect(validateProfile(base)).toEqual([]);
  });

  it("allows saving an empty profile", () => {
    expect(validateProfile(normaliseProfile({ ...base, companyName: "", ico: "", dic: "", bankAccounts: [] }))).toEqual([]);
  });

  it("reports every problem", () => {
    const errors = validateProfile({
      ...base,
      ico: "11111111",
      dic: "",
      defaultDueDays: 400,
      logoData: "data:image/gif;base64,AAAA",
      bankAccounts: [
        { currency: "CZK", bankName: "", accountNumber: "", iban: "", swift: "" },
        { currency: "CZK", bankName: "", accountNumber: "1/0800", iban: "", swift: "X" },
      ],
    });
    expect(errors).toEqual([
      "IČO check digit does not match",
      "A VAT payer needs a DIČ",
      "Default due days must be a whole number between 0 and 365",
      "Logo must be a PNG or JPEG image",
      "Bank account 1: fill in the IBAN or the account number",
      "Bank account 2: there is already an account for CZK",
      "Bank account 2: SWIFT/BIC must have 8 or 11 characters",
      // Not hidden by the wrong SWIFT beside it any more.
      "Bank account 2: the account number is not valid; write it like 19-2000145399/0800",
    ]);
  });

  it("says how many bank accounts there can be", () => {
    const currencies = ["CZK", "EUR", "USD", "GBP", "PLN", "HUF", "CHF", "SEK", "NOK", "DKK", "JPY"];
    const bankAccounts = currencies.map((currency) => ({ ...base.bankAccounts[0]!, currency }));
    expect(validateProfile({ ...base, bankAccounts })).toEqual(["There can be at most 10 bank accounts, one per currency"]);
    expect(validateProfile({ ...base, bankAccounts: bankAccounts.slice(1) })).toEqual([]);
  });

  it("checks the country, the e-mail and the web address", () => {
    expect(validateProfile({ ...base, country: "XX", email: "info@", web: "our web" })).toEqual([
      '"XX" is not a country code (use e.g. CZ, SK, DE)',
      '"info@" is not an e-mail address',
      '"our web" is not a web address',
    ]);
    expect(validateProfile({ ...base, email: "a.b@firma.cz", web: "https://www.firma.cz/cs" })).toEqual([]);
  });

  it("refuses part of a day instead of cutting it off", () => {
    expect(validateProfile(normaliseProfile({ ...base, defaultDueDays: 1.5 }))).toEqual(["Default due days must be a whole number between 0 and 365"]);
  });
});

describe("accountProblems", () => {
  const listed = (over: object) => accountProblems({ ...base, bankAccounts: [...base.bankAccounts, { currency: "EUR", bankName: "", accountNumber: "", iban: "", swift: "", ...over }] });

  it("lists the saved accounts a save would refuse, one text each", () => {
    expect(listed({ accountNumber: "123456789/0800" })).toEqual([{ currency: "EUR", problem: expect.stringMatching(/not valid/) }]);
    expect(listed({ iban: "12345", swift: "X" })).toEqual([{ currency: "EUR", problem: "IBAN format is not valid; SWIFT/BIC must have 8 or 11 characters" }]);
    expect(listed({})).toEqual([{ currency: "EUR", problem: "fill in the IBAN or the account number" }]);
  });

  it("and those only worth a look, which are saved all the same", () => {
    const odd = { iban: "CZ6508000000192000145399", swift: "COBADEFF" };
    expect(listed(odd)).toEqual([{ currency: "EUR", problem: "the IBAN is of CZ, but the SWIFT/BIC of a bank in DE" }]);
    expect(validateProfile({ ...base, bankAccounts: [{ ...base.bankAccounts[0]!, ...odd }] })).toEqual([]);
  });
});

describe("profileWarnings", () => {
  it("notes a DIČ of another company than the IČO, but not of a person or a VAT group", () => {
    expect(profileWarnings({ ico: "27082440", dic: "CZ27082440" })).toEqual([]);
    expect(profileWarnings({ ico: "27082440", dic: "CZ45274649" })).toEqual([expect.stringMatching(/another company than IČO 27082440/)]);
    expect(profileWarnings({ ico: "45317054", dic: "CZ699001182" })).toEqual([]);
    expect(profileWarnings({ ico: "", dic: "CZ45274649" })).toEqual([]);
    expect(profileWarnings({ ico: "27082440", dic: "" })).toEqual([]);
  });

  it("notes a foreign DIČ that is not whole", () => {
    expect(profileWarnings({ ico: "", dic: "SK12" })).toEqual(["DIČ SK12 does not look complete: after SK it usually has 10 digits"]);
    for (const dic of ["SK2020317068", "ATU12345678", "NL123456789B01", "CHE123456789"]) expect(profileWarnings({ ico: "", dic })).toEqual([]);
  });
});

describe("profileChanges", () => {
  it("names each field with its values, an account by its currency, and the logo without its picture", () => {
    const after = { ...base, city: "Brno", logoData: "data:image/png;base64,AAAA", bankAccounts: [{ ...base.bankAccounts[0]!, iban: "CZ7908000000002000145399" }] };
    expect(profileChanges(base, after)).toEqual([
      { field: "City", from: "Praha 1", to: "Brno" },
      { field: "Bank account CZK", from: "Test banka · CZ6508000000192000145399 · GIBACZPX", to: "Test banka · CZ7908000000002000145399 · GIBACZPX" },
      { field: "Logo", from: "", to: "A picture" },
    ]);
    expect(profileChanges(base, base)).toEqual([]);
  });
});

describe("missingForIssue", () => {
  it("lists what an invoice still needs", () => {
    expect(missingForIssue(base)).toEqual([]);
    expect(missingForIssue({ ...base, companyName: "", city: "", dic: "", bankAccounts: [] })).toEqual([
      "company name",
      "address",
      "DIČ",
      "bank account",
    ]);
  });

  it("does not need DIČ from a non-payer", () => {
    expect(missingForIssue({ ...base, vatPayer: false, dic: "" })).toEqual([]);
  });
});

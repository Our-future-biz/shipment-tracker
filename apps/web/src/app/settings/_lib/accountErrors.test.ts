import { describe, expect, it } from "vitest";
import { accountErrors, companyErrors, settledMarks } from "./accountErrors";

describe("settledMarks", () => {
  const czk = { currency: "CZK", bankName: "", accountNumber: "1/0800", iban: "", swift: "" };
  const eur = { ...czk, currency: "EUR" };
  /** The form's changed values: only the field typed in, at its row. */
  const typed = (index: number, value: object) => {
    const rows: object[] = [];
    rows[index] = value;
    return rows;
  };
  const marks = (changed: object[], now: (typeof czk)[]) => settledMarks(changed, now).map((m) => `${m.index}.${m.field}`);

  it("clears a number's three marks once one of them is typed in, at its own row", () => {
    for (const change of [{ iban: "CZ" }, { swift: "G" }, { accountNumber: "2/0800" }]) expect(marks(typed(1, change), [czk, czk])).toEqual(["1.accountNumber", "1.iban", "1.swift"]);
    expect(marks(typed(1, { bankName: "ČS" }), [czk, czk])).toEqual([]);
  });

  it("clears a currency twice at whichever row once there is one of each", () => {
    expect(marks(typed(0, { currency: "EUR" }), [eur, czk])).toEqual(["0.currency", "1.currency", "2.currency"]);
    expect(marks(typed(0, { currency: "CZK" }), [czk, czk])).toEqual([]);
  });

  it("clears nothing still wrong when a row is added or another one removed", () => {
    expect(marks([czk, czk, eur], [czk, czk, eur])).toEqual([]);
    // One of the two removed: the marked one was the second.
    expect(marks([czk], [czk])).toEqual(["0.currency", "1.currency"]);
  });
});

describe("accountErrors", () => {
  it("finds the account and the field of each problem in the server's refusal", () => {
    const message =
      "IČO check digit does not match; Bank account 1: the account number is not valid; write it like 19-2000145399/0800; " +
      "Bank account 2: IBAN check digits do not match; Bank account 2: SWIFT/BIC must have 8 or 11 characters; Bank account 3: there is already an account for CZK; " +
      "Bank account 4: the account number in the IBAN is not valid";
    expect(accountErrors(message)).toEqual([
      { index: 0, field: "accountNumber", problem: "the account number is not valid; write it like 19-2000145399/0800" },
      { index: 1, field: "iban", problem: "IBAN check digits do not match" },
      { index: 1, field: "swift", problem: "SWIFT/BIC must have 8 or 11 characters" },
      { index: 2, field: "currency", problem: "there is already an account for CZK" },
      { index: 3, field: "iban", problem: "the account number in the IBAN is not valid" },
    ]);
    expect(accountErrors("the server could not be reached")).toEqual([]);
  });
});

describe("companyErrors", () => {
  it("finds the company's fields in the server's refusal, in the order of the form", () => {
    const message = '"x@" is not an e-mail address; IČO check digit does not match; A VAT payer needs a DIČ; "firma" is not a web address; Bank account 1: IBAN format is not valid';
    expect(companyErrors(message)).toEqual([
      { field: "ico", problem: "IČO check digit does not match" },
      { field: "dic", problem: "A VAT payer needs a DIČ" },
      { field: "email", problem: '"x@" is not an e-mail address' },
      { field: "web", problem: '"firma" is not a web address' },
    ]);
    expect(companyErrors("Czech DIČ is CZ followed by 8-10 digits")).toEqual([{ field: "dic", problem: "Czech DIČ is CZ followed by 8-10 digits" }]);
  });

  it("marks nothing for a bank account's problem or another failure", () => {
    expect(companyErrors("Bank account 1: the account number is not valid; IČO is not here")).toEqual([]);
    expect(companyErrors("the server could not be reached")).toEqual([]);
  });
});

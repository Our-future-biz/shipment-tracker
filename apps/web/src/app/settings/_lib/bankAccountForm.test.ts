import { describe, expect, it } from "vitest";
import { samePayee, storedAccount } from "./bankAccountForm";

const account = (accountNumber: string, iban = "") => ({ currency: "CZK", bankName: "KB", accountNumber, iban, swift: "" });
const IBAN = "CZ6508000000192000145399";

describe("storedAccount", () => {
  it("writes a number without padding zeros and spaces", () => {
    for (const text of ["19-2000145399/0800", "000019-2000145399 / 0800", "19-02000145399/0800"]) {
      expect(storedAccount(account(text))).toEqual(account("19-2000145399/0800"));
    }
    expect(storedAccount(account("000000-0002000145/0800")).accountNumber).toBe("2000145/0800");
  });

  it("puts an IBAN typed in the number's field where it belongs", () => {
    expect(storedAccount(account("cz65 0800 0000 1920 0014 5399"))).toEqual(account("19-2000145399/0800", IBAN));
    expect(storedAccount(account("DE89 3704 0044 0532 0130 00"))).toEqual(account("", "DE89370400440532013000"));
    // Beside another IBAN it stays, for the server to refuse.
    expect(storedAccount(account("DE89370400440532013000", IBAN))).toEqual(account("DE89370400440532013000", IBAN));
  });

  it("leaves any other number, and empty fields, as they are", () => {
    expect(storedAccount(account("12345678"))).toEqual(account("12345678"));
    expect(storedAccount({ currency: "czk", bankName: " KB ", accountNumber: undefined as unknown as string, iban: "", swift: "giba czpx" })).toEqual({ ...account(""), swift: "GIBACZPX" });
  });
});

describe("samePayee", () => {
  it("knows an account by its number or its IBAN", () => {
    expect(samePayee(account("19-2000145399/0800"), account("", IBAN))).toBe(true);
    expect(samePayee(account("", "DE89370400440532013000"), account("DE89370400440532013000"))).toBe(true);
    expect(samePayee(account("19-2000145399/0800"), account("2000145399/0800"))).toBe(false);
    expect(samePayee(account(""), account(""))).toBe(false);
  });
});

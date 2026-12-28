import { describe, expect, it } from "vitest";
import { currencyProblem } from "./commonLayoutForm";

describe("currencyProblem", () => {
  it("takes CZK and the currencies of the Czech National Bank's daily fixing, as the server does", () => {
    expect(["EUR", "CZK", "usd", " ILS ", "RON", "ISK"].map((c) => currencyProblem(c, "EUR"))).toEqual([null, null, null, null, null, null]);
  });

  it("refuses a currency the app has no rate for: BGN no longer published, AED never in the fixing", () => {
    expect(currencyProblem("BGN", "EUR")).toBe("BGN is not a currency the app can convert");
    expect(currencyProblem("AED", "EUR")).toBe("AED is not a currency the app can convert");
    expect(["RUB", "TWD", "VND", "SAR", "XDR"].every((c) => currencyProblem(c, "EUR") !== null)).toBe(true);
  });

  it("asks for a 3-letter code", () => {
    expect(currencyProblem("€", "EUR")).toBe("the currency is a 3-letter code, e.g. EUR");
  });
});

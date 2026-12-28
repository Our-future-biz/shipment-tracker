import { describe, expect, it } from "vitest";
import { formatCurrency, isTariffCurrency, priceCurrency, splitPrice, writtenCurrency } from "../lib/cellCurrency";
import type { Sheet } from "../lib/sheet";

describe("writtenCurrency", () => {
  it.each([
    ["1000 USD", "USD"],
    ["USD 730", "USD"],
    ["$730", "USD"],
    ["US$ 1,250.50", "USD"],
    ["$730 CAD", "CAD"],
    ["12 500 Ft", "HUF"],
    ["400 Ft", "HUF"],
    ["360 Kč", "CZK"],
    ["360 kč", "CZK"],
    ["360,- Kč", "CZK"],
    ["€ 1046", "EUR"],
    ["1.046,- EUR", "EUR"],
    ["1 046 euro", "EUR"],
    ["735 CHF", "CHF"],
    ["HK$ 900", "HKD"],
  ])("reads %j as %s", (text, code) => {
    expect(writtenCurrency(text)).toBe(code);
  });

  it.each([["1046"], ["on request"], ["1000 all"], ["100 kr"], ["¥ 100"], ["1000 EUR / 1100 USD"], ["20'"], [735], [undefined]])("finds none in %j", (value) => {
    expect(writtenCurrency(value)).toBeNull();
  });
});

describe("splitPrice", () => {
  it("gives the figure as written, without spaces, and refuses what is no price", () => {
    expect(splitPrice("- 1 046,50 €")).toEqual({ figure: "-1046,50", currency: "EUR" });
    expect(splitPrice("1'046.50")).toEqual({ figure: "1046.50", currency: null });
    for (const text of ["20'", "40' HC", "20 DC", "20 ft", "40ft", "45 ft.", "40 FT HC", "1046.", "100 kr", "1.1.2026 - 31.1.2026"]) expect(splitPrice(text), text).toBeNull();
  });
});

describe("two figures in one cell", () => {
  it("are not joined into one price", () => {
    for (const text of ["250\n280", "1250 1350", "250 / 280"]) expect(splitPrice(text), text).toBeNull();
    expect(splitPrice("1 250 350")?.figure).toBe("1250350");
    expect(splitPrice("12 500 CZK")).toEqual({ figure: "12500", currency: "CZK" });
  });
});

describe("formatCurrency", () => {
  it.each([
    ['"$"#,##0', "USD"],
    ["$#,##0.00", "USD"],
    ["[$$-409]#,##0.00", "USD"],
    ["[$$-1009]#,##0", "CAD"],
    ["[$USD] #,##0", "USD"],
    ["#,##0 [$€-407]", "EUR"],
    ["[$€-2] #,##0", "EUR"],
    ["[$CHF-807] #,##0", "CHF"],
    ["[$CHF] #,##0.00", "CHF"],
    ["[$¥-804]#,##0", "CNY"],
    ["[$¥-411]#,##0", "JPY"],
    ["#,##0 [$kr-41D]", "SEK"],
    ['#,##0\\ "Kč"', "CZK"],
    ["#,##0.00 CZK", "CZK"],
    ['_-* #,##0.00\\ "Kč"_-;\\-* #,##0.00\\ "Kč"_-;_-* "-"??\\ "Kč"_-;_-@_-', "CZK"],
    ["[$-409]#,##0", undefined],
    ["[$-F800]dddd", undefined],
    ["_-* #,##0.00_ _K_č_-", undefined],
    ['#,##0 "kg"', undefined],
    ["[Red]0.0%", undefined],
    ["General", undefined],
    [undefined, undefined],
  ])("reads %j as %s", (format, code) => {
    expect(formatCurrency(format)).toBe(code);
  });
});

describe("priceCurrency", () => {
  it("takes the currency written with the price before the cell format's", () => {
    const sheet: Sheet = { name: "S", rowCount: 1, rows: new Map([[1, { A: "730 USD", B: 730, C: 730 }]]), links: [], currencies: new Map([[1, { A: "EUR", B: "CZK" }]]) };
    expect(["A", "B", "C"].map((c) => priceCurrency(sheet, 1, c))).toEqual(["USD", "CZK", null]);
    expect(priceCurrency(sheet, 2, "A")).toBeNull();
  });
});

describe("isTariffCurrency", () => {
  it("knows the currencies the app can convert, not any three letters", () => {
    expect(["EUR", "CZK", "PLN"].every(isTariffCurrency)).toBe(true);
    expect(["XYZ", "EU", "eur"].some(isTariffCurrency)).toBe(false);
  });

  it("knows only CZK and the currencies of ČNB's daily fixing, the rates the fx service imports", () => {
    expect(["ILS", "ISK", "RON", "ZAR", "USD"].every(isTariffCurrency)).toBe(true);
    // BGN is no longer published, RUB stopped in 2022, the others are not in the fixing; XDR is no price's currency.
    expect(["BGN", "RUB", "AED", "SAR", "TWD", "VND", "XDR"].some(isTariffCurrency)).toBe(false);
  });
});

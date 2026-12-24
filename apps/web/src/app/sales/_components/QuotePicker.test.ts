import { describe, expect, it } from "vitest";
import { exactFirst } from "./QuotePicker";

describe("exactFirst (214)", () => {
  const quotes = ["QCZLCL20261109001-3", "QCZLCL20261109001-2", "QCZLCL20261109001"].map((quoteNumber) => ({ quoteNumber }));
  const numbers = (typed: string) => exactFirst(quotes, typed).map((q) => q.quoteNumber);

  it("puts the quote whose number was typed before its newer copies, with or without the letters", () => {
    expect(numbers("QCZLCL20261109001")[0]).toBe("QCZLCL20261109001");
    expect(numbers("qcz20261109001")[0]).toBe("QCZLCL20261109001");
    expect(numbers("QCZLCL20261109001-2")[0]).toBe("QCZLCL20261109001-2");
  });

  it("leaves any other search as found", () => {
    expect(numbers("Acme")).toEqual(quotes.map((q) => q.quoteNumber));
  });
});

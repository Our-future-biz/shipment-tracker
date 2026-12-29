import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SERVICE_TYPES, serviceTypeLabel } from "../_lib/types";
import type { QuotePricing, SalesQuote } from "../_lib/salesQuote";
import { QUOTE_COLUMNS, quoteCsvColumns } from "./quoteListColumns";

const PRICING = { rates: { CZK: 1 }, roePct: 100 } as unknown as QuotePricing;
const quote = (data: Partial<SalesQuote["data"]>) => ({ quoteNumber: "QCZAIR20261222001", data }) as SalesQuote;
const cell = (key: string, q: SalesQuote) => renderToStaticMarkup(QUOTE_COLUMNS.find((c) => c.key === key)!.render(q, PRICING));
const csv = (key: string, q: SalesQuote) => quoteCsvColumns([key], PRICING)[0]!.accessor(q);

describe("Freight Mode in the Quotes list", () => {
  it("is named as in the quote's header, in the list and in its CSV (SA30-0314, 5178, 5182)", () => {
    for (const mode of SERVICE_TYPES) {
      expect(cell("service", quote({ serviceType: mode }))).toBe(serviceTypeLabel(mode));
      expect(csv("service", quote({ serviceType: mode }))).toBe(serviceTypeLabel(mode));
    }
    expect(cell("service", quote({ serviceType: "Rail" }))).toBe("Rail Freight");
    expect(csv("service", quote({}))).toBe("");
  });
});

describe("Cargo Description in the Quotes list", () => {
  it("is cut to the column, whole on hover and in the CSV: a long word does not stretch the table (SA30-5105)", () => {
    const word = "A".repeat(300);
    const html = cell("commodity", quote({ commodity: word }));
    expect(html).toMatch(/class="[^"]*max-w-\[180px\][^"]*truncate/);
    expect(html).toContain(`title="${word}"`);
    expect(csv("commodity", quote({ commodity: word }))).toBe(word);
  });
});

describe("weight and volume in the Quotes list", () => {
  it("group their thousands as the quote's page does, and stay plain in the CSV, with a decimal comma (DR30-2222)", () => {
    const heavy = quote({ weight: "12275.5", cbm: "1234.567" } as never);
    expect(cell("weight", heavy)).toBe("12,275.5 kg");
    expect(cell("cbm", heavy)).toBe("1,234.567 m³");
    expect(csv("weight", heavy)).toBe("12275,5");
    expect(csv("cbm", heavy)).toBe("1234,567");
    expect(cell("weight", quote({}))).not.toContain("kg");
  });
});

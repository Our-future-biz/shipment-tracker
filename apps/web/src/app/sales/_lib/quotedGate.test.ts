import { describe, expect, it } from "vitest";
import { quotedGateMessage } from "../../../../../api/services/quotes/utils/quotedGate.utils";
import { MIN_LCL_WM as SERVER_MINIMUM } from "../../../../../api/services/quotes/utils/lclMinimum.utils";
import { MIN_LCL_WM } from "./salesQuote";
import { incompleteBlock } from "./quotedGate";
import type { SalesQuoteData } from "./types";

describe("incompleteBlock", () => {
  const quote = (over: object) => ({ customerName: "ACME", sellingLines: [{ type: "Freight", amount: 100, currency: "EUR" }], ...over }) as SalesQuoteData;
  const cases = [
    quote({}),
    quote({ customerName: " " }),
    quote({ customerName: "", customerId: "c1" }),
    quote({ sellingLines: [] }),
    quote({ sellingLines: [{ type: "Freight", amount: 0.004, currency: "EUR" }] }),
    quote({ sellingLines: [{ type: "Freight", amount: 0, unitPrice: 50, currency: "EUR" }] }),
    quote({ customerName: "", sellingLines: undefined }),
  ];

  it("says what the server would say to Quoted, before the e-mail is written", () => {
    for (const data of cases) expect(incompleteBlock(data)).toBe(quotedGateMessage(data, "2026-12-31"));
    expect(cases.map((c) => incompleteBlock(c) === null)).toEqual([true, false, true, false, false, true, false]);
  });
});

it("the server holds a Sea LCL quote below the same minimum W/M the page prices by", () => expect(SERVER_MINIMUM).toBe(MIN_LCL_WM));

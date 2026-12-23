import { describe, expect, it } from "vitest";
import { exportClosesQuote, pricedCargoBlock, reprintBlock } from "./exportClose";
import { withLineBasis } from "./salesQuote";
import type { SalesQuoteData } from "./types";
// The server's twin has no web imports, so both are asked about the same quotes here.
import { pricedCargoGateMessage } from "../../../../../api/services/quotes/utils/pricedCargo.utils";

describe("exportClosesQuote", () => {
  it("closes a quote that has not gone out yet; one that went out or is decided is printed as it is", () => {
    for (const status of ["draft", "ready_to_send", "revised"]) expect(exportClosesQuote(status), status).toBe(true);
    for (const status of ["quoted", "feedback", "won", "lost", "expired", "replaced"]) expect(exportClosesQuote(status), status).toBe(false);
  });
});

describe("reprintBlock", () => {
  const sendBlocked = "margin 2 % is below the 8 % floor - ask a manager";

  it("holds the revision of a Won quote by what holds its e-mail (SA30-2446)", () => {
    expect(reprintBlock({ storedStatus: "won", data: { wonRevisionOf: "QCZ1" }, sendBlocked })).toBe(sendBlocked);
    expect(reprintBlock({ storedStatus: "won", data: { wonRevisionOf: "QCZ1" }, sendBlocked: null })).toBeNull();
  });

  it("prints every other quote that went out as it was sent", () => {
    for (const storedStatus of ["quoted", "won", "lost", "replaced"]) expect(reprintBlock({ storedStatus, data: {}, sendBlocked })).toBeNull();
  });
});

describe("pricedCargoBlock", () => {
  const quotes: [string, Partial<SalesQuoteData>, RegExp | null][] = [
    ["Sea LCL priced for 7 W/M, 14.4 now (DR30-2215)", { serviceType: "Sea LCL", weight: "3000", cbm: "14.4", sellingLines: [{ type: "Ocean freight", basis: "wm", qty: 7, unitPrice: 50, amount: 350 }] } as never, /priced for 7 W\/M, and its cargo is 14.4 W\/M now/],
    ["Air by packages", { serviceType: "Air", packages: [{ qty: 2, length: 120, width: 80, height: 100, weight: 77.7 }], buyingLines: [{ type: "Air freight", basis: "kg", qty: 100, unitPrice: 3, amount: 300 }] } as never, /cargo is 320 chargeable kg/],
    ["a container added", { serviceType: "Sea FCL", containers: [{ type: "40' HC", qty: 2 }], sellingLines: [{ type: "Ocean freight", basis: "container", containerType: "40' HC", qty: 1, unitPrice: 900, amount: 900 }] } as never, /2 containers now/],
    ["containers on a quote now Sea LCL", { serviceType: "Sea LCL", containers: [{ type: "40' HC", qty: 2 }], sellingLines: [{ type: "Ocean freight", basis: "container", qty: 2, unitPrice: 900, amount: 1800 }] } as never, /0 containers now/],
    ["a lump sum", { serviceType: "Sea LCL", cbm: "9", sellingLines: [{ type: "Ocean freight", qty: 7, amount: 350 }] } as never, null],
  ];

  it.each(quotes)("%s: said on the web and refused by the server in the same words", (_name, data, said) => {
    const quote = data as SalesQuoteData;
    const block = pricedCargoBlock(quote);
    if (said) expect(block).toMatch(said);
    else expect(block).toBeNull();
    expect(pricedCargoGateMessage(quote)).toBe(block);
    // Opening the quote puts it right, so the message is never a dead end.
    const opened = { ...quote, ...withLineBasis(quote) };
    expect(pricedCargoBlock(opened)).toBeNull();
    expect(pricedCargoGateMessage(opened)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { amountsWords, invoicedSent, invoicesInNote, invoicesInRefusal, isBoxCostKind } from "../lib/coLoadingInvoicesIn";

// A manager's "All invoices are in" of a box cost (Review 2 money M2, the owner's answer "Yes, add the tick"): when it is
// offered, what is wrong with what was sent, and how the sailing's record of changes words it.

const cost = (more: Partial<Parameters<typeof invoicesInRefusal>[0]> = {}): Parameters<typeof invoicesInRefusal>[0] => ({
  kind: "ocean",
  state: "part",
  booked: [{ currency: "USD", amount: 1850 }],
  ownInvoiced: [],
  ...more,
});
const TICK = { byName: "Jana Nová", at: "2026-11-27T09:00:00.000Z", invoiced: [{ currency: "USD", amount: 1850 }] };

describe("when \"All invoices are in\" is offered", () => {
  it("is ticked on a cost with an invoice and something still to accrue: short of its estimate, or estimates still on its Master Job", () => {
    expect(invoicesInRefusal(cost(), true)).toBeNull();
    // A tick whose invoices changed since may be ticked again.
    expect(invoicesInRefusal(cost({ invoicesIn: { ...TICK, lapsed: true } }), true)).toBeNull();
  });

  it("is not ticked on a cost with no invoice, one invoiced in full, or one ticked already", () => {
    expect(invoicesInRefusal(cost({ booked: [], state: "not_invoiced" }), true)).toBe('Ocean Freight has no invoice yet: tick "All invoices are in" once its invoices are in.');
    expect(invoicesInRefusal(cost({ state: "invoiced" }), true)).toBe("Nothing more of Ocean Freight is accrued: there is nothing to tick.");
    // Invoiced in full partly through a house's own line: listed to be checked, so the tick is how a manager settles it.
    expect(invoicesInRefusal(cost({ state: "invoiced", ownInvoiced: [{ currency: "USD", amount: 350 }] }), true)).toBeNull();
    // So is one invoiced beside a line of it on a house's own Costs (CO31-2383); a line of 0 is none.
    expect(invoicesInRefusal(cost({ state: "invoiced", alsoOwn: [{ currency: "EUR", amount: 1700 }] }), true)).toBeNull();
    expect(invoicesInRefusal(cost({ state: "invoiced", alsoOwn: [{ currency: "EUR", amount: 0 }] }), true)).toMatch(/^Nothing more/);
    expect(invoicesInRefusal(cost({ state: "invoiced", invoicesIn: { ...TICK, lapsed: false } }), true)).toBe('"All invoices are in" was ticked already for Ocean Freight by Jana Nová.');
  });

  it("is taken back only where it is ticked, lapsed or not", () => {
    expect(invoicesInRefusal(cost({ state: "invoiced", invoicesIn: { ...TICK, lapsed: false } }), false)).toBeNull();
    expect(invoicesInRefusal(cost({ invoicesIn: { ...TICK, lapsed: true } }), false)).toBeNull();
    expect(invoicesInRefusal(cost(), false)).toBe('"All invoices are in" is not ticked for Ocean Freight: there is nothing to take back.');
  });
});

describe("what is sent with it, and how it is kept", () => {
  it("takes each invoiced amount with its currency and at most two decimals, added up by currency", () => {
    expect(invoicedSent([{ currency: "usd", amount: 1000 }, { currency: "USD", amount: 850 }, { currency: "CZK", amount: 1250.5 }])).toEqual({
      amounts: [
        { currency: "CZK", amount: 1250.5 },
        { currency: "USD", amount: 1850 },
      ],
    });
    expect(invoicedSent([])).toEqual({ amounts: [] });
    expect(invoicedSent([{ currency: "US", amount: 1 }])).toEqual({ error: "Give each invoiced amount with its currency." });
    expect(invoicedSent([{ currency: "USD", amount: 1.234 }])).toEqual({ error: "Give each invoiced amount as a number with at most two decimals." });
    expect(invoicedSent([{ currency: "USD", amount: Number.NaN }])).toMatchObject({ error: expect.any(String) });
  });

  it("knows the three box costs only", () => {
    expect(["origin", "ocean", "destination"].every(isBoxCostKind)).toBe(true);
    expect(isBoxCostKind("extra")).toBe(false);
    expect(isBoxCostKind(undefined)).toBe(false);
  });

  it("keeps in the record of changes the cost and what its invoices came to, in words", () => {
    expect(invoicesInNote("ocean", [{ currency: "USD", amount: 1850 }])).toBe("Ocean Freight: invoices 1,850.00 USD");
    expect(invoicesInNote("destination", [{ currency: "EUR", amount: 50 }, { currency: "CZK", amount: 1250 }])).toBe("Destination Costs: invoices 1,250.00 CZK + 50.00 EUR");
    expect(amountsWords([])).toBe("nothing");
  });
});

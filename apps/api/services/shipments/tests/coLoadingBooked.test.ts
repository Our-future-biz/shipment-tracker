import { describe, expect, it } from "vitest";
import type { BoxBookingLine } from "../interfaces/interfaces";
import { boxCostsOf, type BoxCostStored, type BoxRates } from "../lib/coLoadingBoxCosts";
import { boxBooked, byCurrency, masterJobOfSailing, netOf, ownLinesOf, sameAmounts, valueOf } from "../lib/coLoadingBooked";

// What of a sailing's box is invoiced (Test Council S2-01, S2-03, S2-04): the one rule of Earnings and
// of the month-end accrual list.

// The departure day's rates: what values the estimate, and what is invoiced beside it.
const RATES: BoxRates = { rates: new Map([["EUR", 25], ["USD", 20]]), fixingDate: "2026-11-03", provisional: false };
const cost = (kind: string, amount: number | null, currency = "EUR", containerNo = 1): BoxCostStored => ({ containerNo, kind, amount, currency, note: "" });
const box = (stored: BoxCostStored[], containers = 1) => boxCostsOf(containers, stored, RATES, "2026-11-03");
const line = (kind: BoxBookingLine["kind"], amount: number, currency = "EUR", booked = false): BoxBookingLine => ({ kind, booked, currency, amount });
const mj = (...lines: BoxBookingLine[]) => ({ id: "mj-1", lines });
const NONE = { id: null, lines: [] };
// The pilot box: 1,850 USD of ocean freight, 9,000 CZK at destination, origin known to cost nothing.
const PILOT = [cost("origin", 0, "CZK"), cost("ocean", 1850, "USD"), cost("destination", 9000, "CZK")];
const kindOf = (b: ReturnType<typeof boxBooked>, kind: string) => b.costs.find((c) => c.kind === kind)!;

describe("what is invoiced of a box (Test Council S2-01)", () => {
  // This test used to accrue the whole box here (1,840 EUR): the Master Job's estimates were on no other list then. They are
  // on Accounts Payable's Expected since 24 Dec 2026, so the same costs were accrued on both lists.
  it("is not an estimate typed on the Master Job and processed to the houses: nothing is invoiced, and Accounts Payable's Expected accrues it", () => {
    const b = boxBooked(box(PILOT), mj(line("ocean", 1850, "USD"), line("destination", 9000, "CZK")), [], RATES);
    expect(b.read).toBe(true);
    expect(kindOf(b, "ocean")).toMatchObject({ source: "master_job", state: "not_invoiced", booked: [], estimatedOnMasterJob: [{ currency: "USD", amount: 1850 }], onExpected: [{ currency: "USD", amount: 1850 }], toAccrue: [] });
    expect(kindOf(b, "destination")).toMatchObject({ state: "not_invoiced", onExpected: [{ currency: "CZK", amount: 9000 }], toAccrue: [] });
    expect(b.totals.booked).toEqual({ czk: 0, eur: 0 });
    expect(b.totals.onExpected).toEqual({ czk: 46000, eur: 1840 });
    expect(b.totals.toAccrue).toEqual({ czk: 0, eur: 0 });
  });

  it("is the carrier's invoice on the Master Job's own line, whether or not the split was processed again since", () => {
    // The invoice was typed on the Master Job only: the houses' shares still carry the estimate, and a house already
    // invoiced to its customer never gets it - neither is read.
    const b = boxBooked(box(PILOT), mj(line("ocean", 1850, "USD", true), line("destination", 9000, "CZK")), [], RATES);
    expect(kindOf(b, "ocean")).toMatchObject({ state: "invoiced", booked: [{ currency: "USD", amount: 1850 }], toAccrue: [], variance: { czk: 0, eur: 0 } });
    expect(kindOf(b, "destination")).toMatchObject({ state: "not_invoiced", onExpected: [{ currency: "CZK", amount: 9000 }], toAccrue: [] });
  });

  it("leaves the Master Job's extras out: invoiced demurrage is no part of the box's invoices", () => {
    // The extra still an estimate is on Expected too, and takes nothing off the box: it is no box cost.
    const b = boxBooked(box([cost("ocean", 2000)]), mj(line("extra", 800, "EUR", true), line("extra", 500)), [], RATES);
    expect(kindOf(b, "ocean")).toMatchObject({ state: "not_invoiced", onExpected: [], toAccrue: [{ currency: "EUR", amount: 2000 }] });
    expect(b.totals.booked.czk).toBe(0);
    expect(b.totals.onExpected).toEqual({ czk: 0, eur: 0 });
    expect(b.extras).toEqual({ booked: [{ currency: "EUR", amount: 800 }], estimated: [{ currency: "EUR", amount: 500 }] });
  });

  it("is read from the shipments' own lines of a cost the Master Job has no line of, and those are only said beside one it has", () => {
    // No Master Job: the houses' own ocean freight is where it is invoiced.
    const own = boxBooked(box([cost("ocean", 2000)]), NONE, [line("ocean", 1200, "EUR", true), line("ocean", 800, "EUR", true)], RATES);
    expect(kindOf(own, "ocean")).toMatchObject({ source: "own", state: "invoiced", booked: [{ currency: "EUR", amount: 2000 }], alsoOwn: [] });
    // A Master Job with the cost: the houses' quote copies are named as maybe entered twice, and not read as invoiced.
    const twice = boxBooked(box([cost("ocean", 2000)]), mj(line("ocean", 2000, "EUR", true)), [line("ocean", 1700)], RATES);
    expect(kindOf(twice, "ocean")).toMatchObject({ source: "master_job", state: "invoiced", booked: [{ currency: "EUR", amount: 2000 }], alsoOwn: [{ currency: "EUR", amount: 1700 }], variance: { czk: 0, eur: 0 } });
    expect(twice.totals.alsoOwn).toEqual({ czk: 42500, eur: 1700 });
  });

  it("takes the shipments' own estimates off what is to accrue: Accounts Payable's Expected list accrues them already", () => {
    const b = boxBooked(box([cost("ocean", 2000)]), NONE, [line("ocean", 1700)], RATES);
    expect(kindOf(b, "ocean")).toMatchObject({ source: "own", state: "not_invoiced", onExpected: [{ currency: "EUR", amount: 1700 }], toAccrue: [{ currency: "EUR", amount: 300 }] });
    // Estimates on the Master Job too (freight entered twice): Expected holds both, nothing is left here, and it is named.
    const both = boxBooked(box([cost("ocean", 2000)]), mj(line("ocean", 2000)), [line("ocean", 1700)], RATES);
    expect(kindOf(both, "ocean")).toMatchObject({ state: "not_invoiced", onExpected: [{ currency: "EUR", amount: 3700 }], toAccrue: [], alsoOwn: [{ currency: "EUR", amount: 1700 }] });
  });

  it("leaves a cost only the Master Job has an estimate of to Accounts Payable's Expected list, which accrues it", () => {
    const b = boxBooked(box([cost("ocean", 1850, "USD")]), mj(line("ocean", 1850, "USD", true), line("destination", 9000, "CZK")), [], RATES);
    expect(kindOf(b, "destination")).toMatchObject({ state: "not_invoiced", accruedAtMasterJob: true, onExpected: [{ currency: "CZK", amount: 9000 }], toAccrue: [], notSet: [1] });
    expect(kindOf(b, "origin")).toMatchObject({ state: "not_set", toAccrue: [] });
  });

  it("is not judged when the Master Job's lines or the shipments' money could not be read", () => {
    expect(boxBooked(box(PILOT), null, [], RATES)).toMatchObject({ read: false, costs: [] });
    expect(boxBooked(box(PILOT), mj(), null, RATES)).toMatchObject({ read: false, masterJobId: "mj-1", costs: [] });
  });
});

describe("each box cost judged by itself (Test Council S2-04)", () => {
  it("accrues nothing of an invoiced cost: an invoice lower than its estimate is a variance, never 'accrue the rest'", () => {
    const b = boxBooked(box([cost("ocean", 1850, "USD")]), mj(line("ocean", 1800, "USD", true)), [], RATES);
    expect(kindOf(b, "ocean")).toMatchObject({ state: "invoiced", toAccrue: [], variance: { czk: -1000, eur: -40 } });
    expect(b.totals.variance).toEqual({ czk: -1000, eur: -40 });
  });

  it("shows no difference for an invoice equal to its estimate, whatever the rates did: both sides at the estimate's rates", () => {
    const b = boxBooked(box([cost("ocean", 1850, "USD")]), mj(line("ocean", 1850, "USD", true)), [], RATES);
    expect(kindOf(b, "ocean").variance).toEqual({ czk: 0, eur: 0 });
  });

  it("leaves what is still an estimate on the Master Job of a partly invoiced cost to Accounts Payable's Expected list", () => {
    // Destination: the haulier's invoice is in, the CFS agent's is not.
    const b = boxBooked(box(PILOT), mj(line("ocean", 1850, "USD", true), line("destination", 3000, "CZK", true), line("destination", 6500, "CZK")), [], RATES);
    expect(kindOf(b, "destination")).toMatchObject({ state: "part", booked: [{ currency: "CZK", amount: 3000 }], onExpected: [{ currency: "CZK", amount: 6500 }], toAccrue: [], variance: null });
    expect(b.totals.onExpected).toEqual({ czk: 6500, eur: 260 });
    expect(b.totals.toAccrue).toEqual({ czk: 0, eur: 0 });
  });

  it("says no difference for a cost invoiced while a container has no estimate of it: the invoice may cover that one too", () => {
    const b = boxBooked(box([cost("ocean", 1850, "USD", 1)], 2), mj(line("ocean", 3700, "USD", true)), [], RATES);
    expect(kindOf(b, "ocean")).toMatchObject({ state: "invoiced", notSet: [2], variance: null });
  });

  it("names an amount in a currency with no rate and leaves it out of the CZK figures, never at 1", () => {
    const b = boxBooked(box([cost("ocean", 1000, "GBP")]), mj(line("ocean", 1000, "GBP", true)), [], RATES);
    expect(b.missingCurrencies).toEqual(["GBP"]);
    expect(kindOf(b, "ocean")).toMatchObject({ booked: [{ currency: "GBP", amount: 1000 }], bookedValue: null, variance: null });
  });
});

// Review money M1: a cost whose invoices are far below its estimate was "invoiced in full, nothing to accrue", so the
// rest of it - the container whose invoice had not come, the supplier who had not invoiced yet - was accrued nowhere.
describe("an invoice far below its estimate (Review money M1)", () => {
  // WEEK 48: two 40' HC, each with Origin 0, Ocean Freight 1,850 USD and Destination 9,000 CZK.
  const TWO = [cost("origin", 0, "CZK", 1), cost("ocean", 1850, "USD", 1), cost("destination", 9000, "CZK", 1), cost("origin", 0, "CZK", 2), cost("ocean", 1850, "USD", 2), cost("destination", 9000, "CZK", 2)];

  it("accrues the container whose invoice has not come: one 1,850 USD invoice of a 2 x 1,850 USD estimate", () => {
    const b = boxBooked(box(TWO, 2), mj(line("ocean", 1850, "USD", true), line("destination", 18000, "CZK", true)), [], RATES);
    expect(kindOf(b, "ocean")).toMatchObject({ state: "part", booked: [{ currency: "USD", amount: 1850 }], shortBy: [{ currency: "USD", amount: 1850 }], toAccrue: [{ currency: "USD", amount: 1850 }], variance: null });
    // Destination is invoiced at its estimate: nothing of it is accrued, no difference.
    expect(kindOf(b, "destination")).toMatchObject({ state: "invoiced", shortBy: [], toAccrue: [], variance: { czk: 0, eur: 0 } });
    expect(b.totals.toAccrue).toEqual({ czk: 37000, eur: 1480 });
    expect(b.totals.variance).toEqual({ czk: 0, eur: 0 });
  });

  it("accrues the supplier who has not invoiced: Destination estimated at 9,000 CZK with only the haulier's 1,250 CZK in", () => {
    const b = boxBooked(box(PILOT), mj(line("ocean", 1850, "USD", true), line("destination", 1250, "CZK", true)), [], RATES);
    expect(kindOf(b, "destination")).toMatchObject({ state: "part", booked: [{ currency: "CZK", amount: 1250 }], shortBy: [{ currency: "CZK", amount: 7750 }], toAccrue: [{ currency: "CZK", amount: 7750 }], variance: null });
    expect(kindOf(b, "ocean")).toMatchObject({ state: "invoiced", toAccrue: [] });
    expect(b.totals.toAccrue).toEqual({ czk: 7750, eur: 310 });
  });

  it("keeps a smaller difference a variance only: a quarter below, or less than three quarters of a container short", () => {
    // 6,750 CZK of 9,000 is exactly a quarter below: a price, not a missing invoice.
    const quarter = boxBooked(box([cost("destination", 9000, "CZK")]), mj(line("destination", 6750, "CZK", true)), [], RATES);
    expect(kindOf(quarter, "destination")).toMatchObject({ state: "invoiced", shortBy: [], toAccrue: [], variance: { czk: -2250, eur: -90 } });
    // Four containers of 1,000 EUR: 3,300 EUR in is 700 EUR short, under three quarters of one container's estimate.
    const four = [1, 2, 3, 4].map((no) => cost("ocean", 1000, "EUR", no));
    expect(kindOf(boxBooked(box(four, 4), mj(line("ocean", 3300, "EUR", true)), [], RATES), "ocean")).toMatchObject({ state: "invoiced", shortBy: [], variance: { czk: -17500, eur: -700 } });
    // 3,200 EUR in is 800 EUR short - most of one container's - though only a fifth below the estimate: one invoice is still to come.
    expect(kindOf(boxBooked(box(four, 4), mj(line("ocean", 3200, "EUR", true)), [], RATES), "ocean")).toMatchObject({ state: "part", shortBy: [{ currency: "EUR", amount: 800 }], toAccrue: [{ currency: "EUR", amount: 800 }] });
  });

  it("says the shortfall in CZK at the estimate's rates when the invoices are in another currency, and needs no rate when they share one", () => {
    // 1,850 USD is 37,000 CZK at the estimate's rates; 20,000 CZK came.
    expect(kindOf(boxBooked(box([cost("ocean", 1850, "USD")]), mj(line("ocean", 20000, "CZK", true)), [], RATES), "ocean")).toMatchObject({ state: "part", shortBy: [{ currency: "CZK", amount: 17000 }] });
    // In GBP, which has no rate: compared in GBP all the same.
    expect(kindOf(boxBooked(box([cost("ocean", 1000, "GBP")]), mj(line("ocean", 500, "GBP", true)), [], RATES), "ocean")).toMatchObject({ state: "part", shortBy: [{ currency: "GBP", amount: 500 }] });
    // A GBP estimate against a CZK invoice cannot be valued: not judged short, and GBP is named.
    const unvalued = boxBooked(box([cost("ocean", 1000, "GBP")]), mj(line("ocean", 5000, "CZK", true)), [], RATES);
    expect(kindOf(unvalued, "ocean")).toMatchObject({ state: "invoiced", shortBy: [] });
    expect(unvalued.missingCurrencies).toEqual(["GBP"]);
  });

  it("accrues nothing twice: what Accounts Payable's Expected list accrues of the shortfall is taken off it", () => {
    // The houses' own 500 USD estimate of the ocean freight is on Expected: 1,350 USD of the 1,850 USD short is left here.
    const b = boxBooked(box(TWO, 2), mj(line("ocean", 1850, "USD", true), line("destination", 18000, "CZK", true)), [line("ocean", 500, "USD")], RATES);
    expect(kindOf(b, "ocean")).toMatchObject({ state: "part", shortBy: [{ currency: "USD", amount: 1850 }], onExpected: [{ currency: "USD", amount: 500 }], toAccrue: [{ currency: "USD", amount: 1350 }] });
    // No Master Job: the houses' own invoices are in for 1,200 EUR and their 800 EUR estimate is on Expected - all the rest.
    const own = boxBooked(box([cost("ocean", 2000)]), NONE, [line("ocean", 1200, "EUR", true), line("ocean", 800)], RATES);
    expect(kindOf(own, "ocean")).toMatchObject({ source: "own", state: "part", shortBy: [{ currency: "EUR", amount: 800 }], toAccrue: [], variance: null });
  });

  it("is never short at or above the estimate, nor for a cost estimated at 0", () => {
    expect(kindOf(boxBooked(box([cost("ocean", 1850, "USD")]), mj(line("ocean", 1900, "USD", true)), [], RATES), "ocean")).toMatchObject({ state: "invoiced", shortBy: [] });
    expect(kindOf(boxBooked(box(PILOT), mj(line("origin", 0, "CZK", true)), [], RATES), "origin")).toMatchObject({ state: "invoiced", shortBy: [], variance: { czk: 0, eur: 0 } });
  });
});

// Mock test sheet of system-31, fault 1: the Master Job's costs with no invoice were accrued on Accounts Payable's Expected
// list and in this month-end list both. What the two lists accrue together is what is checked here.
describe("a cost on Accounts Payable's Expected list and on this one (28 Dec 2026)", () => {
  /** What the two lists accrue of a cost together, in CZK at the estimate's rates. */
  const together = (b: ReturnType<typeof boxBooked>, kind: string) => {
    const c = kindOf(b, kind);
    return valueOf([...c.onExpected, ...c.toAccrue], RATES).value.czk;
  };

  it("is accrued once in all, wherever its estimate is typed: the sailing, the Master Job, a shipment, or some of each", () => {
    const sailing = box([cost("ocean", 2000)]);
    const cases = [
      boxBooked(sailing, NONE, [], RATES),
      boxBooked(sailing, mj(), [], RATES),
      boxBooked(sailing, mj(line("ocean", 2000)), [], RATES),
      boxBooked(sailing, mj(line("ocean", 1200)), [], RATES),
      boxBooked(sailing, NONE, [line("ocean", 1700)], RATES),
      boxBooked(sailing, mj(line("ocean", 1200)), [line("ocean", 800)], RATES),
      // In another currency: 1,000 USD is 20,000 CZK of the 50,000.
      boxBooked(sailing, mj(line("ocean", 1000, "USD")), [], RATES),
      // Only on the Master Job.
      boxBooked(box([]), mj(line("ocean", 2000)), [], RATES),
    ];
    expect(cases.map((b) => together(b, "ocean"))).toEqual(cases.map(() => 50000));
  });

  it("leaves here only what the sailing estimates above its Master Job, never less than nothing", () => {
    const sailing = box([cost("ocean", 2000)]);
    expect(kindOf(boxBooked(sailing, mj(line("ocean", 1200)), [], RATES), "ocean")).toMatchObject({ state: "not_invoiced", onExpected: [{ currency: "EUR", amount: 1200 }], toAccrue: [{ currency: "EUR", amount: 800 }] });
    // Estimated higher on the Master Job: Expected accrues that, nothing here.
    expect(kindOf(boxBooked(sailing, mj(line("ocean", 2500)), [], RATES), "ocean")).toMatchObject({ onExpected: [{ currency: "EUR", amount: 2500 }], toAccrue: [] });
    // Another cost's estimate on the Master Job takes nothing off this one.
    expect(kindOf(boxBooked(sailing, mj(line("destination", 2000)), [], RATES), "ocean")).toMatchObject({ onExpected: [], toAccrue: [{ currency: "EUR", amount: 2000 }] });
  });

  it("follows a credit expected on the Master Job: Expected accrues 1,800 EUR of the 2,000 EUR, the rest is here", () => {
    const b = boxBooked(box([cost("ocean", 2000)]), mj(line("ocean", 2000), line("ocean", -200)), [], RATES);
    expect(kindOf(b, "ocean")).toMatchObject({ onExpected: [{ currency: "EUR", amount: 1800 }], toAccrue: [{ currency: "EUR", amount: 200 }] });
  });

  it("takes an estimate in a currency with no rate off nothing, and names the currency", () => {
    const b = boxBooked(box([cost("ocean", 2000)]), mj(line("ocean", 1000, "GBP")), [], RATES);
    expect(kindOf(b, "ocean")).toMatchObject({ onExpected: [{ currency: "GBP", amount: 1000 }], toAccrue: [{ currency: "EUR", amount: 2000 }] });
    expect(b.missingCurrencies).toEqual(["GBP"]);
  });
});

describe("the pieces of the rule", () => {
  it("adds amounts up by currency, an invoice of 0 kept", () => {
    expect(byCurrency([{ currency: "USD", amount: 10 }, { currency: "CZK", amount: 0 }, { currency: "USD", amount: 5.555 }])).toEqual([{ currency: "CZK", amount: 0 }, { currency: "USD", amount: 15.56 }]);
  });

  it("values amounts at the estimate's rates, naming those with none", () => {
    expect(valueOf([{ currency: "USD", amount: 100 }, { currency: "CZK", amount: 500 }, { currency: "CNY", amount: 50 }], RATES)).toEqual({ value: { czk: 2500, eur: 100 }, missing: ["CNY"] });
    expect(valueOf([{ currency: "CZK", amount: 500 }], null)).toEqual({ value: { czk: 500, eur: null }, missing: [] });
  });

  it("takes what Expected accrues off in its own currency first, the rest at the rates, never below 0", () => {
    expect(netOf([{ currency: "USD", amount: 1850 }], [{ currency: "USD", amount: 1000 }], RATES).left).toEqual([{ currency: "USD", amount: 850 }]);
    // 1,000 EUR is 25,000 CZK, which is 1,250 USD at these rates.
    expect(netOf([{ currency: "USD", amount: 1850 }], [{ currency: "EUR", amount: 1000 }], RATES).left).toEqual([{ currency: "USD", amount: 600 }]);
    expect(netOf([{ currency: "USD", amount: 1850 }], [{ currency: "EUR", amount: 5000 }], RATES).left).toEqual([]);
    expect(netOf([{ currency: "USD", amount: 1850 }], [{ currency: "CNY", amount: 100 }], RATES)).toEqual({ left: [{ currency: "USD", amount: 1850 }], notValued: ["CNY"] });
  });

  // Review money minor 1: this test used to read the Master Job some of the shipments are in although others are in none
  // ("mj-2" of mj-2, none, mj-2). Every counted shipment must be in it now, and it must be no other sailing's own.
  it("reads the sailing's own Master Job, else the one all its shipments are in", () => {
    const NO_OWNER = new Set<string>();
    expect(masterJobOfSailing({ masterJobId: "mj-1" }, [{ masterJobId: "mj-2" }], new Set(["mj-1"]))).toEqual({ id: "mj-1", leftOut: null });
    expect(masterJobOfSailing({ masterJobId: null }, [{ masterJobId: "mj-2" }, { masterJobId: "mj-2" }], NO_OWNER)).toEqual({ id: "mj-2", leftOut: null });
    expect(masterJobOfSailing({ masterJobId: null }, [{ masterJobId: "mj-2" }, { masterJobId: "mj-3" }], NO_OWNER)).toEqual({ id: null, leftOut: "not_all" });
    expect(masterJobOfSailing({ masterJobId: null }, [], NO_OWNER)).toEqual({ id: null, leftOut: null });
    expect(masterJobOfSailing({ masterJobId: null }, [{ masterJobId: null }], NO_OWNER)).toEqual({ id: null, leftOut: null });
  });

  it("never reads another sailing's Master Job, nor one some of its shipments are not in, and says why (Review money minor 1)", () => {
    // WEEK 49 has no Master Job yet; one house was rolled on to it from WEEK 48 still on WEEK 48's Master Job: reading it
    // would take WEEK 48's invoices as WEEK 49's and cancel its accrual, and they would count for both.
    expect(masterJobOfSailing({ masterJobId: null }, [{ masterJobId: "mj-48" }], new Set(["mj-48"]))).toEqual({ id: null, leftOut: "other_sailing" });
    expect(masterJobOfSailing({ masterJobId: null }, [{ masterJobId: "mj-48" }, { masterJobId: null }], new Set(["mj-48"]))).toEqual({ id: null, leftOut: "other_sailing" });
    // A Master Job made for the box and never linked to the sailing, but one of its houses is in none.
    expect(masterJobOfSailing({ masterJobId: null }, [{ masterJobId: "mj-2" }, { masterJobId: null }, { masterJobId: "mj-2" }], new Set())).toEqual({ id: null, leftOut: "not_all" });
    // The box is then read with no Master Job: its estimate is accrued in full, and it says why.
    const b = boxBooked(box(PILOT), { id: null, lines: [], leftOut: "other_sailing" }, [], RATES);
    expect(b).toMatchObject({ read: true, masterJobId: null, masterJobLeftOut: "other_sailing" });
    expect(b.totals.toAccrue).toEqual({ czk: 46000, eur: 1840 });
    expect(boxBooked(box(PILOT), mj(), [], RATES).masterJobLeftOut).toBeNull();
  });

  it("gathers the counted shipments' own lines, and none when one's money is not known", () => {
    const money = new Map([["a", { ownBoxLines: [line("ocean", 100)] }], ["b", {}]]);
    expect(ownLinesOf([{ id: "a" }, { id: "b" }], money)).toEqual([line("ocean", 100)]);
    expect(ownLinesOf([{ id: "a" }, { id: "c" }], money)).toBeNull();
    expect(ownLinesOf([{ id: "a" }], null)).toBeNull();
  });
});

// Review 2 money: the shortfall rule beside the houses' own invoices and with no rates, and a Master Job whose owner could
// not be read.
describe("the shortfall beside the houses' invoices and the rates (Review 2 money minors 1, 2)", () => {
  const TWO = [1, 2].flatMap((no) => [cost("origin", 0, "CZK", no), cost("ocean", 1850, "USD", no), cost("destination", 9000, "CZK", no)]);
  const DESTINATION_IN = line("destination", 18000, "CZK", true);

  // Minor 1: container 2's carrier invoice was booked on a house; the list accrued its 1,850 USD a second time.
  it("counts a house's invoiced own line toward the cost's invoices when the Master Job's alone fall short: nothing accrued twice", () => {
    const b = boxBooked(box(TWO, 2), mj(line("ocean", 1850, "USD", true), DESTINATION_IN), [line("ocean", 1850, "USD", true)], RATES);
    expect(kindOf(b, "ocean")).toMatchObject({ state: "invoiced", booked: [{ currency: "USD", amount: 3700 }], ownInvoiced: [{ currency: "USD", amount: 1850 }], shortBy: [], toAccrue: [], variance: { czk: 0, eur: 0 }, alsoOwn: [] });
    expect(b.totals.toAccrue).toEqual({ czk: 0, eur: 0 });
    // Only 500 USD of it on a house: what is still short is accrued, less the houses' estimate on Accounts Payable's Expected.
    const part = boxBooked(box(TWO, 2), mj(line("ocean", 1850, "USD", true), DESTINATION_IN), [line("ocean", 500, "USD", true), line("ocean", 600, "USD")], RATES);
    expect(kindOf(part, "ocean")).toMatchObject({ state: "part", ownInvoiced: [{ currency: "USD", amount: 500 }], shortBy: [{ currency: "USD", amount: 1350 }], onExpected: [{ currency: "USD", amount: 600 }], toAccrue: [{ currency: "USD", amount: 750 }] });
  });

  it("leaves a house's invoiced line beside a Master Job invoiced in full as maybe entered twice, never counted (Test Council S2-03)", () => {
    const b = boxBooked(box(TWO, 2), mj(line("ocean", 3700, "USD", true), DESTINATION_IN), [line("ocean", 1850, "USD", true)], RATES);
    expect(kindOf(b, "ocean")).toMatchObject({ state: "invoiced", booked: [{ currency: "USD", amount: 3700 }], ownInvoiced: [], variance: { czk: 0, eur: 0 }, alsoOwn: [{ currency: "USD", amount: 1850 }] });
  });

  // Minor 2: a USD estimate against a CZK invoice could not be valued while the rates were not read: the cost read
  // "invoiced", with no difference, and the box left the list without a word.
  it("marks a cost whose invoices cannot be set against its estimate for want of a rate: it may be short, nothing is accrued", () => {
    const stored = [cost("origin", 0, "CZK"), cost("ocean", 1850, "USD"), cost("destination", 9000, "CZK")];
    const lines = mj(line("ocean", 20000, "CZK", true), line("destination", 9000, "CZK", true));
    const notRead = boxBooked(boxCostsOf(1, stored, null, "2026-11-03"), lines, [], null);
    expect(kindOf(notRead, "ocean")).toMatchObject({ state: "invoiced", unvalued: true, shortBy: [], toAccrue: [], variance: null });
    expect(kindOf(notRead, "destination")).toMatchObject({ state: "invoiced", unvalued: false });
    // With the rates read it is judged: 20,000 CZK of about 37,000.
    expect(kindOf(boxBooked(box(stored), lines, [], RATES), "ocean")).toMatchObject({ state: "part", unvalued: false, shortBy: [{ currency: "CZK", amount: 17000 }] });
  });

  // Review 2 money M2 (the owner's answer "Yes, add the tick"): a manager's "All invoices are in" of a box cost.
  describe("a manager's \"All invoices are in\" (Review 2 money M2)", () => {
    const tick = (kind: "origin" | "ocean" | "destination", invoiced: { currency: string; amount: number }[]) => ({ kind, invoiced, byName: "Jana Nová", at: "2026-11-27T09:00:00.000Z" });
    const ONE_IN = mj(line("ocean", 1850, "USD", true), DESTINATION_IN);

    it("counts a short cost as invoiced in full while it holds: nothing of it accrued, its difference a difference only", () => {
      const b = boxBooked(box(TWO, 2), ONE_IN, [], RATES, [tick("ocean", [{ currency: "USD", amount: 1850 }])]);
      expect(kindOf(b, "ocean")).toMatchObject({
        state: "invoiced",
        shortBy: [],
        toAccrue: [],
        variance: { czk: -37000, eur: -1480 },
        invoicesIn: { byName: "Jana Nová", at: "2026-11-27T09:00:00.000Z", invoiced: [{ currency: "USD", amount: 1850 }], lapsed: false },
      });
      expect(b.totals.toAccrue).toEqual({ czk: 0, eur: 0 });
      expect(b.totals.variance).toEqual({ czk: -37000, eur: -1480 });
    });

    it("counts a cost with an estimate still on its Master Job as invoiced once ticked, and keeps that estimate named: Accounts Payable's Expected accrues it", () => {
      const lines = mj(line("ocean", 1850, "USD", true), line("destination", 3000, "CZK", true), line("destination", 6500, "CZK"));
      expect(kindOf(boxBooked(box(PILOT), lines, [], RATES), "destination")).toMatchObject({ state: "part", onExpected: [{ currency: "CZK", amount: 6500 }], toAccrue: [] });
      const ticked = boxBooked(box(PILOT), lines, [], RATES, [tick("destination", [{ currency: "CZK", amount: 3000 }])]);
      expect(kindOf(ticked, "destination")).toMatchObject({ state: "invoiced", onExpected: [{ currency: "CZK", amount: 6500 }], toAccrue: [], variance: { czk: -6000, eur: -240 }, invoicesIn: { lapsed: false } });
    });

    it("does not hold again once it lapsed, the same invoices or not (owner's decision, 29 Dec 2026)", () => {
      const lapsed = [{ ...tick("ocean", [{ currency: "USD", amount: 1850 }]), lapsed: true }];
      expect(kindOf(boxBooked(box(TWO, 2), ONE_IN, [], RATES, lapsed), "ocean")).toMatchObject({ state: "part", toAccrue: [{ currency: "USD", amount: 1850 }], invoicesIn: { lapsed: true } });
    });

    it("neither counts nor lapses while its Master Job is not read for the box - a shipment linked and not on it yet - and counts again after", () => {
      const ticked = [tick("ocean", [{ currency: "USD", amount: 1850 }])];
      const leftOut = kindOf(boxBooked(box(TWO, 2), { id: null, lines: [], leftOut: "not_all" }, [], RATES, ticked), "ocean");
      expect(leftOut).toMatchObject({ state: "not_invoiced", booked: [], invoicesIn: { lapsed: false } });
      expect(kindOf(boxBooked(box(TWO, 2), ONE_IN, [], RATES, ticked), "ocean")).toMatchObject({ state: "invoiced", invoicesIn: { lapsed: false } });
      // One that lapsed before stays so.
      expect(kindOf(boxBooked(box(TWO, 2), { id: null, lines: [], leftOut: "not_all" }, [], RATES, [{ ...ticked[0]!, lapsed: true }]), "ocean").invoicesIn).toMatchObject({ lapsed: true });
    });

    it("does not lapse for want of a rate: a house's own invoice counts as it did when it was ticked", () => {
      const lines = mj(line("ocean", 1000, "USD", true), DESTINATION_IN);
      const own = [line("ocean", 20000, "CZK", true)];
      const both = [{ currency: "CZK", amount: 20000 }, { currency: "USD", amount: 1000 }];
      expect(kindOf(boxBooked(box(TWO, 2), lines, own, RATES), "ocean").booked).toEqual(expect.arrayContaining(both));
      const ticked = [tick("ocean", both)];
      expect(kindOf(boxBooked(box(TWO, 2), lines, own, RATES, ticked), "ocean")).toMatchObject({ state: "invoiced", invoicesIn: { lapsed: false } });
      expect(kindOf(boxBooked(boxCostsOf(2, TWO, null, "2026-11-03"), lines, own, null, ticked), "ocean")).toMatchObject({ state: "invoiced", booked: expect.arrayContaining(both), invoicesIn: { lapsed: false } });
      // Really changed, it lapses with no rate too.
      expect(kindOf(boxBooked(boxCostsOf(2, TWO, null, "2026-11-03"), lines, [line("ocean", 21000, "CZK", true)], null, ticked), "ocean")).toMatchObject({ invoicesIn: { lapsed: true } });
    });

    it("lapses when an invoice is added, taken off or changed since, and the cost is judged again", () => {
      const ticked = [tick("ocean", [{ currency: "USD", amount: 1850 }])];
      // A second invoice of 500 USD came: 1,350 USD is still short.
      const added = boxBooked(box(TWO, 2), mj(line("ocean", 1850, "USD", true), line("ocean", 500, "USD", true), DESTINATION_IN), [], RATES, ticked);
      expect(kindOf(added, "ocean")).toMatchObject({ state: "part", shortBy: [{ currency: "USD", amount: 1350 }], toAccrue: [{ currency: "USD", amount: 1350 }], invoicesIn: { lapsed: true } });
      // The invoice was taken off, its line an estimate again: nothing of it is invoiced, Expected accrues it all.
      const gone = boxBooked(box(TWO, 2), mj(line("ocean", 3700, "USD"), DESTINATION_IN), [], RATES, ticked);
      expect(kindOf(gone, "ocean")).toMatchObject({ state: "not_invoiced", onExpected: [{ currency: "USD", amount: 3700 }], toAccrue: [], invoicesIn: { lapsed: true } });
      // Its line deleted from the Master Job: on no other list, the whole estimate is to accrue here.
      expect(kindOf(boxBooked(box(TWO, 2), mj(DESTINATION_IN), [], RATES, ticked), "ocean")).toMatchObject({ state: "not_invoiced", onExpected: [], toAccrue: [{ currency: "USD", amount: 3700 }], invoicesIn: { lapsed: true } });
      // The same invoice in another currency is another invoice.
      expect(kindOf(boxBooked(box(TWO, 2), mj(line("ocean", 37000, "CZK", true), DESTINATION_IN), [], RATES, ticked), "ocean")).toMatchObject({ invoicesIn: { lapsed: true } });
    });

    it("accrues again once taken back, and does nothing for another cost", () => {
      // Undo: no tick - what it is short by is accrued again.
      expect(kindOf(boxBooked(box(TWO, 2), ONE_IN, [], RATES, []), "ocean")).toMatchObject({ state: "part", toAccrue: [{ currency: "USD", amount: 1850 }] });
      expect(kindOf(boxBooked(box(TWO, 2), ONE_IN, [], RATES), "ocean").invoicesIn).toBeUndefined();
      // A tick of Destination Costs leaves Ocean Freight as it is.
      const other = boxBooked(box(TWO, 2), ONE_IN, [], RATES, [tick("destination", [{ currency: "CZK", amount: 18000 }])]);
      expect(kindOf(other, "ocean")).toMatchObject({ state: "part", toAccrue: [{ currency: "USD", amount: 1850 }] });
      expect(kindOf(other, "ocean").invoicesIn).toBeUndefined();
    });

    it("compares the invoices currency by currency, to the cent", () => {
      expect(sameAmounts([{ currency: "USD", amount: 1850 }, { currency: "CZK", amount: 1250.1 }], [{ currency: "CZK", amount: 1250.1 }, { currency: "USD", amount: 1850.0 }])).toBe(true);
      expect(sameAmounts([{ currency: "USD", amount: 1850 }], [{ currency: "USD", amount: 1850.01 }])).toBe(false);
      expect(sameAmounts([{ currency: "USD", amount: 1850 }], [])).toBe(false);
    });
  });

  // When whose Master Jobs they are could not be read (Review money minor 1's read failing), only the boxes that needed it are not judged.
  it("does not judge a box whose Master Job could not be told, and says so", () => {
    expect(masterJobOfSailing({ masterJobId: null }, [{ masterJobId: "mj-2" }], null)).toEqual({ id: null, leftOut: "not_read" });
    // Its own Master Job, or none on its shipments, needs no such read.
    expect(masterJobOfSailing({ masterJobId: "mj-1" }, [{ masterJobId: "mj-2" }], null)).toEqual({ id: "mj-1", leftOut: null });
    expect(masterJobOfSailing({ masterJobId: null }, [{ masterJobId: null }], null)).toEqual({ id: null, leftOut: null });
    expect(boxBooked(box(PILOT), { id: null, lines: [], leftOut: "not_read" }, [], RATES)).toMatchObject({ read: false, masterJobLeftOut: "not_read", costs: [] });
  });
});

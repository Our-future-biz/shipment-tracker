import { describe, expect, it } from "vitest";
import { estimateMeetsBooked, departureMovedSinceCosts, checksSummary, earningsChecks, unpricedShipments, lead, breakEvenWords, profitGlance, unsoldWords, profitProvisional, amountWords, boxCostWords, boxRateWords, changeWords, earningsNotes, floorWords, trendArrow, trendWords, earningsWarnings, invoicedHint, marginWords, sailingProfitOf, type BoxCostChange, type EarningsAmount, type EarningsRow, type SailingBoxCosts, type SailingEarnings } from "./earnings";
// The server's own reading of a sailing's profit (shipments lib/coLoadingEarnings): pure, so it runs here
// beside the header's copy, and the two cannot drift apart unseen.
import { sailingProfit as serverSailingProfit } from "../../../../../api/services/shipments/lib/coLoadingEarnings";

const amt = (czk: number, eur: number | null = czk / 25): EarningsAmount => ({ czk, eur });
const row = (more: Partial<EarningsRow> = {}): EarningsRow => ({
  shipmentId: "00000000-0000-4000-8000-000000000001",
  jobNumber: "CZLCL00000001",
  customer: "Alfa s.r.o.",
  status: "active",
  counted: true,
  freightTons: 2,
  moneyKnown: true,
  selling: amt(25000),
  invoiced: amt(0),
  inland: amt(5000),
  other: amt(0),
  beforeBox: amt(20000),
  ownBox: amt(0),
  masterJob: amt(0),
  boxShare: null,
  profit: null,
  noShare: false,
  cargoGap: null,
  cargoImplausible: false,
  odd: null,
  handRoadLines: 0,
  noSelling: false,
  untickedLines: 0,
  unrecognisedLines: 0,
  missingCurrencies: [],
  inMasterJob: false,
  ...more,
});
const box = (more: Partial<SailingBoxCosts> = {}): SailingBoxCosts => ({
  set: false,
  containers: [{ containerNo: 1, lines: [], total: amt(0) }],
  total: amt(0),
  eurRate: 25,
  rateDate: null,
  departureDate: null,
  rateProvisional: true,
  ratesNotRead: false,
  missingCurrencies: [],
  notSet: [],
  ignoredContainers: [],
  ...more,
});
const earnings = (more: Partial<SailingEarnings> = {}, notes: Partial<SailingEarnings["notes"]> = {}): SailingEarnings => ({
  moneyKnown: true,
  complete: true,
  totals: { shipments: 1, freightTons: 2, selling: amt(25000), invoiced: amt(10000), inland: amt(5000), other: amt(0), beforeBox: amt(20000), ownBox: amt(0), masterJob: amt(0), passedOn: amt(0), boxCosts: null, profit: null, marginPct: null },
  boxCosts: box(),
  boxUnshared: false,
  breakEven: null,
  breakEvenWaitsFor: 0,
  unsold: null,
  notes: { noSelling: 0, unticked: 0, ownBox: 0, inMasterJob: 0, unrecognised: 0, noShare: 0, cargoGap: 0, cargoImplausible: 0, odd: 0, handRoad: 0, missingCurrencies: [], ...notes },
  notCounted: 0,
  notCountedSelling: amt(0),
  notCountedCosts: amt(0),
  rows: [row()],
  ...more,
});

describe("an amount on the Earnings tab", () => {
  it("is in EUR with CZK underneath", () => {
    expect(amountWords(amt(25000))).toEqual({ main: "1,000.00 EUR", under: "25,000.00 CZK" });
  });
  it("is in CZK alone when no EUR rate is known", () => {
    expect(amountWords(amt(25000, null))).toEqual({ main: "25,000.00 CZK", under: null });
  });
});

describe("the warnings above the earnings", () => {
  it("are none when nothing is off", () => {
    expect(earningsWarnings(earnings())).toEqual([]);
  });
  it("say only that nothing could be read when the money is not known", () => {
    const w = earningsWarnings(earnings({ moneyKnown: false }, { noSelling: 3 }));
    expect(w).toHaveLength(1);
    expect(w[0]).toContain("could not be read");
  });
  it("name what is left out and what is not counted", () => {
    const w = earningsWarnings(earnings({}, { noSelling: 1, unticked: 2, ownBox: 1, inMasterJob: 2, unrecognised: 1, missingCurrencies: ["USD"] }));
    expect(w).toEqual([
      "No exchange rate for USD: amounts in that currency are left out, so the totals are incomplete.",
      "1 shipment has no selling lines yet: the revenue is not complete.",
      '2 shipments have selling lines not ticked "Invoice": those lines are not counted.',
      "1 shipment has freight, fuel or terminal handling as buying costs of its own. They are not counted here: the box costs cover them.",
      "2 shipments are in a master job as well. Costs shared from a master job are not counted here.",
      "1 shipment has buying lines with no charge code the app knows: they are counted as other shipment costs.",
    ]);
  });
  it("say when one shipment's money could not be read", () => {
    expect(earningsWarnings(earnings({ rows: [row({ moneyKnown: false })] }))[0]).toBe("The money of 1 shipment could not be read: the totals are incomplete.");
  });
});

describe("the marks on a shipment's row", () => {
  it("are none for a plain shipment", () => {
    expect(earningsNotes(row())).toEqual([]);
  });
  it("say a cancelled shipment is not counted", () => {
    expect(earningsNotes(row({ counted: false }))[0]).toMatchObject({ text: "Cancelled", tone: "slate" });
  });
  it("say only that the money is not known when it is not", () => {
    expect(earningsNotes(row({ moneyKnown: false, noSelling: true }))).toEqual([{ text: "Money not known", tone: "red", title: "Its selling and costs could not be read just now." }]);
  });
  it("name each thing to look at", () => {
    const notes = earningsNotes(row({ noSelling: true, untickedLines: 1, missingCurrencies: ["USD"], beforeBox: amt(-500), ownBox: amt(12500), inMasterJob: true, unrecognisedLines: 2 }));
    expect(notes.map((n) => n.text)).toEqual([
      "No selling lines",
      "1 line not ticked",
      "No rate: USD",
      "Sells below cost",
      "Own freight 500.00 EUR",
      "Master job",
      "2 lines, no code",
    ]);
  });
});

describe("how much is invoiced", () => {
  it("is a share of the revenue", () => {
    expect(invoicedHint(earnings())).toBe("40% invoiced");
    expect(invoicedHint(earnings({ totals: { ...earnings().totals, invoiced: amt(25000) } }))).toBe("fully invoiced");
    expect(invoicedHint(earnings({ totals: { ...earnings().totals, selling: amt(0) } }))).toBe("nothing to invoice yet");
  });
});

describe("the warnings about the box costs", () => {
  it("are none while no box cost is set", () => {
    expect(earningsWarnings(earnings({ boxCosts: box({ notSet: [{ containerNo: 1, kind: "ocean" }] }) }))).toEqual([]);
  });
  it("name a cost not set yet, a currency with no rate, shipments with no share and a container that is gone", () => {
    const two = [
      { containerNo: 1, lines: [], total: amt(0) },
      { containerNo: 2, lines: [], total: amt(0) },
    ];
    const w = earningsWarnings(
      earnings({ boxCosts: box({ set: true, containers: two, missingCurrencies: ["CNY"], notSet: [{ containerNo: 2, kind: "ocean" }], ignoredContainers: [3] }) }, { noShare: 1 }),
    );
    expect(w).toEqual([
      "No exchange rate for the box costs in CNY: those amounts are left out, so the profit is too high.",
      "Not set yet: Ocean Freight of container 2. The profit does not carry it.",
      "1 shipment has no weight and no volume, so it carries no share of the box costs.",
      "Costs are kept for container 3, which the sailing no longer has. They are not counted.",
    ]);
  });
  it("say the rates could not be read, not that a currency has no rate, when the rates service did not answer", () => {
    expect(earningsWarnings(earnings({ boxCosts: box({ set: true, ratesNotRead: true, missingCurrencies: ["EUR", "USD"] }) }))).toEqual([
      "The exchange rates could not be read just now, so the box costs in EUR, USD are left out and the profit is too high. Try again in a moment.",
    ]);
  });
  it("say when the box costs cannot be shared at all", () => {
    expect(earningsWarnings(earnings({ boxCosts: box({ set: true }), boxUnshared: true }))).toEqual([
      "No shipment has a weight or a volume, so the box costs cannot be shared: the total carries them, no shipment does.",
    ]);
  });
});

describe("box costs in words", () => {
  it("say an amount in its own currency, or that it is not set", () => {
    expect(boxCostWords(2100, "USD")).toBe("2,100.00 USD");
    expect(boxCostWords(0, "EUR")).toBe("0.00 EUR");
    expect(boxCostWords(null, "EUR")).toBe("Not set");
  });
  it("say the margin with one decimal", () => {
    expect(marginWords(24.8)).toBe("24.8%");
    expect(marginWords(-5)).toBe("-5.0%");
    expect(marginWords(null)).toBe("—");
  });
  it("say which day's rates value them", () => {
    const day = (d: string) => d.split("-").reverse().join(".");
    expect(boxRateWords(box(), day)).toBeNull();
    expect(boxRateWords(box({ set: true, rateDate: "2026-11-23", eurRate: 24.455 }), day)).toBe(
      "Provisional: valued at the ČNB rates of 23.11.2026 (1 EUR = 24.455 CZK), the latest ones, because the sailing has no departure date yet. Set it in Edit sailing to fix the rate.",
    );
    expect(boxRateWords(box({ set: true, rateDate: "2026-11-23", eurRate: 24.455, departureDate: "2026-12-18" }), day)).toBe(
      "Provisional: valued at the ČNB rates of 23.11.2026 (1 EUR = 24.455 CZK), the latest ones, until the rates of the departure date, 18.12.2026, are out.",
    );
    expect(boxRateWords(box({ set: true, rateDate: "2026-11-20", eurRate: 24.4, departureDate: "2026-11-21", rateProvisional: false }), day)).toBe(
      "Valued at the ČNB rates of 20.11.2026 (1 EUR = 24.4 CZK): the rates of the departure date, 21.11.2026.",
    );
    expect(boxRateWords(box({ set: true, rateDate: null }), day)).toBe("The exchange rates could not be read: only amounts in CZK are valued.");
  });
  it("say a kept change", () => {
    const change = (more: Partial<BoxCostChange>): BoxCostChange => ({
      id: "1",
      containerNo: 2,
      kind: "ocean",
      oldAmount: 2100,
      oldCurrency: "USD",
      oldNote: "",
      newAmount: 2250,
      newCurrency: "USD",
      newNote: "",
      changedByName: "Jana",
      changedAt: "2026-11-23T10:00:00Z",
      ...more,
    });
    expect(changeWords(change({}), true)).toBe("Ocean Freight of container 2: 2,100.00 USD → 2,250.00 USD");
    expect(changeWords(change({ oldAmount: null, oldCurrency: "" }), false)).toBe("Ocean Freight: Not set → 2,250.00 USD");
    expect(changeWords(change({ newAmount: 2100, newNote: "MSC" }), false)).toBe('Ocean Freight: note "MSC"');
    expect(changeWords(change({ newAmount: 2100, newCurrency: "EUR" }), false)).toBe("Ocean Freight: 2,100.00 USD → 2,100.00 EUR");
    // Shipments marked in the box are the sailing's own change, kept in the same record (Owl Council 2, L1).
    const marked = (newNote: string, newAmount: number) => change({ containerNo: 0, kind: "load_state" as BoxCostChange["kind"], oldAmount: null, oldCurrency: "", newAmount, newCurrency: "", newNote });
    expect(changeWords(marked("loaded", 12), false)).toBe("12 shipments marked Loaded");
    expect(changeWords(marked("short_shipped", 1), true)).toBe("1 shipment marked Short-shipped");
  });
});

describe("the estimate beside what is booked, passed-on costs and unconfirmed defaults (Owl Council 2, F1, F2, F9)", () => {
  const withBox = (ownBox: number, masterJob: number, boxCosts = 50000, more: Partial<SailingEarnings> = {}) => {
    const base = earnings(more);
    return { ...base, totals: { ...base.totals, ownBox: amt(ownBox), masterJob: amt(masterJob), boxCosts: amt(boxCosts) } };
  };

  it("says nothing while no box cost is set, and that no invoice is set against the estimate while nothing is booked", () => {
    expect(estimateMeetsBooked(earnings())).toBeNull();
    expect(estimateMeetsBooked(withBox(0, 0))).toEqual({ text: "The box costs (2,000.00 EUR) are estimates typed here. Nothing is on the shipments' own Costs or a Master Job for this box yet, so no invoice has been set against them.", far: false });
  });

  it("sets the two side by side, and says so when they are far apart", () => {
    expect(estimateMeetsBooked(withBox(5000, 46250))).toEqual({
      text: "Box costs estimated here: 2,000.00 EUR. On the shipments' own Costs for this box (own freight and Master Job shares): 2,050.00 EUR - 50.00 EUR more than estimated.",
      far: false,
    });
    const far = estimateMeetsBooked(withBox(0, 62500))!;
    expect(far.far).toBe(true);
    expect(far.text).toContain("500.00 EUR more than estimated. Check the estimate: the profit above is too high by that much.");
    // Less than estimated is said and is never a thing to fix: an invoice may still be to come.
    expect(estimateMeetsBooked(withBox(0, 6250))).toEqual({
      text: "Box costs estimated here: 2,000.00 EUR. On the shipments' own Costs for this box (own freight and Master Job shares): 250.00 EUR - 1,750.00 EUR less than estimated so far.",
      far: false,
    });
    expect(estimateMeetsBooked(withBox(0, 50000))!.text).toContain("- the same.");
    // As a thing to fix when far, a note otherwise.
    expect(earningsChecks(withBox(0, 62500)).some((c) => c.wrong && c.text.startsWith("Box costs estimated here"))).toBe(true);
    expect(earningsChecks(withBox(0, 50000)).some((c) => !c.wrong && c.text.startsWith("Box costs estimated here"))).toBe(true);
  });

  it("names selling that passes a Master Job's costs on, and box costs nobody confirmed", () => {
    const passed = earnings();
    const checks = earningsChecks({ ...passed, totals: { ...passed.totals, passedOn: amt(20000) }, unconfirmedContainers: [1] });
    expect(checks.map((c) => c.text)).toEqual([
      "Selling of 800.00 EUR passes a Master Job's costs on to the shipments. It is left out of the revenue here, as those costs are left out too.",
      "The box costs are the service's defaults: nobody has confirmed them for this sailing. Save them once they are checked.",
    ]);
    expect(checks.every((c) => !c.wrong)).toBe(true);
    expect(earningsChecks({ ...passed, totals: { ...passed.totals, passedOn: amt(0) }, unconfirmedContainers: [] })).toEqual([]);
  });
});

describe("a departure date moved after the box costs were set (Owl Council 2, L5)", () => {
  const change = (more: Partial<BoxCostChange>): BoxCostChange => ({ id: "1", containerNo: 0, kind: "departure" as BoxCostChange["kind"], oldAmount: null, oldCurrency: "", oldNote: "2026-12-05", newAmount: null, newCurrency: "", newNote: "2026-12-12", changedByName: "Jana", changedAt: "2026-11-26T10:00:00Z", ...more });
  const cost = (changedAt: string) => change({ containerNo: 1, kind: "ocean", oldNote: "", newNote: "", newAmount: 2100, newCurrency: "USD", changedByName: "Eva", changedAt });

  it("is said to the managers with who moved it and from which day to which", () => {
    expect(departureMovedSinceCosts([change({}), cost("2026-11-25T09:00:00Z")])).toEqual({ by: "Jana", at: "2026-11-26T10:00:00Z", from: "2026-12-05", to: "2026-12-12" });
    // Several moves: the last one.
    expect(departureMovedSinceCosts([change({ changedAt: "2026-11-27T08:00:00Z", oldNote: "2026-12-12", newNote: "2026-12-19", changedByName: "Petr" }), change({}), cost("2026-11-25T09:00:00Z")])).toMatchObject({ by: "Petr", to: "2026-12-19" });
  });

  it("is not said once the costs were saved again, nor when no cost was ever set, nor for another change of the sailing", () => {
    expect(departureMovedSinceCosts([cost("2026-11-27T09:00:00Z"), change({}), cost("2026-11-25T09:00:00Z")])).toBeNull();
    expect(departureMovedSinceCosts([change({})])).toBeNull();
    expect(departureMovedSinceCosts([change({ kind: "cutoff" as BoxCostChange["kind"] }), cost("2026-11-25T09:00:00Z")])).toBeNull();
    expect(departureMovedSinceCosts([])).toBeNull();
  });
});

describe("the marks about the box on a shipment's row", () => {
  it("say it has no share, or that it loses after its share", () => {
    expect(earningsNotes(row({ noShare: true })).map((n) => n.text)).toEqual(["No W/M"]);
    expect(earningsNotes(row({ profit: amt(-100) })).map((n) => n.text)).toEqual(["Loss after box share"]);
    // The short mark carries its whole sentence, to hover.
    expect(earningsNotes(row({ noShare: true }))[0]!.title).toBe("No weight and no volume: it carries no share of the box costs.");
  });
});

describe("a provisional profit", () => {
  const line = (currency: string, amount: number | null = 100) => ({ kind: "ocean" as const, amount, currency, note: "", czk: 1 });
  const withLines = (lines: ReturnType<typeof line>[], more: Partial<SailingBoxCosts> = {}) => earnings({ boxCosts: box({ set: true, containers: [{ containerNo: 1, lines, total: amt(0) }], ...more }) });
  it("is one whose box costs in another currency are valued at a rate that may still move", () => {
    expect(profitProvisional(withLines([line("USD")]))).toBe(true);
    expect(profitProvisional(withLines([line("USD")], { rateProvisional: false }))).toBe(false);
  });
  it("is not one when every box cost is in CZK, or none is set", () => {
    expect(profitProvisional(withLines([line("CZK"), line("USD", null)]))).toBe(false);
    expect(profitProvisional(earnings())).toBe(false);
  });
});

describe("break-even and unsold space in words", () => {
  it("say nothing while there is nothing to show", () => {
    expect(breakEvenWords(earnings())).toBeNull();
    expect(unsoldWords(earnings())).toBeNull();
  });
  it("say a break-even that is reached, one that is not, and one that cannot be", () => {
    expect(breakEvenWords(earnings({ breakEven: { wm: 38.4, loadedWm: 50.14, ofLoaded: 0.766, reached: true, boxPct: 57 } }))).toBe("Break-even at 38.4 W/M: reached, 50.14 W/M are loaded.");
    expect(breakEvenWords(earnings({ breakEven: { wm: 60, loadedWm: 50.1, ofLoaded: 1.2, reached: false, boxPct: 89 } }))).toBe(
      "Break-even at 60 W/M: not reached, 50.1 W/M are loaded. 9.9 W/M more at today's average earning would cover the box.",
    );
    expect(breakEvenWords(earnings({ breakEven: { wm: null, loadedWm: 5, ofLoaded: null, reached: false, boxPct: null } }))).toBe("No break-even: the 5 W/M loaded earn nothing before the box costs.");
  });
  it("say why there is no break-even while a box cost could not be valued", () => {
    expect(breakEvenWords(earnings({ boxCosts: box({ set: true, ratesNotRead: true, missingCurrencies: ["EUR"] }) }))).toBe("No break-even until the exchange rates can be read.");
    expect(breakEvenWords(earnings({ boxCosts: box({ set: true, missingCurrencies: ["CNY"] }) }))).toBe("No break-even until every box cost has an exchange rate.");
  });
  it("say what the unsold space costs", () => {
    expect(unsoldWords(earnings({ unsold: { pct: 26, cost: amt(6500) } }))).toBe(
      "Unused space: 26% of the box against its planning limit, which is 260.00 EUR of the box costs. It is already inside the profit: the loaded shipments carry it.",
    );
    expect(unsoldWords(earnings({ unsold: { pct: 0, cost: amt(0) } }))).toBe("No unused space: the box is full.");
  });
});

describe("a sailing's profit at a glance", () => {
  const p = (more: object) => ({
    sailingId: "s",
    moneyKnown: true,
    boxCostsSet: true,
    profit: amt(25000),
    marginPct: 10.1,
    complete: true,
    boxCostsComplete: true,
    revenueComplete: true,
    provisional: false,
    ...more,
  });
  it("says when it could not be read, when the money is not known and when no box cost is set: never a dash", () => {
    expect(profitGlance(undefined)).toEqual({ main: "Could not be read", note: null, tone: "amber" });
    expect(profitGlance(p({ moneyKnown: false, profit: null }))).toEqual({ main: "Not known", note: "the shipments' money could not be read", tone: "amber" });
    expect(profitGlance(p({ boxCostsSet: false, profit: null }))).toEqual({ main: "No box costs yet", note: null, tone: "slate" });
  });
  it("is the profit with its margin, and everything that makes it less than final", () => {
    expect(profitGlance(p({}))).toEqual({ main: "1,000.00 EUR", note: "10.1%", tone: null });
    expect(profitGlance(p({ provisional: true })).note).toBe("10.1% · provisional");
    expect(profitGlance(p({ boxCostsComplete: false })).note).toBe("10.1% · box costs not complete");
    expect(profitGlance(p({ revenueComplete: false })).note).toBe("10.1% · revenue not complete");
    expect(profitGlance(p({ complete: false, boxCostsComplete: false, revenueComplete: false, provisional: true })).note).toBe(
      "10.1% · incomplete · box costs not complete · revenue not complete · provisional",
    );
  });
  it("is red by the figure that is printed: a loss in EUR is a loss, whatever the CZK says", () => {
    expect(profitGlance(p({ profit: amt(-2500), marginPct: -1 }))).toEqual({ main: "-100.00 EUR", note: "-1.0%", tone: "red" });
    expect(profitGlance(p({ profit: { czk: 351, eur: -10 }, marginPct: -0.5 })).tone).toBe("red");
    expect(profitGlance(p({ profit: { czk: -351, eur: 10 } })).tone).toBeNull();
    expect(profitGlance(p({ profit: { czk: -351, eur: null } })).tone).toBe("red");
  });
});

describe("the figure that decides", () => {
  it("is the EUR one, CZK only where no EUR rate is known", () => {
    expect(lead({ czk: 351, eur: -10 })).toBe(-10);
    expect(lead({ czk: 351, eur: null })).toBe(351);
  });
  it("marks a row a loss by it", () => {
    expect(earningsNotes(row({ profit: { czk: 351, eur: -10 } })).map((n) => n.text)).toEqual(["Loss after box share"]);
    expect(earningsNotes(row({ profit: { czk: -351, eur: 10 } }))).toEqual([]);
  });
});

describe("how much is invoiced, nearly all", () => {
  it("is not all until all of it is", () => {
    expect(invoicedHint(earnings({ totals: { ...earnings().totals, selling: amt(100000), invoiced: amt(99600) } }))).toBe("99% invoiced");
    expect(invoicedHint(earnings({ totals: { ...earnings().totals, selling: amt(100000), invoiced: amt(100000) } }))).toBe("fully invoiced");
  });
});

describe("fix step 2 of Council Review 7", () => {
  it("says when the box cannot break even at today's earning", () => {
    expect(breakEvenWords(earnings({ breakEven: { wm: 70, loadedWm: 50.1, ofLoaded: 1.4, reached: false, boxPct: 104 } }))).toBe(
      "Break-even at 70 W/M: not reached, 50.1 W/M are loaded. That is 104% of the box: more than it takes, so it cannot break even at today's earning per W/M.",
    );
  });
  it("names the loaded shipments still to price while break-even waits for them", () => {
    const a = row({ shipmentId: "a", jobNumber: "CZLCL1", noSelling: true });
    const b = row({ shipmentId: "b", jobNumber: "CZLCL2", moneyKnown: false });
    const c = row({ shipmentId: "c", jobNumber: "CZLCL3" });
    const gone = row({ shipmentId: "d", jobNumber: "CZLCL4", counted: false, noSelling: true });
    expect(unpricedShipments(earnings({ rows: [a, b, c, gone], breakEvenWaitsFor: 2 }))).toEqual([
      { shipmentId: "a", jobNumber: "CZLCL1" },
      { shipmentId: "b", jobNumber: "CZLCL2" },
    ]);
    expect(unpricedShipments(earnings({ rows: [a] }))).toEqual([]);
  });
  it("warns about cargo figures, a shipment the box is not for and road freight typed by hand", () => {
    expect(earningsWarnings(earnings({}, { odd: 1, cargoImplausible: 1, cargoGap: 2, handRoad: 1 }))).toEqual([
      "1 shipment is not what this box is for. Take it off the sailing: it takes a share of the box costs meanwhile.",
      "1 shipment has cargo figures that cannot be right, so the shares of the box costs are not to be trusted until they are corrected.",
      "2 shipments have a weight or a volume missing: their shares of the box costs may be too low, and the others' too high.",
      "1 shipment has road freight typed by hand. If it is the trunk haul to the hub, it belongs under Origin Costs of the box: check it is not counted twice.",
    ]);
  });
  it("marks such a shipment's row", () => {
    expect(earningsNotes(row({ odd: "Air Freight", cargoGap: "volume", handRoadLines: 1 })).map((n) => n.text)).toEqual([
      "Air Freight",
      "Volume missing",
      "Road freight by hand",
    ]);
    expect(earningsNotes(row({ cargoGap: "weight", cargoImplausible: true })).map((n) => n.text)).toEqual(["Check cargo figures"]);
  });
});

describe("fix step 3 of Council Review 7", () => {
  const day = (d: string) => d.split("-").reverse().join(".");
  const change = (more: Partial<BoxCostChange>): BoxCostChange => ({ id: "1", containerNo: 0, kind: "containers", oldAmount: 2, oldCurrency: "", oldNote: "", newAmount: 1, newCurrency: "", newNote: "", changedByName: "Jana", changedAt: "2026-11-23T10:00:00Z", ...more });
  it("says a change of the number of containers and of the departure date in the record", () => {
    expect(changeWords(change({}), true, day)).toBe("Number of containers: 2 → 1");
    expect(changeWords(change({ kind: "departure", oldAmount: null, newAmount: null, oldNote: "", newNote: "2026-11-20" }), false, day)).toBe("Departure date: none → 20.11.2026");
    expect(changeWords(change({ kind: "departure", oldAmount: null, newAmount: null, oldNote: "2026-11-20", newNote: "" }), false, day)).toBe("Departure date: 20.11.2026 → none");
    expect(changeWords(change({ kind: "cutoff", oldAmount: null, newAmount: null, oldNote: "", newNote: "2026-12-03" }), false, day)).toBe("Cut-off: none → 03.12.2026");
    expect(changeWords(change({ kind: "vessel", oldAmount: null, newAmount: null, oldNote: "WEEK 51", newNote: "MSC Anna" }), false, day)).toBe("Vessel: WEEK 51 → MSC Anna");
    expect(changeWords(change({ kind: "voyage", oldAmount: null, newAmount: null, oldNote: "", newNote: "445W" }), false, day)).toBe("Voyage: none → 445W");
    expect(changeWords(change({ kind: "container_type", oldAmount: null, newAmount: null, oldNote: "40' HC", newNote: "20' DC" }), true, day)).toBe("Container type: 40' HC → 20' DC");
  });
  it("tells the manager to reopen a closed service to set the departure date", () => {
    expect(boxRateWords(box({ set: true, rateDate: "2026-11-23", eurRate: 24.455 }), day, true)).toBe(
      "Provisional: valued at the ČNB rates of 23.11.2026 (1 EUR = 24.455 CZK), the latest ones, because the sailing has no departure date yet. The service is closed: reopen it to set the date in Edit sailing.",
    );
  });
});

describe("fix step 5 of Council Review 7", () => {
  it("tells what makes a total wrong from how something was counted", () => {
    const checks = earningsChecks(earnings({ boxCosts: box({ set: true, notSet: [{ containerNo: 1, kind: "ocean" }] }) }, { noSelling: 1, unticked: 1, inMasterJob: 2, cargoGap: 1 }));
    expect(checks.filter((c) => c.wrong).map((c) => c.text.slice(0, 28))).toEqual(["1 shipment has no selling li", "1 shipment has a weight or a", "Not set yet: Ocean Freight. "]);
    expect(checks.filter((c) => !c.wrong)).toHaveLength(2);
    expect(checksSummary(checks)).toBe("3 things to fix before trusting these figures · 2 notes on how they were counted");
  });
  it("sums up one kind alone, and nothing when nothing is off", () => {
    expect(checksSummary(earningsChecks(earnings({}, { unticked: 1 })))).toBe("1 note on how they were counted");
    expect(checksSummary(earningsChecks(earnings({}, { noSelling: 1 })))).toBe("1 thing to fix before trusting these figures");
    expect(checksSummary(earningsChecks(earnings()))).toBeNull();
    expect(earningsChecks(earnings({ moneyKnown: false }))).toEqual([{ text: "The shipments' selling and costs could not be read just now, so no earnings are shown. Try again in a moment.", wrong: true }]);
  });
});

describe("a sailing's profit read off its earnings, for its header", () => {
  // The server's own case (api shipments tests/coLoadingBoxCosts.test.ts, "a sailing's profit at a glance"):
  // one shipment earning 50,000 CZK before the box, Ocean Freight 1,000 EUR set, the departure day's rate fixed.
  const line = (kind: "origin" | "ocean" | "destination", amount: number | null) => ({ kind, amount, currency: "EUR", note: "", czk: amount === null ? null : amount * 25 });
  const setBox = (more: Partial<SailingBoxCosts> = {}) =>
    box({
      set: true,
      containers: [{ containerNo: 1, lines: [line("origin", null), line("ocean", 1000), line("destination", null)], total: amt(25000) }],
      total: amt(25000),
      rateDate: "2026-11-20",
      departureDate: "2026-11-20",
      rateProvisional: false,
      notSet: [
        { containerNo: 1, kind: "origin" },
        { containerNo: 1, kind: "destination" },
      ],
      ...more,
    });
  const priced = (more: Partial<SailingEarnings> = {}, notes: Partial<SailingEarnings["notes"]> = {}) =>
    earnings({ boxCosts: setBox(), totals: { ...earnings().totals, selling: amt(50000), beforeBox: amt(50000), boxCosts: amt(25000), profit: amt(25000), marginPct: 50 }, ...more }, notes);

  it("is the server's figure for the server's case", () => {
    expect(sailingProfitOf("s1", priced())).toEqual({
      sailingId: "s1",
      moneyKnown: true,
      boxCostsSet: true,
      profit: { czk: 25000, eur: 1000 },
      marginPct: 50,
      complete: true,
      boxCostsComplete: false,
      revenueComplete: true,
      provisional: false,
    });
  });

  it("is what the server gives the list of sailings, whatever the earnings say", () => {
    const cases: SailingEarnings[] = [
      priced(),
      priced({ moneyKnown: false }),
      priced({ complete: false }),
      priced({ boxCosts: setBox({ rateProvisional: true }) }),
      priced({ boxCosts: setBox({ notSet: [], ignoredContainers: [2] }) }),
      priced({ boxCosts: setBox({ notSet: [] }) }),
      priced({}, { noSelling: 1 }),
      earnings(),
    ];
    for (const e of cases) expect(sailingProfitOf("s1", e)).toEqual(serverSailingProfit("s1", e));
  });
});

describe("the service's minimum and its trend (Council Outlay 14, B4 and B5)", () => {
  it("says how the shipments stand against the minimum, and nothing while there is none", () => {
    const judged = [row(), row({ shipmentId: "2" })];
    expect(floorWords({ minEarningPerWm: null, belowFloor: 0, moneyKnown: true, rows: judged })).toBe("");
    expect(floorWords({ moneyKnown: true, rows: judged })).toBe("");
    expect(floorWords({ minEarningPerWm: 85.5, belowFloor: 0, moneyKnown: true, rows: judged })).toBe("Every shipment earns at least the service's minimum of 85.50 EUR per W/M before the box.");
    expect(floorWords({ minEarningPerWm: 85.5, belowFloor: 2, moneyKnown: true, rows: judged })).toBe("2 shipments earn less than the service's minimum of 85.50 EUR per W/M before the box.");
    // A cancelled shipment is not one of "every shipment".
    expect(floorWords({ minEarningPerWm: 85.5, belowFloor: 0, moneyKnown: true, rows: [...judged, row({ counted: false, moneyKnown: false })] })).toMatch(/^Every shipment earns at least/);
  });

  it("says 'every shipment' only when every counted one was judged, and nothing while the money is not known", () => {
    const min = { minEarningPerWm: 85.5, belowFloor: 0, moneyKnown: true };
    // What the server skips: money not read, no EUR value, no W/M, an amount left out for want of a rate, no selling lines.
    const skipped = [row({ moneyKnown: false }), row({ beforeBox: amt(20000, null) }), row({ freightTons: 0 }), row({ missingCurrencies: ["USD"] }), row({ noSelling: true })];
    for (const r of skipped) {
      const words = floorWords({ ...min, rows: [row(), r] });
      expect(words).not.toMatch(/Every shipment/);
      expect(words).toBe("1 shipment could not be judged: no selling lines, money not read, an amount with no exchange rate, or no weight and volume. None of the others earns less than the service's minimum of 85.50 EUR per W/M before the box.");
    }
    expect(floorWords({ ...min, rows: [row({ noSelling: true }), row({ freightTons: 0 })] })).toBe(
      "No shipment can be set against the service's minimum of 85.50 EUR per W/M yet. 2 shipments could not be judged: no selling lines, money not read, an amount with no exchange rate, or no weight and volume.",
    );
    expect(floorWords({ ...min, belowFloor: 1, rows: [row(), row({ noSelling: true })] })).toBe(
      "1 shipment earns less than the service's minimum of 85.50 EUR per W/M before the box. 1 shipment could not be judged: no selling lines, money not read, an amount with no exchange rate, or no weight and volume.",
    );
    expect(floorWords({ ...min, moneyKnown: false, rows: [row()] })).toBe("");
    expect(floorWords({ ...min, rows: [] })).toBe("");
  });

  it("says the trend in one sentence, and what of it is known", () => {
    const base = { sailings: Array(8).fill(null), averageFillPct: 62, averageProfitEur: 1240, profitKnown: 8, belowBreakEven: 2, breakEvenKnown: 8 };
    expect(trendWords(base)).toBe("Last 8 sailings: average fill 62%, average profit 1,240.00 EUR, 2 below break-even.");
    expect(trendWords({ ...base, profitKnown: 5, breakEvenKnown: 6 })).toBe("Last 8 sailings: average fill 62%, average profit 1,240.00 EUR (of 5 known), 2 below break-even (of 6 known).");
    expect(trendWords({ sailings: [null], averageFillPct: null, averageProfitEur: null, profitKnown: 0, belowBreakEven: 0, breakEvenKnown: 0 })).toBe("Last sailing: fill not known, profit not known, break-even not known.");
    expect(trendWords({ ...base, sailings: [] })).toBe("No sailing of this service has left yet.");
    // An average that rounds to nothing is no loss: never "-0.00 EUR".
    expect(trendWords({ ...base, averageProfitEur: -0 })).toBe("Last 8 sailings: average fill 62%, average profit 0.00 EUR, 2 below break-even.");
    expect(trendWords({ ...base, averageProfitEur: -1240.5 })).toContain("average profit -1,240.50 EUR");
  });

  it("points an arrow against the sailing before, and none where a figure is not known", () => {
    expect(trendArrow(60, 50)).toBe("up");
    expect(trendArrow(-10, 50)).toBe("down");
    expect(trendArrow(50, 50)).toBe("same");
    expect(trendArrow(null, 50)).toBeNull();
    expect(trendArrow(50, undefined)).toBeNull();
  });
});

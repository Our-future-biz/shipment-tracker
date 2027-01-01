import { describe, expect, it } from "vitest";
import type { interfaces } from "@/lib/api/client";
import {
  ACCRUALS_EXPLAINED,
  accrualsSummary,
  accrualTables,
  invoicesInCosts,
  invoicesInDoneWords,
  invoicesInRequest,
  MONTH_OPEN_HINT,
  ACCRUAL_GROUP_HINT,
  ACCRUAL_GROUP_LABEL,
  ACCRUAL_GROUPS,
  accrualBasisWords,
  accrualCells,
  accrualFileName,
  accrualRemarks,
  currencyWords,
  EARLIER_LABEL,
  earlierNotes,
  earlierRows,
  extrasTotalWords,
  extrasWords,
  fromMonthWords,
  invoicesInConfirmWords,
  invoicesInOffer,
  invoicesInTickedWords,
  lastMonth,
  moneyCell,
  monthChoices,
  monthWords,
  needLookCount,
  notAllReadWords,
  ownRows,
  toAccrueHeadline,
  toAccrueWords,
  type AccrualRow,
} from "./accruals";
import { monthsWords, toldWords } from "./months";

// The month-end accrual list (F10) and the month view (M4) on the web (Owl Council 2), as the Test Council's fixes
// left them: each currency said (S2-Q4), the day each box went by (S2-Q1), each box cost's state (S2-04).

const amount = (czk: number, eur: number | null) => ({ czk, eur });
const row = (more: Partial<AccrualRow> = {}): AccrualRow => ({
  sailingId: "s1",
  serviceId: "svc",
  serviceName: "Import from Shanghai",
  name: "WEEK 45",
  departureDate: "2026-11-03",
  stage: "departed",
  containers: 1,
  direction: "import",
  accrualDate: "2026-11-21",
  accrualBasis: "arrival",
  group: "part_booked",
  estimate: amount(46_000, 1840),
  costsNotSet: 0,
  missingCurrencies: [],
  ratesNotRead: false,
  ratesProvisional: false,
  booked: amount(37_000, 1480),
  onExpected: amount(0, 0),
  toAccrue: amount(9_000, 360),
  amounts: [
    { currency: "CZK", estimate: 9000, booked: 0, onExpected: 0, toAccrue: 9000 },
    { currency: "USD", estimate: 1850, booked: 1850, onExpected: 0, toAccrue: 0 },
  ],
  variance: null,
  costs: [
    { kind: "origin", state: "not_set", accruedAtMasterJob: false, short: false, shortBy: [], ownInvoiced: [], unvalued: false, booked: [] },
    { kind: "ocean", state: "invoiced", accruedAtMasterJob: false, short: false, shortBy: [], ownInvoiced: [], unvalued: false, booked: [] },
    { kind: "destination", state: "not_invoiced", accruedAtMasterJob: false, short: false, shortBy: [], ownInvoiced: [], unvalued: false, booked: [] },
  ],
  alsoOwn: [],
  extrasNotInvoiced: [],
  masterJobLeftOut: null,
  stageBehind: false,
  ...more,
});

describe("the month-end accrual list", () => {
  it("closes the month before by default and offers the last twelve", () => {
    expect(lastMonth("2026-11-26")).toBe("2026-10");
    expect(lastMonth("2026-01-03")).toBe("2025-12");
    expect(monthChoices("2026-11-26")).toHaveLength(12);
    expect(monthChoices("2026-11-26").slice(0, 3)).toEqual(["2026-11", "2026-10", "2026-09"]);
    expect(monthChoices("2026-11-26").at(-1)).toBe("2025-12");
    expect(monthWords("2026-10")).toBe("October 2026");
  });

  it("says each currency as it is booked (Test Council S2-Q4)", () => {
    expect(currencyWords(row(), "estimate")).toBe("9,000.00 CZK + 1,850.00 USD");
    expect(currencyWords(row(), "booked")).toBe("1,850.00 USD");
    expect(currencyWords(row(), "toAccrue")).toBe("9,000.00 CZK");
    expect(currencyWords(row(), "onExpected")).toBe("");
    expect(toAccrueWords({ toAccrueByCurrency: [{ currency: "CZK", amount: 18000 }, { currency: "USD", amount: 1850 }] })).toBe("18,000.00 CZK + 1,850.00 USD");
  });

  it("says which day put the box into the month (Test Council S2-Q1)", () => {
    expect(accrualBasisWords(row())).toBe("arrival");
    expect(accrualBasisWords(row({ accrualBasis: "eta" }))).toBe("estimated arrival");
    expect(accrualBasisWords(row({ accrualBasis: "transit" }))).toBe("arrival from the transit days");
    expect(accrualBasisWords(row({ accrualBasis: "atd", direction: "export" }))).toBe("departure");
    expect(accrualBasisWords(row({ accrualBasis: "departure", direction: "export" }))).toBe("planned departure");
    expect(accrualBasisWords(row({ accrualBasis: "departure" }))).toBe("departure: no arrival known");
  });

  it("says what else a row needs: how its box costs stand, freight maybe entered twice, extras not invoiced", () => {
    expect(accrualRemarks(row())).toEqual(["invoiced: Ocean Freight"]);
    expect(
      accrualRemarks(
        row({
          costsNotSet: 2,
          missingCurrencies: ["GBP"],
          ratesProvisional: true,
          stageBehind: true,
          costs: [{ kind: "destination", state: "not_invoiced", accruedAtMasterJob: true, short: false, shortBy: [], ownInvoiced: [], unvalued: false, booked: [] }, { kind: "origin", state: "part", accruedAtMasterJob: false, short: false, shortBy: [], ownInvoiced: [], unvalued: false, booked: [] }],
          alsoOwn: [{ currency: "EUR", amount: 1700 }],
          extrasNotInvoiced: [{ currency: "EUR", amount: 300 }],
        }),
      ),
    ).toEqual([
      "partly invoiced: Origin Costs",
      "Destination Costs not set on the sailing: accrued at the Master Job's estimate on Accounts Payable's Expected",
      "2 costs not set",
      "GBP left out of CZK: no rate",
      "rate may still move",
      "stage still not Departed",
      "also on the shipments' own Costs: 1,700.00 EUR - check it is not entered twice",
      // This used to say "accrued nowhere in the app": Accounts Payable's Expected list accrues them since 24 Dec 2026.
      "Master Job extras not invoiced (demurrage, storage, …): 300.00 EUR - no box costs, outside the box's total: accrued on Accounts Payable's Expected",
    ]);
    // A box that did not sail, or whose invoices could not be read, has no state of its costs to tell.
    expect(accrualRemarks(row({ group: "not_sailed" }))).toEqual([]);
  });

  // Mock test sheet of system-31, fault 1: the Master Job's estimates were accrued here and on Accounts Payable's Expected.
  it("tells what Accounts Payable's Expected list accrues, so nothing of it is accrued by hand again", () => {
    expect(ACCRUALS_EXPLAINED).toContain("Estimates typed on the sailing's Master Job or on the shipments' own Costs are on Accounts Payable's Expected list, which accrues them: they are taken off here.");
    expect(ACCRUALS_EXPLAINED).toContain("Accounts Payable's Expected list accrues them.");
    expect(ACCRUAL_GROUP_HINT.part_booked).toContain("Accrue only what To accrue says");
    expect(ACCRUAL_GROUP_HINT.to_check).toContain("do not accrue them again");
    expect([ACCRUALS_EXPLAINED, ...Object.values(ACCRUAL_GROUP_HINT)].join(" ")).not.toMatch(/accrued nowhere|by hand/);
    // Nothing of the box is open here, but an estimate of it is still typed: named, so somebody deletes it.
    const left = { onExpected: amount(500, 20), amounts: [{ currency: "CZK", estimate: 9000, booked: 9000, onExpected: 500, toAccrue: 0 }] };
    const words = "still on Accounts Payable's Expected, which accrues it: 500.00 CZK - delete the estimate if no invoice will come";
    expect(accrualRemarks(row({ ...left, group: "differs" }))).toContain(words);
    expect(accrualRemarks(row({ ...left, group: "to_check" }))).toContain(words);
    // Not on a box still waiting for its invoices, whose column says it, nor with nothing on Expected.
    expect(accrualRemarks(row({ ...left, group: "part_booked" }))).not.toContain(words);
    expect(accrualRemarks(row({ group: "differs" })).join()).not.toContain("Expected");
  });

  // Review money M1: this used to say only that a cost of a box of several containers was "invoiced well below the
  // estimate", beside nothing to accrue. Such a cost is partly invoiced now, and the remark names what it is short by.
  it("says what a cost invoiced far below its estimate is short by: the last invoice may still be to come (Review money M1)", () => {
    const short = { kind: "ocean" as const, state: "part" as const, accruedAtMasterJob: false, short: true, shortBy: [{ currency: "USD", amount: 1850 }], ownInvoiced: [], unvalued: false, booked: [] };
    expect(accrualRemarks(row({ containers: 2, costs: [short, { kind: "destination", state: "invoiced", accruedAtMasterJob: false, short: false, shortBy: [], ownInvoiced: [], unvalued: false, booked: [] }] }))).toEqual([
      "invoiced: Destination Costs",
      "Ocean Freight invoiced 1,850.00 USD below the estimate: check the last invoice is in",
    ]);
    // The one supplier's invoice of Destination that is in: 7,750 CZK short of its estimate.
    expect(accrualRemarks(row({ costs: [{ kind: "destination", state: "part", accruedAtMasterJob: false, short: true, shortBy: [{ currency: "CZK", amount: 7750 }], ownInvoiced: [], unvalued: false, booked: [] }] }))).toEqual([
      "Destination Costs invoiced 7,750.00 CZK below the estimate: check the last invoice is in",
    ]);
  });

  it("says a sailing with no Master Job of its own reads none, and why (Review money minor 1)", () => {
    expect(accrualRemarks(row({ masterJobLeftOut: "other_sailing" }))[0]).toBe("no Master Job of its own: its shipments are on another sailing's, whose invoices are not read for this box");
    expect(accrualRemarks(row({ masterJobLeftOut: "not_all" }))[0]).toBe("no Master Job of its own, and its shipments are not all on one: no Master Job's invoices are read for this box - its estimates there may be on Accounts Payable's Expected too: check they are not accrued twice");
    // An older answer names nothing.
    expect(accrualRemarks(row({ masterJobLeftOut: undefined }))).toEqual(["invoiced: Ocean Freight"]);
  });

  it("shows the estimate in CZK where no currency figure is given: the invoices could not be read (Review money minor 2)", () => {
    const notRead = row({ group: "not_read", booked: null, toAccrue: null, amounts: [], costs: [] });
    expect(moneyCell(currencyWords(notRead, "estimate"), notRead.estimate)).toEqual({ main: "46,000.00 CZK", under: null });
    expect(moneyCell(currencyWords(notRead, "booked"), notRead.booked)).toBeNull();
    // Each currency as booked, CZK under it; CZK alone says it once.
    expect(moneyCell(currencyWords(row(), "estimate"), row().estimate)).toEqual({ main: "9,000.00 CZK + 1,850.00 USD", under: "46,000.00 CZK" });
    expect(moneyCell(currencyWords(row(), "toAccrue"), row().toAccrue)).toEqual({ main: "9,000.00 CZK", under: null });
    expect(moneyCell("", { czk: 0 })).toEqual({ main: "0.00 CZK", under: null });
  });

  it("lists a sailing that left with no departure date: in the running month with no day, and asks for its date (Review money minor 8)", () => {
    const undated = row({ departureDate: null, accrualBasis: "none", accrualDate: "2026-11-26" });
    expect(accrualBasisWords(undated)).toBe("no date known");
    expect(accrualRemarks(undated)[0]).toBe("no departure date: set it on the sailing");
    // An import dated by the day its shipments left: no arrival known.
    expect(accrualBasisWords(row({ departureDate: null, accrualBasis: "atd" }))).toBe("departure: no arrival known");
    expect(accrualBasisWords(row({ departureDate: null, accrualBasis: "atd", direction: "export" }))).toBe("departure");
    // Dated by its shipments, it still asks for the date.
    expect(accrualRemarks(row({ departureDate: null, accrualBasis: "eta" }))[0]).toBe("no departure date: set it on the sailing");
    const cells = accrualCells({ month: "2026-11", rows: [undated] } as unknown as interfaces.MonthAccruals);
    expect(cells[1]!.slice(5, 7)).toEqual(["no date known", ""]);
  });

  it("shows the Master Job's extras with no invoice apart: on the row, in the CSV and above the list (Review money minor 3)", () => {
    const withExtras = row({ extrasNotInvoiced: [{ currency: "EUR", amount: 300 }] });
    expect(extrasWords(withExtras)).toBe("300.00 EUR");
    expect(extrasWords(row())).toBe("");
    expect(extrasTotalWords({ rows: [withExtras, row({ name: "WEEK 46", extrasNotInvoiced: [{ currency: "EUR", amount: 200 }, { currency: "CZK", amount: 1500 }] }), row()] })).toBe(
      "Master Job extras with no invoice yet (demurrage, storage, …): 1,500.00 CZK + 500.00 EUR on 2 boxes. They are no box costs and are outside the figures above: Accounts Payable's Expected list accrues them, so do not accrue them again.",
    );
    expect(extrasTotalWords({ rows: [row()] })).toBe("");
    // Their own column, outside the box's figures: a line for EUR, which the box has none of.
    const cells = accrualCells({ month: "2026-11", rows: [withExtras] } as unknown as interfaces.MonthAccruals);
    // Review money M3 put the box's month after Date: one column on.
    expect(cells.map((c) => [c[9], c[13], c[14]])).toEqual([
      ["Currency", "To accrue", "Master Job extras, on AP's Expected"],
      ["CZK", "9000,00", "0,00"],
      ["EUR", "0,00", "300,00"],
      ["USD", "0,00", "0,00"],
    ]);
  });

  // Test Council S2-Q4: this test used to expect one line a sailing with crowns and euros only. A line for each
  // sailing and currency now, so finance books a USD accrual in USD. Review money minor 3 adds the column of the Master
  // Job's extras with no invoice, after To accrue; Review money M3 the month of the box's tax date, after Date.
  it("goes to CSV a line for each sailing and currency, the sailing's own figures on its first line only", () => {
    const list = { month: "2026-11", rows: [row({ variance: amount(-1000, -40) }), row({ name: "WEEK 47", group: "no_costs", estimate: null, booked: amount(0, 0), toAccrue: null, amounts: [], costs: [] })] } as unknown as interfaces.MonthAccruals;
    const cells = accrualCells(list);
    expect(cells[0]).toEqual([
      "Month",
      "Group",
      "Service",
      "Sailing",
      "Direction",
      "Accrued by",
      "Date",
      "Box's month",
      "Containers",
      "Currency",
      "Estimate",
      "Invoiced",
      "On AP's Expected",
      "To accrue",
      "Master Job extras, on AP's Expected",
      "Sailing to accrue CZK",
      "Sailing difference CZK",
      "Sailing revenue CZK",
      "Sailing revenue invoiced CZK",
      "Sailing revenue to invoice CZK",
      "Remarks",
    ]);
    expect(cells[1]).toEqual(["2026-11", "Partly invoiced or on AP's Expected", "Import from Shanghai", "WEEK 45", "import", "arrival", "2026-11-21", "2026-11", "1", "CZK", "9000,00", "0,00", "0,00", "9000,00", "0,00", "9000,00", "-1000,00", "", "", "", "invoiced: Ocean Freight"]);
    expect(cells[2]).toEqual(["2026-11", "Partly invoiced or on AP's Expected", "Import from Shanghai", "WEEK 45", "import", "arrival", "2026-11-21", "2026-11", "1", "USD", "1850,00", "1850,00", "0,00", "0,00", "0,00", "", "", "", "", "", ""]);
    // A sailing with no amount: one line, no currency, nothing to accrue worked out.
    expect(cells[3]!.slice(1, 17)).toEqual(["No box costs", "Import from Shanghai", "WEEK 47", "import", "arrival", "2026-11-21", "2026-11", "1", "", "", "", "", "", "", "", ""]);
    expect(cells).toHaveLength(4);
    expect(accrualFileName("2026-11")).toBe("Co-Loading accruals 2026-11.csv");
  });
});

// Review 2 money: a box with no date at all goes by the day it was set to Departed or its cut-off (M3), and the boxes a
// person must look at though nothing is to accrue are listed apart, among those that need a look (minors 1, 2, 3).
describe("the month-end accrual list after Review 2", () => {
  it("says a box with no departure date went by the day it was set to Departed, or its cut-off, and asks for its date (M3)", () => {
    const stage = row({ departureDate: null, accrualBasis: "stage", accrualDate: "2026-11-20", direction: "export" });
    expect(accrualBasisWords(stage)).toBe("set to Departed");
    expect(accrualBasisWords(row({ departureDate: null, accrualBasis: "cutoff", accrualDate: "2026-11-14" }))).toBe("cut-off");
    expect(accrualRemarks(stage)[0]).toBe("no departure date: set it on the sailing");
    // The CSV gives its day, as for any box.
    expect(accrualCells({ month: "2026-11", rows: [stage] } as unknown as interfaces.MonthAccruals)[1]!.slice(5, 7)).toEqual(["set to Departed", "2026-11-20"]);
  });

  it("lists the boxes to check among those that need a look, never for the record, each with why (minors 1, 2, 3)", () => {
    expect(ACCRUAL_GROUPS.indexOf("to_check")).toBeLessThan(ACCRUAL_GROUPS.indexOf("differs"));
    expect(ACCRUAL_GROUP_LABEL.to_check).toBe("Invoiced, to check");
    expect(ACCRUAL_GROUP_LABEL.differs).toBe("Invoiced in full, differs from the estimate");
    // The headline counts them: one box invoiced in full for the record, one to check for its Master Job's extras.
    expect(needLookCount({ rows: [row({ group: "differs" }), row({ group: "to_check", extrasNotInvoiced: [{ currency: "EUR", amount: 300 }] })] })).toBe(1);
    // A house's invoiced line counts toward the ocean freight's invoices.
    const onHouse = { kind: "ocean" as const, state: "invoiced" as const, accruedAtMasterJob: false, short: false, shortBy: [], ownInvoiced: [{ currency: "USD", amount: 1850 }], unvalued: false, booked: [] };
    expect(accrualRemarks(row({ group: "to_check", costs: [onHouse] }))).toEqual(["invoiced: Ocean Freight", "Ocean Freight: 1,850.00 USD of its invoices is on the shipments' own Costs - check it is not entered twice"]);
    // A cost not set against its estimate for want of a rate: the rates not read just then, or a currency with none.
    const unvalued = { ...onHouse, ownInvoiced: [], unvalued: true, booked: [] };
    expect(accrualRemarks(row({ group: "to_check", ratesNotRead: true, missingCurrencies: ["USD"], costs: [unvalued] }))).toContain(
      "Ocean Freight: not set against its estimate - the exchange rates could not be read just now, open the list again: it may still be short",
    );
    expect(accrualRemarks(row({ group: "to_check", missingCurrencies: ["GBP"], costs: [unvalued] }))).toContain("Ocean Freight: not set against its estimate - no exchange rate: it may still be short");
  });

  it("names the costs not set, and the service's defaults nobody confirmed, in the remarks and the CSV", () => {
    // CO31-2363: a box with no box cost at all, its Master Job invoiced in full.
    expect(accrualRemarks(row({ group: "incomplete", costs: [], costsNotSet: 3, costsNotSetKinds: ["origin", "ocean", "destination"] }))).toEqual(["3 costs not set: Origin Costs, Ocean Freight, Destination Costs"]);
    // CO31-0458, in Earnings' words.
    const one = row({ group: "nothing_booked", costs: [], unconfirmed: [{ containerNo: 1, kind: "ocean" }] });
    expect(accrualRemarks(one)).toEqual(["Ocean Freight is the service's default: nobody has confirmed it for this sailing"]);
    expect(accrualCells({ month: "2026-11", rows: [one] } as unknown as interfaces.MonthAccruals)[1]!.at(-1)).toBe("Ocean Freight is the service's default: nobody has confirmed it for this sailing");
    expect(accrualRemarks(row({ costs: [], containers: 2, unconfirmed: [{ containerNo: 1, kind: "ocean" }, { containerNo: 2, kind: "ocean" }] }))).toEqual([
      "Ocean Freight of container 1, Ocean Freight of container 2 are the service's defaults: nobody has confirmed them for this sailing",
    ]);
  });

  it("lists a sailing with no departure date, never set to Departed, among those that need a look (CO31-2322)", () => {
    const forgotten = row({ group: "not_departed", departureDate: null, stageBehind: true, toAccrue: null, costs: [] });
    expect(accrualTables({ rows: [forgotten] })).toMatchObject([{ group: "not_departed", label: "No departure date, not set to Departed" }]);
    expect(needLookCount({ rows: [forgotten] })).toBe(1);
    expect(accrualRemarks(forgotten)).toEqual(["no departure date: set it on the sailing", "stage still not Departed"]);
  });

  it("says a box whose Master Job could not be told is not read: the read of other sailings' Master Jobs failed", () => {
    expect(accrualRemarks(row({ group: "not_read", masterJobLeftOut: "not_read", costs: [] }))).toEqual(["its Master Job could not be read: open the list again in a moment"]);
  });
});

// Review 2 money M2 (the owner's answer "Yes, add the tick"): a manager's "All invoices are in" of a box cost.
describe("a manager's \"All invoices are in\" on the list (Review 2 money M2)", () => {
  const TICK = { byName: "Jana Nová", at: "2026-11-27T09:00:00.000Z", invoiced: [{ currency: "USD", amount: 1300 }] };
  const ocean = (more: Partial<AccrualRow["costs"][number]> = {}): AccrualRow["costs"][number] => ({
    kind: "ocean",
    state: "part",
    accruedAtMasterJob: false,
    short: true,
    shortBy: [{ currency: "USD", amount: 550 }],
    ownInvoiced: [],
    unvalued: false,
    booked: [{ currency: "USD", amount: 1300 }],
    ...more,
  });

  it("is offered on a cost with an invoice and something to accrue, or whose tick lapsed; Undo on a ticked one", () => {
    expect(invoicesInOffer(ocean())).toEqual({ tick: true, undo: false });
    expect(invoicesInOffer(ocean({ state: "invoiced", short: false, shortBy: [], invoicesIn: { ...TICK, lapsed: false } }))).toEqual({ tick: false, undo: true });
    expect(invoicesInOffer(ocean({ invoicesIn: { ...TICK, lapsed: true } }))).toEqual({ tick: true, undo: true });
    // Nothing invoiced yet, or nothing left to accrue: nothing to tick.
    expect(invoicesInOffer(ocean({ state: "not_invoiced", booked: [] }))).toEqual({ tick: false, undo: false });
    expect(invoicesInOffer(ocean({ state: "invoiced", shortBy: [] }))).toEqual({ tick: false, undo: false });
  });

  it("is offered too on a cost invoiced partly through a house's own Costs line, as the server takes it", () => {
    const own = { state: "invoiced" as const, short: false, shortBy: [], ownInvoiced: [{ currency: "USD", amount: 300 }] };
    expect(invoicesInOffer(ocean(own))).toEqual({ tick: true, undo: false });
    // Ticked already, it is only taken back; with no invoice at all there is nothing to tick.
    expect(invoicesInOffer(ocean({ ...own, invoicesIn: { ...TICK, lapsed: false } }))).toEqual({ tick: false, undo: true });
    expect(invoicesInOffer(ocean({ ...own, booked: [] }))).toEqual({ tick: false, undo: false });
    // And on one invoiced in full beside a line of it on a house's own Costs (CO31-2383).
    expect(invoicesInOffer(ocean({ ...own, ownInvoiced: [], alsoOwn: [{ currency: "EUR", amount: 1700 }] }))).toEqual({ tick: true, undo: false });
  });

  it("says who ticked it and when, or that its invoices changed since - in the remarks and the CSV", () => {
    const ticked = row({ group: "differs", costs: [ocean({ state: "invoiced", short: false, shortBy: [], invoicesIn: { ...TICK, lapsed: false } })] });
    expect(accrualRemarks(ticked)).toContain("Ocean Freight: All invoices in (Jana Nová, 27.11.2026)");
    expect(accrualCells({ month: "2026-11", rows: [ticked] } as unknown as interfaces.MonthAccruals)[1]!.at(-1)).toContain("All invoices in (Jana Nová, 27.11.2026)");
    const lapsed = row({ costs: [ocean({ invoicesIn: { ...TICK, lapsed: true } })] });
    expect(accrualRemarks(lapsed)).toContain("The invoices of Ocean Freight changed since Jana Nová ticked All invoices are in on 27.11.2026: tick it again if they are all in");
    // Nothing to tick now: never told to tick, as the list offers only Undo (CO31-2438, CO31-2436).
    const nowFull = row({ costs: [ocean({ state: "invoiced", short: false, shortBy: [], invoicesIn: { ...TICK, lapsed: true } })] });
    expect(accrualRemarks(nowFull)).toContain("The invoices of Ocean Freight changed since Jana Nová ticked All invoices are in on 27.11.2026: it is invoiced in full now, so it need not be ticked again");
    // Its Master Job not read for the box now: the tick is said to wait, without the green one, and can be taken back.
    const waits = ocean({ state: "not_invoiced", booked: [], invoicesIn: { ...TICK, lapsed: false } });
    expect(accrualRemarks(row({ costs: [waits] }))).toContain("Jana Nová ticked All invoices are in of Ocean Freight on 27.11.2026: the Master Job is not read for this box now, so it does not count until it is");
    expect(invoicesInCosts(row({ costs: [waits] }))).toMatchObject([{ holds: false, offer: { tick: false, undo: true } }]);
    const noInvoice = row({ costs: [ocean({ state: "not_invoiced", booked: [], invoicesIn: { ...TICK, lapsed: true } })] });
    expect(accrualRemarks(noInvoice)).toContain("The invoices of Ocean Freight changed since Jana Nová ticked All invoices are in on 27.11.2026: it has no invoice now, so there is nothing to tick until one is in");
  });

  it("offers the tick or Undo on the costs it is offered on, saying a tick that holds", () => {
    const r = row({
      costs: [
        ocean(),
        ocean({ kind: "origin", state: "invoiced", short: false, shortBy: [], invoicesIn: { ...TICK, lapsed: false } }),
        ocean({ kind: "destination", invoicesIn: { ...TICK, lapsed: true } }),
        ocean({ kind: "ocean", state: "not_invoiced", booked: [] }),
      ],
    });
    expect(invoicesInCosts(r).map((c) => [c.cost.kind, c.offer, c.holds])).toEqual([
      ["ocean", { tick: true, undo: false }, false],
      ["origin", { tick: false, undo: true }, true],
      // Lapsed: offered again, and no tick shown as holding.
      ["destination", { tick: true, undo: true }, false],
    ]);
    expect(invoicesInCosts(row({ costs: [] }))).toEqual([]);
  });

  it("ticks with the invoices the list showed, and Undo takes it back", () => {
    expect(invoicesInRequest(row({ sailingId: "s48" }), ocean(), true)).toEqual({ sailingId: "s48", kind: "ocean", confirmed: true, invoiced: [{ currency: "USD", amount: 1300 }] });
    expect(invoicesInRequest(row({ sailingId: "s48" }), ocean({ booked: undefined as unknown as [] }), false)).toEqual({ sailingId: "s48", kind: "ocean", confirmed: false, invoiced: [] });
    expect(invoicesInDoneWords("ocean", true)).toBe("All invoices of Ocean Freight are in: nothing more of it is accrued here");
    expect(invoicesInDoneWords("destination", false)).toBe('"All invoices are in" of Destination Costs taken back');
  });

  it("asks before it ticks, and shows a ticked cost with who and when", () => {
    expect(invoicesInConfirmWords("ocean", "WEEK 48")).toBe(
      "Nothing more of Ocean Freight is accrued here for WEEK 48. The difference from its estimate stays shown. An estimate of it still on the Master Job or a shipment stays on Accounts Payable's Expected: delete it if no invoice will come.",
    );
    expect(invoicesInTickedWords({ ...TICK, lapsed: false })).toBe("All invoices are in · Jana Nová · 27.11.2026");
    // The day in Prague, whatever the computer's own zone.
    expect(invoicesInTickedWords({ ...TICK, at: "2026-11-27T23:30:00.000Z", lapsed: false })).toBe("All invoices are in · Jana Nová · 28.11.2026");
  });
});

// Review money M3 (the owner's "yes"): a box still not invoiced in full stays on every later month's list until it is.
describe("the boxes of earlier months still open (Review money M3)", () => {
  const carried = row({ sailingId: "s40", name: "WEEK 40", group: "part_booked", accrualDate: "2026-10-21", fromMonth: "2026-10" });
  const list = {
    month: "2026-11",
    rows: [row(), carried],
    toAccrueCzk: 9000,
    toAccrueByCurrency: [{ currency: "CZK", amount: 9000 }],
    earlier: { from: "2024-11-01", boxes: 1, toAccrueCzk: 37000, toAccrueByCurrency: [{ currency: "USD", amount: 1850 }], notJudged: 0, olderNotLookedAt: 0 },
    totalToAccrueCzk: 46000,
    totalToAccrueByCurrency: [{ currency: "CZK", amount: 9000 }, { currency: "USD", amount: 1850 }],
  } as unknown as interfaces.MonthAccruals;

  it("lists them in a group of their own, each with its month and how it stands, apart from the month's own boxes", () => {
    expect(ownRows(list).map((r) => r.name)).toEqual(["WEEK 45"]);
    expect(earlierRows(list).map((r) => r.name)).toEqual(["WEEK 40"]);
    expect(EARLIER_LABEL).toBe("Earlier months, still open");
    expect(fromMonthWords(carried)).toBe("from October 2026 · Partly invoiced or on AP's Expected");
    expect(fromMonthWords(row())).toBe("");
    // The month's own boxes that need a look: the earlier ones are said apart.
    expect(needLookCount(list)).toBe(1);
  });

  it("says what is to accrue for the month's boxes and for the earlier months' apart, and their sum", () => {
    expect(toAccrueHeadline(list)).toBe("To accrue: 9,000.00 CZK for November 2026 boxes + 1,850.00 USD (37,000.00 CZK) for 1 box of earlier months = 9,000.00 CZK + 1,850.00 USD (46,000.00 CZK).");
    // With none of earlier months, or from an API before them: as before. CZK alone is said once (CO31-2402).
    expect(toAccrueHeadline({ ...list, earlier: { ...list.earlier, boxes: 0 } })).toBe("To accrue: 9,000.00 CZK.");
    expect(toAccrueHeadline({ month: "2026-11", toAccrueCzk: 0, toAccrueByCurrency: [] })).toBe("To accrue: 0.00 CZK.");
  });

  it("shows the month's own boxes by group, then the earlier months' in a table of their own after them", () => {
    const none = row({ sailingId: "s46", name: "WEEK 46", group: "nothing_booked" });
    const tables = accrualTables({ rows: [carried, row(), none] });
    expect(tables.map((t) => [t.group, t.label, t.rows.map((r) => r.name)])).toEqual([
      ["nothing_booked", "Estimated, nothing invoiced", ["WEEK 46"]],
      ["part_booked", "Partly invoiced or on AP's Expected", ["WEEK 45"]],
      ["earlier", "Earlier months, still open", ["WEEK 40"]],
    ]);
    expect(tables.at(-1)!.hint).toContain("Each says the month it is from and how it stands.");
    expect(accrualTables({ rows: [row()] }).map((t) => t.group)).toEqual(["part_booked"]);
  });

  it("heads the list with the month's boxes, the earlier months' still open and what is to accrue", () => {
    const head = { ...list, monthOpen: false, to: "2026-11-30", sailings: 1, bookedInFull: 0 } as interfaces.MonthAccruals;
    expect(accrualsSummary(head)).toBe(
      "1 box in November 2026: none is invoiced in full, 1 needs a look. 1 box of earlier months is still open. To accrue: 9,000.00 CZK for November 2026 boxes + 1,850.00 USD (37,000.00 CZK) for 1 box of earlier months = 9,000.00 CZK + 1,850.00 USD (46,000.00 CZK).",
    );
    // The running month: up to today, and nothing to accrue said with no box at all.
    expect(accrualsSummary({ ...head, monthOpen: true, to: "2026-11-24", sailings: 2, bookedInFull: 2, rows: [row({ group: "differs" }), row({ group: "differs" }), carried] })).toBe(
      "2 boxes in November 2026 up to 24.11.2026: 2 are invoiced in full, none needs a look. 1 box of earlier months is still open. To accrue: 9,000.00 CZK for November 2026 boxes + 1,850.00 USD (37,000.00 CZK) for 1 box of earlier months = 9,000.00 CZK + 1,850.00 USD (46,000.00 CZK).",
    );
    expect(accrualsSummary({ ...head, monthOpen: true, sailings: 0, bookedInFull: 0, rows: [] })).toBe("No box is in November 2026 so far.");
  });

  it("says a list whose reads were cut may miss boxes, and nothing when all were read (CO31-2420)", () => {
    expect(notAllReadWords({ notAllRead: true })).toContain("boxes may be missing from it and from its totals");
    expect(notAllReadWords({})).toBe("");
  });

  it("explains every day an import box may go by (CO31-2520)", () => {
    expect(ACCRUALS_EXPLAINED).toContain("else the one worked out from its departure and the service's Transit days; with none of these known, by its departure), an export box by its departure.");
  });

  it("explains that a box stays until it is invoiced in full or ticked, and that the list is worked out as things stand today", () => {
    expect(ACCRUALS_EXPLAINED).toContain("A box stays on every later month's list until it is invoiced in full or its open costs are ticked \"All invoices are in\", so a month's accruals can be reversed and booked again whole.");
    expect(ACCRUALS_EXPLAINED).toContain("The list is worked out as things stand today, not as they stood at that month's end, and looks back 24 months.");
    expect(MONTH_OPEN_HINT).toBe("The month is not over: boxes whose day is still to come in it are not on the list yet.");
  });

  it("says which earlier boxes could not be judged, and how many sailings are older than it looks back - never dropped silently", () => {
    expect(earlierNotes(list)).toEqual([]);
    expect(earlierNotes({ earlier: { ...list.earlier, notJudged: 2, olderNotLookedAt: 1 } })).toEqual([
      "2 boxes of earlier months could not be judged: their invoices could not be read just now. Open the list again in a moment.",
      "1 sailing with a departure before 01.11.2024 is older than the list looks back and is not looked at: open its Earnings if one is still not invoiced in full.",
    ]);
    expect(earlierNotes({})).toEqual([]);
  });

  it("goes to CSV with the group and the month the box is from", () => {
    const cells = accrualCells(list);
    const at = (name: string) => cells[0]!.indexOf(name);
    expect(cells.slice(1).map((c) => [c[at("Month")], c[at("Group")], c[at("Sailing")], c[at("Box's month")]])).toEqual([
      ["2026-11", "Partly invoiced or on AP's Expected", "WEEK 45", "2026-11"],
      ["2026-11", "Partly invoiced or on AP's Expected", "WEEK 45", "2026-11"],
      ["2026-11", "Earlier months, still open: Partly invoiced or on AP's Expected", "WEEK 40", "2026-10"],
      ["2026-11", "Earlier months, still open: Partly invoiced or on AP's Expected", "WEEK 40", "2026-10"],
    ]);
  });
});

describe("a service month by month", () => {
  it("says how many sailings have left, and that too few cannot judge the service", () => {
    expect(monthsWords({ sailingsLeft: 3, enough: false, noDate: 0 })).toBe("Only 3 sailings have left so far: too few to judge the service by. Read these months once 8 have left.");
    expect(monthsWords({ sailingsLeft: 12, enough: true, noDate: 1 })).toBe("12 sailings have left so far. 1 of them has no departure date and stands in no month.");
  });

  it("says the boxes left out as most likely never sailed (Test Council S2-07)", () => {
    expect(monthsWords({ sailingsLeft: 9, enough: true, noDate: 0, notSailed: 1 })).toBe("9 sailings have left so far. 1 sailing with nothing on it, never set to Departed, is left out: most likely it did not sail.");
    expect(monthsWords({ sailingsLeft: 9, enough: true, noDate: 0, notSailed: 0 })).toBe("9 sailings have left so far.");
  });

  it("says how many customers were told", () => {
    expect(toldWords({ told: 7, toTell: 8 })).toBe("7 of 8");
    expect(toldWords({ told: 8, toTell: 8 })).toBe("all 8");
    expect(toldWords({ told: 0, toTell: 0 })).toBe("—");
  });
});

describe("the revenue beside the costs (Council Outlay 19, F3)", () => {
  const revenue = { total: amount(100_000, 4000), invoiced: amount(60_000, 2400), toInvoice: amount(40_000, 1600), shipments: 3, openShipments: 2, notPriced: 1, complete: true };

  it("is three columns of the CSV, on a sailing's first line only", () => {
    const cells = accrualCells({ month: "2026-11", rows: [row({ revenue })] } as unknown as interfaces.MonthAccruals);
    expect(cells[1]!.slice(17, 20)).toEqual(["100000,00", "60000,00", "40000,00"]);
    expect(cells[2]!.slice(17, 20)).toEqual(["", "", ""]);
  });

  it("says which shipments are still open, and what is left out", () => {
    expect(accrualRemarks(row({ revenue }))).toEqual(expect.arrayContaining(["2 of 3 shipments not invoiced in full", "1 of 3 shipments with no price yet"]));
    expect(accrualRemarks(row({ revenue: { ...revenue, openShipments: 0, notPriced: 0, complete: false } })).join()).toMatch(/revenue not complete/);
    expect(accrualRemarks(row({ revenue: null })).join()).not.toMatch(/revenue|shipments/);
  });

  it("needs a look and has its sum in the headline", () => {
    const list = { month: "2026-11", monthOpen: false, to: "2026-11-30", sailings: 1, bookedInFull: 0, rows: [row({ group: "revenue_open", revenue })], toAccrueCzk: 0, toAccrueByCurrency: [], toInvoiceCzk: 40_000, totalToInvoiceCzk: 65_000 };
    expect(needLookCount(list)).toBe(1);
    expect(accrualsSummary(list)).toMatch(/Revenue still to invoice: 65,000\.00 CZK\.$/);
    expect(accrualTables(list as unknown as interfaces.MonthAccruals).map((t) => t.label)).toContain("Costs all in, revenue not invoiced");
  });
});

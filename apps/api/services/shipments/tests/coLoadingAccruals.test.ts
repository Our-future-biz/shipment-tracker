import { describe, expect, it } from "vitest";
import type { BoxBookingLine, SailingEarnings } from "../interfaces/interfaces";
import { boxCostsOf, type BoxCostStored, type BoxRates } from "../lib/coLoadingBoxCosts";
import { boxBooked } from "../lib/coLoadingBooked";
import { accrualDayIn, accrualDayOf, accrualRow, accrualWindow, dayAfter, daySetToLeave, lookBackFrom, monthAccruals, notDepartedDayIn, type AccrualSailing } from "../lib/coLoadingAccruals";
import { boxNeverSailed, serviceMonths, type MonthSailing } from "../lib/coLoadingMonths";
import { invoicesInRefusal } from "../lib/coLoadingInvoicesIn";

// The month-end accrual list (Owl Council 2, F10) as the Test Council's fixes left it: what is invoiced is the
// carrier's invoice on the sailing's Master Job (S2-01), each box cost is judged by itself and a difference is
// never accrued (S2-04), a cost not set keeps the box on the list (S2-18), a box that never sailed is listed
// apart (S2-07), a box is in the month of its tax date (S2-Q1), and each currency is said (S2-Q4).

const RATES: BoxRates = { rates: new Map([["EUR", 25], ["USD", 20]]), fixingDate: "2026-11-03", provisional: false };
const MONTH = { from: "2026-11-01", to: "2026-11-30", monthOpen: false };
const cost = (kind: string, amount: number | null, currency = "EUR", containerNo = 1): BoxCostStored => ({ containerNo, kind, amount, currency, note: "" });
const line = (kind: BoxBookingLine["kind"], amount: number, currency = "EUR", booked = false): BoxBookingLine => ({ kind, booked, currency, amount });
// The pilot box: 1,850 USD of ocean freight and 9,000 CZK at destination; origin known to cost nothing.
const PILOT = [cost("origin", 0, "CZK"), cost("ocean", 1850, "USD"), cost("destination", 9000, "CZK")];

type Box = { stored?: BoxCostStored[]; containers?: number; masterJob?: BoxBookingLine[] | null; own?: BoxBookingLine[] | null; shipments?: number; known?: boolean; /** CZK of revenue, and what of it is invoiced; fully invoiced when left out. */ revenue?: [number, number]; open?: number; unpriced?: number };
const eurOf = (czk: number) => ({ czk, eur: czk / 25 });
const revenueOf = (b: Box) => {
  const [all, done] = b.revenue ?? [100000, 100000];
  return { total: eurOf(all), invoiced: eurOf(done), toInvoice: eurOf(all - done), openShipments: b.open ?? (all === done ? 0 : 1) };
};
const earnings = (b: Box = {}): SailingEarnings => {
  const box = boxCostsOf(b.containers ?? 1, b.stored ?? PILOT, RATES, "2026-11-03");
  const booked = boxBooked(box, b.masterJob === null ? null : { id: "mj-1", lines: b.masterJob ?? [] }, b.own === undefined ? [] : b.own, RATES);
  return { moneyKnown: b.known ?? true, totals: { shipments: b.shipments ?? 3 }, notes: { noSelling: b.unpriced ?? 0, missingCurrencies: [] }, rows: [], revenue: revenueOf(b), boxCosts: box, booked } as unknown as SailingEarnings;
};
const sailing = (name: string, b: Box = {}, more: Partial<AccrualSailing> = {}): AccrualSailing => ({
  sailingId: name,
  serviceId: "svc",
  serviceName: "Import from Shanghai",
  name,
  departureDate: "2026-11-03",
  stage: "departed",
  containers: b.containers ?? 1,
  direction: "import",
  day: { date: "2026-11-21", basis: "arrival" },
  earnings: earnings(b),
  ...more,
});

describe("what is to accrue of a box (Test Council S2-01)", () => {
  it("is the whole box while nothing of it is typed on its Master Job or its shipments", () => {
    const row = accrualRow(sailing("WEEK 45", { masterJob: [] }))!;
    expect(row).toMatchObject({ group: "nothing_booked", booked: { czk: 0, eur: 0 }, onExpected: { czk: 0, eur: 0 }, toAccrue: { czk: 46000, eur: 1840 } });
    expect(row.amounts).toEqual([
      { currency: "CZK", estimate: 9000, booked: 0, onExpected: 0, toAccrue: 9000 },
      { currency: "USD", estimate: 1850, booked: 0, onExpected: 0, toAccrue: 1850 },
    ]);
  });

  // Mock test sheet of system-31, fault 1: this case used to accrue the whole box here, while Accounts Payable's Expected
  // list accrued the same Master Job lines.
  it("is nothing while its Master Job holds the desk's estimates: Accounts Payable's Expected list accrues them, and the box waits for its invoices", () => {
    const week45 = sailing("WEEK 45", { masterJob: [line("ocean", 1850, "USD"), line("destination", 9000, "CZK")] });
    const row = accrualRow(week45)!;
    expect(row).toMatchObject({ group: "part_booked", booked: { czk: 0, eur: 0 }, onExpected: { czk: 46000, eur: 1840 }, toAccrue: { czk: 0, eur: 0 } });
    expect(row.amounts).toEqual([
      { currency: "CZK", estimate: 9000, booked: 0, onExpected: 9000, toAccrue: 0 },
      { currency: "USD", estimate: 1850, booked: 0, onExpected: 1850, toAccrue: 0 },
    ]);
    // Never counted as invoiced in full, and the month's total has nothing of it.
    expect(monthAccruals("2026-11", MONTH, [week45])).toMatchObject({ sailings: 1, bookedInFull: 0, toAccrueCzk: 0, toAccrueByCurrency: [], totalToAccrueCzk: 0 });
    // Nor does it drop off the later months' lists before its invoices are in.
    const carried = monthAccruals("2026-12", { from: "2026-12-01", to: "2026-12-31", monthOpen: false }, [], { from: "2024-12-01", sailings: [week45], olderNotLookedAt: 0 });
    expect(carried.rows).toMatchObject([{ name: "WEEK 45", group: "part_booked", fromMonth: "2026-11" }]);
    expect(carried).toMatchObject({ totalToAccrueCzk: 0 });
  });

  it("is only the costs not typed on the Master Job, and what the sailing estimates above it", () => {
    // Ocean freight is on the Master Job at 1,500 USD of the sailing's 1,850; destination is typed on the sailing only.
    const row = accrualRow(sailing("WEEK 45", { masterJob: [line("ocean", 1500, "USD")] }))!;
    expect(row).toMatchObject({ group: "part_booked", onExpected: { czk: 30000, eur: 1200 }, toAccrue: { czk: 16000, eur: 640 } });
    expect(row.amounts).toEqual([
      { currency: "CZK", estimate: 9000, booked: 0, onExpected: 0, toAccrue: 9000 },
      { currency: "USD", estimate: 1850, booked: 0, onExpected: 1500, toAccrue: 350 },
    ]);
  });

  it("does not wait for a Master Job line estimated at 0: Expected lists none", () => {
    expect(accrualRow(sailing("WEEK 45", { masterJob: [line("origin", 0, "CZK")] }))).toMatchObject({ group: "nothing_booked", toAccrue: { czk: 46000 } });
    // Everything else invoiced: off the list, as a box with no such line.
    expect(accrualRow(sailing("WEEK 45", { masterJob: [line("origin", 0, "CZK"), line("ocean", 1850, "USD", true), line("destination", 9000, "CZK", true)] }))).toBeNull();
  });

  it("leaves out demurrage invoiced on the Master Job, and names extras still without an invoice", () => {
    const row = accrualRow(sailing("WEEK 45", { stored: [cost("ocean", 2000)], masterJob: [line("extra", 800, "EUR", true), line("extra", 300)] }))!;
    expect(row).toMatchObject({ group: "nothing_booked", toAccrue: { czk: 50000, eur: 2000 }, extrasNotInvoiced: [{ currency: "EUR", amount: 300 }] });
  });

  // Review money minor 3: a box invoiced in full at its estimate left the list, and with it the Master Job's extras with
  // no invoice. Review 2 money minor 3: this test then pinned such a box "for the record", counted as invoiced in full, so
  // the headline said "none needs a look" while the extras still wait for their invoices. It is among those that need a
  // look now. Accounts Payable's Expected list accrues the extras since 24 Dec 2026: never in the totals here.
  it("lists a box invoiced in full to be checked, among those that need a look, while its Master Job has extras with no invoice", () => {
    const invoiced = [line("ocean", 1850, "USD", true), line("destination", 9000, "CZK", true)];
    const row = accrualRow(sailing("WEEK 45", { masterJob: [...invoiced, line("extra", 300)] }))!;
    expect(row).toMatchObject({ group: "to_check", toAccrue: { czk: 0, eur: 0 }, variance: null, extrasNotInvoiced: [{ currency: "EUR", amount: 300 }] });
    // The headline follows: not invoiced in full, and nothing of the extras in the totals.
    expect(monthAccruals("2026-11", MONTH, [sailing("WEEK 45", { masterJob: [...invoiced, line("extra", 300)] })])).toMatchObject({ sailings: 1, bookedInFull: 0, toAccrueCzk: 0, toAccrueByCurrency: [] });
    // With a difference from the estimate as well, the extras still decide: to be checked, the difference shown.
    expect(accrualRow(sailing("WEEK 45", { masterJob: [line("ocean", 1800, "USD", true), line("destination", 9000, "CZK", true), line("extra", 300)] }))).toMatchObject({ group: "to_check", variance: { czk: -1000, eur: -40 } });
    // Invoiced extras leave nothing to show.
    expect(accrualRow(sailing("WEEK 45", { masterJob: [...invoiced, line("extra", 300, "EUR", true)] }))).toBeNull();
  });

  it("takes the shipments' own estimates off, as Accounts Payable's Expected list accrues them, and names freight entered twice", () => {
    expect(accrualRow(sailing("WEEK 48", { stored: [cost("ocean", 2000)], masterJob: [], own: [line("ocean", 1700)] }))).toMatchObject({ group: "part_booked", toAccrue: { czk: 7500, eur: 300 }, onExpected: { czk: 42500, eur: 1700 }, alsoOwn: [] });
    // On the Master Job as well: Expected holds both, nothing is left here, and the shipments' are named.
    const row = accrualRow(sailing("WEEK 48", { stored: [cost("ocean", 2000)], masterJob: [line("ocean", 2000)], own: [line("ocean", 1700)] }))!;
    expect(row).toMatchObject({ group: "part_booked", toAccrue: { czk: 0, eur: 0 }, onExpected: { czk: 92500, eur: 3700 }, alsoOwn: [{ currency: "EUR", amount: 1700 }] });
  });

  it("is not judged when what is invoiced could not be read", () => {
    expect(accrualRow(sailing("W", { masterJob: null }))).toMatchObject({ group: "not_read", toAccrue: null, booked: null });
    expect(accrualRow(sailing("W", { own: null }))).toMatchObject({ group: "not_read", toAccrue: null });
    expect(accrualRow(sailing("W", { known: false }))).toMatchObject({ group: "not_read" });
  });

  it("asks for box costs only where nothing at all is known of the box", () => {
    expect(accrualRow(sailing("W", { stored: [] }))).toMatchObject({ group: "no_costs", estimate: null, toAccrue: null });
    // No box costs on the sailing, but the Master Job carries estimates: Accounts Payable's Expected accrues them, said so.
    const row = accrualRow(sailing("W", { stored: [], masterJob: [line("destination", 9000, "CZK")] }))!;
    expect(row).toMatchObject({ group: "part_booked", onExpected: { czk: 9000, eur: 360 }, toAccrue: { czk: 0, eur: 0 } });
    expect(row.costs.find((c) => c.kind === "destination")).toEqual({ kind: "destination", state: "not_invoiced", accruedAtMasterJob: true, short: false, shortBy: [], ownInvoiced: [], unvalued: false, booked: [] });
  });
});

describe("each box cost judged by itself (Test Council S2-04)", () => {
  it("accrues only the cost not invoiced yet: the ocean freight's invoice is in, the destination's is not", () => {
    const row = accrualRow(sailing("WEEK 45", { masterJob: [line("ocean", 1850, "USD", true)] }))!;
    expect(row).toMatchObject({ group: "part_booked", toAccrue: { czk: 9000, eur: 360 }, booked: { czk: 37000, eur: 1480 } });
    // Typed on the Master Job with no invoice: Accounts Payable's Expected list accrues it instead.
    expect(accrualRow(sailing("WEEK 45", { masterJob: [line("ocean", 1850, "USD", true), line("destination", 9000, "CZK")] }))).toMatchObject({ group: "part_booked", onExpected: { czk: 9000, eur: 360 }, toAccrue: { czk: 0, eur: 0 } });
    expect(row.amounts.find((a) => a.currency === "USD")).toEqual({ currency: "USD", estimate: 1850, booked: 1850, onExpected: 0, toAccrue: 0 });
    expect(row.costs.map((c) => [c.kind, c.state])).toEqual([
      ["origin", "not_invoiced"],
      ["ocean", "invoiced"],
      ["destination", "not_invoiced"],
    ]);
  });

  // Review money M1: this test used to pin one container's invoice of two as "invoiced in full, differs from the
  // estimate" with nothing to accrue - the other container's 1,850 USD was accrued nowhere. It is partly invoiced now.
  it("accrues the rest of a cost invoiced far below its estimate, and never counts its box invoiced in full", () => {
    // WEEK 48, the reviewer's case: two 40' HC; container 1's freight invoice is in, container 2's has not come, and
    // Destination is invoiced in full.
    const two = [cost("origin", 0, "CZK", 1), cost("ocean", 1850, "USD", 1), cost("destination", 9000, "CZK", 1), cost("origin", 0, "CZK", 2), cost("ocean", 1850, "USD", 2), cost("destination", 9000, "CZK", 2)];
    const week48 = sailing("WEEK 48", { containers: 2, stored: two, masterJob: [line("ocean", 1850, "USD", true), line("destination", 18000, "CZK", true)] });
    const one = accrualRow(week48)!;
    expect(one).toMatchObject({ group: "part_booked", toAccrue: { czk: 37000, eur: 1480 }, variance: null });
    expect(one.amounts.find((a) => a.currency === "USD")).toEqual({ currency: "USD", estimate: 3700, booked: 1850, onExpected: 0, toAccrue: 1850 });
    expect(one.costs.find((c) => c.kind === "ocean")).toEqual({
      kind: "ocean",
      state: "part",
      accruedAtMasterJob: false,
      short: true,
      shortBy: [{ currency: "USD", amount: 1850 }],
      ownInvoiced: [],
      unvalued: false,
      booked: [{ currency: "USD", amount: 1850 }],
    });
    // The headline: one box, none invoiced in full, 1,850 USD to accrue.
    expect(monthAccruals("2026-11", MONTH, [week48])).toMatchObject({ sailings: 1, bookedInFull: 0, toAccrueCzk: 37000, toAccrueByCurrency: [{ currency: "USD", amount: 1850 }] });
    // Both invoices in, a little less than estimated: a difference only, off the accruals.
    const both = accrualRow(sailing("WEEK 49", { containers: 2, stored: two, masterJob: [line("ocean", 3600, "USD", true), line("destination", 18000, "CZK", true)] }))!;
    expect(both).toMatchObject({ group: "differs", toAccrue: { czk: 0, eur: 0 }, variance: { czk: -2000, eur: -80 } });
    expect(both.costs.find((c) => c.kind === "ocean")).toMatchObject({ state: "invoiced", short: false, shortBy: [] });
  });

  it("accrues what Destination is short by when one supplier's invoice is all that is in (Review money M1)", () => {
    // The haulier's port-to-hub invoice of 1,250 CZK is on the Master Job; the CFS agent's is not, and was never typed there.
    const row = accrualRow(sailing("WEEK 47", { masterJob: [line("ocean", 1850, "USD", true), line("destination", 1250, "CZK", true)] }))!;
    expect(row).toMatchObject({ group: "part_booked", toAccrue: { czk: 7750, eur: 310 }, variance: null });
    expect(row.amounts.find((a) => a.currency === "CZK")).toEqual({ currency: "CZK", estimate: 9000, booked: 1250, onExpected: 0, toAccrue: 7750 });
  });

  it("keeps a box whose shortfall Accounts Payable's Expected list accrues on the list as partly invoiced, with nothing accrued twice (Review money M1)", () => {
    // No Master Job: 1,200 EUR of the houses' freight is invoiced, their 800 EUR estimate is on Expected.
    const row = accrualRow(sailing("WEEK 46", { stored: [cost("origin", 0, "CZK"), cost("ocean", 2000), cost("destination", 0, "CZK")], masterJob: [], own: [line("ocean", 1200, "EUR", true), line("ocean", 800)] }))!;
    expect(row).toMatchObject({ group: "part_booked", toAccrue: { czk: 0, eur: 0 }, onExpected: { czk: 20000, eur: 800 } });
    expect(monthAccruals("2026-11", MONTH, [sailing("WEEK 46", { stored: [cost("ocean", 2000)], masterJob: [], own: [line("ocean", 1200, "EUR", true), line("ocean", 800)] })])).toMatchObject({ bookedInFull: 0, toAccrueCzk: 0 });
  });

  it("asks nothing of a box invoiced at its estimate, whatever the rates did since: it is off the list", () => {
    expect(accrualRow(sailing("WEEK 45", { masterJob: [line("ocean", 1850, "USD", true), line("destination", 9000, "CZK", true)] }))).toBeNull();
  });

  it("never accrues the rest of an invoice lower than its estimate: the difference is shown apart", () => {
    const row = accrualRow(sailing("WEEK 45", { masterJob: [line("ocean", 1800, "USD", true), line("destination", 9000, "CZK", true)] }))!;
    expect(row).toMatchObject({ group: "differs", toAccrue: { czk: 0, eur: 0 }, variance: { czk: -1000, eur: -40 } });
    const list = monthAccruals("2026-11", MONTH, [sailing("WEEK 45", { masterJob: [line("ocean", 1800, "USD", true), line("destination", 9000, "CZK", true)] })]);
    // Invoiced in full: counted so, though it is shown.
    expect(list).toMatchObject({ sailings: 1, bookedInFull: 1, toAccrueCzk: 0 });
  });
});

describe("a box cost not set (Test Council S2-18)", () => {
  it("keeps the box on the list as incomplete once what is estimated is invoiced", () => {
    const row = accrualRow(sailing("WEEK 46", { containers: 2, stored: [cost("ocean", 1850, "USD", 1), cost("origin", 0, "CZK", 1), cost("destination", 9000, "CZK", 1)], masterJob: [line("ocean", 1850, "USD", true), line("destination", 9000, "CZK", true)] }))!;
    expect(row).toMatchObject({ group: "incomplete", costsNotSet: 3, toAccrue: { czk: 0, eur: 0 } });
  });

  it("leaves it with what is to accrue where something is, and says the costs not set", () => {
    expect(accrualRow(sailing("WEEK 46", { stored: [cost("ocean", 1850, "USD")] }))).toMatchObject({ group: "nothing_booked", costsNotSet: 2 });
  });
});

describe("a box that never sailed (Test Council S2-07)", () => {
  it("is listed apart with nothing accrued, while one that did sail empty is judged", () => {
    expect(boxNeverSailed("open", 0)).toBe(true);
    expect(boxNeverSailed("departed", 0)).toBe(false);
    expect(boxNeverSailed("closed", 2)).toBe(false);
    const row = accrualRow(sailing("WEEK 48", { shipments: 0 }, { stage: "open" }))!;
    expect(row).toMatchObject({ group: "not_sailed", toAccrue: null, stageBehind: true });
    expect(row.amounts.every((a) => a.toAccrue === 0)).toBe(true);
    expect(accrualRow(sailing("WEEK 48", { shipments: 0 }))).toMatchObject({ group: "nothing_booked" });
  });

  it("is in no month of the month view, and not counted as a sailing that left", () => {
    const sailed = (id: string, stage: string, shipments: number): MonthSailing => ({
      sailingId: id,
      departureDate: "2026-11-06",
      stage,
      containers: 1,
      fullPct: 80,
      earnings: { moneyKnown: true, complete: true, totals: { shipments, profit: { czk: -50000, eur: -2000 }, marginPct: null }, boxCosts: { set: true, notSet: [], ignoredContainers: [], rateProvisional: false, containers: [] }, notes: { noSelling: 0 }, breakEven: null } as unknown as SailingEarnings,
      sailed: 0,
      sailedTold: 0,
      rolled: 4,
      rolledTold: 4,
    });
    const left = [{ stage: "open", departureDate: "2026-11-06", countedShipments: 0 }, { stage: "departed", departureDate: "2026-11-13" }];
    const view = serviceMonths([sailed("blank", "open", 0), { ...sailed("w46", "departed", 3), departureDate: "2026-11-13" }], left, "2026-11-26");
    expect(view.months).toMatchObject([{ month: "2026-11", sailings: 1, boxes: 1, rolled: 4 }]);
    expect(view).toMatchObject({ sailingsLeft: 1, notSailed: 1 });
  });

  it("is not counted toward the eight sailings that left when it lies before the months shown either", () => {
    // Eight left by their stage, and a blank box of two years ago left only by its date: seven real ones and the blank were "eight".
    const departed = Array.from({ length: 7 }, (_, i) => ({ stage: "departed", departureDate: `2026-0${i + 1}-10` }));
    const view = serviceMonths([], [...departed, { stage: "open", departureDate: "2024-10-04", countedShipments: 0 }, { stage: "open", departureDate: "2024-10-11", countedShipments: 2 }], "2026-11-26");
    expect(view).toMatchObject({ sailingsLeft: 8, enough: true });
    expect(serviceMonths([], [...departed, { stage: "open", departureDate: "2024-10-04", countedShipments: 0 }], "2026-11-26")).toMatchObject({ sailingsLeft: 7, enough: false });
  });
});

describe("each currency as it is booked (Test Council S2-Q4)", () => {
  it("adds the list's accruals up in CZK and in each currency, the groups in order", () => {
    const list = monthAccruals("2026-11", MONTH, [
      sailing("WEEK 46", { masterJob: [line("ocean", 1850, "USD", true)] }, { day: { date: "2026-11-25", basis: "eta" } }),
      sailing("WEEK 45", { masterJob: [] }, { day: { date: "2026-11-21", basis: "arrival" } }),
      sailing("WEEK 47", { stored: [] }),
    ]);
    expect(list.rows.map((r) => [r.name, r.group, r.accrualDate, r.accrualBasis])).toEqual([
      ["WEEK 45", "nothing_booked", "2026-11-21", "arrival"],
      ["WEEK 46", "part_booked", "2026-11-25", "eta"],
      ["WEEK 47", "no_costs", "2026-11-21", "arrival"],
    ]);
    expect(list.toAccrueCzk).toBe(46000 + 9000);
    expect(list.toAccrueByCurrency).toEqual([
      { currency: "CZK", amount: 18000 },
      { currency: "USD", amount: 1850 },
    ]);
  });
});

describe("the month a box is accrued in (Test Council S2-Q1)", () => {
  const TODAY = "2026-12-03";
  const ship = (more: Partial<{ actualArrival: string | null; estimatedArrival: string | null; actualDeparture: string | null }> = {}) => ({ actualArrival: null, estimatedArrival: null, actualDeparture: null, ...more });

  it("is an import box's arrival: the actual one, else the estimated one, else the one from the transit days, else its departure", () => {
    expect(accrualDayOf("import", { departureDate: "2026-11-28" }, [ship({ actualArrival: "2026-12-01", estimatedArrival: "2026-12-16" })], "2026-12-16", TODAY)).toEqual({ date: "2026-12-01", basis: "arrival" });
    expect(accrualDayOf("import", { departureDate: "2026-11-28" }, [ship({ estimatedArrival: "2026-12-16" })], "2026-12-15", TODAY)).toEqual({ date: "2026-12-16", basis: "eta" });
    expect(accrualDayOf("import", { departureDate: "2026-11-28" }, [ship()], "2026-12-16", TODAY)).toEqual({ date: "2026-12-16", basis: "transit" });
    expect(accrualDayOf("import", { departureDate: "2026-11-28" }, [], null, TODAY)).toEqual({ date: "2026-11-28", basis: "departure" });
    expect(accrualDayOf("import", { departureDate: null }, [], null, TODAY)).toBeNull();
  });

  it("goes by what most of the shipments say, and takes no actual date that is still to come", () => {
    const shipments = [ship({ actualArrival: "2026-11-21" }), ship({ actualArrival: "2026-11-21" }), ship({ actualArrival: "2026-10-21" })];
    expect(accrualDayOf("import", { departureDate: "2026-11-03" }, shipments, null, TODAY)).toEqual({ date: "2026-11-21", basis: "arrival" });
    expect(accrualDayOf("import", { departureDate: "2026-11-03" }, [ship({ actualArrival: "2026-12-20", estimatedArrival: "2026-12-20" })], null, TODAY)).toEqual({ date: "2026-12-20", basis: "eta" });
  });

  it("is an export box's departure: the actual one its shipments carry, else the sailing's departure date", () => {
    expect(accrualDayOf("export", { departureDate: "2026-10-28" }, [ship({ actualDeparture: "2026-11-02" })], null, TODAY)).toEqual({ date: "2026-11-02", basis: "atd" });
    expect(accrualDayOf("Export", { departureDate: "2026-11-02" }, [ship({ estimatedArrival: "2026-12-01" })], "2026-11-20", TODAY)).toEqual({ date: "2026-11-02", basis: "departure" });
  });

  it("reads the departures from four months before the month to six weeks after it", () => {
    expect(accrualWindow({ from: "2026-10-01", to: "2026-10-31" })).toEqual({ from: "2026-06-03", to: "2026-12-15" });
  });
});

// Review money minor 8 (Test Council S2-08): a sailing set to Departed before "Departed" asked for the day has no
// departure date, so no window of departures held it and it was on no month's list.
describe("a sailing that left with no departure date (Review money minor 8)", () => {
  const TODAY = "2026-11-26";
  const NOVEMBER = { from: "2026-11-01", to: "2026-11-26" };
  const OCTOBER = { from: "2026-10-01", to: "2026-10-31" };
  const ship = (more: Partial<{ actualArrival: string | null; estimatedArrival: string | null; actualDeparture: string | null }> = {}) => ({ actualArrival: null, estimatedArrival: null, actualDeparture: null, ...more });
  const undated = { departureDate: null, stage: "departed" };

  it("is in the month its shipments' dates give it, as any box", () => {
    expect(accrualDayIn("2026-10", OCTOBER, "import", undated, [ship({ estimatedArrival: "2026-10-20" })], null, TODAY)).toEqual({ date: "2026-10-20", basis: "eta" });
    expect(accrualDayIn("2026-11", NOVEMBER, "import", undated, [ship({ estimatedArrival: "2026-10-20" })], null, TODAY)).toBeNull();
    // An import with no arrival known goes by the day its shipments left, which "Departed" wrote on them.
    expect(accrualDayIn("2026-10", OCTOBER, "import", undated, [ship({ actualDeparture: "2026-10-09" })], null, TODAY)).toEqual({ date: "2026-10-09", basis: "atd" });
    expect(accrualDayIn("2026-11", NOVEMBER, "export", undated, [ship({ actualDeparture: "2026-11-12" })], null, TODAY)).toEqual({ date: "2026-11-12", basis: "atd" });
  });

  it("is in the running month, with no day, when nothing dates it - no shipment's date, no day set to Departed, no cut-off - never on no month's list", () => {
    expect(accrualDayIn("2026-11", NOVEMBER, "import", undated, [ship()], null, TODAY)).toEqual({ date: TODAY, basis: "none" });
    expect(accrualDayIn("2026-11", NOVEMBER, "export", { departureDate: null, stage: "arrived" }, [], null, TODAY)).toEqual({ date: TODAY, basis: "none" });
    // Not in a month that is over, and not while it has not left: a sailing still to come is no box to accrue.
    expect(accrualDayIn("2026-10", OCTOBER, "import", undated, [ship()], null, TODAY)).toBeNull();
    expect(accrualDayIn("2026-11", NOVEMBER, "import", { departureDate: null, stage: "closed" }, [ship()], null, TODAY)).toBeNull();
    // A dated sailing is placed by its dates only.
    expect(accrualDayIn("2026-11", NOVEMBER, "import", { departureDate: "2026-11-03", stage: "departed" }, [ship()], null, TODAY)).toEqual({ date: "2026-11-03", basis: "departure" });
  });
});

// Review 2 money M2 (the owner's answer "Yes, add the tick"): a manager's "All invoices are in" of a box cost.
describe("a box cost a manager ticked \"All invoices are in\" (Review 2 money M2)", () => {
  const TWO = [1, 2].flatMap((no) => [cost("origin", 0, "CZK", no), cost("ocean", 1850, "USD", no), cost("destination", 9000, "CZK", no)]);
  const ticked = (invoiced: { currency: string; amount: number }[], kind: "origin" | "ocean" | "destination" = "ocean") => [{ kind, invoiced, byName: "Jana Nová", at: "2026-11-27T09:00:00.000Z" }];
  const rowOf = (masterJob: BoxBookingLine[], ticks: ReturnType<typeof ticked> = []) => {
    const box = boxCostsOf(2, TWO, RATES, "2026-11-03");
    const booked = boxBooked(box, { id: "mj-1", lines: masterJob }, [], RATES, ticks);
    return sailing("WEEK 48", {}, { containers: 2, earnings: { moneyKnown: true, totals: { shipments: 3 }, notes: { noSelling: 0, missingCurrencies: [] }, rows: [], boxCosts: box, booked } as unknown as SailingEarnings });
  };
  const ONE_IN = [line("ocean", 1850, "USD", true), line("destination", 18000, "CZK", true)];

  it("takes the box out of what needs a look while the tick holds, its difference shown for the record", () => {
    const week48 = rowOf(ONE_IN, ticked([{ currency: "USD", amount: 1850 }]));
    const row = accrualRow(week48)!;
    expect(row).toMatchObject({ group: "differs", toAccrue: { czk: 0, eur: 0 }, variance: { czk: -37000, eur: -1480 } });
    expect(row.costs.find((c) => c.kind === "ocean")).toMatchObject({ state: "invoiced", booked: [{ currency: "USD", amount: 1850 }], invoicesIn: { byName: "Jana Nová", lapsed: false } });
    // The headline: invoiced in full, nothing to accrue.
    expect(monthAccruals("2026-11", MONTH, [week48])).toMatchObject({ sailings: 1, bookedInFull: 1, toAccrueCzk: 0, toAccrueByCurrency: [] });
    // Without the tick the same box needs a look, 1,850 USD to accrue.
    expect(monthAccruals("2026-11", MONTH, [rowOf(ONE_IN)])).toMatchObject({ bookedInFull: 0, toAccrueCzk: 37000 });
  });

  it("keeps a ticked box on the list, so the tick can be taken back, though nothing else differs", () => {
    // Destination: 18,000 CZK invoiced, another 500 CZK still an estimate on the Master Job; Ocean Freight in full.
    const row = accrualRow(rowOf([line("ocean", 3700, "USD", true), line("destination", 18000, "CZK", true), line("destination", 500, "CZK")], ticked([{ currency: "CZK", amount: 18000 }], "destination")))!;
    expect(row).toMatchObject({ group: "differs", onExpected: { czk: 500, eur: 20 }, toAccrue: { czk: 0, eur: 0 }, variance: null });
  });

  it("needs a look again once the tick lapses, and while another of its costs is open", () => {
    // A second invoice of 500 USD since: the tick lapsed, 1,350 USD is short again.
    const lapsed = accrualRow(rowOf([line("ocean", 1850, "USD", true), line("ocean", 500, "USD", true), line("destination", 18000, "CZK", true)], ticked([{ currency: "USD", amount: 1850 }])))!;
    expect(lapsed).toMatchObject({ group: "part_booked", toAccrue: { czk: 27000, eur: 1080 } });
    expect(lapsed.costs.find((c) => c.kind === "ocean")).toMatchObject({ state: "part", invoicesIn: { lapsed: true } });
    // Ocean Freight ticked, Destination not invoiced: the box still needs a look for it - to accrue here, or on Accounts
    // Payable's Expected while it is an estimate on the Master Job.
    const ocean = ticked([{ currency: "USD", amount: 1850 }]);
    expect(accrualRow(rowOf([line("ocean", 1850, "USD", true)], ocean))).toMatchObject({ group: "part_booked", toAccrue: { czk: 18000, eur: 720 } });
    expect(accrualRow(rowOf([line("ocean", 1850, "USD", true), line("destination", 18000, "CZK")], ocean))).toMatchObject({ group: "part_booked", onExpected: { czk: 18000, eur: 720 }, toAccrue: { czk: 0, eur: 0 } });
  });
});

// Review money M3 (the owner's "yes"): a box still not invoiced in full was on its own month's list only, so a month's
// accruals could not be reversed and booked again whole: December lost what November's box still had to come.
describe("a box of an earlier month still open (Review money M3)", () => {
  const october = { day: { date: "2026-10-21", basis: "arrival" as const } };
  const earlier = (...sailings: AccrualSailing[]) => ({ from: "2024-11-01", sailings, olderNotLookedAt: 0 });
  const tickedOcean = (ticks: { kind: "ocean"; invoiced: { currency: string; amount: number }[]; byName: string; at: string }[]) => {
    const box = boxCostsOf(1, PILOT, RATES, "2026-10-03");
    const booked = boxBooked(box, { id: "mj-40", lines: [line("ocean", 1300, "USD", true), line("destination", 9000, "CZK", true)] }, [], RATES, ticks);
    return sailing("WEEK 40", {}, { ...october, earnings: { moneyKnown: true, totals: { shipments: 3 }, notes: { noSelling: 0, missingCurrencies: [] }, rows: [], boxCosts: box, booked } as unknown as SailingEarnings });
  };

  it("stays on a later month's list while not invoiced in full, judged as its own month's row is, with its month", () => {
    const week40 = sailing("WEEK 40", {}, october);
    const list = monthAccruals("2026-11", MONTH, [sailing("WEEK 47")], earlier(week40));
    expect(list.rows.map((r) => [r.name, r.group, r.fromMonth])).toEqual([
      ["WEEK 47", "nothing_booked", undefined],
      ["WEEK 40", "nothing_booked", "2026-10"],
    ]);
    // The same row its own month lists, but for the month it is from.
    const { fromMonth, ...carried } = list.rows[1]!;
    expect(fromMonth).toBe("2026-10");
    expect(carried).toEqual(monthAccruals("2026-10", { from: "2026-10-01", to: "2026-10-31", monthOpen: false }, [week40]).rows[0]);
    // Partly invoiced and short: carried too.
    expect(monthAccruals("2026-11", MONTH, [], earlier(tickedOcean([]))).rows).toMatchObject([{ group: "part_booked", fromMonth: "2026-10" }]);
  });

  it("leaves the later lists once invoiced in full, or with every open cost ticked \"All invoices are in\"", () => {
    const inFull = sailing("WEEK 40", { masterJob: [line("ocean", 1850, "USD", true), line("destination", 9000, "CZK", true)] }, october);
    expect(monthAccruals("2026-11", MONTH, [], earlier(inFull)).rows).toEqual([]);
    const ticked = tickedOcean([{ kind: "ocean", invoiced: [{ currency: "USD", amount: 1300 }], byName: "Jana Nová", at: "2026-11-27T09:00:00.000Z" }]);
    expect(monthAccruals("2026-11", MONTH, [], earlier(ticked))).toMatchObject({ rows: [], earlier: { boxes: 0, toAccrueCzk: 0 } });
  });

  it("does not carry a box that most likely never sailed, nor one nobody costed; one whose invoices could not be read is counted", () => {
    const neverSailed = sailing("WEEK 39", { shipments: 0 }, { ...october, stage: "open" });
    const noCosts = sailing("WEEK 38", { stored: [], masterJob: [] }, october);
    const notRead = sailing("WEEK 37", { known: false }, october);
    expect(accrualRow(noCosts)).toMatchObject({ group: "no_costs" });
    const list = monthAccruals("2026-11", MONTH, [], { ...earlier(neverSailed, noCosts, notRead), olderNotLookedAt: 4 });
    expect(list.rows).toEqual([]);
    expect(list.earlier).toEqual({ from: "2024-11-01", boxes: 0, toAccrueCzk: 0, toAccrueByCurrency: [], toInvoiceCzk: 0, notJudged: 1, olderNotLookedAt: 4 });
  });

  it("leaves the month's own figures as they were, and gives the earlier months' and the sum apart", () => {
    const own = [sailing("WEEK 47"), sailing("WEEK 46", { masterJob: [line("ocean", 1850, "USD", true), line("destination", 9000, "CZK", true)] })];
    const alone = monthAccruals("2026-11", MONTH, own);
    const withEarlier = monthAccruals("2026-11", MONTH, own, earlier(sailing("WEEK 40", {}, october), sailing("WEEK 36", { masterJob: [line("ocean", 1850, "USD", true)] }, { day: { date: "2026-09-12", basis: "arrival" } })));
    for (const field of ["sailings", "bookedInFull", "toAccrueCzk", "toAccrueByCurrency"] as const) expect(withEarlier[field]).toEqual(alone[field]);
    expect(withEarlier.rows.slice(0, alone.rows.length)).toEqual(alone.rows);
    // The oldest first: September's box (9,000 CZK still to come), then October's (all of it).
    expect(withEarlier.rows.slice(alone.rows.length).map((r) => [r.name, r.fromMonth])).toEqual([
      ["WEEK 36", "2026-09"],
      ["WEEK 40", "2026-10"],
    ]);
    expect(withEarlier).toMatchObject({
      toAccrueCzk: 46000,
      toAccrueByCurrency: [{ currency: "CZK", amount: 9000 }, { currency: "USD", amount: 1850 }],
      earlier: { boxes: 2, toAccrueCzk: 55000, toAccrueByCurrency: [{ currency: "CZK", amount: 18000 }, { currency: "USD", amount: 1850 }] },
      totalToAccrueCzk: 101000,
      totalToAccrueByCurrency: [{ currency: "CZK", amount: 27000 }, { currency: "USD", amount: 3700 }],
    });
    // With no earlier months read, the list says none.
    expect(alone.earlier).toEqual({ from: "2026-11-01", boxes: 0, toAccrueCzk: 0, toAccrueByCurrency: [], toInvoiceCzk: 0, notJudged: 0, olderNotLookedAt: 0 });
    expect(alone).toMatchObject({ totalToAccrueCzk: alone.toAccrueCzk, totalToAccrueByCurrency: alone.toAccrueByCurrency });
  });

  it("looks back 24 months, to the first of that month", () => {
    expect(lookBackFrom("2026-11")).toBe("2024-11-01");
    expect(lookBackFrom("2026-01")).toBe("2024-01-01");
    expect(dayAfter("2025-12-31")).toBe("2026-01-01");
  });
});

// Review 2 money M3: a box nothing dated was put in the running month - never the month being closed - so on 3 December
// it was on December's list, on 4 January on January's: on no list finance closes, month after month.
describe("a departed box with no departure date and no date on its shipments (Review 2 money M3)", () => {
  const ship = { actualArrival: null, estimatedArrival: null, actualDeparture: null };
  const NOVEMBER = { from: "2026-11-01", to: "2026-11-30" };
  const DECEMBER = { from: "2026-12-01", to: "2026-12-03" };
  // WEEK 44, an export sailing, set to Departed on 20 Nov in the live app, which did not ask for the day.
  const week44 = { departureDate: null, stage: "departed", cutoffDate: "2026-11-14" };
  const change = (oldNote: string, newNote: string, at: string, kind = "stage") => ({ kind, oldNote, newNote, changedAt: new Date(at) });

  it("goes by the day it was set to Departed, so it is on the list of the month being closed", () => {
    expect(accrualDayIn("2026-11", NOVEMBER, "export", week44, [ship], null, "2026-12-03", "2026-11-20")).toEqual({ date: "2026-11-20", basis: "stage" });
    expect(accrualDayIn("2026-12", DECEMBER, "export", week44, [ship], null, "2026-12-03", "2026-11-20")).toBeNull();
    // An import with no arrival known goes the same way.
    expect(accrualDayIn("2026-11", NOVEMBER, "import", week44, [ship], null, "2026-12-03", "2026-11-20")).toEqual({ date: "2026-11-20", basis: "stage" });
  });

  it("goes by its cut-off when no change records the day, and by the running month only with neither", () => {
    expect(accrualDayIn("2026-11", NOVEMBER, "export", week44, [ship], null, "2026-12-03")).toEqual({ date: "2026-11-14", basis: "cutoff" });
    expect(accrualDayIn("2026-12", DECEMBER, "export", { ...week44, cutoffDate: null }, [ship], null, "2026-12-03")).toEqual({ date: "2026-12-03", basis: "none" });
    // A cut-off still to come dates nothing.
    expect(accrualDayIn("2026-12", DECEMBER, "export", { ...week44, cutoffDate: "2026-12-20" }, [ship], null, "2026-12-03")).toEqual({ date: "2026-12-03", basis: "none" });
    // Its shipments' dates still come first.
    expect(accrualDayIn("2026-11", NOVEMBER, "export", week44, [{ ...ship, actualDeparture: "2026-11-21" }], null, "2026-12-03", "2026-11-20")).toEqual({ date: "2026-11-21", basis: "atd" });
  });

  it("reads the day it was set to leave from its record of changes: the last time it left, as a day in Prague", () => {
    expect(daySetToLeave([change("Closed for cargo", "Departed", "2026-11-20T09:00:00Z")])).toBe("2026-11-20");
    // Set back by a manager and set to Departed again: the last time it left; a reason after the stage is read past.
    expect(
      daySetToLeave([
        change("Closed for cargo", "Departed", "2026-11-18T09:00:00Z"),
        change("Departed", "Closed for cargo", "2026-11-19T09:00:00Z"),
        change("Closed for cargo", "Departed · Screening match cleared by the desk", "2026-11-21T09:00:00Z"),
        change("Departed", "Arrived", "2026-12-08T09:00:00Z"),
      ]),
    ).toBe("2026-11-21");
    // 23:30 UTC on 30 November is 1 December in Prague.
    expect(daySetToLeave([change("Open", "Departed", "2026-11-30T23:30:00Z")])).toBe("2026-12-01");
    // No change that made it leave, or another kind of change: no day.
    expect(daySetToLeave([change("Open", "Closed for cargo", "2026-11-10T09:00:00Z"), change("Closed for cargo", "Departed", "2026-11-20T09:00:00Z", "note")])).toBeNull();
    expect(daySetToLeave([])).toBeNull();
  });
});

// Review 2 money minors 1, 2, 3 - and this read of other sailings' Master Jobs failing: the boxes a person must look at though nothing of their box costs is to accrue by the
// list's rule - each among those that need a look, never dropped.
describe("a box to check (Review 2 money minors 1, 2, 3)", () => {
  const TWO = [1, 2].flatMap((no) => [cost("origin", 0, "CZK", no), cost("ocean", 1850, "USD", no), cost("destination", 9000, "CZK", no)]);

  it("lists a box invoiced in full only with a house's own invoiced line, nothing accrued twice (minor 1)", () => {
    const week48 = sailing("WEEK 48", { containers: 2, stored: TWO, masterJob: [line("ocean", 1850, "USD", true), line("destination", 18000, "CZK", true)], own: [line("ocean", 1850, "USD", true)] });
    const row = accrualRow(week48)!;
    expect(row).toMatchObject({ group: "to_check", toAccrue: { czk: 0, eur: 0 }, variance: null, alsoOwn: [] });
    expect(row.costs.find((c) => c.kind === "ocean")).toMatchObject({ state: "invoiced", ownInvoiced: [{ currency: "USD", amount: 1850 }], short: false });
    expect(row.amounts.find((a) => a.currency === "USD")).toEqual({ currency: "USD", estimate: 3700, booked: 3700, onExpected: 0, toAccrue: 0 });
    expect(monthAccruals("2026-11", MONTH, [week48])).toMatchObject({ bookedInFull: 0, toAccrueCzk: 0, toAccrueByCurrency: [] });
  });

  it("keeps a box whose cost could not be valued for want of the rates, and says why (minor 2)", () => {
    // A USD estimate, a CZK invoice of 20,000 - about 37,000 at the rates - and the rates not read just then.
    const box = boxCostsOf(1, PILOT, null, "2026-11-03");
    const booked = boxBooked(box, { id: "mj-1", lines: [line("ocean", 20000, "CZK", true), line("destination", 9000, "CZK", true)] }, [], null);
    const row = accrualRow(sailing("WEEK 47", {}, { earnings: { moneyKnown: true, totals: { shipments: 3 }, notes: { noSelling: 0, missingCurrencies: [] }, rows: [], boxCosts: box, booked } as unknown as SailingEarnings }))!;
    expect(row).toMatchObject({ group: "to_check", ratesNotRead: true, missingCurrencies: ["USD"] });
    expect(row.costs.find((c) => c.kind === "ocean")).toMatchObject({ state: "invoiced", unvalued: true });
    expect(monthAccruals("2026-11", MONTH, [sailing("WEEK 47", {}, { earnings: { moneyKnown: true, totals: { shipments: 3 }, notes: { noSelling: 0, missingCurrencies: [] }, rows: [], boxCosts: box, booked } as unknown as SailingEarnings })])).toMatchObject({ bookedInFull: 0 });
  });

  it("lists a box whose Master Job could not be told as not read, said so: the read of other sailings' Master Jobs failed", () => {
    const box = boxCostsOf(1, PILOT, RATES, "2026-11-03");
    const booked = boxBooked(box, { id: null, lines: [], leftOut: "not_read" }, [], RATES);
    expect(accrualRow(sailing("WEEK 49", {}, { earnings: { moneyKnown: true, totals: { shipments: 3 }, notes: { noSelling: 0, missingCurrencies: [] }, rows: [], boxCosts: box, booked } as unknown as SailingEarnings }))).toMatchObject({ group: "not_read", toAccrue: null, masterJobLeftOut: "not_read" });
  });
});

// A supplier invoice booked on a house while the Master Job holds only an estimate of that cost was not counted: the
// whole estimate was accrued again, and the box said "nothing booked".
describe("a house's invoice of a cost the Master Job holds an estimate of (Review 2 money minor 1)", () => {
  const BOX = [cost("origin", 0, "CZK"), cost("ocean", 2000, "EUR"), cost("destination", 9000, "CZK")];
  const DESTINATION_IN = line("destination", 9000, "CZK", true);

  it("counts toward what is invoiced; the Master Job's estimate is Accounts Payable's Expected list's to accrue, nothing here", () => {
    const row = accrualRow(sailing("WEEK 47", { stored: BOX, masterJob: [line("ocean", 2000, "EUR"), DESTINATION_IN], own: [line("ocean", 1700, "EUR", true)] }))!;
    expect(row.group).toBe("part_booked");
    const ocean = row.costs.find((c) => c.kind === "ocean")!;
    expect(ocean).toMatchObject({ state: "part", booked: [{ currency: "EUR", amount: 1700 }], ownInvoiced: [{ currency: "EUR", amount: 1700 }] });
    expect(row.amounts.find((a) => a.currency === "EUR")).toEqual({ currency: "EUR", estimate: 2000, booked: 1700, onExpected: 2000, toAccrue: 0 });
    // Counted toward the invoices, so not named again as maybe entered twice.
    expect(row.alsoOwn).toEqual([]);
  });

  it("counts beside the Master Job's own invoice when the Master Job is partly invoiced too", () => {
    const row = accrualRow(sailing("WEEK 47", { stored: BOX, masterJob: [line("ocean", 1000, "EUR", true), line("ocean", 1000, "EUR"), DESTINATION_IN], own: [line("ocean", 700, "EUR", true)] }))!;
    expect(row.costs.find((c) => c.kind === "ocean")).toMatchObject({ state: "part", booked: [{ currency: "EUR", amount: 1700 }] });
    expect(row.amounts.find((a) => a.currency === "EUR")).toMatchObject({ booked: 1700, onExpected: 1000, toAccrue: 0 });
  });

  it("covering all the Master Job still estimated, leaves nothing to accrue, and the box to be checked", () => {
    const row = accrualRow(sailing("WEEK 47", { stored: BOX, masterJob: [line("ocean", 2000, "EUR"), DESTINATION_IN], own: [line("ocean", 2000, "EUR", true)] }))!;
    expect(row).toMatchObject({ group: "to_check", toAccrue: { czk: 0, eur: 0 } });
    expect(row.costs.find((c) => c.kind === "ocean")).toMatchObject({ state: "invoiced", booked: [{ currency: "EUR", amount: 2000 }], ownInvoiced: [{ currency: "EUR", amount: 2000 }] });
  });
});

// CO31-2383, CO31-2384: a cost typed on a shipment beside a Master Job invoiced in full dropped the box off the list.
describe("a box cost on a shipment beside a Master Job invoiced in full", () => {
  const IN_FULL = [line("ocean", 1850, "USD", true), line("destination", 9000, "CZK", true)];
  const box = boxCostsOf(1, PILOT, RATES, "2026-11-03");
  const withTick = (own: BoxBookingLine[]) =>
    ({ moneyKnown: true, totals: { shipments: 3 }, notes: { noSelling: 0, missingCurrencies: [] }, rows: [], boxCosts: box, booked: boxBooked(box, { id: "mj-1", lines: IN_FULL }, own, RATES, [{ kind: "ocean", invoiced: [{ currency: "USD", amount: 1850 }], byName: "Jana Nová", at: "2026-11-27T09:00:00.000Z" }]) }) as unknown as SailingEarnings;

  it.each([
    ["an invoice", true, 0],
    ["an estimate, which Accounts Payable's Expected list accrues", false, 1700],
  ])("keeps the box on the list to be checked for %s, nothing accrued here", (_what, invoiced, onExpected) => {
    const week = sailing("WEEK 45", { masterJob: IN_FULL, own: [line("ocean", 1700, "EUR", invoiced)] });
    const row = accrualRow(week)!;
    expect(row).toMatchObject({ group: "to_check", toAccrue: { czk: 0, eur: 0 }, onExpected: { eur: onExpected }, booked: { czk: 46000 }, alsoOwn: [{ currency: "EUR", amount: 1700 }] });
    expect(row.costs.find((c) => c.kind === "ocean")).toMatchObject({ state: "invoiced", alsoOwn: [{ currency: "EUR", amount: 1700 }] });
    expect(monthAccruals("2026-11", MONTH, [week])).toMatchObject({ bookedInFull: 0, toAccrueCzk: 0, toAccrueByCurrency: [] });
  });

  it("is settled by \"All invoices are in\" on that cost, and is no matter for a line of 0", () => {
    const own = [line("ocean", 1700, "EUR", true)];
    expect(invoicesInRefusal(sailing("W", { masterJob: IN_FULL, own }).earnings.booked!.costs.find((c) => c.kind === "ocean")!, true)).toBeNull();
    expect(accrualRow(sailing("W", {}, { earnings: withTick(own) }))).toMatchObject({ group: "differs", toAccrue: { czk: 0, eur: 0 } });
    expect(accrualRow(sailing("W", { masterJob: IN_FULL, own: [line("ocean", 0)] }))).toBeNull();
  });
});

describe("what the month-end list says of the estimate itself", () => {
  it("names every cost of a box with none set, whose Master Job is invoiced in full (CO31-2363)", () => {
    const masterJob = [line("ocean", 1850, "USD", true), line("destination", 9000, "CZK", true)];
    expect(accrualRow(sailing("W", { stored: [], masterJob }))).toMatchObject({ group: "incomplete", costsNotSet: 3, costsNotSetKinds: ["origin", "ocean", "destination"], estimate: null });
    // A box partly costed names those left; one costed whole, or with nothing known of it, names none.
    expect(accrualRow(sailing("W", { stored: [cost("ocean", 1850, "USD")], masterJob }))).toMatchObject({ costsNotSet: 2, costsNotSetKinds: ["origin", "destination"] });
    expect(accrualRow(sailing("W"))!.costsNotSetKinds).toBeUndefined();
    expect(accrualRow(sailing("W", { stored: [] }))).toMatchObject({ group: "no_costs", costsNotSet: 0 });
  });

  it("names the service's defaults nobody confirmed, the amounts as they are (CO31-0458)", () => {
    const confirmed = accrualRow(sailing("W"))!;
    const unconfirmed = [{ containerNo: 1, kind: "ocean" as const }];
    const row = accrualRow(sailing("W", {}, { earnings: { ...earnings(), unconfirmedLines: unconfirmed } }))!;
    expect(row).toEqual({ ...confirmed, unconfirmed });
    expect(confirmed.unconfirmed).toBeUndefined();
  });
});

// CO31-2322: such a sailing was in no month at all, and nothing said so.
describe("a sailing with no departure date, never set to Departed", () => {
  const dates = (more = {}) => ({ actualArrival: null, estimatedArrival: null, actualDeparture: null, ...more });
  const TODAY = "2026-12-29";

  it("is told in the month its shipments' dates give: an export with an arrival only as well", () => {
    expect(notDepartedDayIn(MONTH, "import", [dates({ actualArrival: "2026-11-21", estimatedArrival: "2026-12-02" })], TODAY)).toEqual({ date: "2026-11-21", basis: "arrival" });
    expect(notDepartedDayIn(MONTH, "import", [dates({ estimatedArrival: "2026-11-20" })], TODAY)).toEqual({ date: "2026-11-20", basis: "eta" });
    expect(notDepartedDayIn(MONTH, "export", [dates({ actualDeparture: "2026-11-05", estimatedArrival: "2026-12-20" })], TODAY)).toEqual({ date: "2026-11-05", basis: "atd" });
    expect(notDepartedDayIn(MONTH, "export", [dates({ estimatedArrival: "2026-11-20" })], TODAY)).toEqual({ date: "2026-11-20", basis: "eta" });
    // Another month's, or with no date at all: not on this list.
    expect(notDepartedDayIn(MONTH, "import", [dates({ estimatedArrival: "2026-12-02" })], TODAY)).toBeNull();
    expect(notDepartedDayIn(MONTH, "import", [dates()], TODAY)).toBeNull();
  });

  it("is listed apart to be looked at, with nothing accrued, until it is set to Departed or has its date", () => {
    const more = { departureDate: null, stage: "open" };
    const row = accrualRow(sailing("W", {}, more))!;
    expect(row).toMatchObject({ group: "not_departed", toAccrue: null, estimate: { czk: 46000 }, stageBehind: true });
    expect(row.amounts.every((a) => a.toAccrue === 0)).toBe(true);
    expect(monthAccruals("2026-11", MONTH, [sailing("W", {}, more)])).toMatchObject({ sailings: 1, bookedInFull: 0, toAccrueCzk: 0, toAccrueByCurrency: [] });
    expect(accrualRow(sailing("W", {}, { ...more, stage: "departed" }))).toMatchObject({ group: "nothing_booked", toAccrue: { czk: 46000 } });
    // Invoiced in full there is nothing to miss.
    expect(accrualRow(sailing("W", { masterJob: [line("ocean", 1850, "USD", true), line("destination", 9000, "CZK", true)] }, more))).toBeNull();
  });
});

// A box invoiced in full partly through a house's own line was "to check" for good: carried on every later month's list
// for 24 months, and the tick that would settle it refused as "nothing more is accrued".
describe("a box invoiced in full partly through a house's own line, on later months' lists (Review money M3)", () => {
  const TWO = [1, 2].flatMap((no) => [cost("origin", 0, "CZK", no), cost("ocean", 1850, "USD", no), cost("destination", 9000, "CZK", no)]);
  const october = { day: { date: "2026-10-21", basis: "arrival" as const } };
  const week40 = (ticks: { kind: "ocean"; invoiced: { currency: string; amount: number }[]; byName: string; at: string }[]) => {
    const box = boxCostsOf(2, TWO, RATES, "2026-10-03");
    const booked = boxBooked(box, { id: "mj-40", lines: [line("ocean", 1850, "USD", true), line("destination", 18000, "CZK", true)] }, [line("ocean", 1850, "USD", true)], RATES, ticks);
    return sailing("WEEK 40", {}, { ...october, containers: 2, earnings: { moneyKnown: true, totals: { shipments: 3 }, notes: { noSelling: 0, missingCurrencies: [] }, rows: [], boxCosts: box, booked } as unknown as SailingEarnings });
  };
  const earlier = (...sailings: AccrualSailing[]) => ({ from: "2024-11-01", sailings, olderNotLookedAt: 0 });

  it("is carried to be checked until a manager ticks \"All invoices are in\" with its invoices; then it leaves the later lists", () => {
    const open = monthAccruals("2026-11", MONTH, [], earlier(week40([])));
    expect(open.rows).toMatchObject([{ name: "WEEK 40", group: "to_check", fromMonth: "2026-10" }]);
    // The tick is offered on that cost: it is what settles the look.
    const ocean = week40([]).earnings.booked!.costs.find((c) => c.kind === "ocean")!;
    expect(ocean).toMatchObject({ state: "invoiced", booked: [{ currency: "USD", amount: 3700 }], ownInvoiced: [{ currency: "USD", amount: 1850 }] });
    expect(invoicesInRefusal(ocean, true)).toBeNull();
    const ticked = week40([{ kind: "ocean", invoiced: [{ currency: "USD", amount: 3700 }], byName: "Jana Nová", at: "2026-11-27T09:00:00.000Z" }]);
    expect(monthAccruals("2026-11", MONTH, [], earlier(ticked))).toMatchObject({ rows: [], earlier: { boxes: 0 } });
    // Its own month lists it for the record, the tick shown.
    expect(accrualRow(ticked)).toMatchObject({ group: "differs" });
  });
});

describe("the revenue beside the costs (Council Outlay 19, F3)", () => {
  const INVOICED = { masterJob: [line("ocean", 1850, "USD", true), line("destination", 9000, "CZK", true)] };
  const DECEMBER = { from: "2026-12-01", to: "2026-12-31", monthOpen: false };
  const later = (s: AccrualSailing) => monthAccruals("2026-12", DECEMBER, [], { from: "2024-12-01", sailings: [s], olderNotLookedAt: 0 });

  it("lists a box with its costs all in and a shipment not invoiced, in this month and every later one", () => {
    const box = sailing("WEEK 45", { ...INVOICED, revenue: [100000, 60000] });
    expect(accrualRow(box)).toMatchObject({ group: "revenue_open", toAccrue: { czk: 0 }, revenue: { total: { czk: 100000 }, invoiced: { czk: 60000 }, toInvoice: { czk: 40000, eur: 1600 }, openShipments: 1, notPriced: 0, complete: true } });
    expect(monthAccruals("2026-11", MONTH, [box])).toMatchObject({ bookedInFull: 0, toInvoiceCzk: 40000, totalToInvoiceCzk: 40000, toAccrueCzk: 0 });
    expect(later(box)).toMatchObject({ rows: [{ group: "revenue_open", fromMonth: "2026-11" }], toInvoiceCzk: 0, earlier: { toInvoiceCzk: 40000 }, totalToInvoiceCzk: 40000 });
  });

  it("leaves the list once the last shipment is invoiced", () => {
    const box = sailing("WEEK 45", INVOICED);
    expect(accrualRow(box)).toBeNull();
    expect(later(box).rows).toEqual([]);
  });

  it("keeps a box with one shipment owed a credit and another not invoiced, though the sums meet", () => {
    expect(accrualRow(sailing("WEEK 45", { ...INVOICED, revenue: [100000, 100000], open: 2 }))).toMatchObject({ group: "revenue_open", revenue: { openShipments: 2 } });
  });

  it("lists a box for a shipment with no price in its own month only", () => {
    const box = sailing("WEEK 45", { ...INVOICED, unpriced: 1 });
    expect(accrualRow(box)).toMatchObject({ group: "revenue_open", revenue: { notPriced: 1 } });
    expect(later(box).rows).toEqual([]);
  });

  it("says the revenue of a box still waiting for its costs too, in its own group", () => {
    expect(accrualRow(sailing("WEEK 45", { masterJob: [], revenue: [100000, 0] }))).toMatchObject({ group: "nothing_booked", revenue: { toInvoice: { czk: 100000 } } });
  });

  it("says none where the money was not read, or the box did not sail", () => {
    expect(accrualRow(sailing("WEEK 45", { masterJob: [], known: false }))!.revenue).toBeNull();
    expect(accrualRow(sailing("WEEK 45", { masterJob: [], shipments: 0, revenue: [0, 0] }, { stage: "planned" }))).toMatchObject({ group: "not_sailed", revenue: null });
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
// Only its type is wanted: the rules read no database.
vi.mock("../repositories/haulierOpenWork.repository", () => ({}));

import type { HaulierIssueCode } from "../interfaces/interfaces";
import { fuelItems, gapItems, haulierCards, haulierDependence, haulierItem, laneDemand, listItem, nextFuelMonth, openWorkShown, vatRunItem, type HaulierFacts, type HaulierItem, type HaulierMarks, type LaneAsked } from "../lib/managersHauliers";
import { listsEnding } from "../lib/truckingBell";

// The rules of Trucking → Managers → Hauliers and prices (Council Outlay 16, step 6).

const TODAY = "2026-12-16"; // a Wednesday
const trip = (day: string, ref = `LCZ-${day}`) => ({ kind: "TRIP" as const, id: ref, haulierId: "h", ref, day, status: "ORDERED" as const, confirmed: false });
const issue = (code: HaulierIssueCode, message = "") => ({ code, severity: "block" as const, message });
const facts = ({ haulier, ...over }: { haulier?: Partial<HaulierFacts["haulier"]> } & Partial<Omit<HaulierFacts, "haulier">> = {}): HaulierFacts => ({
  haulier: { customerId: "h", companyName: "Bravo", issues: [], insuranceValidTo: "2027-12-31", licenceValidTo: null, inUse: true, ...haulier },
  work: [],
  block: null,
  unpaidInvoices: 0,
  marks: null,
  ...over,
});
const tags = (i: HaulierItem | null) => (i?.tags ?? []).map((t) => `${t.urgent ? "!" : ""}${t.kind}: ${t.text}`);
const of = (over: Parameters<typeof facts>[0]) => tags(haulierItem(facts(over), TODAY));

describe("a haulier blocked by a manager", () => {
  it("is urgent only with work open, names it, and says who and why", () => {
    const issues = [issue("blocked")];
    expect(of({ haulier: { issues } })).toEqual([]);
    const item = haulierItem(facts({ haulier: { issues }, work: [trip("2026-12-17"), trip("2026-12-20")], block: { by: "Eva", at: new Date("2026-12-15T23:30:00Z"), reason: "Damage" } }), TODAY)!;
    expect(tags(item)).toEqual(["!blocked: Blocked with 2 jobs open"]);
    // 00:30 in Prague is the next day.
    expect(item.row).toMatchObject({ note: "Blocked 16 Dec 2026 by Eva: Damage", workTotal: 2, work: [{ ref: "LCZ-2026-12-17", href: "/trucking/trips/LCZ-2026-12-17" }, {}] });
  });
});

describe("dependence on one haulier (Owl Council 4, K32)", () => {
  const spend = (...costs: number[]) => costs.map((costCzk, i) => ({ haulierId: `h${i}`, haulierName: `H${i}`, costCzk }));
  const of = (...costs: number[]) => haulierDependence(spend(...costs), [], () => undefined);
  it("is marked above 40 %, not at it, and is none when nothing was spent", () => {
    expect([of(40, 30, 30), of(401, 300, 299), of(1), of()].map((d) => d && [d.percent, d.high])).toEqual([[40, false], [40, true], [100, true], null]);
    expect(of(10, 90)).toMatchObject({ haulierId: "h1", name: "H1", percent: 90 });
  });
  it("names the lanes one haulier drives, the busiest first, at most 20", () => {
    const lanes = Array.from({ length: 25 }, (_, i) => ({ scope: "FTL" as const, postcode: String(10000 + i), haulierId: "h0", haulierName: "", deliveries: i + 3 }));
    const d = haulierDependence(spend(1), lanes, () => "Bravo")!;
    expect([d.lanes.length, d.lanesTotal, d.lanes[0]]).toEqual([20, 25, { scope: "FTL", postcode: "10024", haulierId: "h0", name: "Bravo", deliveries: 27 }]);
  });
});

describe("insurance and licence", () => {
  it.each([
    ["2027-01-16", []],
    ["2027-01-15", ["papers: Insurance ends 15 Jan 2027"]],
    ["2026-12-24", ["papers: Insurance ends 24 Dec 2026"]],
    ["2026-12-23", ["!papers: Insurance ends 23 Dec 2026"]],
    ["2026-12-16", ["!papers: Insurance ends 16 Dec 2026"]],
    ["2026-12-15", ["papers: Insurance ended 15 Dec 2026: it takes no new trip"]],
    ["2026-11-16", ["papers: Insurance ended 16 Nov 2026: it takes no new trip"]],
    ["2026-11-15", []],
  ])("valid to %s with nothing open", (insuranceValidTo, expected) => {
    expect(of({ haulier: { insuranceValidTo } })).toEqual(expected);
  });

  it("ended, missing, or ending before a trip it has, is urgent", () => {
    const work = [trip("2026-12-17"), trip("2027-03-01")];
    expect(of({ haulier: { insuranceValidTo: "2020-01-01" }, work })).toEqual(["!papers: Insurance ended 1 Jan 2020, 2 jobs open"]);
    expect(of({ haulier: { licenceValidTo: "2027-02-28" }, work })).toEqual(["!papers: Licence ends 28 Feb 2027, before 1 job it already has"]);
    expect(of({ haulier: { licenceValidTo: "2027-03-01" }, work })).toEqual([]);
    expect(of({ haulier: { insuranceValidTo: null, issues: [issue("missing_insurance")] }, work })).toEqual(["!papers: No insurance on file, 2 jobs open"]);
  });
});

describe("sanctions, the VAT register and who is left out", () => {
  it("a match and an unreliable VAT payer are urgent; an old check only with an invoice unpaid", () => {
    expect(of({ haulier: { issues: [issue("screening_match")] } })).toEqual(["!sanctions: On a sanctions list"]);
    expect(of({ haulier: { issues: [issue("screening_possible_match")] } })).toEqual(["!sanctions: Possibly on a sanctions list"]);
    expect(of({ haulier: { issues: [issue("vat_unreliable")] } })).toEqual(["!vat: Unreliable VAT payer"]);
    const issues = [issue("vat_check_due", "Last checked long ago")];
    expect(of({ haulier: { issues } })).toEqual([]);
    expect(of({ haulier: { issues }, unpaidInvoices: 1 })).toEqual(["vat: Last checked long ago, 1 invoice unpaid"]);
  });

  it("never says not screened or no bank account, and leaves out one we neither use nor owe", () => {
    expect(of({ haulier: { issues: [issue("not_screened"), issue("no_bank_account"), issue("not_approved")] }, work: [trip(TODAY)] })).toEqual([]);
    const haulier = { inUse: false, issues: [issue("vat_unreliable")] };
    expect(of({ haulier })).toEqual([]);
    expect(of({ haulier, unpaidInvoices: 1 })).toHaveLength(1);
  });
});

describe("the scorecard", () => {
  const marks = (over: Partial<HaulierMarks>): HaulierMarks => ({ accepted: { of: 0, n: 0 }, onTime: { of: 0, n: 0 }, noShows: 0, takenOff: 0, ...over });
  it.each([
    [{ accepted: { of: 5, n: 4 } }, []],
    [{ accepted: { of: 1000, n: 799 } }, ["scorecard: Accepted 79 % of 1000 orders"]],
    [{ accepted: { of: 2, n: 0 } }, []],
    [{ onTime: { of: 10, n: 9 } }, []],
    [{ onTime: { of: 3, n: 2 } }, ["scorecard: On time 66 % of 3 deliveries"]],
    [{ noShows: 1 }, ["scorecard: Did not come"]],
    [{ takenOff: 1 }, []],
    [{ takenOff: 2 }, ["scorecard: Let us down 2 times: trips taken off it"]],
  ])("%o", (m, expected) => {
    expect(of({ marks: marks(m) })).toEqual(expected);
  });
});

describe("the prices", () => {
  const ending = (daysLeft: number, nextFrom: string | null = null) => ({ tariffId: "t", versionId: "v", name: "Bravo FTL", customerId: "h", endsOn: "2026-12-23", daysLeft, nextFrom });
  it("a buy list ending is urgent within a week", () => {
    expect(tags(listItem(ending(7), "Bravo"))).toEqual(["!lists: Buy list ends 23 Dec 2026, no next version"]);
    expect(tags(listItem(ending(8, "2027-01-05"), "Bravo"))).toEqual(["lists: Buy list ends 23 Dec 2026, the next version starts only 5 Jan 2027"]);
  });

  it("a buy list that ended stays 30 days, urgent; a customer's does not", () => {
    const t = (side: string) => ({ id: side, name: side, side, ownerCustomerId: "h" });
    const ended = (side: "BUY" | "SELL", validTo: string) => listsEnding([t(side)], [{ id: "v", tariffId: side, validFrom: "2026-01-01", validTo }], TODAY, side);
    expect([ended("SELL", "2026-12-15").length, ended("BUY", "2026-11-15").length, ended("BUY", "2026-11-16").length]).toEqual([0, 0, 1]);
    expect(tags(listItem(ended("BUY", "2026-12-15")[0]!, "Bravo"))).toEqual(["!lists: Buy list ended 15 Dec 2026, no next version"]);
  });

  it("what runs on after a block: confirmed or on its way", () => {
    const shown = (over: object) => openWorkShown({ ...trip(TODAY), ...over }).runsOn;
    expect([shown({}), shown({ confirmed: true }), shown({ status: "IN_TRANSIT" })]).toEqual([false, true, true]);
  });

  it("the fuel index: this month's is urgent, the next one's asked for 5 working days before", () => {
    // 24, 25 and 26 December are holidays: 31, 30, 29, 28 and 23.
    expect([nextFuelMonth("2026-12-22", []).ask, nextFuelMonth("2026-12-23", []), nextFuelMonth("2026-12-22", ["2026-12-31"]).ask]).toEqual([false, { first: "2027-01-01", ask: true }, true]);
    expect(nextFuelMonth("2027-01-31", []).first).toBe("2027-02-01");
    const lists = { now: 2, next: 1 };
    const [item] = fuelItems([{ month: "2026-10", percent: 8.25 } as never], lists, TODAY, []);
    expect(tags(item!)).toEqual(["!fuel: Not set for this month"]);
    expect(item!.row).toMatchObject({ ref: "Fuel index December 2026", note: "2 price lists charge fuel by it. Until it is set, October 2026's 8.25 % is used" });
    expect(fuelItems([], lists, TODAY, [])[0]!.row.note).toContain("no fuel surcharge is charged");
    const set = [{ month: "2026-12", percent: 8 } as never];
    expect(fuelItems(set, lists, TODAY, [])).toEqual([]);
    expect(fuelItems(set, lists, "2026-12-28", []).map(tags)).toEqual([["fuel: Not set for next month"]]);
    expect(fuelItems([], { now: 0, next: 0 }, "2026-12-28", [])).toEqual([]);
  });

  it("a lane counts each booking and each quote once, a booked quote as its booking", () => {
    const booking = (day: string, over: object = {}) => ({ quoteNumber: null, day, agreed: false, priced: false, ...over });
    const lane = (over: Partial<LaneAsked>): LaneAsked => ({ scope: "LTL", postcode: "60200", levels: ["D1", "D2"], bookings: [], quotes: [], ...over });
    const said = (over: Partial<LaneAsked>) => gapItems(laneDemand([lane(over)]), (l) => `+${l}`);
    const [item] = said({ bookings: [booking("2026-12-14", { quoteNumber: "Q1", agreed: true }), booking("2026-12-13")], quotes: [{ number: "Q1", day: "2026-12-16" }, { number: "Q2", day: "2026-12-15" }, { number: "Q2", day: "2026-12-15" }] });
    expect(item!.row).toMatchObject({ ref: "LTL to 602 00", note: "+D1, +D2 · last on 15 Dec 2026" });
    expect(tags(item!)).toEqual(["gaps: No haulier prices it: 2 bookings and 1 quote in 7 days, 1 bought at an agreed price"]);
    // Two are no lane to ask a price for; one a haulier's list priced after all is none.
    expect(said({ bookings: [booking("2026-12-14"), booking("2026-12-14")] })).toEqual([]);
    expect(said({ bookings: [booking("2026-12-14"), booking("2026-12-14"), booking("2026-12-14", { priced: true })] })).toEqual([]);
  });

  it("the VAT run shows only when it failed", () => {
    const run = { lastRunAt: new Date("2026-12-16T03:00:00Z"), failed: true };
    expect([vatRunItem(null, TODAY), vatRunItem({ ...run, failed: false }, TODAY), vatRunItem(run, "2026-12-18")]).toEqual([null, null, null]);
    expect(tags(vatRunItem(run, "2026-12-17"))).toEqual(["vat: The daily check of 16 Dec 2026 failed"]);
  });
});

describe("the cards and tiles", () => {
  it("a tile counts rows, an unread one is null, and only its rows are in the cards", () => {
    const items = [
      haulierItem(facts({ haulier: { customerId: "a", insuranceValidTo: "2026-12-18", issues: [issue("screening_match")] } }), TODAY)!,
      haulierItem(facts({ haulier: { customerId: "b", insuranceValidTo: "2027-01-10" } }), TODAY)!,
    ];
    const all = haulierCards(items, null, new Set(["gaps"]));
    expect(all.signals).toMatchObject({ papers: 2, sanctions: 1, gaps: null, lists: 0 });
    expect([all.urgent.total, all.attention.total]).toEqual([1, 1]);
    const one = haulierCards(items, "sanctions", new Set());
    expect([one.signals.papers, one.urgent.total, one.attention.total]).toEqual([2, 1, 0]);
  });
});

import { describe, expect, it } from "vitest";
import type { SailingEarnings } from "../interfaces/interfaces";
import { partyIdsOf, sailingScreening, type LastScreening, type ShipmentParties } from "../lib/coLoadingScreening";
import { firstMonthShown, monthSailings, serviceMonths, type MonthSailing } from "../lib/coLoadingMonths";
import { accrualDays, accrualRow, monthAccruals, type AccrualSailing } from "../lib/coLoadingAccruals";

// Owl Council 2, step 11, part 2: the screening mark (C9), the month view (M4), the accrual list (F10).

const CANCELLED = "Cancelled Shipment";
const TODAY = "2026-11-26";
const amount = (eur: number | null, czk = (eur ?? 0) * 25) => ({ czk, eur });

describe("the parties a sailing carries (C9)", () => {
  const A = "a0000000-0000-4000-8000-000000000001";
  const B = "b0000000-0000-4000-8000-000000000002";
  const C = "c0000000-0000-4000-8000-000000000003";
  const shipment = (jobNumber: string, more: Partial<ShipmentParties> = {}): ShipmentParties => ({
    shipmentId: jobNumber,
    jobNumber,
    status: "Booked",
    customerId: A,
    customer: "Acme s.r.o.",
    shipperId: null,
    shipper: "",
    consigneeId: null,
    consignee: "",
    ...more,
  });
  const last = (entries: LastScreening[]) => new Map(entries.map((e) => [e.id, e]));

  it("are each shipment's Customer, Shipper and Consignee, once each, with the shipments they are on", () => {
    const screening = sailingScreening(
      [shipment("CZLCL2", { shipperId: B, shipper: "Ningbo Tools", consigneeId: A.toUpperCase(), consignee: "Acme" }), shipment("CZLCL1")],
      last([
        { id: A, companyName: "Acme s.r.o.", result: "clear", screenedAt: "2026-06-01T08:00:00Z" },
        { id: B, companyName: "Ningbo Tools Co.", result: "clear", screenedAt: "2026-06-01T08:00:00Z" },
      ]),
      TODAY,
      CANCELLED,
    );
    expect(screening.parties).toEqual([
      { customerId: A, name: "Acme s.r.o.", roles: ["Customer", "Consignee"], jobNumbers: ["CZLCL1", "CZLCL2"], state: "clear", screenedAt: "2026-06-01T08:00:00Z", ageing: true },
      { customerId: B, name: "Ningbo Tools Co.", roles: ["Shipper"], jobNumbers: ["CZLCL2"], state: "clear", screenedAt: "2026-06-01T08:00:00Z", ageing: true },
    ]);
    expect(screening).toMatchObject({ read: true, unscreened: 0, hits: 0 });
  });

  it("flag a party never screened, one due again, one that matched - and a name typed by hand, which has no screening to read", () => {
    const screening = sailingScreening(
      [
        shipment("CZLCL1", { shipperId: B, shipper: "Ningbo Tools", consigneeId: C, consignee: "Old Friend" }),
        shipment("CZLCL2", { customerId: null, customer: "Typed Ltd", shipper: "  " }),
      ],
      last([
        { id: A, companyName: "Acme s.r.o.", result: "", screenedAt: null },
        { id: B, companyName: "Ningbo Tools Co.", result: "possible_match", screenedAt: "2026-11-20T08:00:00Z" },
        { id: C, companyName: "Old Friend GmbH", result: "clear", screenedAt: "2025-01-10T08:00:00Z" },
      ]),
      TODAY,
      CANCELLED,
    );
    expect(screening.parties.map((p) => [p.name, p.state])).toEqual([
      ["Ningbo Tools Co.", "possible_match"],
      ["Acme s.r.o.", "none"],
      ["Typed Ltd", "none"],
      ["Old Friend GmbH", "due"],
    ]);
    expect(screening.parties.find((p) => p.name === "Typed Ltd")?.customerId).toBeNull();
    expect(screening).toMatchObject({ unscreened: 3, hits: 1 });
  });

  it("leave a cancelled shipment out, and read a company deleted since as not screened", () => {
    const screening = sailingScreening([shipment("CZLCL1", { status: CANCELLED }), shipment("CZLCL2", { customerId: B, customer: "Gone Ltd" })], last([]), TODAY, CANCELLED);
    expect(screening.parties).toEqual([{ customerId: B, name: "Gone Ltd", roles: ["Customer"], jobNumbers: ["CZLCL2"], state: "none", screenedAt: null }]);
  });

  it("are not judged when the Customer Database could not be read: nothing is flagged", () => {
    expect(sailingScreening([shipment("CZLCL1")], null, TODAY, CANCELLED)).toEqual({ read: false, parties: [], unscreened: 0, hits: 0 });
  });

  it("are asked of the Customer Database by their ids, once each", () => {
    expect(partyIdsOf([shipment("1", { shipperId: B, consigneeId: A.toUpperCase() }), shipment("2", { customerId: null })])).toEqual([A, B]);
  });
});

describe("a service month by month (M4)", () => {
  type Money = { profit?: number | null; complete?: boolean };
  const earnings = (money: Money = {}) =>
    ({
      moneyKnown: true,
      complete: money.complete ?? true,
      totals: { profit: money.profit === null ? null : amount(money.profit ?? 500), marginPct: 10 },
      boxCosts: { set: money.profit !== null, notSet: [], ignoredContainers: [], rateProvisional: false, containers: [] },
      notes: { noSelling: 0 },
      breakEven: null,
    }) as unknown as SailingEarnings;
  const sailing = (id: string, departureDate: string, more: Partial<MonthSailing> = {}, money: Money = {}): MonthSailing => ({
    sailingId: id,
    departureDate,
    stage: "departed",
    containers: 1,
    fullPct: 80,
    earnings: earnings(money),
    sailed: 4,
    sailedTold: 4,
    rolled: 0,
    rolledTold: 0,
    ...more,
  });

  it("looks back over twelve months, this one counted, at the sailings that have left", () => {
    expect(firstMonthShown(TODAY)).toBe("2025-12");
    expect(firstMonthShown("2026-01-15")).toBe("2025-02");
    const rows = [
      { id: 1, stage: "departed", departureDate: "2025-11-30" },
      { id: 2, stage: "departed", departureDate: "2025-12-01" },
      { id: 3, stage: "open", departureDate: "2026-11-20" },
      { id: 4, stage: "open", departureDate: "2026-12-04" },
      { id: 5, stage: "departed", departureDate: null },
    ];
    expect(monthSailings(rows, TODAY).map((r) => r.id)).toEqual([2, 3]);
  });

  it("adds up each month: boxes, average fill, profit per box, rolled, customers told - the newest month first", () => {
    const view = serviceMonths(
      [
        sailing("w44", "2026-10-30", { containers: 2, fullPct: 70, rolled: 2, rolledTold: 1 }, { profit: 900 }),
        sailing("w45", "2026-11-06", { fullPct: 90, sailedTold: 3 }, { profit: 300 }),
        sailing("w46", "2026-11-13", { fullPct: null }, { profit: -100 }),
      ],
      [],
      TODAY,
    );
    expect(view.months).toEqual([
      { month: "2026-11", sailings: 2, boxes: 2, averageFillPct: 90, profitEur: 200, profitPerBoxEur: 100, profitKnown: 2, atInvoiced: 0, sailed: 8, rolled: 0, toTell: 8, told: 7 },
      { month: "2026-10", sailings: 1, boxes: 2, averageFillPct: 70, profitEur: 900, profitPerBoxEur: 450, profitKnown: 1, atInvoiced: 0, sailed: 4, rolled: 2, toTell: 6, told: 5 },
    ]);
  });

  it("says no profit for a month while one of its sailings' profit is not known", () => {
    const [month] = serviceMonths([sailing("a", "2026-11-06", {}, { profit: 300 }), sailing("b", "2026-11-13", {}, { profit: null }), sailing("c", "2026-11-20", {}, { complete: false })], [], TODAY).months;
    expect(month).toMatchObject({ sailings: 3, profitEur: null, profitPerBoxEur: null, profitKnown: 1 });
  });

  it("is read only from eight sailings that left: before that it says how many have", () => {
    const left = (n: number) => Array.from({ length: n }, (_, i) => ({ stage: "departed", departureDate: `2026-0${(i % 9) + 1}-01` }));
    expect(serviceMonths([], [...left(7), { stage: "open", departureDate: "2026-12-04" }], TODAY)).toMatchObject({ sailingsLeft: 7, enough: false, noDate: 0 });
    expect(serviceMonths([], [...left(7), { stage: "departed", departureDate: null }], TODAY)).toMatchObject({ sailingsLeft: 8, enough: true, noDate: 1 });
  });
});

// What is invoiced and what is to accrue, cost by cost and currency by currency, and which month a box is in
// (Test Council S2-01, S2-04, S2-07, S2-18, S2-Q1, S2-Q4): tests/coLoadingAccruals.test.ts. The tests here that read
// "booked" as everything on the houses' Costs, estimates included, and compared it in crowns within a crown, pinned
// the faults those findings are about; they are replaced there.
describe("the month-end accrual list (F10)", () => {
  type Money = { known?: boolean; shipments?: number; missing?: string[] };
  const earnings = (money: Money = {}) =>
    ({
      moneyKnown: money.known ?? true,
      totals: { shipments: money.shipments ?? 1 },
      notes: { noSelling: 0, missingCurrencies: [] },
      rows: [],
      boxCosts: { set: true, total: amount(2000), notSet: [], missingCurrencies: money.missing ?? [], rateProvisional: false },
    }) as unknown as SailingEarnings;
  const sailing = (name: string, departureDate: string, money: Money = {}, more: Partial<AccrualSailing> = {}): AccrualSailing => ({
    sailingId: name,
    serviceId: "svc",
    serviceName: "Import from Shanghai",
    name,
    departureDate,
    stage: "departed",
    containers: 1,
    direction: "import",
    day: { date: departureDate, basis: "departure" },
    earnings: earnings(money),
    ...more,
  });

  it("reads a month that is over to its last day, the running one to today, and refuses one to come", () => {
    expect(accrualDays("2026-10", TODAY)).toEqual({ from: "2026-10-01", to: "2026-10-31", monthOpen: false });
    expect(accrualDays("2026-02", TODAY)).toEqual({ from: "2026-02-01", to: "2026-02-28", monthOpen: false });
    expect(accrualDays("2026-11", TODAY)).toEqual({ from: "2026-11-01", to: "2026-11-26", monthOpen: true });
    expect(accrualDays("2026-12", TODAY)).toEqual({ error: "That month has not begun yet." });
    expect(accrualDays("2026-13", TODAY)).toMatchObject({ error: expect.stringContaining("YYYY-MM") });
  });

  it("judges nothing it could not read, and lists apart a box with nothing on it that was never set to Departed (Test Council S2-07)", () => {
    const list = monthAccruals("2026-10", { from: "2026-10-01", to: "2026-10-31", monthOpen: false }, [
      sailing("WEEK 40", "2026-10-02", { known: false }),
      sailing("WEEK 41", "2026-10-09", { shipments: 0 }, { stage: "open" }),
    ]);
    expect(list.rows.map((r) => [r.name, r.group, r.toAccrue])).toEqual([
      ["WEEK 40", "not_read", null],
      ["WEEK 41", "not_sailed", null],
    ]);
    expect(list).toMatchObject({ sailings: 2, bookedInFull: 0, toAccrueCzk: 0, toAccrueByCurrency: [] });
  });

  it("marks a sailing whose stage was never moved on, and names a currency left out of the estimate", () => {
    expect(accrualRow(sailing("W", "2026-10-02", { missing: ["USD"], known: false }, { stage: "closed" }))).toMatchObject({ stageBehind: true, missingCurrencies: ["USD"] });
  });
});

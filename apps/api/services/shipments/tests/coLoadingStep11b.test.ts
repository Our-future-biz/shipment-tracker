import { describe, expect, it } from "vitest";
import type { SailingEarnings } from "../interfaces/interfaces";
import { partyIdsOf, sailingScreening, type LastScreening, type ShipmentParties } from "../lib/coLoadingScreening";
import { firstMonthShown, monthSailings, serviceMonths, type MonthSailing } from "../lib/coLoadingMonths";
import { accrualDays, accrualRow, lastMonth, monthAccruals, type AccrualSailing } from "../lib/coLoadingAccruals";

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
      { customerId: A, name: "Acme s.r.o.", roles: ["Customer", "Consignee"], jobNumbers: ["CZLCL1", "CZLCL2"], state: "clear", screenedAt: "2026-06-01T08:00:00Z" },
      { customerId: B, name: "Ningbo Tools Co.", roles: ["Shipper"], jobNumbers: ["CZLCL2"], state: "clear", screenedAt: "2026-06-01T08:00:00Z" },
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
      { month: "2026-11", sailings: 2, boxes: 2, averageFillPct: 90, profitEur: 200, profitPerBoxEur: 100, profitKnown: 2, sailed: 8, rolled: 0, toTell: 8, told: 7 },
      { month: "2026-10", sailings: 1, boxes: 2, averageFillPct: 70, profitEur: 900, profitPerBoxEur: 450, profitKnown: 1, sailed: 4, rolled: 2, toTell: 6, told: 5 },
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

describe("the month-end accrual list (F10)", () => {
  type Money = { estimate?: number | null; ownBox?: number; masterJob?: number; known?: boolean; notSet?: number; missing?: string[] };
  const earnings = (money: Money = {}) =>
    ({
      moneyKnown: money.known ?? true,
      totals: { ownBox: amount(money.ownBox ?? 0), masterJob: amount(money.masterJob ?? 0) },
      boxCosts: {
        set: money.estimate !== null,
        total: amount(money.estimate ?? 2000),
        notSet: Array.from({ length: money.notSet ?? 0 }, () => ({ containerNo: 1, kind: "destination" })),
        missingCurrencies: money.missing ?? [],
        rateProvisional: false,
      },
    }) as unknown as SailingEarnings;
  const sailing = (name: string, departureDate: string, money: Money = {}, more: Partial<AccrualSailing> = {}): AccrualSailing => ({
    sailingId: name,
    serviceId: "svc",
    serviceName: "Import from Shanghai",
    name,
    departureDate,
    stage: "departed",
    containers: 1,
    earnings: earnings(money),
    ...more,
  });

  it("reads a month that is over to its last day, the running one to today, and refuses one to come", () => {
    expect(accrualDays("2026-10", TODAY)).toEqual({ from: "2026-10-01", to: "2026-10-31", monthOpen: false });
    expect(accrualDays("2026-02", TODAY)).toEqual({ from: "2026-02-01", to: "2026-02-28", monthOpen: false });
    expect(accrualDays("2026-11", TODAY)).toEqual({ from: "2026-11-01", to: "2026-11-26", monthOpen: true });
    expect(accrualDays("2026-12", TODAY)).toEqual({ error: "That month has not begun yet." });
    expect(accrualDays("2026-13", TODAY)).toMatchObject({ error: expect.stringContaining("YYYY-MM") });
    expect(lastMonth(TODAY)).toBe("2026-10");
    expect(lastMonth("2026-01-03")).toBe("2025-12");
  });

  it("accrues the estimate where nothing is booked, the rest where part is, and lists a box nobody has costed", () => {
    const list = monthAccruals("2026-10", { from: "2026-10-01", to: "2026-10-31", monthOpen: false }, [
      sailing("WEEK 44", "2026-10-30", { estimate: null }),
      sailing("WEEK 43", "2026-10-23", { estimate: 2000, masterJob: 1500 }),
      sailing("WEEK 42", "2026-10-16", { estimate: 2000, ownBox: 1000, masterJob: 1000 }),
      sailing("WEEK 41", "2026-10-09", { estimate: 2000, notSet: 1 }),
      sailing("WEEK 40", "2026-10-02", { estimate: 1800, known: false }),
    ]);
    expect(list.rows.map((r) => [r.name, r.group, r.toAccrue])).toEqual([
      ["WEEK 41", "nothing_booked", amount(2000)],
      ["WEEK 43", "part_booked", amount(500)],
      ["WEEK 44", "no_costs", null],
      ["WEEK 40", "not_read", null],
    ]);
    expect(list.rows[0]).toMatchObject({ costsNotSet: 1, booked: amount(0) });
    expect(list).toMatchObject({ sailings: 5, bookedInFull: 1, toAccrueCzk: 62_500 });
  });

  it("counts a box booked to within a crown of its estimate as booked in full", () => {
    expect(accrualRow(sailing("W", "2026-10-02", { estimate: 2000, masterJob: 1999.98 }))).toBeNull();
    expect(accrualRow(sailing("W", "2026-10-02", { estimate: 2000, masterJob: 2400 }))).toBeNull();
  });

  it("marks a sailing whose stage was never moved on, and names a currency left out of the estimate", () => {
    expect(accrualRow(sailing("W", "2026-10-02", { missing: ["USD"] }, { stage: "closed" }))).toMatchObject({ stageBehind: true, missingCurrencies: ["USD"] });
  });
});

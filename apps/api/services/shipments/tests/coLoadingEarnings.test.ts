import { describe, expect, it } from "vitest";
import type { BoxUtilizationRow } from "../interfaces/interfaces";
import { boxCostsOf } from "../lib/coLoadingBoxCosts";
import { onSailing, sailingEarnings, sailingProfit, type ShipmentMoney } from "../lib/coLoadingEarnings";
import { withFloor } from "../lib/coLoadingServiceMoney";

let n = 0;
const row = (more: Partial<BoxUtilizationRow> = {}): BoxUtilizationRow => ({
  shipmentId: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  jobNumber: `CZLCL${String(n).padStart(8, "0")}`,
  customer: "Alfa s.r.o.",
  status: "active",
  counted: true,
  colli: 1,
  weightKg: 1000,
  volumeCbm: 2,
  freightTons: 2,
  weightMissing: false,
  volumeMissing: false,
  weightSharePct: null,
  volumeSharePct: null,
  notStackable: false,
  dangerous: false, adr: [],
  outOfGauge: false,
  temperatureControlled: false,
  odd: null,
  implausible: false,
  ...more,
});
const money = (shipmentId: string, more: Partial<ShipmentMoney> = {}): ShipmentMoney => ({
  shipmentId,
  sellingCzk: 0,
  invoicedCzk: 0,
  inlandCzk: 0,
  otherCzk: 0,
  ownBoxCzk: 0,
  masterJobCzk: 0,
  sellingLines: 1,
  untickedLines: 0,
  unrecognisedLines: 0,
  missingCurrencies: [],
  eurRate: 25,
  ...more,
});
const byId = (...items: ShipmentMoney[]) => new Map(items.map((m) => [m.shipmentId, m]));
const NONE = new Set<string>();

describe("a sailing's earnings", () => {
  it("gives each shipment its selling less its inland delivery and other costs, in CZK and in EUR at its own rate", () => {
    const a = row();
    const e = sailingEarnings([a], byId(money(a.shipmentId, { sellingCzk: 25000, invoicedCzk: 10000, inlandCzk: 5000, otherCzk: 2500 })), NONE);
    expect(e.rows[0].selling).toEqual({ czk: 25000, eur: 1000 });
    expect(e.rows[0].invoiced).toEqual({ czk: 10000, eur: 400 });
    expect(e.rows[0].beforeBox).toEqual({ czk: 17500, eur: 700 });
    expect(e.totals.beforeBox).toEqual({ czk: 17500, eur: 700 });
    expect(e.complete).toBe(true);
  });

  it("adds the EUR of each shipment at its own rate, not the CZK total at one rate", () => {
    const a = row();
    const b = row();
    const e = sailingEarnings([a, b], byId(money(a.shipmentId, { sellingCzk: 25000, eurRate: 25 }), money(b.shipmentId, { sellingCzk: 24000, eurRate: 24 })), NONE);
    expect(e.totals.selling).toEqual({ czk: 49000, eur: 2000 });
  });

  it("keeps a shipment's own freight lines and a master job's shares out of what it earns, and says so", () => {
    const a = row();
    const e = sailingEarnings([a], byId(money(a.shipmentId, { sellingCzk: 25000, ownBoxCzk: 12500, masterJobCzk: 5000 })), NONE);
    expect(e.rows[0].beforeBox.czk).toBe(25000);
    expect(e.rows[0].ownBox.czk).toBe(12500);
    expect(e.rows[0].inMasterJob).toBe(true);
    expect(e.notes).toMatchObject({ ownBox: 1, inMasterJob: 1 });
  });

  it("marks a shipment a master job holds even before any cost is shared into it", () => {
    const a = row();
    const e = sailingEarnings([a], byId(money(a.shipmentId)), new Set([a.shipmentId]));
    expect(e.rows[0].inMasterJob).toBe(true);
  });

  it("lists a cancelled shipment without counting it, and shows what it sells for apart", () => {
    const a = row();
    const gone = row({ counted: false, status: "cancelled" });
    const e = sailingEarnings([gone, a], byId(money(a.shipmentId, { sellingCzk: 25000 }), money(gone.shipmentId, { sellingCzk: 50000 })), NONE);
    expect(e.totals.shipments).toBe(1);
    expect(e.totals.selling.czk).toBe(25000);
    expect(e.notCounted).toBe(1);
    expect(e.notCountedSelling.czk).toBe(50000);
    expect(e.notCountedCosts.czk).toBe(0);
    expect(e.rows.at(-1)!.shipmentId).toBe(gone.shipmentId);
  });

  it("counts the remarks: nothing sold, lines not ticked, a line it could not place, a currency with no rate", () => {
    const a = row();
    const b = row();
    const e = sailingEarnings(
      [a, b],
      byId(money(a.shipmentId, { sellingLines: 0 }), money(b.shipmentId, { sellingCzk: 1000, untickedLines: 2, unrecognisedLines: 1, missingCurrencies: ["USD"] })),
      NONE,
    );
    expect(e.notes).toMatchObject({ noSelling: 1, unticked: 1, unrecognised: 1, missingCurrencies: ["USD"] });
    expect(e.complete).toBe(false);
  });

  it("puts the shipment that earns least first", () => {
    const a = row();
    const b = row();
    const e = sailingEarnings([a, b], byId(money(a.shipmentId, { sellingCzk: 5000 }), money(b.shipmentId, { sellingCzk: 1000, inlandCzk: 3000 })), NONE);
    expect(e.rows.map((r) => r.shipmentId)).toEqual([b.shipmentId, a.shipmentId]);
  });

  it("gives no EUR figure without a rate, for the shipment and for the total", () => {
    const a = row();
    const e = sailingEarnings([a], byId(money(a.shipmentId, { sellingCzk: 25000, eurRate: null })), NONE);
    expect(e.rows[0].selling).toEqual({ czk: 25000, eur: null });
    expect(e.totals.selling.eur).toBeNull();
    expect(e.totals.inland).toEqual({ czk: 0, eur: 0 });
  });

  it("says the money is not known when it could not be read: never 0 as a fact", () => {
    const a = row();
    const all = sailingEarnings([a], null, NONE);
    expect(all.moneyKnown).toBe(false);
    expect(all.complete).toBe(false);
    expect(all.rows[0].moneyKnown).toBe(false);
    expect(all.rows[0].noSelling).toBe(false);
    const one = sailingEarnings([a], byId(), NONE);
    expect(one.moneyKnown).toBe(true);
    expect(one.rows[0].moneyKnown).toBe(false);
    expect(one.complete).toBe(false);
  });

  it("is empty for a sailing with no shipments", () => {
    const e = sailingEarnings([], byId(), NONE);
    expect(e.rows).toEqual([]);
    expect(e.totals.selling).toEqual({ czk: 0, eur: 0 });
    expect(e.complete).toBe(true);
  });
});

describe("a cancelled shipment's own costs", () => {
  it("are shown apart, like its selling: a failed collection does not vanish from the sailing", () => {
    const gone = row({ counted: false, status: "cancelled" });
    const e = sailingEarnings([gone], byId(money(gone.shipmentId, { sellingCzk: 2500, inlandCzk: 4500, otherCzk: 500 })), NONE);
    expect(e.notCountedCosts).toEqual({ czk: 5000, eur: 200 });
    expect(e.totals.inland.czk).toBe(0);
  });
});

describe("a Short-shipped shipment and the box costs (owner's decision, 31 Dec 2026)", () => {
  const kinds = ["origin", "ocean", "destination"] as const;
  const costs = boxCostsOf(1, kinds.map((kind) => ({ containerNo: 1, kind, amount: 10000, currency: "CZK", note: "" })), { rates: new Map([["EUR", 25]]), fixingDate: "2026-12-01", provisional: false }, "2026-12-01");
  const [a, b, behind] = [row({ freightTons: 2 }), row({ freightTons: 1 }), row({ freightTons: 3, loadState: "short_shipped", weightMissing: true, implausible: true, odd: "Full Load" })];
  const all = byId(money(a.shipmentId, { sellingCzk: 40000 }), money(b.shipmentId, { sellingCzk: 20000 }), money(behind.shipmentId, { sellingCzk: 50000, otherCzk: 5000 }));
  const e = sailingEarnings([behind, a, b], all, NONE, costs, 50);
  const of = (id: string) => e.rows.find((r) => r.shipmentId === id)!;

  it("shares them among what is in the box only, to the last haléř", () => {
    expect([of(a.shipmentId).boxShare!.czk, of(b.shipmentId).boxShare!.czk]).toEqual([20000, 10000]);
    expect(of(behind.shipmentId)).toMatchObject({ counted: true, leftBehind: true, boxShare: null, profit: null, noShare: false, cargoGap: null, cargoImplausible: false });
    expect(of(a.shipmentId)).not.toHaveProperty("leftBehind");
    expect(e.notes).toMatchObject({ noShare: 0, cargoGap: 0, cargoImplausible: 0, odd: 0 });
    expect(e.rows.at(-1)!.shipmentId).toBe(behind.shipmentId);
  });

  it("leaves what it sells and costs out of the sailing's totals and profit, and gives it apart", () => {
    expect(e.totals).toMatchObject({ shipments: 2, freightTons: 3, selling: { czk: 60000 }, other: { czk: 0 }, beforeBox: { czk: 60000 }, profit: { czk: 30000 }, marginPct: 50 });
    expect(e.shortShipped).toEqual({ shipments: 1, selling: { czk: 50000, eur: 2000 }, costs: { czk: 5000, eur: 200 } });
    expect(onSailing(e)).toBe(3);
    // Its row still says what it sells and costs.
    expect(of(behind.shipmentId)).toMatchObject({ selling: { czk: 50000 }, beforeBox: { czk: 45000 } });
    // The totals are those of the sailing without it.
    const without = sailingEarnings([a, b], all, NONE, costs, 50);
    expect(e.totals).toEqual(without.totals);
    expect(without).not.toHaveProperty("shortShipped");
  });

  it("is no gap in the figures when it is not priced or not read", () => {
    const gaps = sailingEarnings([a, behind], byId(money(a.shipmentId, { sellingCzk: 40000 }), money(behind.shipmentId, { sellingLines: 0, untickedLines: 1, missingCurrencies: ["USD"] })), NONE, costs, 50);
    expect(gaps).toMatchObject({ complete: true, breakEvenWaitsFor: 0, notes: { noSelling: 0, unticked: 0, missingCurrencies: [] } });
    expect(sailingEarnings([a, behind], byId(money(a.shipmentId, { sellingCzk: 40000 })), NONE, costs, 50).complete).toBe(true);
  });

  it("works the break-even out from what is in the box", () => {
    expect(e.breakEven).toMatchObject({ wm: 1.5, loadedWm: 3, ofLoaded: 0.5, reached: true, boxPct: 25 });
  });

  it("leaves the costs with nobody when it was the only one: nothing loaded, yet a shipment is on the sailing", () => {
    const alone = sailingEarnings([behind], all, NONE, costs, 0);
    expect(alone).toMatchObject({ boxUnshared: true, breakEven: null, totals: { shipments: 0, freightTons: 0 } });
    expect(sailingProfit("s", alone).nothingLoaded).toBe(true);
    expect(onSailing(alone)).toBe(1);
  });

  it("is not set against the service's minimum per W/M", () => {
    const low = withFloor(e, 100000);
    expect(low.belowFloor).toBe(2);
    expect(low.rows.find((r) => r.shipmentId === behind.shipmentId)).not.toHaveProperty("belowFloor");
  });
});

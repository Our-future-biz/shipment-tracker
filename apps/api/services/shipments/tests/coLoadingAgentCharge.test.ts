import { describe, expect, it } from "vitest";
import { boxCostWith, boxKindOfAgent, boxKindOfCharge, extraChargeRefusal, isBoxCostKind, chargeTotals, checkOwnCharge, logged, moneyCharges } from "../lib/coLoadingAgentCharge";
import { checkBooking } from "../lib/coLoadingBooking";

const own = { code: "cfs_origin", what: " CFS  handling ", amount: 60, currency: "usd" };
const revenue = { type: "revenue" as const, what: "Ocean freight", amount: 100, currency: "EUR" };
const collect = { type: "collectable" as const, what: "Pick-up", amount: 40, currency: "USD" };

describe("the agent's charge to us", () => {
  it("is of the list, above 0, with two decimals and a currency", () => {
    expect(checkOwnCharge(own)).toEqual({ charge: { code: "cfs_origin", what: "CFS handling", amount: 60, currency: "USD" } });
    for (const bad of [{ code: "nonsense" }, { code: "thc_origin" }, { what: " " }, { what: "x".repeat(201) }, { amount: 0 }, { amount: Number.NaN }, { amount: 1.005 }, { amount: 1e9 }, { currency: "XXX" }]) expect(checkOwnCharge({ ...own, ...bad }), JSON.stringify(bad)).toHaveProperty("error");
  });

  it("goes to the box cost of the end the agent works at, added up in one currency only", () => {
    expect([boxKindOfAgent("import"), boxKindOfAgent("export")]).toEqual(["origin", "destination"]);
    const now = { amount: 100.1, currency: "USD", note: "Quote" };
    const charge = { what: "CFS", amount: 60.2, currency: "USD" };
    expect(boxCostWith(now, charge, "add")).toEqual({ cost: { amount: 160.3, currency: "USD", note: "Quote; Agent: CFS" } });
    expect(boxCostWith(now, charge, "replace")).toEqual({ cost: { amount: 60.2, currency: "USD", note: "Agent: CFS" } });
    expect(boxCostWith(null, charge, "add")).toEqual({ cost: { amount: 60.2, currency: "USD", note: "Agent: CFS" } });
    expect(boxCostWith({ ...now, currency: "EUR" }, charge, "add")).toHaveProperty("error");
    expect(boxCostWith({ ...now, note: "n".repeat(200) }, charge, "add")).toMatchObject({ cost: { note: expect.stringMatching(/^n{199}…$/) } });
  });
});

describe("a booking's amounts", () => {
  it("are kept each time they change, and as they were accepted", () => {
    const by = { name: "Wang", agent: true };
    const at = new Date("2026-12-31T10:00:00Z");
    expect(logged([], [revenue], by, false, at)).toEqual([{ at: at.toISOString(), byName: "Wang", byAgent: true, charges: [revenue] }]);
    expect(logged([revenue], [{ ...revenue }], by)).toEqual([]);
    expect(logged([revenue], [revenue], { name: "Eva", agent: false }, true)).toMatchObject([{ accepted: true, byAgent: false }]);
    expect(logged([], [], by, true)).toEqual([]);
  });

  it("carry what we made of each since, one line for one change", () => {
    const change = { ...revenue, now: 120, nowCurrency: "EUR", changedAt: "2026-12-31T10:00:00.000Z" };
    expect(moneyCharges([revenue, revenue, collect], [change]).map((c) => c.changed)).toEqual([{ now: 120, currency: "EUR", at: change.changedAt }, null, null]);
  });

  it("come to a total for each currency, with no CZK value where there is no rate", () => {
    expect(chargeTotals([revenue, collect, { ...collect, amount: 10 }], new Map([["EUR", 25]]))).toEqual([
      { currency: "EUR", revenue: 100, collectable: 0, czk: 2500 },
      { currency: "USD", revenue: 0, collectable: 50, czk: null },
    ]);
    expect(chargeTotals([{ ...revenue, currency: "CZK" }], null)[0]!.czk).toBe(100);
  });

  it("name a charge of the list or none", () => {
    const booking = { shipper: "A", consignee: "B", reference: "", cargoDescription: "", colli: 1, weightKg: 1, volumeCbm: 1, dangerous: false, adrUn: "", adrClass: "", adrProperName: "", adrPackingGroup: "" };
    expect(checkBooking("routed", { ...booking, charges: [{ ...revenue, code: "ocean_freight" }] } as never)).toMatchObject({ fields: { charges: [{ ...revenue, code: "ocean_freight" }] } });
    expect(checkBooking("routed", { ...booking, charges: [{ ...revenue, code: "nonsense" }] } as never)).toHaveProperty("error");
  });
});

describe("the box cost an agent's charge for the box goes into (Council Outlay 19, F1)", () => {
  const imp = { direction: "import", mode: "sea_lcl" };
  it("is the one its invoice will be sorted under: by its charge code", () => {
    expect(boxKindOfCharge("ocean_freight", imp)).toBe("ocean");
    expect(boxKindOfCharge("cfs_origin", imp)).toBe("origin");
    expect(boxKindOfCharge("cfs_destination", imp)).toBe("destination");
    expect(boxKindOfCharge("OCEAN_FREIGHT", { direction: "export", mode: "sea_lcl" })).toBe("ocean");
  });
  it("is an extra for storage, demurrage, an inspection and customs work: into a box cost only when a manager picks one", () => {
    expect(boxKindOfCharge("cfs_storage", imp)).toBe("extra");
    expect(boxKindOfCharge("container_demurrage", imp)).toBe("extra");
    expect(extraChargeRefusal("extra", undefined)).toMatch(/enter it on the Master Job/);
    expect(extraChargeRefusal("extra", "origin")).toBeNull();
    expect(extraChargeRefusal("ocean", undefined)).toBeNull();
  });
  it("knows the three costs", () => {
    expect(["origin", "ocean", "destination", "extra", ""].map(isBoxCostKind)).toEqual([true, true, true, false, false]);
  });
});

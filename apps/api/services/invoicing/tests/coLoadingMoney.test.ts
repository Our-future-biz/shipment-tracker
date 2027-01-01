import { describe, expect, it } from "vitest";
import { CHARGE_CODES } from "../../../lib/chargeCodes";
import { basketOf, BOX_COVERED_CODES, BOX_EXTRA_CODES, boxKindOf, codeOf, coLoadingMoney, INLAND_DELIVERY_CODES, isBoxExtra, masterJobBoxLines, type MoneyBuyRow, type MoneySellRow } from "../lib/coLoadingMoney";

const buy = (category: string, est: string, more: Partial<MoneyBuyRow> = {}): MoneyBuyRow => ({
  category,
  estQty: null,
  estAmount: est,
  estCurrency: "EUR",
  realQty: null,
  realAmount: null,
  realCurrency: "EUR",
  sourceTruckingRef: null,
  sourceMasterJobRef: null,
  ...more,
});
let n = 0;
const sell = (amount: string, more: Partial<MoneySellRow> = {}): MoneySellRow => ({ id: `s${++n}`, qty: null, amount, currency: "EUR", invoice: true, ...more });
const RATES = { EUR: 25, USD: 22 };
const NONE = new Set<string>();

describe("basketOf", () => {
  it("counts inland delivery by its codes, by their labels, and every row Trucking wrote", () => {
    for (const code of INLAND_DELIVERY_CODES) expect(basketOf(buy(code, "1")), code).toBe("inland");
    expect(basketOf(buy("Inland collection / delivery", "1"))).toBe("inland");
    expect(basketOf(buy("other", "1", { sourceTruckingRef: "trucking:trip:1" }))).toBe("inland");
  });

  it("leaves out what the box itself pays for: the main carriage, its fuel, terminal and CFS handling", () => {
    for (const code of ["ocean_freight", "lcl_fuel", "cfs_origin", "cfs_destination", "fcl_thc_destination", "lcl_terminal_handling", "Ocean freight", "freight", "locals"]) expect(basketOf(buy(code, "1")), code).toBe("box");
  });

  it("counts what one shipment causes by itself, though the catalogue files it under freight or local charges", () => {
    // The warehouse's Heavy Cargo Handling Fee is written under "handling".
    for (const code of ["handling", "Handling", "lashing", "lcl_delivery_order", "lcl_documentation", "fcl_documentation", "documentation", "ams_ens", "vgm", "cross_docking", "air_screening"])
      expect(basketOf(buy(code, "1")), code).toBe("other");
  });

  it("reads a code in any letter case", () => {
    expect(codeOf("OCEAN_FREIGHT")).toBe("ocean_freight");
    expect(basketOf(buy("OCEAN_FREIGHT", "1"))).toBe("box");
    expect(basketOf(buy("Inland_Collection", "1"))).toBe("inland");
    expect(basketOf(buy(" Customs_Import ", "1"))).toBe("other");
    expect(codeOf("Sea freight")).toBe("Sea freight");
  });

  it("puts every code of the catalogue into the basket written down here: a new code must be placed by hand", () => {
    const inCatalogue = new Set(CHARGE_CODES.map((c) => c.code));
    for (const code of [...BOX_COVERED_CODES, ...INLAND_DELIVERY_CODES]) expect(inCatalogue.has(code), code).toBe(true);
    expect(BOX_COVERED_CODES.filter((c) => INLAND_DELIVERY_CODES.includes(c))).toEqual([]);
    const baskets = { box: 0, inland: 0, other: 0 };
    for (const { code } of CHARGE_CODES) baskets[basketOf(buy(code, "1")) as "box" | "inland" | "other"]++;
    // 23 the box pays for, 13 inland delivery, the rest the shipment's own. A code added to the
    // catalogue lands in "other" and moves this count: decide its basket, then change the figure.
    expect(baskets).toEqual({ box: 23, inland: 13, other: CHARGE_CODES.length - 36 });
    expect(CHARGE_CODES.length).toBe(89);
  });

  it("leaves out a master job's share, whatever it is for", () => {
    expect(basketOf(buy("inland_collection", "1", { sourceMasterJobRef: "master:m:l" }))).toBe("master_job");
    expect(basketOf(buy("customs_import", "1", { sourceMasterJobRef: "master:m:l" }))).toBe("master_job");
  });

  it("takes the rest as the shipment's own: customs, insurance, storage, a collection at origin, text it does not know", () => {
    for (const code of ["customs_import", "insurance", "cfs_storage", "container_demurrage", "pickup", "rail_pre_carriage", "TEST freight", ""]) expect(basketOf(buy(code, "1")), code).toBe("other");
  });
});

describe("coLoadingMoney", () => {
  it("adds up selling ticked for invoice, and what of it is invoiced", () => {
    const rows = [sell("800"), sell("25", { qty: "2" }), sell("100", { invoice: false }), sell("0")];
    const money = coLoadingMoney([], rows, RATES, new Set([rows[0]!.id]));
    expect(money).toMatchObject({ sellingCzk: 21250, invoicedCzk: 20000, billableCzk: 21250, billedCzk: 20000, sellingLines: 2, untickedLines: 1 });
  });

  it("sorts buying lines into the baskets, the real cost once it is filled", () => {
    const money = coLoadingMoney(
      [
        buy("inland_collection", "180"),
        buy("road_freight", "90", { realAmount: "100", sourceTruckingRef: "trucking:trip:1" }),
        buy("customs_import", "60"),
        buy("ocean_freight", "900"),
        buy("cfs_destination", "40", { sourceMasterJobRef: "master:m:l" }),
      ],
      [],
      RATES,
      NONE,
    );
    expect(money).toMatchObject({ inlandCzk: 7000, otherCzk: 1500, ownBoxCzk: 22500, masterJobCzk: 1000, unrecognisedLines: 0 });
  });

  it("counts a line it does not know as the shipment's own, and says how many there are", () => {
    expect(coLoadingMoney([buy("TEST freight", "10"), buy("", "5"), buy("", "0")], [], RATES, NONE)).toMatchObject({ otherCzk: 375, unrecognisedLines: 2 });
    // A line whose real cost of 0 is filled in over its estimate has no value: nothing of it to remark on.
    const zero = coLoadingMoney([buy("TEST freight", "10", { realAmount: "0" }), buy("", "5", { realAmount: "8", realQty: "0" })], [], RATES, NONE);
    expect(zero).toMatchObject({ otherCzk: 0, unrecognisedLines: 0 });
  });

  it("leaves an amount without a rate out, names its currency, and keeps the rest", () => {
    const money = coLoadingMoney([buy("inland_collection", "100", { estCurrency: "GBP" }), buy("inland_collection", "100")], [sell("500", { currency: "CNY" }), sell("200", { currency: "CZK" })], RATES, NONE);
    expect(money).toMatchObject({ inlandCzk: 2500, sellingCzk: 200, missingCurrencies: ["CNY", "GBP"], sellingLines: 2 });
  });

  it("gives the job's own EUR rate, or none when it is not known", () => {
    expect(coLoadingMoney([], [], RATES, NONE).eurRate).toBe(25);
    const czkOnly = coLoadingMoney([buy("inland_collection", "100", { estCurrency: "CZK" })], [sell("1000", { currency: "CZK" })], {}, NONE);
    expect(czkOnly).toMatchObject({ eurRate: null, sellingCzk: 1000, inlandCzk: 100, missingCurrencies: [] });
  });

  it("counts a real cost of 0 filled in over an estimate as 0 - an amount or a quantity of 0 - and needs no rate for it", () => {
    const money = coLoadingMoney(
      [
        buy("inland_collection", "100", { realAmount: "0" }),
        buy("customs_import", "60", { realAmount: "40", realQty: "0" }),
        buy("insurance", "30", { realAmount: "0", realCurrency: "GBP" }),
        buy("customs_import", "10", { realAmount: "12" }),
      ],
      [],
      RATES,
      NONE,
    );
    expect(money).toMatchObject({ inlandCzk: 0, otherCzk: 300, missingCurrencies: [] });
  });

  it("is all zeros for a shipment with no lines", () => {
    expect(coLoadingMoney([], [], RATES, NONE)).toMatchObject({ sellingCzk: 0, invoicedCzk: 0, inlandCzk: 0, otherCzk: 0, ownBoxCzk: 0, masterJobCzk: 0, sellingLines: 0, untickedLines: 0 });
  });
});

describe("a master job's cost passed on to the shipment (Owl Council 2, F2)", () => {
  it("is left out on both sides: its buying share is the box's, so its selling is not the shipment's earning", () => {
    const share = buy("container_demurrage", "800", { id: "b1", sourceMasterJobRef: "mj-line-1" });
    // Written with the share, sold on at cost.
    const soldAtCost = sell("800", { sourceMasterJobRef: "mj-line-1" });
    const own = sell("1000");
    const m = coLoadingMoney([share], [own, soldAtCost], RATES, new Set([soldAtCost.id, own.id]));
    expect(m).toMatchObject({ sellingCzk: 25000, invoicedCzk: 25000, masterJobCzk: 20000, passedOnCzk: 20000, passedOnCostCzk: 20000, sellingLines: 1 });
  });

  // Test Council S2-02: this test used to expect a copied ocean-freight share to be left out of the revenue. A copy
  // of a share the box estimate stands for is freight selling, and counts in full; only an extra is passed on.
  it("counts selling copied from a share of the box's freight in full, and selling copied from the shipment's own cost as always", () => {
    const share = buy("ocean_freight", "500", { id: "b1", sourceMasterJobRef: "mj-line-2" });
    const thc = buy("cfs_destination", "80", { id: "b3", sourceMasterJobRef: "mj-line-3" });
    const ownCost = buy("customs_clearance", "60", { id: "b2" });
    const m = coLoadingMoney([share, thc, ownCost], [sell("650", { sourceBuyId: "b1" }), sell("110", { sourceBuyId: "b3" }), sell("90", { sourceBuyId: "b2" })], RATES, new Set());
    expect(m).toMatchObject({ sellingCzk: (650 + 110 + 90) * 25, passedOnCzk: 0, passedOnCostCzk: 0, otherCzk: 1500, sellingLines: 3 });
    // Charged on by the split, it is the same selling (checked 30 Dec 2026): the box costs hold its cost already.
    expect(coLoadingMoney([thc], [sell("80", { sourceMasterJobRef: "mj-line-3" })], RATES, new Set())).toMatchObject({ sellingCzk: 2000, passedOnCzk: 0, sellingLines: 1 });
    // Left at cost, the copies earn the house nothing over its box share - they are not a loss either.
    expect(coLoadingMoney([share], [sell("500", { sourceBuyId: "b1" })], RATES, new Set())).toMatchObject({ sellingCzk: 12500, sellingLines: 1 });
  });

  it("counts selling that passes an extra on by what it earns over the extra's cost: raised, at cost, or approved lower (Test Council S2-02)", () => {
    const demurrage = buy("container_demurrage", "800", { id: "b1", sourceMasterJobRef: "mj-dem" });
    // Raised by a person to 1,000 EUR: 200 EUR is earned.
    expect(coLoadingMoney([demurrage], [sell("1000", { sourceMasterJobRef: "mj-dem" })], RATES, new Set())).toMatchObject({ sellingCzk: 5000, passedOnCzk: 25000, passedOnCostCzk: 20000, sellingLines: 0 });
    // Approved down to 600 EUR: the 200 EUR given away shows as a loss.
    expect(coLoadingMoney([demurrage], [sell("600", { sourceMasterJobRef: "mj-dem" })], RATES, new Set()).sellingCzk).toBe(-5000);
    // Copied by hand from a share of an extra (detention), priced up: its margin, the invoiced part too.
    const detention = buy("container_detention", "300", { id: "b2", sourceMasterJobRef: "mj-det" });
    const copy = sell("350", { sourceBuyId: "b2" });
    expect(coLoadingMoney([detention], [copy], RATES, new Set([copy.id]))).toMatchObject({ sellingCzk: 1250, invoicedCzk: 1250, billableCzk: 8750, billedCzk: 8750, passedOnCzk: 8750, passedOnCostCzk: 7500 });
    // The real cost counts once it is in, and a share passed on by two rows has its cost taken off once.
    const storage = buy("container_storage", "100", { id: "b3", sourceMasterJobRef: "mj-sto", realAmount: "120" });
    expect(coLoadingMoney([storage], [sell("120", { sourceBuyId: "b3" }), sell("30", { sourceBuyId: "b3" })], RATES, new Set()).sellingCzk).toBe(750);
    // Customs work on the Master Job is an extra too.
    const customs = buy("customs_import", "40", { id: "b4", sourceMasterJobRef: "mj-cus" });
    expect(coLoadingMoney([customs], [sell("40", { sourceBuyId: "b4" })], RATES, new Set())).toMatchObject({ sellingCzk: 0, passedOnCzk: 1000 });
  });

  it("names a currency with no rate on either side of a passed-on row, and leaves the row out", () => {
    const share = buy("container_demurrage", "800", { id: "b1", sourceMasterJobRef: "mj-dem", estCurrency: "GBP" });
    expect(coLoadingMoney([share], [sell("800", { sourceMasterJobRef: "mj-dem" })], RATES, new Set())).toMatchObject({ sellingCzk: 0, passedOnCzk: 0, missingCurrencies: ["GBP"] });
  });

  it("counts an unticked one as unticked, and nothing as passed on where no master job is in it", () => {
    expect(coLoadingMoney([], [sell("800", { sourceMasterJobRef: "mj-line-1", invoice: false })], RATES, new Set())).toMatchObject({ passedOnCzk: 0, untickedLines: 1, sellingCzk: 0 });
    expect(coLoadingMoney([buy("customs_clearance", "60", { id: "b2" })], [sell("1000")], RATES, new Set()).passedOnCzk).toBe(0);
  });
});

describe("road freight typed by hand", () => {
  it("is counted as inland delivery and remarked on, a line Trucking wrote is not remarked on", () => {
    const m = coLoadingMoney([buy("road_freight", "100"), buy("road_toll", "10"), buy("road_freight", "200", { sourceTruckingRef: "trucking:trip:1" }), buy("road_fuel", "")], [], RATES, NONE);
    expect(m.inlandCzk).toBe(7750);
    expect(m.handRoadLines).toBe(2);
  });

  it("is not remarked on when its real cost of 0 is filled in over its estimate - an amount or a quantity of 0", () => {
    const m = coLoadingMoney([buy("road_freight", "100", { realAmount: "0" }), buy("road_toll", "10", { realAmount: "9", realQty: "0" })], [], RATES, NONE);
    expect([m.inlandCzk, m.handRoadLines]).toEqual([0, 0]);
  });
});

describe("what a box's buying line stands for (Test Council S2-01, S2-04)", () => {
  it("is an extra for what the box estimate never includes: demurrage, detention, storage, waiting, an inspection, customs", () => {
    for (const code of [...BOX_EXTRA_CODES, "customs_import", "bonded_transit", "Container demurrage (DEM)"]) expect(isBoxExtra(code), code).toBe(true);
    for (const code of ["ocean_freight", "cfs_destination", "lcl_delivery_order", "inland_haulage", "road_freight", "documentation", "other", ""]) expect(isBoxExtra(code), code).toBe(false);
    expect(boxKindOf("container_detention", "import", "sea_lcl")).toBe("extra");
  });

  it("is Ocean Freight for the main carriage and its fuel, road freight only on a road service", () => {
    for (const code of ["ocean_freight", "lcl_fuel", "fcl_baf", "freight", "air_freight", "rail_freight"]) expect(boxKindOf(code, "import", "sea_lcl"), code).toBe("ocean");
    expect(boxKindOf("road_freight", "import", "road")).toBe("ocean");
    // On a sea service road freight is the trunk haul between the port and the hub: the box's work at our end.
    expect(boxKindOf("road_freight", "import", "sea_lcl")).toBe("destination");
    expect(boxKindOf("road_freight", "export", "sea_lcl")).toBe("origin");
  });

  it("is the end a line is at, and for our own end's work - haulage, documents, a code it does not know - the box's direction", () => {
    expect(boxKindOf("cfs_origin", "import")).toBe("origin");
    expect(boxKindOf("fcl_thc_destination", "export")).toBe("destination");
    // A delivery order is always the discharge end's.
    expect(boxKindOf("lcl_delivery_order", "export")).toBe("destination");
    for (const code of ["inland_haulage", "lcl_documentation", "handling", "locals", "TEST typed by hand"]) {
      expect(boxKindOf(code, "import"), code).toBe("destination");
      expect(boxKindOf(code, "Export"), code).toBe("origin");
    }
    // A blank direction counts as import, as the job rates read it.
    expect(boxKindOf("inland_haulage", "")).toBe("destination");
  });
});

describe("a Master Job's lines as a box's booking reads them (Test Council S2-01)", () => {
  const line = (category: string, est: string | null, more: Partial<MoneyBuyRow> = {}) => ({ ...buy(category, est ?? "", more), estAmount: est });

  it("counts an estimate as an estimate only, and a line booked once its real cost is in or it is on a supplier invoice", () => {
    const lines = masterJobBoxLines(
      [
        line("ocean_freight", "1850", { estCurrency: "USD" }),
        line("cfs_destination", "9000", { estCurrency: "CZK", realAmount: "8800", realCurrency: "CZK" }),
        line("lcl_delivery_order", "1200", { estCurrency: "CZK", supplierInvoiceId: "si-1" }),
        line("container_demurrage", "800", { realAmount: "800" }),
      ],
      "import",
      "sea_lcl",
    );
    expect(lines).toEqual([
      { kind: "destination", booked: true, currency: "CZK", amount: 10000 },
      { kind: "extra", booked: true, currency: "EUR", amount: 800 },
      { kind: "ocean", booked: false, currency: "USD", amount: 1850 },
    ]);
  });

  it("leaves out a line with no amount or an estimate of 0, and keeps an invoice of 0, by currency", () => {
    const lines = masterJobBoxLines(
      [line("ocean_freight", null), line("cfs_destination", "0"), line("cfs_destination", "100", { realAmount: "0" }), line("ocean_freight", "100", { estQty: "2" }), line("ocean_freight", "50", { estCurrency: "USD" })],
      "import",
      "sea_lcl",
    );
    expect(lines).toEqual([
      { kind: "destination", booked: true, currency: "EUR", amount: 0 },
      { kind: "ocean", booked: false, currency: "EUR", amount: 200 },
      { kind: "ocean", booked: false, currency: "USD", amount: 50 },
    ]);
  });
});

describe("a shipment's own lines of the box's kinds (Test Council S2-01)", () => {
  it("are given by kind and whether their invoice is in, beside its own freight total; a master job's share and its own other costs are not among them", () => {
    const m = coLoadingMoney(
      [
        buy("ocean_freight", "300"),
        buy("cfs_destination", "40", { realAmount: "45" }),
        buy("locals", "10", { supplierInvoiceId: "si-1" }),
        buy("ocean_freight", "500", { sourceMasterJobRef: "master:m:l" }),
        buy("customs_import", "60"),
        buy("ocean_freight", "0"),
      ],
      [],
      RATES,
      NONE,
      "Export",
    );
    expect(m.ownBoxCzk).toBe((300 + 45 + 10) * 25);
    expect(m.ownBoxLines).toEqual([
      { kind: "destination", booked: true, currency: "EUR", amount: 45 },
      { kind: "ocean", booked: false, currency: "EUR", amount: 300 },
      { kind: "origin", booked: true, currency: "EUR", amount: 10 },
    ]);
  });
});

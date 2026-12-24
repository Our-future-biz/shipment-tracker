import { describe, expect, it } from "vitest";
import { inputsOfRailRoute, isInlandHaulageLine, railContainersOf, railInQuoteCurrency, railDescription, railOffersRequest, railRouteOf, railRouteProblem, railVersionId, withRailOffer, type RailOffer } from "./railQuote";
import { withLineBasis } from "./salesQuote";
import { TRADE_DIRECTION_FIRST } from "./tariffQuote";
import type { CostLine, SalesQuoteData } from "./types";

const TODAY = "2026-10-28";

const QUOTE: SalesQuoteData = {
  direction: "Import",
  serviceType: "Sea FCL",
  pol: "Shanghai (CNSHA)",
  pod: "Hamburg (DEHAM)",
  origin: "Shanghai (CNSHA)",
  destination: "Brno (CZBRQ)",
  delivery: "Průmyslová 12, 602 00 Brno",
  readyDate: "2026-11-15",
  containers: [{ qty: 2, type: "20' DC", weight: 12000 }],
};

const offer = (over: Partial<RailOffer> = {}): RailOffer => ({
  rateId: "rate-1",
  versionId: "version-1",
  versionNo: 1,
  tariffId: "tariff-1",
  tariffName: "Hamburg – Czechia",
  supplierCustomerId: "metrans",
  supplierName: "METRANS a.s.",
  supplierRating: null,
  currency: "EUR",
  place: "Brno",
  postcode: "60200",
  region: "",
  via: "Cetr",
  emptyDepot: "Cetr",
  note: "",
  validTo: "2026-12-31",
  lines: [{ type: "20' DC", qty: 2, bandCode: "20ft-25t", bandLabel: "20'<25 t", price: 905, amount: 1810 }],
  total: 1810,
  ...over,
});

const ROUTE = railRouteOf(QUOTE, TODAY);

const haulage: CostLine = { type: "Inland container haulage", chargeCode: "inland_haulage", description: "Inland container haulage", supplier: "", currency: "EUR", amount: 0, value: 2, basis: "container" };

describe("railRouteOf", () => {
  it("reads an import from the port of discharge to the postcode of the delivery address, today whatever the ready date", () => {
    expect(railRouteOf(QUOTE, TODAY)).toEqual({
      port: "DEHAM",
      direction: "import",
      directionChosen: true,
      place: "602 00",
      country: "CZ",
      date: TODAY,
      containers: [{ type: "20' DC", qty: 2, cargoKg: 12000 }],
      cargoLines: [0],
    });
  });

  it("reads an export from the pickup address to the port of loading, else the Origin town, today", () => {
    const route = railRouteOf({ ...QUOTE, direction: "Export", pol: "Koper (SIKOP)", origin: "Zlín (CZZLN)", pickup: "", readyDate: "" }, TODAY);
    expect(route).toMatchObject({ port: "SIKOP", direction: "export", place: "Zlín", country: "CZ", date: TODAY });
  });

  it("reads the town and country of a terminal picked as Origin / Destination without its code", () => {
    const inland = railRouteOf({ ...QUOTE, delivery: "", destination: "Duisburg DIT (DE-IT116)" }, TODAY);
    expect(inland).toMatchObject({ place: "Duisburg DIT", country: "DE" });
    expect(railRouteOf({ ...QUOTE, delivery: "", destination: "Wien Freudenau (ATVIEWFR)" }, TODAY)).toMatchObject({ place: "Wien Freudenau", country: "AT" });
  });

  it("asks for the town of an inland terminal, not for the terminal", () => {
    expect(railRouteOf({ ...QUOTE, delivery: "", destination: "Praha Uhrineves, Praha 10 (CZ-IT326)" }, TODAY)).toMatchObject({ place: "Praha", country: "CZ" });
  });

  it("takes the country from the address, then from the place, then by a Slovak postcode", () => {
    const to = (delivery: string, destination: string) => railRouteOf({ ...QUOTE, delivery, destination }, TODAY);
    expect(to("Mlynské nivy 1, 811 01 Bratislava, Slovakia", "")).toMatchObject({ place: "81101", country: "SK" });
    expect(to("Mlynské nivy 1, 811 01 Bratislava", "")).toMatchObject({ country: "SK" });
    expect(to("Hafenstr. 1, 10115 Berlin", "Berlin (DEBER)")).toMatchObject({ place: "10115", country: "DE" });
    expect(to("Hudcova 76, 612 00 Brno", "")).toMatchObject({ place: "612 00", country: "CZ" });
  });

  it("leaves the port open when the quote's port has no rail tariffs", () => {
    expect(railRouteOf({ ...QUOTE, pod: "Gdansk (PLGDN)" }, TODAY).port).toBeNull();
  });
});

describe("railContainersOf", () => {
  it("takes the container lines with a type and a number, an unknown weight as null and GP as DC", () => {
    const containers = [
      { qty: 1, type: "40' GP" },
      { qty: 0, type: "20' DC", weight: 5000 },
      { qty: 3, type: "", weight: 1000 },
    ];
    expect(railContainersOf({ ...QUOTE, containers })).toEqual([{ type: "40' DC", qty: 1, cargoKg: null }]);
  });

  it("has none on a quote that is not full containers", () => {
    expect(railContainersOf({ ...QUOTE, serviceType: "Sea LCL" })).toEqual([]);
  });
});

describe("railRouteProblem", () => {
  it("asks for containers, a port and a place, in that order", () => {
    const route = railRouteOf(QUOTE, TODAY);
    expect(railRouteProblem({ ...route, containers: [] })).toContain("containers");
    // A tariff is for import, export or both: none is asked before the quote has a Trade Direction.
    expect(railRouteProblem(railRouteOf({ ...QUOTE, direction: undefined }, TODAY))).toBe(TRADE_DIRECTION_FIRST);
    expect(railOffersRequest(railRouteOf({ ...QUOTE, direction: undefined }, TODAY))).toBeNull();
    expect(railRouteProblem({ ...route, port: null })).toContain("Choose the Port of Discharge");
    expect(railRouteProblem({ ...route, direction: "export", port: null })).toContain("Choose the Port of Loading");
    expect(railRouteProblem({ ...route, place: " " })).toContain("place");
    expect(railRouteProblem(route)).toBeNull();
    expect(railOffersRequest({ ...route, port: null })).toBeNull();
  });
});

describe("railDescription", () => {
  it("names the way the container goes", () => {
    expect(railDescription(offer(), "DEHAM", "import")).toBe("Rail Hamburg → Brno via Cetr");
    expect(railDescription(offer(), "NLRTM", "export")).toBe("Rail Brno → Rotterdam via Cetr");
  });
});

describe("withRailOffer", () => {
  it("prices the line per container of its size, with the operator as supplier", () => {
    const pick = withRailOffer([haulage], 0, offer(), ROUTE, QUOTE);
    expect(pick).toMatchObject({ at: 0, count: 1, removed: [] });
    expect(pick.lines[0]).toMatchObject({
      chargeCode: "inland_haulage",
      description: "Rail Hamburg → Brno via Cetr",
      supplier: "METRANS a.s.",
      supplierCustomerId: "metrans",
      currency: "EUR",
      basis: "container",
      containerType: "20' DC",
      unitPrice: 905,
      qty: 2,
      amount: 1810,
      tariffRef: "rail:version-1:rate-1",
    });
    expect(railVersionId(pick.lines[0]!)).toBe("version-1");
  });

  it("makes a line per container of each type when they cost differently", () => {
    const mixed = offer({
      lines: [
        { type: "20' DC", qty: 2, bandCode: "20ft-25t", bandLabel: "20'<25 t", price: 905, amount: 1810 },
        { type: "40' HC", qty: 1, bandCode: "40ft-27t", bandLabel: "40' 0<27 t", price: 1133, amount: 1133 },
      ],
      total: 2943,
    });
    const quote = { ...QUOTE, containers: [...QUOTE.containers!, { qty: 1, type: "40' HC", weight: 20000 }] };
    const pick = withRailOffer([{ ...haulage, pairId: "p1" }, { ...haulage, chargeCode: "other", description: "Other" }], 0, mixed, railRouteOf(quote, TODAY), quote);
    expect(pick).toMatchObject({ at: 0, count: 2 });
    expect(pick.lines.map((l) => [l.description, l.basis, l.containerType, l.qty, l.unit, l.unitPrice, l.amount, l.pairId])).toEqual([
      ["Rail Hamburg → Brno via Cetr - 20' DC", "container", "20' DC", 2, "20' DC", 905, 1810, "p1"],
      ["Rail Hamburg → Brno via Cetr - 40' HC", "container", "40' HC", 1, "40' HC", 1133, 1133, undefined],
      ["Other", "container", undefined, undefined, undefined, undefined, 0, undefined],
    ]);
  });

  it("makes a line per container of the type when the offer does not price every container of the quote", () => {
    const quote = { ...QUOTE, containers: [...QUOTE.containers!, { qty: 1, type: "" }] };
    const pick = withRailOffer([haulage], 0, offer(), railRouteOf(quote, TODAY), quote);
    expect(pick.lines.map((l) => [l.basis, l.containerType, l.qty, l.unitPrice, l.amount])).toEqual([["container", "20' DC", 2, 905, 1810]]);
  });

  it("replaces the lines an earlier pick on the line made", () => {
    const earlier = { ...haulage, tariffRef: "rail:version-1:old", pickId: "a" };
    const lines = [earlier, { ...haulage, chargeCode: "other" }, { ...earlier, description: "second size" }];
    const pick = withRailOffer(lines, 2, offer(), ROUTE, QUOTE);
    expect(pick.removed).toEqual([0]);
    expect(pick.at).toBe(1);
    expect(pick.lines.map((l) => l.chargeCode)).toEqual(["other", "inland_haulage"]);
  });

  it("keeps the tariff's last valid day on its lines", () => {
    const pick = withRailOffer([haulage], 0, offer(), ROUTE, QUOTE);
    expect(pick.lines.map((l) => l.tariffValidTo)).toEqual(["2026-12-31"]);
  });
});

describe("what a rail line remembers of its pick", () => {
  it("is what the tariff was asked for, the drawer's corrections included, and no word on the price before", () => {
    const quote = { ...QUOTE, containers: [{ qty: 2, type: "40' HC", weight: 12000.5 }, { qty: 1, type: "20' DC" }] };
    expect(inputsOfRailRoute(railRouteOf(quote, TODAY))).toEqual({ port: "DEHAM", place: "60200", country: "CZ", boxes: "1x20' DC@0, 2x40' HC@12000.5" });
    const pick = withRailOffer([{ ...haulage, pricedHeld: "{}", priceByHand: true }], 0, offer(), { ...ROUTE, port: "DEWVN", place: " Ostrava " }, QUOTE);
    expect(pick.lines[0]!.pricedInputs).toEqual({ port: "DEWVN", place: "Ostrava", country: "CZ", boxes: "2x20' DC@12000" });
    expect(pick.lines[0]).not.toHaveProperty("pricedHeld");
    expect(pick.lines[0]).not.toHaveProperty("priceByHand");
  });

  it("names the container lines it is for when another type was left out", () => {
    const quote = { ...QUOTE, containers: [{ qty: 1, type: "40' HC", weight: 9000 }, ...QUOTE.containers!] };
    const all = railRouteOf(quote, TODAY);
    const pick = withRailOffer([haulage], 0, offer(), { ...all, containers: all.containers.slice(1), cargoLines: [1] }, quote);
    expect(pick.lines[0]!.containerLines).toEqual([pick.containers![1]!.id]);
    expect(pick.lines[0]!.pricedInputs!.boxes).toBe("2x20' DC@12000");
    expect(pick.containers![0]!.id).toBeUndefined();
  });
});

describe("railInQuoteCurrency", () => {
  it("rounds each line by itself, as the quote adds them up", () => {
    const line = (type: string, price: number) => ({ type, qty: 1, bandCode: "b", bandLabel: "b", price, amount: price });
    const toEur = (amount: number) => Math.round(amount * 0.333 * 100) / 100;
    // 0.333 + 0.333 = 0.67 at once, 0.33 + 0.33 = 0.66 as two lines.
    expect(railInQuoteCurrency(offer({ currency: "CZK", lines: [line("20' DC", 1), line("40' HC", 1)] }), "EUR", toEur)).toBe(0.66);
    expect(railInQuoteCurrency(offer(), "EUR", () => null)).toBe(1810);
    expect(railInQuoteCurrency(offer({ currency: "RSD" }), "EUR", () => null)).toBeNull();
  });
});

describe("isInlandHaulageLine", () => {
  it("knows the line by its charge code, or by the label of an older line", () => {
    expect(isInlandHaulageLine(haulage)).toBe(true);
    expect(isInlandHaulageLine({ type: "Inland container haulage" })).toBe(true);
    expect(isInlandHaulageLine({ type: "Ocean freight", chargeCode: "ocean_freight" })).toBe(false);
  });
});

describe("a rail tariff for two container lines of the same type (X-01)", () => {
  const TWO: SalesQuoteData = { ...QUOTE, containers: [{ qty: 2, type: "40' HC", weight: 9000 }, { qty: 1, type: "40' HC", weight: 24000 }] };
  const priced = (lines: [number, number][]) => offer({ lines: lines.map(([qty, price]) => ({ type: "40' HC", qty, bandCode: "40ft", bandLabel: "40'", price, amount: qty * price })) });
  const recounted = (data: SalesQuoteData) => ({ ...data, ...withLineBasis(data) }).buyingLines!.map((l) => l.amount);

  it("charges each box once: 3 × 650, not 6", () => {
    const { lines } = withRailOffer([haulage], 0, priced([[2, 650], [1, 650]]), railRouteOf(TWO, TODAY), TWO);
    expect(recounted({ ...TWO, buyingLines: lines })).toEqual([1950]);
  });

  it("charges the heavier line's own band for its box only", () => {
    const pick = withRailOffer([haulage], 0, priced([[2, 650], [1, 800]]), railRouteOf(TWO, TODAY), TWO);
    const data = { ...TWO, containers: pick.containers, buyingLines: pick.lines };
    expect(recounted(data)).toEqual([1300, 800]);
  });
});

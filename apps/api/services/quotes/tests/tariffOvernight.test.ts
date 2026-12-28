import { describe, expect, it } from "vitest";
import {
  actionForLapsed,
  applyTariffActions,
  approvedRates,
  notServedReason,
  picksOf,
  requestOfPick,
  roadActionFor,
  roadPricingOf,
  roadRatingDay,
  isTariffCheckable,
  keepNotedValidTo,
  keepToldUnchecked,
  sameLines,
  tariffRefsOf,
  withCurrentValidTo,
  withPickIds,
  type OfferSummary,
  type RoadRated,
  type TariffAction,
  type TariffUpdate,
} from "../lib/tariffOvernight";
import { cargoLinesOf, offersRequestOf } from "../lib/tariffRoute";
import { tariffUpdateGateMessage, withoutRoadUpdates } from "../utils/tariffDirection.utils";

const OLD = "ocean:v1:r1";
const freight = { type: "Ocean freight", description: "Ocean freight Hamburg → Newark (OOCL)", currency: "USD", basis: "container", containerType: "40' DC", qty: 2, unitPrice: 600, amount: 1200, tariffRef: OLD, pairId: "p1", supplier: "OOCL" };
const baf = { type: "BAF", description: "BAF", currency: "EUR", basis: "lumpsum", amount: 100, tariffRef: OLD };
const quote = {
  serviceType: "Sea FCL",
  direction: "Export",
  pol: "Hamburg (DEHAM)",
  pod: "Newark (USEWR)",
  containers: [{ type: "40' GP", qty: 2, weight: 9000 }],
  buyingLines: [freight, baf, { type: "Handling", description: "typed", currency: "EUR", amount: 50 }],
  sellingLines: [{ type: "Ocean freight", currency: "USD", amount: 1500, pairId: "p1" }, { type: "Handling", currency: "EUR", amount: 70, pairId: "p2" }],
};
const offer = (over: Partial<OfferSummary> = {}): OfferSummary => ({
  versionId: "v2",
  rateId: "r9",
  tariffId: "t1",
  supplierName: "OOCL",
  via: "",
  totals: [{ currency: "USD", amount: 1200 }, { currency: "EUR", amount: 100 }],
  lines: [{ containerType: "40' DC", currency: "USD", amount: 1200 }, { containerType: null, currency: "EUR", amount: 100 }],
  ...over,
});
const asked = (offers: OfferSummary[]) => ({ offers, refused: null });
const lapsed = (offers: OfferSummary[], tariffId: string | null = "t1") => actionForLapsed({ ref: OLD }, quote, tariffId, asked(offers));

describe("the tariffs behind a quote", () => {
  it("are listed once, tariff lines only", () => {
    expect(tariffRefsOf(quote)).toEqual([OLD]);
  });
});

describe("a tariff that has lapsed", () => {
  it("moves quietly to the current rate of the same tariff when every line costs the same", () => {
    expect(lapsed([offer()])).toEqual({ ref: OLD, do: "swap", newRef: "ocean:v2:r9" });
  });

  it("waits for approval when the money differs", () => {
    const action = lapsed([offer({ totals: [{ currency: "USD", amount: 1350 }, { currency: "EUR", amount: 100 }] })]);
    expect(action).toMatchObject({ do: "update", update: { oldRef: OLD, newVersionId: "v2", newRateId: "r9", was: [{ currency: "EUR", amount: 100 }, { currency: "USD", amount: 1200 }] } });
  });

  it("waits for approval when the same total is split differently between the sizes", () => {
    // 20' 1,000 + 40' 1,800 then, 20' 1,100 + 40' 1,700 now: 2,800 USD either way.
    const twoSizes = {
      ...quote,
      containers: [{ type: "20' DC", qty: 1 }, { type: "40' DC", qty: 1 }],
      buyingLines: [
        { ...freight, containerType: "20' DC", qty: 1, unitPrice: 1000, amount: 1000 },
        { ...freight, containerType: "40' DC", qty: 1, unitPrice: 1800, amount: 1800, pairId: undefined },
      ],
    };
    const now = offer({
      totals: [{ currency: "USD", amount: 2800 }],
      lines: [{ containerType: "20' DC", currency: "USD", amount: 1100 }, { containerType: "40' DC", currency: "USD", amount: 1700 }],
    });
    const action = actionForLapsed({ ref: OLD }, twoSizes, "t1", asked([now]));
    expect(action.do).toBe("update");
    const { messages } = applyTariffActions(twoSizes, [action]);
    expect(messages[0]).toContain("the same 2,800 USD in all, split differently between its lines");
    // The same rates per size, in another order of the lines, are the same rate.
    const same = offer({ totals: [{ currency: "USD", amount: 2800 }], lines: [{ containerType: "40' DC", currency: "USD", amount: 1800 }, { containerType: "20' DC", currency: "USD", amount: 1000 }] });
    expect(actionForLapsed({ ref: OLD }, twoSizes, "t1", asked([same])).do).toBe("swap");
  });

  it("compares a line priced for all the quote's containers with the rates of all its sizes", () => {
    const allBoxes = [{ ...freight, containerType: undefined, amount: 2800 }];
    expect(sameLines(allBoxes, [{ containerType: "20' DC", currency: "USD", amount: 1000 }, { containerType: "40' DC", currency: "USD", amount: 1800 }])).toBe(true);
    expect(sameLines(allBoxes, [{ containerType: "20' DC", currency: "USD", amount: 1100 }, { containerType: "40' DC", currency: "USD", amount: 1800 }])).toBe(false);
  });

  it("takes a surcharge split over two picks of a rate for the one the offer has", () => {
    const two = [{ ...freight, amount: 600, qty: 1 }, { ...baf, amount: 40 }, { ...freight, amount: 600, qty: 1 }, { ...baf, amount: 80 }, { ...baf, description: "BL", amount: 50 }];
    const offered = (bafTotal: number, bl: number) => [{ containerType: "40' DC", currency: "USD", amount: 1200 }, { containerType: null, currency: "EUR", amount: bafTotal }, { containerType: null, currency: "EUR", amount: bl }];
    expect(sameLines(two, offered(120, 50))).toBe(true);
    expect(sameLines(two, offered(110, 60))).toBe(false);
  });

  it("waits for approval when a surcharge costs another amount at the same total", () => {
    const twoCharges = { ...quote, buyingLines: [freight, baf, { ...baf, description: "THC", amount: 50 }] };
    const now = offer({
      totals: [{ currency: "USD", amount: 1200 }, { currency: "EUR", amount: 150 }],
      lines: [{ containerType: "40' DC", currency: "USD", amount: 1200 }, { containerType: null, currency: "EUR", amount: 50 }, { containerType: null, currency: "EUR", amount: 100 }],
    });
    expect(actionForLapsed({ ref: OLD }, twoCharges, "t1", asked([now])).do).toBe("update");
  });

  it("is removed when only other tariffs price the route, or its version is gone", () => {
    expect(lapsed([offer({ tariffId: "t2" })])).toEqual({ ref: OLD, do: "remove" });
    expect(lapsed([])).toEqual({ ref: OLD, do: "remove" });
    expect(lapsed([offer()], null)).toEqual({ ref: OLD, do: "remove" });
  });

  it("is kept, and only told, when the route can't be asked or the tariffs refuse it", () => {
    expect(actionForLapsed({ ref: OLD }, quote, "t1", null, "the quote needs its ports")).toEqual({ ref: OLD, do: "unchecked", reason: "the quote needs its ports" });
    expect(actionForLapsed({ ref: OLD }, quote, "t1", { offers: [], refused: "No rail tariffs for this port" })).toEqual({ ref: OLD, do: "unchecked", reason: "No rail tariffs for this port" });
    // A version that is gone has nothing to ask about.
    expect(actionForLapsed({ ref: OLD }, quote, null, null, "x")).toEqual({ ref: OLD, do: "remove" });
  });

  it("prefers the offer via the same terminal", () => {
    const line = { ...quote, buyingLines: [{ ...freight, description: "Ocean freight via Kaohsiung" }] };
    const action = actionForLapsed({ ref: OLD }, line, "t1", asked([offer({ rateId: "a", via: "Singapore" }), offer({ rateId: "b", via: "Kaohsiung" })]));
    expect(action).toMatchObject({ update: { newRateId: "b" } });
  });
});

describe("a lapsed tariff that could not be checked", () => {
  const action: TariffAction = { ref: OLD, do: "unchecked", reason: "the quote needs its ports" };

  it("keeps its lines and tells it once", () => {
    const first = applyTariffActions(quote, [action]);
    expect(first.changed).toBe(true);
    expect(first.data.buyingLines).toEqual(quote.buyingLines);
    expect(first.data.sellingLines).toEqual(quote.sellingLines);
    expect(first.data.tariffUnchecked).toEqual([OLD]);
    expect(first.messages).toHaveLength(1);
    expect(first.messages[0]).toContain("could not be priced again: the quote needs its ports. Its lines were kept");
    const again = applyTariffActions(first.data, [action]);
    expect(again).toMatchObject({ messages: [], changed: false });
  });

  it("is forgotten once it is valid again or replaced", () => {
    const told = applyTariffActions(quote, [action]).data;
    const { data, changed, messages } = applyTariffActions(told, [{ ref: OLD, do: "keep" }]);
    expect(changed).toBe(true);
    expect(messages).toEqual([]);
    expect(data).not.toHaveProperty("tariffUnchecked");
  });
});

describe("the night's actions on a quote", () => {
  it("remove the buying lines and the selling line made from them, and say so", () => {
    const { data, messages, changed } = applyTariffActions(quote, [{ ref: OLD, do: "remove" }]);
    expect(changed).toBe(true);
    expect(data.buyingLines).toHaveLength(1);
    expect(data.sellingLines).toEqual([quote.sellingLines[1]]);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("no longer valid");
  });

  it("swap the reference with nothing to tell", () => {
    const { data, messages, changed, stampsOnly } = applyTariffActions(quote, [{ ref: OLD, do: "swap", newRef: "ocean:v2:r9" }]);
    expect(changed).toBe(true);
    // A new rate is a change the user must see: a new version.
    expect(stampsOnly).toBe(false);
    expect(messages).toEqual([]);
    expect((data.buyingLines as { tariffRef?: string }[])[1]!.tariffRef).toBe("ocean:v2:r9");
  });

  it("swap gives the lines the new rate's last valid day, not the lapsed one's (Q12)", () => {
    expect(lapsed([offer({ validTo: "2026-12-31" })])).toEqual({ ref: OLD, do: "swap", newRef: "ocean:v2:r9", validTo: "2026-12-31" });
    const old = { ...quote, buyingLines: quote.buyingLines.map((l) => ("tariffRef" in l ? { ...l, tariffValidTo: "2026-11-30" } : l)) };
    const lines = (actions: TariffAction[]) => applyTariffActions(old, actions).data.buyingLines as { tariffRef?: string; tariffValidTo?: string; description: string }[];
    const later = lines([{ ref: OLD, do: "swap", newRef: "ocean:v2:r9", validTo: "2026-12-31" }]);
    expect(later.map((l) => l.tariffValidTo)).toEqual(["2026-12-31", "2026-12-31", undefined]);
    // A new rate with no end: no day is kept. One whose day is not known leaves the lines' as they were.
    const open = lines([{ ref: OLD, do: "swap", newRef: "ocean:v2:r9", validTo: null }]);
    expect(open.map((l) => "tariffValidTo" in l)).toEqual([false, false, false]);
    expect(lines([{ ref: OLD, do: "swap", newRef: "ocean:v2:r9" }]).map((l) => l.tariffValidTo)).toEqual(["2026-11-30", "2026-11-30", undefined]);
  });

  it("keep gives the lines a valid tariff's end date as it is now, once it was moved (S11)", () => {
    const old = { ...quote, buyingLines: quote.buyingLines.map((l) => ("tariffRef" in l ? { ...l, tariffValidTo: "2026-11-30" } : l)) };
    const keep = (validTo?: string | null) => applyTariffActions(old, [{ ref: OLD, do: "keep", ...(validTo !== undefined ? { validTo } : {}) }]);
    const later = keep("2026-12-31");
    expect(later.changed).toBe(true);
    // Only the day noted: saved without a new version (mock council S2-6).
    expect(later.stampsOnly).toBe(true);
    expect(later.messages).toEqual([]);
    const lines = later.data.buyingLines as { tariffRef?: string; tariffValidTo?: string }[];
    expect(lines.map((l) => l.tariffValidTo)).toEqual(["2026-12-31", "2026-12-31", undefined]);
    expect(lines.map((l) => l.tariffRef)).toEqual([OLD, OLD, undefined]);
    // The same day, or one not known: nothing to save. An end taken away: the lines keep no day.
    expect(keep("2026-11-30").changed).toBe(false);
    expect(keep().changed).toBe(false);
    const open = keep(null);
    expect(open.changed).toBe(true);
    expect((open.data.buyingLines as object[]).map((l) => "tariffValidTo" in l)).toEqual([false, false, false]);
    // A line priced before the day was kept takes it too; an open tariff leaves such a line unsaved.
    expect((applyTariffActions(quote, [{ ref: OLD, do: "keep", validTo: "2026-12-31" }]).data.buyingLines as { tariffValidTo?: string }[])[0]!.tariffValidTo).toBe("2026-12-31");
    expect(applyTariffActions(quote, [{ ref: OLD, do: "keep", validTo: null }]).changed).toBe(false);
  });

  const update: TariffAction = { ref: OLD, do: "update", update: { oldRef: OLD, kind: "ocean", newVersionId: "v2", newRateId: "r9", supplierName: "OOCL", was: [{ currency: "USD", amount: 1200 }], now: [{ currency: "USD", amount: 1350 }] } };

  it("keep the lines and the selling price while a new rate waits, and tell it once", () => {
    const first = applyTariffActions(quote, [update]);
    expect(first.data.buyingLines).toEqual(quote.buyingLines);
    expect(first.data.sellingLines).toEqual(quote.sellingLines);
    expect(first.messages[0]).toContain("was 1,200 USD, now 1,350 USD");
    const again = applyTariffActions(first.data, [update]);
    expect(again.messages).toEqual([]);
    expect(again.changed).toBe(false);
  });

  it("drop a waiting rate once the tariff is valid again, and change nothing for a valid tariff", () => {
    const waiting = applyTariffActions(quote, [update]).data;
    const { data, changed } = applyTariffActions(waiting, [{ ref: OLD, do: "keep" }]);
    expect(changed).toBe(true);
    expect(data).not.toHaveProperty("tariffUpdates");
    expect(applyTariffActions(quote, [{ ref: OLD, do: "keep" }]).changed).toBe(false);
  });

  it("hold the quote back until the new rate is approved", () => {
    const waiting = applyTariffActions(quote, [update]).data;
    expect(tariffUpdateGateMessage(waiting)).toMatch(/approve it in Pricing/);
    expect(tariffUpdateGateMessage({ ...waiting, buyingLines: [{ tariffRef: "ocean:v2:r9" }] })).toBeNull();
    expect(tariffUpdateGateMessage(quote)).toBeNull();
  });

  it("no longer hold it once its buying lines are priced again, whatever a selling line copied from them is tagged", () => {
    const waiting = applyTariffActions(quote, [update]).data;
    const approved = { ...waiting, buyingLines: [{ tariffRef: "ocean:v2:r9" }], sellingLines: [{ tariffRef: OLD, amount: 1500 }] };
    expect(tariffUpdateGateMessage(approved)).toBeNull();
  });

  // jsonb keeps an object's keys shorter first, then by their bytes: not as they were written.
  const asJsonb = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(asJsonb)
      : value && typeof value === "object"
        ? Object.fromEntries(
            Object.entries(value)
              .sort(([a], [b]) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
              .map(([k, v]) => [k, asJsonb(v)]),
          )
        : value;

  it("change nothing on a night that finds the same rate waiting, as the database gives it back", () => {
    const stored = asJsonb(applyTariffActions(quote, [update]).data) as Record<string, unknown>;
    expect(Object.keys((stored.tariffUpdates as TariffUpdate[])[0]!)[0]).toBe("now");
    expect(applyTariffActions(stored, [update])).toMatchObject({ messages: [], changed: false });
    const road = { ...update, update: { ...update.update, kind: "road" as const, buyWas: [{ currency: "CZK", amount: 3000 }], buyNow: [{ currency: "CZK", amount: 3100 }] } } as TariffAction;
    const storedRoad = asJsonb(applyTariffActions(quote, [road]).data) as Record<string, unknown>;
    expect(applyTariffActions(storedRoad, [road]).changed).toBe(false);
  });

  it("say what approving does to the selling price of a Sea FCL quote", () => {
    expect(applyTariffActions(quote, [update]).messages[0]).toContain("approving moves it with the new buying, each charge keeping its profit");
    expect(applyTariffActions({ ...quote, serviceType: "Sea LCL" }, [update]).messages[0]).toContain("The selling price has not changed.");
  });
});

describe("what the tariffs are asked", () => {
  it("is the quote's route for an ocean line", () => {
    expect(offersRequestOf("ocean", quote, "2026-11-09")).toEqual({
      ocean: { direction: "export", polCode: "DEHAM", podCode: "USEWR", comparePols: false, date: "2026-11-09", containers: [{ type: "40' DC", qty: 2 }], dangerous: false },
    });
  });

  it("is only the containers a line was picked for, when they are not all of their type", () => {
    const ref = "ocean:v1:r1";
    const freight = { basis: "container", tariffRef: ref, containerLines: ["b"] };
    const two = { ...quote, containers: [{ type: "40' DC", qty: 2, id: "a" }, { type: "40' DC", qty: 1, id: "b" }], buyingLines: [freight, { basis: "lumpsum", tariffRef: ref }] };
    expect(cargoLinesOf(two, two.buyingLines)).toEqual([1]);
    expect(offersRequestOf("ocean", two, "2026-11-09", { only: cargoLinesOf(two, two.buyingLines) })).toMatchObject({ ocean: { containers: [{ type: "40' DC", qty: 1 }] } });
    // Picked before a line kept its containers: all of them.
    const whole = [{ ...freight, containerLines: undefined }];
    expect(cargoLinesOf({ ...two, buyingLines: whole }, whole)).toBeNull();
    // One type whole, another in part: those boxes, not the ones another tariff charges.
    const split = {
      ...quote,
      containers: [{ type: "20' DC", qty: 1 }, { type: "40' HC", qty: 2, id: "a" }, { type: "40' HC", qty: 1, id: "b" }],
      buyingLines: [{ basis: "container", tariffRef: ref, containerType: "20' DC" }, { basis: "container", tariffRef: ref, containerType: "40' HC", containerLines: ["a"] }],
    };
    expect(offersRequestOf("ocean", split, "2026-11-09", { only: cargoLinesOf(split, split.buyingLines) })).toMatchObject({ ocean: { containers: [{ type: "20' DC", qty: 1 }, { type: "40' HC", qty: 2 }] } });
  });

  it("is nothing without a Trade Direction or containers", () => {
    expect(offersRequestOf("ocean", { ...quote, direction: undefined }, "2026-11-09")).toBeNull();
    expect(offersRequestOf("rail", { ...quote, containers: [] }, "2026-11-09")).toBeNull();
  });

  it("takes a rail route's postcode from the delivery address on an import", () => {
    const request = offersRequestOf("rail", { ...quote, direction: "Import", delivery: "ACME, Street 1, 60200 Brno", destination: "Brno (CZBRQ)" }, "2026-11-09");
    expect(request).toMatchObject({ rail: { port: "USEWR", direction: "import", place: "602 00", country: "CZ", containers: [{ type: "40' DC", qty: 2, cargoKg: 9000 }] } });
  });

  it("takes a collection's postcode and weight from the quote", () => {
    const request = offersRequestOf("collection", { serviceType: "Sea LCL", direction: "Export", pickup: "Street 1, 252 61 Dobrovíz", weight: 500, cbm: 2 }, "2026-11-09");
    expect(request).toEqual({ collection: { freightMode: "sea_lcl", leg: "collection", customerPostcode: "25261", date: "2026-11-09", weightKg: 500, cbm: 2, longestCm: null } });
  });
});

describe("a road quote", () => {
  const sell = { tariffId: "s", tariffName: "Standard", tariffVersionId: "sv1", versionNo: 1, currency: "CZK", total: 4250 };
  const buy = { haulierCustomerId: "h1", haulierName: "Haulier", tariffVersionId: "bv1", versionNo: 3, currency: "CZK", total: 3000 };
  const roadQuote = {
    road: { pickupDate: "2026-11-01" },
    roadPricing: { serviceLevel: "EXPRESS", sell, buy },
    buyingLines: [{ type: "Road freight", currency: "CZK", amount: 3000, tariffRef: "trucking:bv1:EXPRESS" }, { type: "Handling", currency: "EUR", amount: 5 }],
    sellingLines: [{ type: "Road freight", currency: "CZK", amount: 4250, tariffRef: "trucking:sv1:EXPRESS" }],
    marginApproval: { reason: "x" },
  };
  const pricing = roadPricingOf(roadQuote)!;
  const side = (tariffVersionId: string, total: number, versionNo = 2) => ({ tariffVersionId, versionNo, currency: "CZK", total });
  // Today's rating: the sides as a pricing records them, and the buying lines the buy price makes.
  const rated = (sellSide: ReturnType<typeof side>, buySide: ReturnType<typeof side>, haulier = { haulierCustomerId: "h1", haulierName: "Haulier" }): RoadRated => ({
    sell: sellSide,
    buy: { ...buySide, ...haulier },
    buyLines: [
      { type: "Road freight", chargeCode: "road_freight", description: "Freight", supplier: haulier.haulierName, supplierCustomerId: haulier.haulierCustomerId, currency: "CZK", amount: buySide.total - 200, qty: 1, unit: "shipment", unitPrice: buySide.total - 200, tariffRef: `trucking:${buySide.tariffVersionId}:EXPRESS`, pairId: "road:FREIGHT" },
      { type: "Road freight", chargeCode: "road_freight", description: "Fuel surcharge", supplier: haulier.haulierName, supplierCustomerId: haulier.haulierCustomerId, currency: "CZK", amount: 200, qty: 1, unit: "shipment", unitPrice: 200, tariffRef: `trucking:${buySide.tariffVersionId}:EXPRESS`, pairId: "road:FUEL" },
    ],
  });

  it("is rated today once its pickup date has passed, else on that date", () => {
    expect(roadRatingDay("2026-11-01", "2026-11-09")).toBe("2026-11-09");
    expect(roadRatingDay("2026-11-20", "2026-11-09")).toBe("2026-11-20");
    expect(roadRatingDay(null, "2026-11-09")).toBe("2026-11-09");
  });

  it("has no road pricing without lines priced from it", () => {
    expect(roadPricingOf({ ...roadQuote, buyingLines: [], sellingLines: [] })).toBeNull();
  });

  it("stays when today's rate is the same, and is left alone when it can't be rated but its tariffs still hold", () => {
    const keep = roadActionFor(pricing, rated(side("sv1", 4250), side("bv1", 3000, 3)), true);
    expect(keep.do).toBe("keep");
    expect(applyTariffActions(roadQuote, [keep]).changed).toBe(false);
    expect(roadActionFor(pricing, null, true).do).toBe("keep");
  });

  it("moves quietly to a new version at the same price", () => {
    const action = roadActionFor(pricing, rated(side("sv2", 4250, 5), side("bv1", 3000, 3)), true);
    expect(action.do).toBe("roadSwap");
    const { data, messages } = applyTariffActions(roadQuote, [action]);
    expect(messages).toEqual([]);
    expect((data.sellingLines as { tariffRef?: string }[])[0]!.tariffRef).toBe("trucking:sv2:EXPRESS");
    expect((data.buyingLines as { tariffRef?: string }[])[0]!.tariffRef).toBe("trucking:bv1:EXPRESS");
    expect(data.roadPricing).toMatchObject({ sell: { tariffVersionId: "sv2", versionNo: 5, total: 4250 } });
  });

  describe("whose tariff versions still hold, rated otherwise today", () => {
    it("refreshes its buying quietly, keeps its selling, says so once and holds nothing", () => {
      const action = roadActionFor(pricing, rated(side("sv1", 4250), side("bv1", 3100, 3)), true);
      expect(action.do).toBe("roadRefresh");
      const { data, messages, changed } = applyTariffActions(roadQuote, [action]);
      expect(changed).toBe(true);
      // The road buying lines are today's, in their place; the other lines and the selling stay.
      expect(data.buyingLines).toEqual([...(action as Extract<TariffAction, { do: "roadRefresh" }>).buyLines, roadQuote.buyingLines[1]]);
      expect(data.sellingLines).toEqual(roadQuote.sellingLines);
      expect(data.roadPricing).toMatchObject({ sell, buy: { haulierCustomerId: "h1", tariffVersionId: "bv1", total: 3100 } });
      expect(data.marginApproval).toEqual(roadQuote.marginApproval);
      expect(data).not.toHaveProperty("tariffUpdates");
      expect(tariffUpdateGateMessage(data)).toBeNull();
      expect(messages).toHaveLength(1);
      expect(messages[0]).toContain("Buying was 3,000 CZK, now 3,100 CZK; the road buying lines were updated.");
      expect(messages[0]).toContain("so no approval of a new rate is needed");
      // The next night finds it as it is: nothing to write, nothing to tell.
      const again = applyTariffActions(data, [roadActionFor(roadPricingOf(data)!, rated(side("sv1", 4250), side("bv1", 3100, 3)), true)]);
      expect(again).toMatchObject({ changed: false, messages: [] });
    });

    it("says when the buying now comes from another haulier", () => {
      const action = roadActionFor(pricing, rated(side("sv1", 4250), side("bv9", 3000, 1), { haulierCustomerId: "h2", haulierName: "Other Haulier" }), true);
      expect(action.do).toBe("roadRefresh");
      const { data, messages } = applyTariffActions(roadQuote, [action]);
      expect(messages[0]).toContain("Buying (now from Other Haulier) stays 3,000 CZK");
      expect(data.roadPricing).toMatchObject({ buy: { haulierCustomerId: "h2", haulierName: "Other Haulier", tariffVersionId: "bv9" } });
      expect((data.buyingLines as { supplier?: string }[])[0]!.supplier).toBe("Other Haulier");
    });

    it("tells today's selling once, keeping the quote's, and forgets it once they agree again", () => {
      // A discount, or a new fuel index on the sell side: the buying is the same.
      const today = rated(side("sv1", 4500), side("bv1", 3000, 3));
      const action = roadActionFor(pricing, today, true);
      expect(action).toMatchObject({ do: "roadRefresh", buy: null, buyLines: [] });
      const first = applyTariffActions(roadQuote, [action]);
      expect(first.changed).toBe(true);
      expect(first.data.buyingLines).toEqual(roadQuote.buyingLines);
      expect(first.data.sellingLines).toEqual(roadQuote.sellingLines);
      expect(first.messages[0]).toContain("Selling from the tariff would now be 4,500 CZK; the quote keeps its 4,250 CZK");
      expect(tariffUpdateGateMessage(first.data)).toBeNull();
      const again = applyTariffActions(first.data, [roadActionFor(roadPricingOf(first.data)!, today, true)]);
      expect(again).toMatchObject({ changed: false, messages: [] });
      const agreed = applyTariffActions(first.data, [roadActionFor(roadPricingOf(first.data)!, rated(side("sv1", 4250), side("bv1", 3000, 3)), true)]);
      expect(agreed.changed).toBe(true);
      expect(agreed.messages).toEqual([]);
      expect(agreed.data.roadPricing).not.toHaveProperty("sellNoted");
    });

    it("drops a rate that waited from before, as nothing holds the quote now", () => {
      const waiting = { ...roadQuote, tariffUpdates: [{ oldRef: "trucking:sv1:EXPRESS", kind: "road", newVersionId: "sv1", newRateId: null, supplierName: "Standard", was: [], now: [] }] };
      const { data, changed } = applyTariffActions(waiting, [roadActionFor(pricing, rated(side("sv1", 4250), side("bv1", 3000, 3)), true)]);
      expect(changed).toBe(true);
      expect(data).not.toHaveProperty("tariffUpdates");
    });
  });

  it("waits for approval once its tariff versions lapsed and either price moved, saying both, and changes no line", () => {
    const action = roadActionFor(pricing, rated(side("sv2", 4500), side("bv1", 3100)), false);
    const { data, messages } = applyTariffActions(roadQuote, [action]);
    expect(data.sellingLines).toEqual(roadQuote.sellingLines);
    expect(data.buyingLines).toEqual(roadQuote.buyingLines);
    expect(messages[0]).toContain("Selling was 4,250 CZK, now 4,500 CZK");
    expect(messages[0]).toContain("Buying was 3,000 CZK, now 3,100 CZK");
    expect(tariffUpdateGateMessage(data)).toMatch(/approve it in Pricing/);
    expect(withoutRoadUpdates(data)).toEqual({ tariffUpdates: [] });
  });

  it("loses only its road lines, pricing and margin approval when its tariff lapsed with no rate", () => {
    const action = roadActionFor(pricing, null, false);
    expect(action.do).toBe("roadRemove");
    const { data, messages } = applyTariffActions(roadQuote, [action]);
    expect(data.buyingLines).toEqual([roadQuote.buyingLines[1]]);
    expect(data.sellingLines).toEqual([]);
    expect(data).not.toHaveProperty("roadPricing");
    expect(data).not.toHaveProperty("marginApproval");
    expect(data.road).toEqual(roadQuote.road);
    expect(messages[0]).toContain("road tariff");
  });
});

describe("which quotes the check may move", () => {
  it("is those not sent yet, and the revision of a Won quote - never a Won quote that is no revision", () => {
    for (const status of ["draft", "ready_to_send", "revised"]) expect(isTariffCheckable(status, {})).toBe(true);
    expect(isTariffCheckable("won", { wonRevisionOf: "QCZ20261101001" })).toBe(true);
    expect(isTariffCheckable("won", {})).toBe(false);
    expect(isTariffCheckable("won", { wonRevisionOf: "" })).toBe(false);
    for (const status of ["quoted", "feedback", "lost", "replaced"]) expect(isTariffCheckable(status, { wonRevisionOf: "QCZ20261101001" })).toBe(false);
  });
});

// Mock council S2-6 / M4, system-21 review: the night notes a still-valid tariff's last valid day without a new
// version, so a colleague's page loaded before it still saves - and must not take the day off the lines.
describe("a save from a page loaded before the night noted the last valid day", () => {
  const noted = { ...freight, tariffValidTo: "2026-12-31" };
  const handling = { type: "THC", description: "Terminal handling", currency: "EUR", amount: 120, tariffRef: OLD };

  it("keeps the day on the same line sent without one", () => {
    const stored = { buyingLines: [noted, { ...handling, tariffValidTo: "2026-12-31" }] };
    const incoming = { origin: "Brno", buyingLines: [{ ...freight, amount: 1300 }, handling] };
    expect(keepNotedValidTo(incoming, stored)).toEqual({
      origin: "Brno",
      buyingLines: [{ ...freight, amount: 1300, tariffValidTo: "2026-12-31" }, { ...handling, tariffValidTo: "2026-12-31" }],
    });
  });

  // System-21 review: the night cut the tariff's end to 30 Nov while the page held 31 Dec - its save
  // must not put the longer day back, or the quote is not warned of until the next night.
  it("keeps the earlier day the night noted over a later one the page still holds", () => {
    const cut = { buyingLines: [{ ...freight, tariffValidTo: "2026-11-30" }] };
    expect(keepNotedValidTo({ buyingLines: [{ ...freight, amount: 1300, tariffValidTo: "2026-12-31" }] }, cut)).toEqual({
      buyingLines: [{ ...freight, amount: 1300, tariffValidTo: "2026-11-30" }],
    });
  });

  it("keeps a day the page sends that is as early or earlier, and none on a line priced from another tariff", () => {
    const stored = { buyingLines: [noted] };
    const earlier = { buyingLines: [{ ...freight, tariffValidTo: "2026-11-15" }] };
    expect(keepNotedValidTo(earlier, stored)).toBe(earlier);
    const same = { buyingLines: [noted] };
    expect(keepNotedValidTo(same, stored)).toBe(same);
    const repriced = { ...freight, tariffRef: "ocean:v2:r1" };
    expect(keepNotedValidTo({ buyingLines: [repriced] }, stored)).toEqual({ buyingLines: [repriced] });
  });

  // The night gives every line of a tariff the same day, so the tariff alone tells which day a line keeps:
  // another pair, or a line the page holds twice, takes it all the same.
  it("keeps the day on every line of the tariff, also on twins and on another pair", () => {
    const twin = { ...handling, tariffValidTo: "2026-12-31" };
    expect(keepNotedValidTo({ buyingLines: [handling] }, { buyingLines: [twin, twin] })).toEqual({ buyingLines: [twin] });
    expect(keepNotedValidTo({ buyingLines: [handling, handling] }, { buyingLines: [twin] })).toEqual({ buyingLines: [twin, twin] });
    const other = { ...freight, pairId: "p9" };
    expect(keepNotedValidTo({ buyingLines: [other] }, { buyingLines: [noted] })).toEqual({ buyingLines: [{ ...other, tariffValidTo: "2026-12-31" }] });
    // Lines of one tariff stored with two days (picked before the night put them right): the earlier one.
    expect(keepNotedValidTo({ buyingLines: [freight] }, { buyingLines: [noted, { ...freight, tariffValidTo: "2026-11-30" }] })).toEqual({
      buyingLines: [{ ...freight, tariffValidTo: "2026-11-30" }],
    });
  });

  it("is the document as sent when the stored one noted no day, or the page sends no buying lines", () => {
    const incoming = { buyingLines: [freight] };
    expect(keepNotedValidTo(incoming, { buyingLines: [freight] })).toBe(incoming);
    const noLines = { origin: "Brno" };
    expect(keepNotedValidTo(noLines, { buyingLines: [noted] })).toBe(noLines);
    // A line removed on the page stays removed.
    expect(keepNotedValidTo({ buyingLines: [] }, { buyingLines: [noted] })).toEqual({ buyingLines: [] });
  });
});

// System-30 mock test run, the faults of the night check.
describe("what the night takes together", () => {
  const ref = "collection:v1";
  const leg = (description: string, over: object = {}) => ({ type: "Delivery", description, currency: "CZK", amount: 280, tariffRef: ref, ...over });
  const lcl = { serviceType: "Sea LCL", direction: "Import", delivery: "Street 1, 602 00 Brno", weight: 500, cbm: 2 };
  let n = 0;
  const newId = () => `id-${++n}`;

  it("is each of two deliveries from one tariff by itself, asked for the place it was priced for", () => {
    const prague = { postcode: "16000", country: "CZ", weight: "500", cbm: "2", longest: "", mode: "sea_lcl" };
    const data = withPickIds({ ...lcl, buyingLines: [leg("Delivery Dobrovíz → Praha 6", { pricedInputs: prague }), leg("Delivery Dobrovíz → Brno", { pricedInputs: { ...prague, postcode: "60200" }, pickId: "own" })] }, newId);
    const picks = picksOf(data, ref);
    expect(picks).toEqual([{ ref, pickId: "id-1" }, { ref, pickId: "own" }]);
    expect(requestOfPick(data, picks[0]!, "2026-11-09")).toMatchObject({ request: { collection: { customerPostcode: "16000", customerCountry: "CZ", leg: "delivery" } } });
    // Only the pick a rate is for is compared, and only its lines take it.
    const offered = offer({ rateId: null, supplierName: "PPL", totals: [{ currency: "CZK", amount: 280 }], lines: [{ containerType: null, currency: "CZK", amount: 280 }] });
    const action = actionForLapsed(picks[0]!, data, "t1", asked([offered]));
    expect(action).toEqual({ ...picks[0], do: "swap", newRef: "collection:v2" });
    expect((applyTariffActions(data, [action]).data.buyingLines as { tariffRef: string }[]).map((l) => l.tariffRef)).toEqual(["collection:v2", ref]);
    const dearer = actionForLapsed(picks[1]!, data, "t1", asked([{ ...offered, totals: [{ currency: "CZK", amount: 394 }] }]));
    expect(dearer).toMatchObject({ do: "update", update: { pickId: "own", was: [{ currency: "CZK", amount: 280 }] } });
    // Its card holds the quote for its own line alone.
    const waiting = applyTariffActions(data, [dearer]).data;
    expect(tariffUpdateGateMessage(waiting)).not.toBeNull();
    expect(tariffUpdateGateMessage({ ...waiting, buyingLines: (data.buyingLines as object[]).slice(0, 1) })).toBeNull();
  });

  it("keeps two deliveries whose places are not known, and one alone needs no id", () => {
    const data = withPickIds({ ...lcl, buyingLines: [leg("Delivery A"), leg("Delivery B")] }, newId);
    const [first] = picksOf(data, ref);
    expect(requestOfPick(data, first!, "2026-11-09")).toEqual({ reason: "the quote has more than one delivery price, and which place this one is for is not known" });
    // Nor once the other is priced again from the next version: this one is not the quote's address by that.
    const again = { ...lcl, buyingLines: [leg("Delivery A"), leg("Delivery Dobrovíz → Brno", { tariffRef: "collection:v2", pickId: "new", pricedInputs: { postcode: "60200", country: "CZ" } })] };
    expect(requestOfPick(again, { ref }, "2026-11-09")).toHaveProperty("reason");
    // A collection beside it is another leg, and says nothing about the delivery.
    const other = { ...lcl, buyingLines: [leg("Delivery A"), leg("Collection B", { tariffRef: "collection:v2" })] };
    expect(requestOfPick(other, { ref }, "2026-11-09")).toHaveProperty("request");
    const single = { ...lcl, buyingLines: [leg("Delivery A")] };
    expect(withPickIds(single, newId)).toBe(single);
    expect(picksOf(single, ref)).toEqual([{ ref }]);
  });

  it("asks a rail or an ocean rate as a whole, for the port and place it was picked for", () => {
    const pricedInputs = { port: "DEBRV", place: "81101", country: "SK", boxes: "" };
    const rail = { ...quote, direction: "Import", pod: "Hamburg (DEHAM)", delivery: "60200 Brno", buyingLines: [{ ...freight, tariffRef: "rail:v1:r1", pickId: "a", pricedInputs }, { ...freight, tariffRef: "rail:v1:r1", pickId: "b", pricedInputs }] };
    expect(picksOf(rail, "rail:v1:r1")).toEqual([{ ref: "rail:v1:r1" }]);
    expect(requestOfPick(rail, { ref: "rail:v1:r1" }, "2026-11-09")).toMatchObject({ request: { rail: { port: "DEBRV", place: "81101", country: "SK" } } });
  });
});

describe("a lapsed tariff, as the mock test run found it", () => {
  const withLines = (over: object) => ({ ...quote, buyingLines: quote.buyingLines.map((l) => ("tariffRef" in l ? { ...l, ...over } : l)) });

  it("is unchecked when the tariffs name a reason of its own, whatever others offer (fault 72)", () => {
    const answer = { offers: [offer({ tariffId: "t2" })], refused: null, refusals: [{ tariffId: "t1", reason: "our hub for air freight is not set" }] };
    expect(actionForLapsed({ ref: OLD }, quote, "t1", answer)).toEqual({ ref: OLD, do: "unchecked", reason: "our hub for air freight is not set" });
    expect(actionForLapsed({ ref: OLD }, quote, "t1", { ...answer, refusals: [{ tariffId: "t3", reason: "x" }] }).do).toBe("remove");
  });

  it("is removed when nothing is offered and only another tariff is refused: `refused` is then that tariff's reason", () => {
    expect(actionForLapsed({ ref: OLD }, quote, "t1", { offers: [], refused: "x", refusals: [{ tariffId: "t3", reason: "x" }] }).do).toBe("remove");
    expect(actionForLapsed({ ref: OLD }, quote, "t1", { offers: [], refused: "No rail tariffs for this port", refusals: [] })).toEqual({ ref: OLD, do: "unchecked", reason: "No rail tariffs for this port" });
  });

  it("does not count a rate whose containers were deleted (fault 80)", () => {
    const empty = { ...freight, containerType: "20' DC", qty: 0, unitPrice: 500, amount: 0 };
    const data = { ...quote, buyingLines: [...quote.buyingLines, empty] };
    expect(actionForLapsed({ ref: OLD }, data, "t1", asked([offer()])).do).toBe("swap");
    const gone = { ...quote, containers: [], buyingLines: [empty, baf] };
    expect(actionForLapsed({ ref: OLD }, gone, "t1", null, "no containers")).toEqual({ ref: OLD, do: "keep" });
  });

  it("asks before it changes a price agreed by hand, and never removes one (fault 75)", () => {
    const same = withLines({ priceByHand: true });
    // The tariff's new rate is the agreed one: nothing to ask, and the line stays marked.
    const swap = actionForLapsed({ ref: OLD }, same, "t1", asked([offer()]));
    expect(swap.do).toBe("swap");
    expect((applyTariffActions(same, [swap]).data.buyingLines as { tariffRef?: string; priceByHand?: boolean }[]).filter((l) => l.tariffRef).every((l) => l.priceByHand)).toBe(true);
    const byHand = { ...same, buyingLines: same.buyingLines.map((l) => ("basis" in l && l.basis === "container" ? { ...l, amount: 1100 } : l)) };
    const action = actionForLapsed({ ref: OLD }, byHand, "t1", asked([offer()]));
    expect(action).toMatchObject({ do: "update", update: { byHand: true } });
    expect(applyTariffActions(byHand, [action]).messages[0]).toContain("the price agreed by hand is 100 EUR + 1,100 USD, the tariff's now 100 EUR + 1,200 USD");
    expect(actionForLapsed({ ref: OLD }, byHand, "t1", asked([]))).toMatchObject({ do: "unchecked", reason: expect.stringContaining("agreed by hand") });
  });

  it("asks before it moves to another terminal, and names both (fault 197)", () => {
    const via = { ...quote, buyingLines: [{ ...freight, description: "Rail Hamburg → Brno via Česká Třebová - 2 × 40' DC" }, baf] };
    const action = actionForLapsed({ ref: OLD }, via, "t1", asked([offer({ via: "Ostrava" })]));
    expect(action).toMatchObject({ do: "update", update: { viaWas: "Česká Třebová", viaNow: "Ostrava" } });
    expect(applyTariffActions(via, [action]).messages[0]).toContain("the same 100 EUR + 1,200 USD in all, via Ostrava instead of Česká Třebová");
    expect(actionForLapsed({ ref: OLD }, via, "t1", asked([offer({ via: "Česká Třebová" })])).do).toBe("swap");
    // A description typed by hand does not say how it went.
    expect(actionForLapsed({ ref: OLD }, { ...quote, buyingLines: [{ ...freight, description: "Our rail" }, baf] }, "t1", asked([offer({ via: "Ostrava" })])).do).toBe("swap");
  });
});

describe("transport left without a price (faults 73, 74, 196)", () => {
  it("is noted, told in the history and takes the quote off Ready to Send, once", () => {
    const removed = applyTariffActions(quote, [{ ref: OLD, do: "remove" }]);
    expect(removed.leftWithout).toBe(true);
    expect(removed.data.tariffMissing).toEqual([{ ref: OLD, kind: "ocean", name: freight.description, why: "removed", reason: expect.any(String) }]);
    expect(removed.history).toEqual([expect.stringContaining("(100 EUR + 1,200 USD) removed from buying")]);
    const unchecked: TariffAction = { ref: OLD, do: "unchecked", reason: "the quote needs its ports" };
    const first = applyTariffActions(quote, [unchecked]);
    expect(first).toMatchObject({ leftWithout: true, data: { tariffMissing: [{ why: "unchecked" }] } });
    // Dismissed by the user: it does not come back the next night.
    const dismissed = { ...first.data, tariffMissing: undefined };
    expect(applyTariffActions(dismissed, [unchecked])).toMatchObject({ leftWithout: false, messages: [], history: [] });
    // Priced again: the notice goes.
    expect(applyTariffActions(first.data, [{ ref: OLD, do: "keep" }]).data).not.toHaveProperty("tariffMissing");
  });

  it("is noted and told once in a copy that has the notice but not what was told", () => {
    const unchecked: TariffAction = { ref: OLD, do: "unchecked", reason: "the quote needs its ports" };
    const first = applyTariffActions(quote, [unchecked]).data;
    const copy = applyTariffActions({ ...first, tariffUnchecked: undefined }, [unchecked]);
    expect(copy).toMatchObject({ messages: [], history: [], leftWithout: false, data: { tariffUnchecked: [OLD] } });
    expect(copy.data.tariffMissing).toEqual(first.tariffMissing);
    // Lines picked again and removed again: told again, one notice.
    const removed = applyTariffActions(quote, [{ ref: OLD, do: "remove" }]).data;
    const again = applyTariffActions({ ...quote, tariffMissing: removed.tariffMissing }, [{ ref: OLD, do: "remove" }]);
    expect(again.leftWithout).toBe(true);
    expect(again.messages).toHaveLength(1);
    expect(again.data.tariffMissing).toEqual(removed.tariffMissing);
  });

  it("is noted for each of two deliveries by itself, and pricing one clears its own", () => {
    const ref = "collection:v1";
    const line = (pickId: string) => ({ type: "Delivery", description: "Delivery A → B", currency: "CZK", amount: 280, tariffRef: ref, pickId });
    const both = { ...quote, buyingLines: [line("a"), line("b")] };
    const unchecked = (pickId?: string): TariffAction => ({ ref, ...(pickId ? { pickId } : {}), do: "unchecked", reason: "x" });
    const { data } = applyTariffActions(both, [unchecked("a"), unchecked("b")]);
    expect(data.tariffMissing).toMatchObject([{ ref, pickId: "a" }, { ref, pickId: "b" }]);
    expect(applyTariffActions(data, [{ ref, pickId: "a", do: "keep" }, unchecked("b")]).data.tariffMissing).toMatchObject([{ pickId: "b" }]);
    // Only one is left on the quote: it is the same line, told of already.
    const left = applyTariffActions({ ...data, buyingLines: [line("b")] }, [unchecked()]);
    expect(left).toMatchObject({ messages: [], leftWithout: false, data: { tariffUnchecked: [`${ref}#b`] } });
    expect(left.data.tariffMissing).toHaveLength(1);
  });

  it("stays told in a copy, for the lines it copies", () => {
    const source = { tariffUnchecked: [OLD, "collection:v1#a", "collection:v1#b"] };
    const copy = { buyingLines: [{ tariffRef: OLD }, { tariffRef: "collection:v1", pickId: "b" }] };
    expect(keepToldUnchecked(copy, source).tariffUnchecked).toEqual([OLD, "collection:v1#b"]);
    expect(keepToldUnchecked({ origin: "Brno" }, source)).toEqual({ origin: "Brno" });
    const sent = { ...copy, tariffUnchecked: [] };
    expect(keepToldUnchecked(sent, source)).toBe(sent);
  });

  it("is noted for road transport too, and a rate that waits is history as well", () => {
    const road = { ...quote, buyingLines: [{ tariffRef: "trucking:b:X", amount: 5 }], sellingLines: [] };
    expect(applyTariffActions(road, [{ ref: "road", do: "roadRemove" }])).toMatchObject({ leftWithout: true, data: { tariffMissing: [{ kind: "road", why: "removed" }] } });
    const waits = applyTariffActions(quote, [lapsed([offer({ totals: [{ currency: "USD", amount: 1350 }] })])]);
    expect(waits).toMatchObject({ leftWithout: false, history: [expect.stringContaining("waits for approval: was 100 EUR + 1,200 USD, now 1,350 USD")] });
  });

  it("covers a tariff that no longer serves the direction or the port it was priced for (fault 29)", () => {
    const data = { ...quote, buyingLines: [{ ...freight, tariffRef: "rail:v1:r1", pricedDirection: "export", pricedInputs: { port: "DEHAM" } }] };
    const pick = { ref: "rail:v1:r1" };
    expect(notServedReason(data, pick, { ports: ["DEHAM"], directions: ["import", "export"] })).toBeNull();
    expect(notServedReason(data, pick, { ports: ["DEHAM"], directions: ["import"] })).toBe("it is no longer for export");
    expect(notServedReason(data, pick, { ports: ["SIKOP"], directions: [] })).toBe("it no longer serves the port DEHAM");
    const lcl = { buyingLines: [{ tariffRef: "collection:v1", pricedInputs: { mode: "sea_lcl" } }] };
    expect(notServedReason(lcl, { ref: "collection:v1" }, { freightModes: ["sea_lcl", "air"] })).toBeNull();
    expect(notServedReason(lcl, { ref: "collection:v1" }, { freightModes: ["air"] })).toBe("it is no longer for Sea LCL");
    expect(applyTariffActions(data, [{ ...pick, do: "unchecked", reason: "it is no longer for export", stillValid: true }]).messages[0]).toContain("no longer covers it: it is no longer for export. Its lines were kept");
  });
});

describe("a save that approves a new rate (fault 196)", () => {
  const stored = applyTariffActions(quote, [lapsed([offer({ totals: [{ currency: "USD", amount: 1350 }] })])]).data;
  const approvedLines = [{ ...freight, tariffRef: "ocean:v2:r9", amount: 1350 }];

  it("is told in the history: what was approved, from and to what", () => {
    expect(approvedRates(stored, { ...stored, tariffUpdates: undefined, buyingLines: approvedLines })).toEqual([
      'New rate of the OOCL tariff behind "Ocean freight Hamburg → Newark (OOCL)" approved: was 100 EUR + 1,200 USD, now 1,350 USD',
    ]);
    expect(approvedRates(stored, { ...stored, tariffUpdates: undefined, buyingLines: [{ ...approvedLines[0], priceByHand: true }] })[0]).toContain("looked at, the price kept");
  });

  it("is not one that changes something else, or puts another tariff there", () => {
    expect(approvedRates(stored, { ...stored, commodity: "Parts" })).toEqual([]);
    expect(approvedRates(stored, { ...stored, tariffUpdates: undefined, buyingLines: [{ ...freight, tariffRef: "ocean:other:r" }] })).toEqual([]);
  });
});

describe("the last valid day shown on an open quote (fault 76)", () => {
  it("is the tariff's as it is now", () => {
    const old = { buyingLines: [{ tariffRef: OLD, tariffValidTo: "2027-06-30" }, { amount: 1 }] };
    expect(withCurrentValidTo(old, [{ ref: OLD, valid: true, tariffId: "t1", validTo: "2026-12-31" }]).buyingLines).toEqual([{ tariffRef: OLD, tariffValidTo: "2026-12-31" }, { amount: 1 }]);
    expect(withCurrentValidTo(old, [{ ref: OLD, valid: true, tariffId: "t1", validTo: "2027-06-30" }])).toBe(old);
    // Later too: the tariff was extended. One no longer valid gives an earlier day only.
    expect(withCurrentValidTo(old, [{ ref: OLD, valid: true, tariffId: "t1", validTo: "2027-12-31" }]).buyingLines).toEqual([{ tariffRef: OLD, tariffValidTo: "2027-12-31" }, { amount: 1 }]);
    expect(withCurrentValidTo(old, [{ ref: OLD, valid: false, tariffId: "t1", validTo: "2027-12-31" }])).toBe(old);
    // A version that is gone says nothing.
    expect(withCurrentValidTo(old, [{ ref: OLD, valid: true, tariffId: null, validTo: null }])).toBe(old);
  });
});

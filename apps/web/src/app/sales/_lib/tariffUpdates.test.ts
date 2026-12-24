import { describe, expect, it } from "vitest";
import { withFclPricing } from "./fclPricing";
import { isOceanFreightLine, withOceanOffer, type OceanOffer, type OceanRoute } from "./oceanQuote";
import { railRouteOf, withRailOffer, type RailOffer, type RailRoute } from "./railQuote";
import {
  approvalLineOf,
  approvedOceanRate,
  isOfferOfUpdate,
  keepChargeSettings,
  keepHeld,
  linesWaitingForRate,
  collectionRouteFor,
  oceanRouteFor,
  railRouteFor,
  roadForToday,
  routeOfUpdate,
  tariffUpdateBlock,
  tariffUpdateChange,
  tariffUpdateSelling,
  waitingTariffUpdates,
  withApprovedRate,
  withoutTariffUpdate,
  withPriceKept,
} from "./tariffUpdates";
import type { CostLine, SalesQuoteData, TariffUpdate } from "./types";

const update: TariffUpdate = { oldRef: "ocean:v1:r1", kind: "ocean", newVersionId: "v2", newRateId: "r9", supplierName: "OOCL", was: [{ currency: "USD", amount: 1200 }], now: [{ currency: "USD", amount: 1350 }] };
const line = (tariffRef?: string): CostLine => ({ type: "Ocean freight", description: "", currency: "USD", amount: 1200, tariffRef });

describe("routeOfUpdate", () => {
  // 1 × 20' DC and the first 2 × 40' HC from tariff A, the last 1 × 40' HC from tariff B: A's new rate asked for all
  // the boxes, and the last one was charged twice.
  it("asks for the boxes of the old rate only, when it charges one type whole and another in part", () => {
    const freight = (tariffRef: string, containerType: string, containerLines?: string[]): CostLine => ({ ...line(tariffRef), basis: "container", containerType, containerLines });
    const containers = [{ type: "20' DC", qty: 1 }, { type: "40' HC", qty: 2, id: "a" }, { type: "40' HC", qty: 1, id: "b" }];
    const route = { containers: ["20", "40a", "40b"], cargoLines: [0, 1, 2] };
    const split: SalesQuoteData = { containers, buyingLines: [freight("ocean:v1:r1", "20' DC"), freight("ocean:v1:r1", "40' HC", ["a"]), freight("ocean:v5:r5", "40' HC", ["b"])] };
    expect(routeOfUpdate(route, split, update)).toEqual({ containers: ["20", "40a"], cargoLines: [0, 1] });
    expect(routeOfUpdate(route, { containers, buyingLines: [freight("ocean:v1:r1", "20' DC"), freight("ocean:v1:r1", "40' HC")] }, update)).toBe(route);
  });
});

// Review of 24 Dec: approving one pick's rate took the other pick's lines away, or charged its containers twice.
describe("approving the new rate of one pick among others", () => {
  const blank: CostLine = { type: "Inland container haulage", chargeCode: "inland_haulage", description: "", currency: "EUR", amount: 0 };
  const offer = (versionId: string, type: string, qty: number, price: number) =>
    ({ versionId, rateId: "r", supplierName: "Metrans", supplierCustomerId: "s", currency: "EUR", place: "Brno", via: "", validTo: null, lines: [{ index: 0, type, qty, price, amount: qty * price }], total: qty * price }) as unknown as RailOffer;
  const quote: SalesQuoteData = { serviceType: "Sea FCL", direction: "Import", pod: "Hamburg (DEHAM)", delivery: "602 00 Brno", containers: [{ id: "a", type: "40' HC", qty: 2 }, { id: "b", type: "20' DC", qty: 1 }] };
  const ask = (data: SalesQuoteData, at: number): RailRoute => { const r = railRouteOf(data, "2026-12-24"); return { ...r, containers: [r.containers[at]!], cargoLines: [at] }; };
  const waiting = (oldRef: string, pickId?: string): TariffUpdate => ({ ...update, oldRef, kind: "rail", newRateId: "r", pickId });

  it("replaces the lines of its own pick only", () => {
    const first = withRailOffer([blank, blank], 0, offer("v1", "40' HC", 2, 500), ask(quote, 0), quote).lines;
    const both = withRailOffer(first, 1, offer("v1", "20' DC", 1, 300), ask(quote, 1), { ...quote, buyingLines: first }).lines;
    const data = { ...quote, buyingLines: both };
    const u = waiting("rail:v1:r", both[0]!.pickId);
    const route = routeOfUpdate(railRouteOf(data, "2026-12-26"), data, u);
    expect(route.cargoLines).toEqual([0]);
    const pick = withRailOffer(both, 0, offer("v2", "40' HC", 2, 550), route, data, { whole: !u.pickId });
    expect(pick.lines.map((l) => [l.tariffRef, l.unitPrice, l.pricedOn])).toEqual([["rail:v2:r", 550, "2026-12-26"], ["rail:v1:r", 300, "2026-12-24"]]);
  });

  it("stays held where the user said the rate holds, unless it was asked for something else", () => {
    const old = withRailOffer([blank], 0, offer("v1", "40' HC", 2, 500), ask(quote, 0), quote).lines.map((l) => ({ ...l, pricedHeld: "held" }));
    const data = { ...quote, buyingLines: old };
    const approved = (over: Partial<RailRoute>) => withApprovedRate(withRailOffer(old, 0, offer("v2", "40' HC", 2, 550), { ...ask(quote, 0), ...over }, data, { whole: true }), old).lines[0]!;
    expect(approved({})).toMatchObject({ tariffRef: "rail:v2:r", pricedHeld: "held" });
    expect(approved({ place: "702 00" })).not.toHaveProperty("pricedHeld");
    expect(keepHeld([{ ...old[0]!, pricedInputs: undefined }], [approved({})].map(({ pricedHeld: _held, ...l }) => l))[0]).not.toHaveProperty("pricedHeld");
  });

  it("is asked for the containers no other tariff prices, also when no line of it names its own", () => {
    const freight = (tariffRef: string, containerType: string): CostLine => ({ ...blank, tariffRef, basis: "container", containerType, qty: 1, unitPrice: 1, amount: 1 });
    const data = { ...quote, buyingLines: [freight("rail:v1:r", "20' DC"), freight("rail:w1:r", "40' HC")] };
    expect(routeOfUpdate(railRouteOf(data, "2026-12-24"), data, waiting("rail:v1:r")).cargoLines).toEqual([1]);
    const alone = { ...quote, buyingLines: [freight("rail:v1:r", "20' DC")] };
    expect(routeOfUpdate(railRouteOf(alone, "2026-12-24"), alone, waiting("rail:v1:r")).cargoLines).toEqual([0, 1]);
  });
});

describe("a new tariff rate", () => {
  it("waits while its lines are on the quote, and marks them", () => {
    const data = { tariffUpdates: [update], buyingLines: [line(), line("ocean:v1:r1"), line("ocean:v1:r1")] };
    expect(waitingTariffUpdates(data)).toEqual([update]);
    expect(linesWaitingForRate(data)).toEqual([1, 2]);
  });

  it("no longer waits once its lines have gone or been priced again", () => {
    const data = { tariffUpdates: [update], buyingLines: [line("ocean:v2:r9")] };
    expect(waitingTariffUpdates(data)).toEqual([]);
    expect(linesWaitingForRate(data)).toEqual([]);
    expect(waitingTariffUpdates({})).toEqual([]);
  });

  it("is found among the offers by its version and rate; a collection by its version", () => {
    expect(isOfferOfUpdate({ versionId: "v2", rateId: "r9" }, update)).toBe(true);
    expect(isOfferOfUpdate({ versionId: "v2", rateId: "r8" }, update)).toBe(false);
    expect(isOfferOfUpdate({ versionId: "v2" }, { ...update, newRateId: null })).toBe(true);
  });

  it("says what changed", () => {
    expect(tariffUpdateChange(update)).toMatch(/^Was .*1.*200.*, now .*1.*350/);
  });

  it("says what it was from the lines the quote has now (199)", () => {
    expect(tariffUpdateChange(update, [{ ...line("ocean:v1:r1"), amount: 1000 }])).toMatch(/^Was .*1.*000.*, now .*1.*350.*Its lines were changed since the overnight check/);
    expect(tariffUpdateChange(update, [line("ocean:v1:r1")])).toBe(tariffUpdateChange(update));
  });

  it("says that the same sum is split differently (198), and which terminal it runs via (197)", () => {
    expect(tariffUpdateChange({ ...update, now: update.was })).toMatch(/^The same .* in all, split differently between its lines\.$/);
    expect(tariffUpdateChange({ ...update, viaWas: "Česká Třebová", viaNow: "Ostrava" })).toMatch(/ The new rate runs via Ostrava, the old one via Česká Třebová\.$/);
    expect(tariffUpdateChange({ ...update, viaWas: "Ostrava" })).toMatch(/ The old rate ran via Ostrava, the new one names no terminal\.$/);
  });

  it("says that a price was agreed by hand, and can be kept on the new tariff (75)", () => {
    const byHand = { ...update, byHand: true };
    expect(tariffUpdateChange(byHand)).toMatch(/^The quote has .*, agreed by hand; the tariff's new rate is /);
    const lines = [{ ...line("ocean:v1:r1"), amount: 1111, tariffValidTo: "2026-11-30" }, line("ocean:v5:r5")];
    const kept = withPriceKept(lines, byHand, { versionId: "v2", rateId: "r9", validTo: "2026-12-31" }, "2026-12-24");
    expect(kept[0]).toMatchObject({ amount: 1111, tariffRef: "ocean:v2:r9", tariffValidTo: "2026-12-31", pricedOn: "2026-12-24", priceByHand: true });
    expect(kept[1]).toBe(lines[1]);
    expect(waitingTariffUpdates({ tariffUpdates: [byHand], buyingLines: kept })).toEqual([]);
  });

  it("is one of two for two deliveries priced from one tariff", () => {
    const first: TariffUpdate = { ...update, oldRef: "collection:v1", kind: "collection", newRateId: null, pickId: "a" };
    const second = { ...first, pickId: "b" };
    const data = { tariffUpdates: [first, second], buyingLines: [{ ...line("collection:v1"), pickId: "a" }, { ...line("collection:v1"), pickId: "b" }] };
    expect(waitingTariffUpdates({ ...data, buyingLines: [data.buyingLines[1]!] })).toEqual([second]);
    expect(withoutTariffUpdate(data, first)).toEqual([second]);
    expect(approvalLineOf(data.buyingLines, second, () => true)).toBe(1);
  });

  it("no longer waits once its buying lines are priced again, whatever a selling line copied from them is tagged", () => {
    const data = { tariffUpdates: [update], buyingLines: [line("ocean:v2:r9")], sellingLines: [line("ocean:v1:r1")] };
    expect(waitingTariffUpdates(data)).toEqual([]);
    expect(tariffUpdateBlock(data)).toBeNull();
  });

  it("holds the quote in the server's words while it waits", () => {
    const data = { tariffUpdates: [update, { ...update, oldRef: "rail:v1:r1" }], buyingLines: [line("ocean:v1:r1"), line("rail:v1:r1")] };
    expect(tariffUpdateBlock(data)).toBe("2 tariffs have a new rate — approve it in Pricing, or pick another tariff, before the quote goes out");
    expect(tariffUpdateBlock({ ...data, tariffUpdates: [update] })).toBe("A tariff has a new rate — approve it in Pricing, or pick another tariff, before the quote goes out");
  });

  it("leaves the quote's waiting rates once approved", () => {
    const rail = { ...update, oldRef: "rail:v1:r1" };
    expect(withoutTariffUpdate({ tariffUpdates: [update, rail] }, update)).toEqual([rail]);
    expect(withoutTariffUpdate({ tariffUpdates: [update] }, update)).toBeUndefined();
  });

  it("says that a quote in the FCL layout moves its selling with the new buying", () => {
    expect(tariffUpdateSelling(update, true)).toMatch(/approving moves it with the new buying, each charge keeping its profit/);
    expect(tariffUpdateSelling(update, false)).toBe("The selling price has not changed.");
  });
});

const oceanRoute = (pol: string, pod: string, containers: OceanRoute["containers"]): OceanRoute => ({ fcl: true, direction: "export", pol, pod, comparePols: false, date: "2026-11-09", containers, dangerous: false });

describe("approving a new rate", () => {
  const REF = "ocean:v1:r1";
  const freight = { chargeCode: "ocean_freight", type: "Ocean freight", basis: "container" as const, currency: "EUR", tariffRef: REF, supplier: "X" };
  const quote: SalesQuoteData = {
    serviceType: "Sea FCL",
    currency: "EUR",
    allIn: true,
    containers: [
      { type: "20' DC", qty: 1 },
      { type: "40' HC", qty: 1 },
    ],
    fclPricing: { blocks: {}, byCharge: true, roundUp: true },
    buyingLines: [
      { ...freight, description: "Ocean freight A → B (X) - 1 × 20' DC", containerType: "20' DC", qty: 1, unitPrice: 1000, amount: 1000, pairId: "p1", chargeProfit: { mode: "sum", value: 100 } },
      { ...freight, description: "Ocean freight A → B (X) - 1 × 40' HC", containerType: "40' HC", qty: 1, unitPrice: 1800, amount: 1800, pairId: "p2", chargeProfit: { mode: "sum", value: 200 } },
      { type: "BAF", chargeCode: "fcl_baf", description: "BAF – BAF", basis: "lumpsum", currency: "EUR", amount: 300, qty: 2, unitPrice: 150, tariffRef: REF, pairId: "p3", chargeProfit: { mode: "sum", value: 50 }, inAllIn: false },
    ],
    sellingLines: [],
  } as SalesQuoteData;
  const offer = {
    versionId: "v2",
    rateId: "r2",
    supplierName: "X",
    supplierCustomerId: "c",
    currency: "EUR",
    via: "",
    polName: "A",
    polCode: "",
    podName: "B",
    podCode: "",
    lines: [
      { index: 0, type: "20' DC", qty: 1, price: 1000, currency: "EUR" },
      { index: 1, type: "40' HC", qty: 1, price: 1800, currency: "EUR" },
    ],
    surcharges: [{ charge: "fcl_baf", code: "BAF", name: "BAF", currency: "EUR", total: 300, units: 2, rate: 150, basis: "container" }],
  } as unknown as OceanOffer;
  const sheet = { EUR: 25 };
  const live = { roePct: 100, fixingDate: "2026-11-09" };
  const selling = (data: SalesQuoteData) => (withFclPricing(data, sheet, live, { roundUp: true, open: true })!.sellingLines ?? []).reduce((sum, l) => sum + (Number(l.amount) || 0), 0);

  it("is put on the first freight line of the old rate", () => {
    const lines = [quote.buyingLines![2]!, ...quote.buyingLines!.slice(0, 2)];
    expect(approvalLineOf(lines, { ...update, oldRef: REF }, isOceanFreightLine)).toBe(1);
    expect(approvalLineOf([quote.buyingLines![2]!], { ...update, oldRef: REF }, isOceanFreightLine)).toBe(0);
    expect(approvalLineOf([line()], { ...update, oldRef: REF }, isOceanFreightLine)).toBe(-1);
  });

  it("keeps each charge's profit, All in tick and pairing, so the same rates sell for the same", () => {
    const old = quote.buyingLines!;
    const pick = withApprovedRate(withOceanOffer(old, 0, offer, oceanRoute("A", "B", [{ type: "20' DC", qty: 1 }, { type: "40' HC", qty: 1 }]), quote), old);
    expect(pick.lines.map((l) => [l.containerType ?? null, l.chargeProfit?.value ?? null, l.pairId ?? null, l.inAllIn ?? null])).toEqual([
      ["20' DC", 100, "p1", null],
      ["40' HC", 200, "p2", null],
      [null, 50, "p3", false],
    ]);
    expect(pick.lines.every((l) => l.tariffRef === "ocean:v2:r2")).toBe(true);
    expect(selling({ ...quote, buyingLines: pick.lines })).toBe(selling(quote));
  });

  // System-21 review: approving re-describes the buying freight without the shipping line, so its
  // selling line must lose the name too, as a pick of the tariff does (mock council S2-4).
  it("gives the selling line of the old freight the new text, the shipping line's name gone", () => {
    const OLD = "Ocean freight Hamburg → Shanghai (OOCL)";
    const old: CostLine = { ...freight, description: OLD, supplier: "OOCL", containerType: "20' DC", qty: 1, unitPrice: 1200, amount: 1200, pairId: "p1" };
    const sold: CostLine = { type: "Ocean freight", description: OLD, currency: "EUR", amount: 1500, pairId: "p1" };
    const typed: CostLine = { type: "Handling", description: "Handling (OOCL agent)", currency: "EUR", amount: 70, pairId: "p2" };
    const data: SalesQuoteData = { serviceType: "Sea FCL", currency: "EUR", containers: [{ type: "20' DC", qty: 1 }], buyingLines: [old], sellingLines: [sold, typed] };
    const lapsedOffer = { ...offer, supplierName: "OOCL", lines: [{ index: 0, type: "20' DC", qty: 1, price: 1350, currency: "EUR" }], surcharges: [] } as unknown as OceanOffer;
    const route = oceanRoute("Hamburg", "Shanghai", [{ type: "20' DC", qty: 1 }]);
    const { pick, sellingLines } = approvedOceanRate(data, 0, lapsedOffer, route, [old]);
    const noPick = (p: typeof pick) => ({ ...p, lines: p.lines.map(({ pickId: _pickId, ...l }) => l) });
    expect(noPick(pick)).toEqual(noPick(withApprovedRate(withOceanOffer([old], 0, lapsedOffer, route, data, { whole: true }), [old])));
    const priced = pick.lines[pick.at]!;
    expect(priced.description).not.toContain("OOCL");
    expect(sellingLines).toEqual([{ ...sold, description: priced.description }, typed]);
    // A selling text written by hand stays, and then no selling line changes.
    expect(approvedOceanRate({ ...data, sellingLines: [{ ...sold, description: "Sea freight door to port" }] }, 0, lapsedOffer, route, [old]).sellingLines).toBeNull();
  });

  it("starts a charge the old rate did not have without a profit, giving up a pairing another line kept", () => {
    const [first] = quote.buyingLines!;
    const lines = keepChargeSettings([first!], [{ ...first!, pairId: "p1" }, { ...first!, containerType: "45' HC", pairId: "p1" }]);
    expect(lines[0]).toMatchObject({ pairId: "p1", chargeProfit: { value: 100 } });
    expect(lines[1]).not.toHaveProperty("chargeProfit");
    expect(lines[1]).not.toHaveProperty("pairId");
  });

  it("adds up the profit of two picks that come back as one line", () => {
    const pick = (qty: number, value: number, mode: "sum" | "percent" = "sum"): CostLine => ({ type: "Rail", description: "", currency: "EUR", amount: 430 * qty, basis: "container", containerType: "20' DC", qty, chargeProfit: { mode, value } });
    const now: CostLine = { type: "Rail", description: "", currency: "EUR", amount: 473 * 5, basis: "container", containerType: "20' DC", qty: 5 };
    // 2 × 100 + 3 × 150 = 650 = 5 × 130.
    expect(keepChargeSettings([pick(2, 100), pick(3, 150)], [now])[0]!.chargeProfit).toEqual({ mode: "sum", value: 130 });
    const baf = (value: number): CostLine => ({ type: "BAF", chargeCode: "fcl_baf", description: "BAF – Bunker", currency: "USD", amount: 40, basis: "lumpsum", chargeProfit: { mode: "sum", value } });
    expect(keepChargeSettings([baf(5), baf(7)], [{ ...baf(0), amount: 88 }])[0]!.chargeProfit).toEqual({ mode: "sum", value: 12 });
    // Come back as two, each keeps its own.
    expect(keepChargeSettings([pick(2, 100), pick(3, 150)], [now, now]).map((l) => l.chargeProfit!.value)).toEqual([100, 150]);
    expect(keepChargeSettings([pick(2, 10, "percent"), pick(3, 150)], [now])[0]!.chargeProfit).toEqual({ mode: "percent", value: 10 });
  });
});

describe("the route an approved rate is asked for", () => {
  it("goes to the place the old rate was picked for, where it was corrected as it was picked", () => {
    const sea = oceanRoute("Hamburg, Germany (DEHAM)", "Auckland, New Zealand (NZAKL)", []);
    expect(oceanRouteFor(sea, undefined)).toEqual(sea);
    expect(oceanRouteFor(sea, { pol: "DEHAM", pod: "NZTRG" }, { podName: "Tauranga" })).toEqual({ ...sea, pod: "Tauranga (NZTRG)" });
    const rail = { port: "DEHAM", direction: "import", place: "602 00", country: "CZ", date: "2026-11-09", containers: [] } as Parameters<typeof railRouteFor>[0];
    expect(railRouteFor(rail, { port: "SIKOP", place: "70200", country: "CZ" })).toMatchObject({ port: "SIKOP", place: "702 00", country: "CZ" });
    expect(railRouteFor(rail, { port: "", place: "", country: "" })).toEqual(rail);
    const road = { customerPostcode: "602 00", customerCountry: "CZ" } as Parameters<typeof collectionRouteFor>[0];
    expect(collectionRouteFor(road, { postcode: "81101", country: "SK" })).toEqual({ customerPostcode: "81101", customerCountry: "SK" });
    expect(collectionRouteFor(road, undefined)).toBe(road);
  });
});

describe("a new road rate", () => {
  const road: TariffUpdate = { ...update, oldRef: "trucking:sv1:EXPRESS", kind: "road", newRateId: null, was: [{ currency: "CZK", amount: 4250 }], now: [{ currency: "CZK", amount: 4500 }], buyWas: [{ currency: "CZK", amount: 3000 }], buyNow: [{ currency: "CZK", amount: 3100 }] };
  const roadLine = line("trucking:bv1:EXPRESS");

  it("waits while the quote has road lines, and marks the buying ones", () => {
    const data = { tariffUpdates: [road], buyingLines: [line(), roadLine] };
    expect(waitingTariffUpdates(data)).toEqual([road]);
    expect(linesWaitingForRate(data)).toEqual([1]);
    expect(waitingTariffUpdates({ tariffUpdates: [road], buyingLines: [line()] })).toEqual([]);
  });

  it("says what moves on both sides", () => {
    expect(tariffUpdateChange(road)).toMatch(/^Selling was .*now .*Buying was .*now /);
    expect(tariffUpdateSelling(road, true)).toMatch(/changes the selling price/);
    expect(tariffUpdateSelling(update, false)).toMatch(/has not changed/);
  });

  it("is priced for today once the pickup date has passed", () => {
    expect(roadForToday({ pickupDate: "2026-11-01" }, "2026-11-09")).toEqual({ pickupDate: null });
    expect(roadForToday({ pickupDate: "2026-11-20" }, "2026-11-09")).toEqual({ pickupDate: "2026-11-20" });
  });
});

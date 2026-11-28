import { describe, expect, it, vi } from "vitest";

// What Trucking sends and what Invoicing takes, held against each other (Test Council S11-01, S11-02 / S12-01):
// each side had its own tests and the delivery between them was mocked, so a reference Invoicing refused and a
// charge code it did not know as a road leg's went unseen.
vi.mock("encore.dev/api", () => import("../../../lib/tests/encoreApi.stub"));
const replace = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ buying: 0, selling: 0, sellingKept: 0 })));
vi.mock("../repositories/truckingLines.repository", () => ({ truckingLinesRepository: { replace } }));
vi.mock("~encore/clients", () => ({ shipments: { shipmentGet: vi.fn(async () => ({ shipment: { jobNumber: "CZ00000028" } })) } }));
vi.mock("../services/sellingStatusFollow", () => ({
  statusesFollow: () => ({ after: async () => undefined, afterSet: async () => undefined, deliver: async () => undefined }),
}));

import * as truckingLinks from "../../trucking/lib/truckingLinks";
import { LINE_CHARGE_CODE } from "../../../lib/roadLines";
import { truckingLinesService } from "../services/truckingLines.service";
import { quoteLinesToCostRows } from "../utils/quoteCostImport.utils";
import { checkSourceRef, hasQuoteRoadCode, QUOTE_ROAD_CODES, QUOTE_SURCHARGE_CODES, quoteEstimatesReplaced, quoteLineReplaced, replacedWithoutMark, ROAD_CODES, sameCostCodes } from "../utils/truckingLines.utils";
import { chargeCodeOf } from "../../../lib/roadLines";
import { quoteSellLines } from "../../trucking/lib/quoteRules";

const COMPANY = "00000000-0000-0000-0000-000000000001";
const JOB = "00000000-0000-0000-0000-0000000000d1";
const A = "00000000-0000-0000-0000-0000000000a1";
const B = "00000000-0000-0000-0000-0000000000b2";

describe("the references Trucking files its lines under (Test Council S11-01)", () => {
  // Every builder of truckingLinks.ts, found by its name: one added later is held to the same check.
  const builders = Object.entries(truckingLinks).filter(([name, value]) => name.endsWith("SourceRef") && typeof value === "function") as [string, (...ids: string[]) => string][];

  it("knows every builder", () => {
    expect(builders.map(([name]) => name).sort()).toEqual(
      ["consignmentSourceRef", "exceptionSourceRef", "internalSourceRef", "legSourceRef", "rechargeSourceRef", "tripChargesSourceRef", "tripJobSourceRef", "tripSourceRef"].sort(),
    );
  });

  it.each(builders)("%s gives a reference Invoicing takes", (_name, build) => {
    const ref = build(A, B);
    expect(checkSourceRef(ref)).toBe(ref);
  });

  it("the customer's charge for a cancelled truck reaches the repository as a selling line", async () => {
    const charges = { kind: "CANCELLED" as const, consignmentRef: "TCZ2026000012", customer: { amount: 4000, currency: "CZK" as const } };
    const payload = truckingLinks.customerChargeCosts(A, "LCZ2026000004", charges as never);
    await truckingLinesService.replace(COMPANY, { shipmentId: JOB, ...payload });
    const [, , sourceRef, buying, selling] = replace.mock.calls.at(-1)!;
    expect(sourceRef).toBe(`trucking:trip-charges:${A}`);
    expect(buying).toEqual([]);
    expect(selling).toMatchObject([{ category: "road_freight", amount: "4000.00", currency: "CZK", invoice: true }]);
  });

  it("a haulier's extra charge recharged to the customer reaches the repository as a selling line", async () => {
    const payload = truckingLinks.rechargeCosts(A, "TCZ2026000012", "LCZ2026000004", "FV 123", 500, "CZK", "waiting_time");
    await truckingLinesService.replace(COMPANY, { shipmentId: JOB, ...payload });
    const [, , sourceRef, , selling] = replace.mock.calls.at(-1)!;
    expect(sourceRef).toBe(`trucking:recharge:${A}`);
    expect(selling).toMatchObject([{ category: "waiting_time", amount: "500.00", currency: "CZK", invoice: true }]);
  });

  it("still refuses a reference that is not Trucking's", () => {
    expect(() => checkSourceRef(`trucking:trip-charges:${A}:job:${B}`)).toThrow();
    expect(() => checkSourceRef(`trucking:recharges:${A}`)).toThrow();
    expect(() => checkSourceRef("trucking:trip-charges:1")).toThrow();
  });
});

describe("a road quote's lines Trucking's own replace (Test Council S11-02 / S12-01)", () => {
  it("counts every charge code the rate engine gives a line as the road leg's", () => {
    for (const code of Object.values(LINE_CHARGE_CODE)) expect(QUOTE_ROAD_CODES, code).toContain(code);
    for (const code of ROAD_CODES) expect(QUOTE_ROAD_CODES).toContain(code);
    expect(QUOTE_ROAD_CODES).not.toContain("customs");
    expect(QUOTE_ROAD_CODES).not.toContain("ocean_freight");
  });

  it("knows every row copied from a quote priced from the tariffs, and none of its sea lines", () => {
    // The quote as Sales stores it (quotes/lib/roadPricing): a charge code per line.
    const line = (chargeCode: string, amount: number) => ({ type: "Road", chargeCode, description: chargeCode, amount, currency: "CZK", tariffRef: "trucking:sell:1" });
    const road = ["road_freight", "road_fuel", "road_toll", "road_dangerous_goods", "tail_lift", "timed_delivery", "remote_area", "waiting_time", "redelivery"];
    const data = { currency: "CZK", sellingLines: [...road.map((c) => line(c, 100)), { type: "Ocean freight", chargeCode: "ocean_freight", description: "Sea", amount: 900 }], buyingLines: road.map((c) => line(c, 80)) };
    const rows = quoteLinesToCostRows(data);
    expect(rows.selling.filter((r) => hasQuoteRoadCode([r])).map((r) => r.category)).toEqual(road);
    expect(rows.buying.filter((r) => hasQuoteRoadCode([r])).map((r) => r.category)).toEqual(road);
  });

  it("the list that refuses a hand-posted cost of the same code stays as it was: a terminal's waiting time is a cost of its own", () => {
    expect([...ROAD_CODES]).toEqual(["road_freight", "freight", "pickup", "delivery"]);
    expect(sameCostCodes("waiting_time")).toEqual(["waiting_time"]);
    expect(sameCostCodes("road_fuel")).toEqual(["road_fuel"]);
  });

  const freight = [{ category: "road_freight" }];
  const fuelOnly = [{ category: "road_fuel" }];

  it("a consignment's selling lines replace the quote's selling side, a trip's buying lines its buying side", () => {
    expect(quoteEstimatesReplaced(`trucking:consignment:${A}`, [], freight)).toEqual({ buying: false, selling: true });
    expect(quoteEstimatesReplaced(`trucking:consignment:${A}`, [], fuelOnly)).toEqual({ buying: false, selling: true });
    expect(quoteEstimatesReplaced(`trucking:trip:${A}`, freight, [])).toEqual({ buying: true, selling: false });
    expect(quoteEstimatesReplaced(`trucking:trip:${A}:job:${B}`, freight, [])).toEqual({ buying: true, selling: false });
    expect(quoteEstimatesReplaced(`trucking:leg:${A}`, freight, [])).toEqual({ buying: true, selling: false });
    expect(quoteEstimatesReplaced(`trucking:internal:${A}`, freight, [])).toEqual({ buying: true, selling: false });
    // A cancel (empty lists) and a line of no road code replace nothing.
    expect(quoteEstimatesReplaced(`trucking:consignment:${A}`, [], [])).toEqual({ buying: false, selling: false });
    expect(quoteEstimatesReplaced(`trucking:consignment:${A}`, [], [{ category: "customs" }])).toEqual({ buying: false, selling: false });
  });

  it("a charge on top of the leg never takes the quote's road lines away: they may be all the customer is charged for the leg", () => {
    for (const ref of [`trucking:trip-charges:${A}`, `trucking:recharge:${A}`, `trucking:exception:${A}`]) {
      expect(quoteEstimatesReplaced(ref, [], freight), ref).toEqual({ buying: false, selling: false });
      expect(quoteEstimatesReplaced(ref, [], [{ category: "waiting_time" }]), ref).toEqual({ buying: false, selling: false });
    }
  });
});

describe("which of a quote's lines Trucking's own replace: the mark, not the code (Review 3, M1)", () => {
  const line = (chargeCode: string, description: string, amount: number, tariffRef?: string) => ({ type: "Road", chargeCode, description, amount, currency: "CZK", ...(tariffRef ? { tariffRef } : {}) });
  // The reviewer's quote: priced from the tariffs, plus one surcharge Sales agreed and typed by hand.
  const data = {
    currency: "CZK",
    sellingLines: [
      line("road_freight", "Road transport (next working day)", 10000, "trucking:sell:1"),
      line("road_fuel", "Fuel surcharge 10 %", 1000, "trucking:sell:1"),
      line("road_toll", "Road toll", 500, "trucking:sell:1"),
      line("waiting_time", "Waiting at loading, 2 h agreed", 1200),
      line("customs", "Customs clearance", 900),
    ],
    buyingLines: [line("road_freight", "Haulier", 8000, "trucking:buy:1"), line("waiting_time", "Rail terminal waiting", 400)],
  };
  /** The charge codes of the consignment's push when it is booked from the quote (what Trucking takes of it). */
  const pushedCodes = () => {
    const sell = quoteSellLines({ quoteNumber: "Q1", data });
    if (!sell.ok) throw new Error(sell.reason);
    expect(sell.total).toBe(11500);
    return sell.lines.map((l) => chargeCodeOf(l.code));
  };

  it("the copy marks the lines priced from a trucking tariff, and no other", () => {
    const rows = quoteLinesToCostRows(data);
    expect(rows.selling.map((r) => [r.category, r.sourceQuoteTrucking ?? false])).toEqual([
      ["road_freight", true],
      ["road_fuel", true],
      ["road_toll", true],
      ["waiting_time", false],
      ["customs", false],
    ]);
    // Said on every row, true or false: none is left "not known".
    expect([...rows.selling, ...rows.buying].every((r) => typeof r.sourceQuoteTrucking === "boolean")).toBe(true);
    expect(rows.buying.map((r) => [r.category, r.sourceQuoteTrucking ?? false])).toEqual([["road_freight", true], ["waiting_time", false]]);
    // "Copy from quote" after the booking: the tariff lines are left out, the hand line is copied - without the mark.
    expect(quoteLinesToCostRows(data, { skipTrucking: true }).selling.map((r) => [r.category, r.sourceQuoteTrucking ?? false])).toEqual([["waiting_time", false], ["customs", false]]);
  });

  it("booked from the quote: freight, fuel and toll are replaced (billed once), the hand-typed 1,200 waiting line stays billed", () => {
    const pushed = pushedCodes();
    const kept = quoteLinesToCostRows(data).selling.filter((r) => !quoteLineReplaced(r, pushed));
    expect(kept.map((r) => `${r.category} ${r.amount}`)).toEqual(["waiting_time 1200.00", "customs 900.00"]);
    // The job bills Trucking's 11,500 + 1,200 + 900 = 13,600, never 12,400.
    expect(11500 + kept.reduce((n, r) => n + Number(r.amount), 0)).toBe(13600);
    // Copied after the booking, the hand line survives every later push of the consignment too.
    expect(quoteLinesToCostRows(data, { skipTrucking: true }).selling.filter((r) => quoteLineReplaced(r, pushed))).toEqual([]);
  });

  it("the buying side: another supplier's estimate under a surcharge code stays when the trip prices the leg", () => {
    const rows = quoteLinesToCostRows(data).buying;
    expect(rows.filter((r) => quoteLineReplaced(r, ["road_freight", "road_fuel", "road_toll"])).map((r) => r.description)).toEqual(["Haulier"]);
  });

  it("the prepayment case, rows from before the mark: the delivery line is the leg's estimate, the waiting line is not what Trucking's 8,800 is measured against", () => {
    const invoiced = [{ category: "delivery", amount: 8000, sourceQuoteTrucking: null }, { category: "waiting_time", amount: 1500, sourceQuoteTrucking: null }];
    const anchor = invoiced.filter((r) => quoteLineReplaced(r, ["road_freight"]));
    expect(anchor.map((r) => r.category)).toEqual(["delivery"]);
    expect(8800 - anchor.reduce((n, r) => n + r.amount, 0)).toBe(800);
  });

  it("a line typed by hand (false) stays as a surcharge, also under a code the push brings; under a road code it is the leg itself and goes", () => {
    const hand = (category: string) => ({ category, sourceQuoteTrucking: false });
    const pushed = ["road_freight", "road_fuel", "road_toll", "waiting_time"];
    for (const code of ["road_fuel", "waiting_time", "tail_lift", "customs"]) expect(quoteLineReplaced(hand(code), pushed), code).toBe(false);
    // The leg typed by hand and priced by Trucking would be billed twice.
    for (const code of ROAD_CODES) expect(quoteLineReplaced(hand(code), pushed), code).toBe(true);
  });

  it("rows whose mark is not known (null, copied before it existed): the four road codes as one group, a surcharge only when the push brings the same code", () => {
    expect(replacedWithoutMark([])).toEqual([...ROAD_CODES]);
    expect(replacedWithoutMark(["road_freight", "road_fuel", "customs", null]).sort()).toEqual([...ROAD_CODES, "road_fuel"].sort());
    expect(QUOTE_SURCHARGE_CODES).toContain("waiting_time");
    expect(QUOTE_SURCHARGE_CODES).not.toContain("road_freight");
    const old = (category: string) => ({ category, sourceQuoteTrucking: null });
    const pushed = ["road_freight", "road_fuel", "road_toll"];
    expect(quoteLineReplaced(old("road_fuel"), pushed)).toBe(true);
    expect(quoteLineReplaced(old("delivery"), pushed)).toBe(true);
    expect(quoteLineReplaced(old("waiting_time"), pushed)).toBe(false);
    expect(quoteLineReplaced(old("tail_lift"), pushed)).toBe(false);
    expect(quoteLineReplaced(old("customs"), pushed)).toBe(false);
    // A marked line goes whatever its code and whatever the push brings of the leg.
    expect(quoteLineReplaced({ category: "tail_lift", sourceQuoteTrucking: true }, ["road_freight"])).toBe(true);
  });
});

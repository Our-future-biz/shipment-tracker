import { describe, expect, it } from "vitest";
import { isChargeLine, offerTerminals, pickLinesOf, rankOffers, tariffRefVersionId, viaTerminals, withTariffLines } from "./tariffQuote";
import type { CostLine } from "./types";

const line = (over: Partial<CostLine> = {}): CostLine => ({ type: "Other", chargeCode: "other", description: "", currency: "EUR", amount: 0, ...over });

describe("terminals", () => {
  const offers = [
    { rateId: "a", via: "Cetr" },
    { rateId: "b", via: "Zlin" },
    { rateId: "c", via: "Praha" },
    { rateId: "d", via: "Cetr" },
  ];

  it("lists the terminals of the offers by name, with how many run via each", () => {
    expect(offerTerminals(offers)).toEqual([
      { via: "Cetr", count: 2 },
      { via: "Praha", count: 1 },
      { via: "Zlin", count: 1 },
    ]);
  });

  it("keeps the offers via the chosen terminals, in their order", () => {
    expect(viaTerminals(offers, ["Praha", "Cetr"]).map((o) => o.rateId)).toEqual(["a", "c", "d"]);
  });

  it("shows them all while none of the chosen terminals is among them", () => {
    expect(viaTerminals(offers, [])).toHaveLength(4);
    expect(viaTerminals(offers, ["Usti"])).toHaveLength(4);
  });
});

describe("rankOffers", () => {
  it("puts the cheapest in the quote's currency first and an offer without a rate last", () => {
    const offers = [{ id: "a", eur: 300 }, { id: "b", eur: null }, { id: "c", eur: 100 }];
    expect(rankOffers(offers, (o) => o.eur).map((o) => o.id)).toEqual(["c", "a", "b"]);
  });
});

describe("tariff lines", () => {
  it("knows a line by its charge code or the label of an older line, and the version it was priced from", () => {
    expect(isChargeLine(line({ chargeCode: "ocean_freight" }), "ocean_freight")).toBe(true);
    expect(isChargeLine({ type: "Inland container haulage" }, "inland_haulage")).toBe(true);
    expect(tariffRefVersionId(line({ tariffRef: "rail:v1:r1" }), "rail:")).toBe("v1");
    expect(tariffRefVersionId(line({ tariffRef: "ocean:v1:r1" }), "rail:")).toBeNull();
    expect(tariffRefVersionId(line(), "rail:")).toBeNull();
  });

  it("puts an offer's lines in the picked line's place and drops what the earlier pick on it made", () => {
    const earlier = line({ description: "old", tariffRef: "rail:v1:r1", pickId: "a" });
    const lines = [earlier, line({ description: "keep" }), { ...earlier, description: "old too" }];
    const pick = withTariffLines(lines, 2, "rail:", (picked) => [{ ...picked, description: "new 1" }, { ...picked, description: "new 2" }]);
    expect(pick).toMatchObject({ removed: [0], at: 1, count: 2 });
    expect(pick.lines.map((l) => [l.description, l.pickId])).toEqual([["keep", undefined], ["new 1", "a"], ["new 2", "a"]]);
  });

  it("leaves the lines another pick priced from the same tariff row (group run 10 Dec)", () => {
    const row = { tariffRef: "rail:v1:r1" };
    const lines = [line({ ...row, description: "20s", pickId: "a" }), line({ ...row, description: "20s more", pickId: "a" }), line({ ...row, description: "40s", pickId: "b" })];
    const pick = withTariffLines(lines, 0, "rail:", (picked) => [{ ...picked, description: "new" }]);
    expect(pick.removed).toEqual([1]);
    expect(pick.lines.map((l) => l.description)).toEqual(["new", "40s"]);
    // An approved new rate is for all of the quote's cargo: every line of the old row goes.
    expect(withTariffLines(lines, 0, "rail:", (picked) => [{ ...picked, description: "new" }], { whole: true }).lines.map((l) => l.description)).toEqual(["new"]);
  });

  it("gives the lines of a new pick one id, and takes the lines beside an older line as its pick", () => {
    const row = { tariffRef: "ocean:v1:r1" };
    const lines = [line({ ...row, description: "A" }), line({ ...row, description: "A2" }), line({ description: "typed" }), line({ ...row, description: "B" })];
    expect(pickLinesOf(lines, 0, "ocean:")).toEqual([1]);
    expect(pickLinesOf(lines, 3, "ocean:")).toEqual([]);
    expect(pickLinesOf(lines, 2, "ocean:")).toEqual([]);
    const pick = withTariffLines(lines, 3, "ocean:", (picked) => [picked, { ...picked, description: "B2" }]);
    expect(pick.removed).toEqual([]);
    const [b, b2] = pick.lines.slice(3);
    expect(b!.pickId).toBeTruthy();
    expect(b2!.pickId).toBe(b!.pickId);
    expect(pick.lines[0]!.pickId).toBeUndefined();
  });
});

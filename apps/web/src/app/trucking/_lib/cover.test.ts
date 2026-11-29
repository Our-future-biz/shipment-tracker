import { describe, expect, it } from "vitest";
import { coverText } from "./cover";

const cover = (over: Partial<Parameters<typeof coverText>[0]> = {}) => ({ goodsCzk: 0, limitCzk: 3_000_000, missing: 0, over: false, unknown: false, released: null, ...over });

describe("the truck's goods against the haulier's cargo cover (Owl Council 3, D25)", () => {
  it("says when the order is held, and when it is within the cover", () => {
    expect(coverText(cover({ goodsCzk: 8_000_000, over: true }))).toBe("Goods 8,000,000 CZK are worth more than the haulier's cover of 3,000,000 CZK — the order is held");
    expect(coverText(cover({ goodsCzk: 1_000_000 }))).toBe("Goods 1,000,000 CZK within the haulier's cover of 3,000,000 CZK");
    expect(coverText(cover({ goodsCzk: 1_000_000, missing: 2 }))).toBe("Goods 1,000,000 CZK within the haulier's cover of 3,000,000 CZK · 2 loads without a goods value, not checked");
  });

  it("says a released one is no longer held, and when nothing is checked", () => {
    const released = { at: "2026-11-27T10:00:00Z", by: "Jana", byUserId: null, reason: "Extra cover", goodsCzk: 8_000_000, limitCzk: 3_000_000 };
    expect(coverText(cover({ goodsCzk: 8_000_000, over: true, released }))).not.toContain("held");
    expect(coverText(cover({ goodsCzk: 0, missing: 1 }))).toBe("No goods value given: the haulier's cover is not checked");
    expect(coverText(cover())).toBe("");
    expect(coverText(cover({ unknown: true, goodsCzk: null }))).toMatch(/no ČNB rate yet — the order is held/);
  });
});

describe("figures through lib/money", () => {
  it("rounds a converted goods value to whole crowns", () => {
    expect(coverText(cover({ goodsCzk: 1_234_567.6 }))).toBe("Goods 1,234,568 CZK within the haulier's cover of 3,000,000 CZK");
  });
});

describe("the cover on the pick-up day (Test Council S10-05, S10-06)", () => {
  it("says the insurance ends before the pick-up, and that a missing rate only waits", () => {
    expect(coverText(cover({ goodsCzk: 2_000_000, limitCzk: 0, over: true, insuranceEnds: "2026-11-30" }))).toBe(
      "Goods 2,000,000 CZK · the haulier's insurance ends 30.11.2026, before the pick-up: no cover on the day — the order is held",
    );
    expect(coverText(cover({ unknown: true, goodsCzk: null }))).toMatch(/the order is held, try again later$/);
  });
});

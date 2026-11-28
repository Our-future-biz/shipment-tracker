import type { CoverRelease, TripCover } from "../interfaces/interfaces";

// A truck's goods against its haulier's cargo cover (Owl Council 3, C4 · M5 · H9, D25): the goods
// value of the loads on the truck, in CZK at the ČNB rate, against the insurance limit a manager
// approved for the haulier. A load above the cover is held until a manager releases it with a
// reason (the haulier bought extra cover for it, say). Pure.

export interface Money {
  amount: number | null;
  currency: "CZK" | "EUR";
}

/** CZK of an amount; null when it is EUR and there is no rate. */
const toCzk = (m: Money, eurRate: number | null): number | null =>
  m.amount === null ? null : m.currency === "CZK" ? m.amount : eurRate ? Math.round(m.amount * eurRate * 100) / 100 : null;

/**
 * `insuranceEnds`: the day the haulier's approved insurance ends when that is before the planned
 * pick-up (Test Council S10-05: the amounts were compared, not whether the insurance still runs on the
 * day - an order sent on 27 Nov for 2 Dec said "within cover" of an insurance ending 30 Nov). Goods
 * with a value are then above a cover of nothing, and held like any load above the cover.
 */
export function tripCover(goods: readonly Money[], limit: Money, eurRate: number | null, release: CoverRelease | null, insuranceEnds: string | null = null): TripCover {
  if (insuranceEnds) limit = { amount: limit.amount === null ? null : 0, currency: "CZK" };
  const given = goods.filter((g) => g.amount !== null);
  const missing = goods.length - given.length;
  const czk = given.map((g) => toCzk(g, eurRate));
  const unknownGoods = czk.some((x) => x === null);
  const goodsCzk = given.length && !unknownGoods ? Math.round(czk.reduce<number>((s, x) => s + (x ?? 0), 0) * 100) / 100 : given.length ? null : 0;
  const limitCzk = toCzk(limit, eurRate);
  const unknown = (given.length > 0 && unknownGoods) || (given.length > 0 && limit.amount !== null && limitCzk === null);
  const over = !unknown && goodsCzk !== null && limitCzk !== null && goodsCzk > limitCzk;
  // A release covers the goods it was given for, or less; more goods since need a new one.
  const released = release && goodsCzk !== null && goodsCzk <= release.goodsCzk ? release : null;
  return { goodsCzk, limitCzk, missing, over, unknown, released, ...(insuranceEnds && limit.amount !== null ? { insuranceEnds } : {}) };
}

const czk = (n: number) => `${Math.round(n).toLocaleString("en-GB")} CZK`;

/** Why the order is held for the cover; null when it may go. */
export function coverRefusal(c: TripCover, haulierName: string): string | null {
  if (c.released) return null;
  // Test Council S10-06: it said "or a manager releases the order", and the release was refused for the same missing rate.
  if (c.unknown) return `No ČNB rate to compare the goods value with ${haulierName}'s cargo cover: try again later`;
  if (c.over && c.insuranceEnds) {
    return `${haulierName}'s cargo insurance ends on ${c.insuranceEnds}, before the pick-up: the goods (${czk(c.goodsCzk!)}) would travel without cover — choose a haulier insured on the day, or a manager releases the order with a reason`;
  }
  if (c.over) return `The goods (${czk(c.goodsCzk!)}) are worth more than ${haulierName}'s cargo cover (${czk(c.limitCzk!)}): choose a haulier with enough cover, or a manager releases the order with a reason`;
  return null;
}

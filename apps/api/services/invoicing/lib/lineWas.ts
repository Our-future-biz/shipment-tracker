import { toChargeCode } from "../../../lib/chargeCodes";

/**
 * Whether two values of a part are the same, however each was stored or sent: a quantity or an amount as numbers
 * ("12.5" is "12.50"), a category as its code (an old line holds "Road freight" for road_freight), any other text
 * without the blanks around it - and nothing is nothing, null or "".
 */
const same = (key: PropertyKey, a: unknown, b: unknown): boolean => {
  const [x, y] = [String(a ?? "").trim(), String(b ?? "").trim()];
  if (x === "" || y === "") return x === y;
  if (/(qty|amount)$/i.test(String(key))) return Number(x) === Number(y);
  return key === "category" ? toChargeCode(x) === toChargeCode(y) : x === y;
};

/**
 * The parts of a line that someone else changed since the page that saves it showed them (fault 292): `was` is what it
 * showed, and only what it told is compared. A part that already is what is being saved is no conflict - the same save
 * sent again after a lost answer, or two people typing the same.
 */
export function movedOn<T extends object>(now: T, was: Partial<T>, changes: Partial<T> = {}): (keyof T)[] {
  return (Object.keys(was) as (keyof T)[]).filter((k) => was[k] !== undefined && !same(k, now[k], was[k]) && !(changes[k] !== undefined && same(k, now[k], changes[k])));
}

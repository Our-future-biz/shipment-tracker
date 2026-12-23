// Two people editing the same thing: a save says what its page showed, and is
// refused when a colleague changed it since. The values are compared, not updatedAt: a company's or an address's row
// is also written by things its editor does not show (totals, a screening, a site's opening hours), and such a write
// must not refuse a save. A save of what is stored already is let through: it overwrites nobody.

/** The answer to a save over a colleague's change. */
export const changedMeanwhile = (what: string): string => `Someone else changed ${what} meanwhile: reload the page and make your change again`;

export const sameSet = (a: readonly string[], b: readonly string[]): boolean => {
  const [left, right] = [new Set(a), new Set(b)];
  return left.size === right.size && [...left].every((x) => right.has(x));
};

export const sameMoney = (a: number, b: number): boolean => Math.round(Number(a) * 100) === Math.round(Number(b) * 100);

type Shown = Readonly<Record<string, string | boolean | readonly string[]>>;

const same = (a: Shown[string] | undefined, b: Shown[string] | undefined): boolean =>
  Array.isArray(a) && Array.isArray(b) ? sameSet(a, b) : typeof a === "string" && typeof b === "string" ? a.trim() === b.trim() : a === b;

/** Whether saving `next` would overwrite a change made to `stored` since it was shown as `expected`: compared by the fields of `expected`. */
export function overwritesChange(expected: Shown, stored: Shown, next: Partial<Shown>): boolean {
  const fields = Object.keys(expected);
  if (fields.every((f) => same(expected[f], stored[f]))) return false;
  return Object.keys(next).some((f) => next[f] !== undefined && f in stored && !same(next[f], stored[f]));
}

// What a dialog holds of stored values: what is typed in it (`form`), and what it showed when it opened (`shown`),
// which a save sends as `expected`, so one over a colleague's change since then is refused by the server
// (api lib/coLoadingMeanwhile) instead of written over it unseen. Pure, so it is tested without React.

export interface Edited<F> {
  form: F;
  shown: F;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Nothing typed yet: the stored values as they are. */
export const startFrom = <F>(stored: F): Edited<F> => ({ form: stored, shown: stored });

/** Something typed is not saved. */
export const isEdited = <F>(e: Edited<F>): boolean => !same(e.form, e.shown);

const keysOf = <F extends object>(f: F) => Object.keys(f) as (keyof F)[];

/** The stored values read again: a field nothing was typed in follows them; a typed one stays, with the value it started from. */
export function followStored<F extends object>(e: Edited<F>, now: F): Edited<F> {
  const next = { form: { ...e.form }, shown: { ...e.shown } };
  for (const k of keysOf(now)) {
    if (!same(e.form[k], e.shown[k])) continue;
    next.form[k] = now[k];
    next.shown[k] = now[k];
  }
  return next;
}

/**
 * A save refused because a colleague changed the values meanwhile, and they are read again: a field nothing was typed
 * in takes theirs, a typed one is kept, and the next save is judged against what is stored now. `changed`: the fields
 * the colleague changed, to say.
 */
export function rebase<F extends object>(e: Edited<F>, now: F): { edited: Edited<F>; changed: (keyof F)[] } {
  return { edited: { form: followStored(e, now).form, shown: now }, changed: keysOf(now).filter((k) => !same(e.shown[k], now[k])) };
}

/** The server's refusal of a save over a colleague's change, by its words (changedMeanwhileWords). */
export const refusedMeanwhile = (words: string): boolean => words.includes("changed meanwhile");

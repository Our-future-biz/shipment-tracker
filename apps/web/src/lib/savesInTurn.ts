/**
 * Saves of one value made one after the other, each told what the one before it left stored. A save that says what
 * its page showed (so the server refuses one over a colleague's change) would otherwise refuse itself when a second
 * one is made before the first is answered.
 */
export function savesInTurn<T>() {
  let last: Promise<T> | null = null;
  /** `loaded`: the value as the page has it now; used when no save is on its way. */
  return <R>(loaded: T, send: (expected: T) => Promise<R>, stored: (response: R) => T): Promise<R> => {
    const before = last ?? Promise.resolve(loaded);
    const run = before.then(send);
    // A save that failed left the value as it was before it.
    const after = run.then(stored, () => before);
    last = after;
    void after.then(() => {
      if (last === after) last = null;
    });
    return run;
  };
}

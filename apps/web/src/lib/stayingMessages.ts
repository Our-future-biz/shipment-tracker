// The errors and warnings waiting for a click (lib/toast.ts). Only `limit` of them are on screen, so a run of
// different ones (a scanner reading unknown codes) cannot cover the top of it; the older ones are not dropped but
// wait, and each comes back when one on screen is clicked away.

interface Screen<T> {
  limit: number;
  /** Draws a message; one already drawn under this key is redrawn in its place. */
  show: (key: string, item: T) => void;
  hide: (key: string) => void;
  /** How many wait off the screen, told when that changes. */
  onWaiting: (count: number) => void;
}

export function createStayingMessages<T>({ limit, show, hide, onWaiting }: Screen<T>) {
  // Oldest first; the last `limit` of them are on screen.
  let all: { key: string; item: T }[] = [];
  let onScreen = new Set<string>();
  let waiting = 0;

  function draw() {
    const shown = all.slice(-limit);
    const before = onScreen;
    onScreen = new Set(shown.map((m) => m.key));
    for (const key of before) if (!onScreen.has(key)) hide(key);
    for (const m of shown) if (!before.has(m.key)) show(m.key, m.item);
    if (waiting === all.length - shown.length) return;
    waiting = all.length - shown.length;
    onWaiting(waiting);
  }

  return {
    /** The same key again is the same message: redrawn where it is, or brought back if it was waiting. */
    add(key: string, item: T) {
      if (onScreen.has(key)) {
        all = all.map((m) => (m.key === key ? { key, item } : m));
        show(key, item);
        return;
      }
      all = [...all.filter((m) => m.key !== key), { key, item }];
      draw();
    },
    remove(key: string) {
      all = all.filter((m) => m.key !== key);
      draw();
    },
    clear() {
      all = [];
      draw();
    },
  };
}

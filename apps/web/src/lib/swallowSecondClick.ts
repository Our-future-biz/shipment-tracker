/** How long after the first click a second one still belongs to the same double-click. */
const DOUBLE_CLICK_MS = 500;

/**
 * Keeps the second click of a double-click from what lies under a dialog that the first one closed: it switched the
 * tab under the button (CU30, screen test). Called as the first click is handled; a separate click goes through.
 * `everyClick`: any click made that soon is kept back, also one the browser counts as a click of its own - for a
 * dialog whose next step puts something else under the pointer. A click from the keyboard always goes through.
 */
export function swallowSecondClick(
  target: Pick<Window, "addEventListener" | "removeEventListener"> = window,
  { everyClick = false }: { everyClick?: boolean } = {},
): void {
  const swallow = (e: Event) => {
    // `detail` counts the clicks of one double-click; a click of its own starts at 1 again, from the keyboard at 0.
    if ((e as MouseEvent).detail < (everyClick ? 1 : 2)) return;
    e.stopPropagation();
    e.preventDefault();
  };
  const events = ["mousedown", "click", "dblclick"] as const;
  // The options object, not a bare `true`: Node's EventTarget (the tests) removes nothing when given a bare `true`.
  const capture = { capture: true } as const;
  for (const name of events) target.addEventListener(name, swallow, capture);
  setTimeout(() => {
    for (const name of events) target.removeEventListener(name, swallow, capture);
  }, DOUBLE_CLICK_MS);
}

/**
 * For a button that adds a line on every click: tells the second click of a double-click, which a quick server lets
 * through as one of its own, from a click meant to add another. A click from the keyboard is never one.
 */
export function doubleClickGuard(): (e: { detail: number; timeStamp: number }) => boolean {
  let last = -Infinity;
  return ({ detail, timeStamp }) => {
    if (detail === 0) return false;
    const second = timeStamp - last < DOUBLE_CLICK_MS;
    if (!second) last = timeStamp;
    return second;
  };
}

/**
 * Whether a dialog's wish to close came from the second click of a double-click. The first one opened the dialog,
 * and the second lands on the grey beside it: not a wish to close it. `openFor`: how long the dialog has been open, in
 * milliseconds, where it is known: a click that soon is the second one too, also when the browser counts it as a click
 * of its own. A little longer than a double-click, as the dialog opens only after the first click is handled. A key
 * (Esc) is never one.
 */
export const isSecondClick = (e: unknown, openFor = Infinity): boolean => {
  if (typeof e !== "object" || e === null || !("detail" in e)) return false;
  return Number(e.detail) > 1 || (Number(e.detail) === 1 && openFor <= DOUBLE_CLICK_MS + 50);
};

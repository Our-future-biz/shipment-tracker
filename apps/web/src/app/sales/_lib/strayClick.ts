// The second click of a double click on a button that is gone once it worked ("Approve new rate") lands
// on whatever moved up under the pointer ("Add charge"). Slow hands take more than half a second.

/** For this long after the button worked no click is taken, wherever it lands: nobody aims anew so fast. */
const LEAST_MS = 300;
/** And up to this long none that comes with the pointer still where it was. A finger never moves between taps, so not forever. */
const UNMOVED_MS = 3000;
/** A hand holding still moves the pointer less than this, in px. */
const STILL_PX = 6;

interface Point {
  clientX: number;
  clientY: number;
}

/**
 * Whether a click `elapsed` ms after a button worked is the rest of the click on it (at `from`), and not a
 * new one. A click from the keyboard (Enter, Space: its `detail` is 0) is always meant.
 */
export function isStrayClick(click: Point & { detail: number }, from: Point | null, elapsed: number): boolean {
  if (click.detail === 0) return false;
  if (elapsed < LEAST_MS) return true;
  const still = !!from && Math.hypot(click.clientX - from.clientX, click.clientY - from.clientY) < STILL_PX;
  return still && elapsed < UNMOVED_MS;
}

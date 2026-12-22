import type { KeyboardEvent } from "react";

// What the keyboard stops at, in the page's order.
const STOPS = "input:not([type=hidden]), textarea, select, button, a[href], [tabindex]";

const isStop = (el: HTMLElement): boolean => el.tabIndex >= 0 && !(el as HTMLInputElement).disabled && el.getClientRects().length > 0;

/**
 * A picker's onKeyDown. A Tab in a picker whose list is open takes the marked value and stays in the
 * field (rc-select), so what is typed next went into it: here it goes on to the next field (Shift+Tab:
 * the one before), once the value is in. With the list closed the browser moves on by itself.
 */
export function tabOutOfList(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== "Tab" || !e.defaultPrevented) return;
  const from = e.target as HTMLElement;
  const step = e.shiftKey ? -1 : 1;
  setTimeout(() => {
    const stops = [...document.querySelectorAll<HTMLElement>(STOPS)].filter((el) => el === from || isStop(el));
    const at = stops.indexOf(from);
    const next = at < 0 ? undefined : stops[at + step];
    next?.focus();
    // As a Tab into a field does: its text is picked out, so typing replaces it.
    if (next instanceof HTMLInputElement && ["text", "search"].includes(next.type)) next.select();
  }, 0);
}

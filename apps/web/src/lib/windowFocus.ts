import { focusManager } from "@tanstack/react-query";

/**
 * When the person is back in the app: the tab is shown again, or its window is clicked. react-query
 * listens only for the first, so of two windows side by side - both shown all the time - the one gone
 * back to kept its old data (COL-2619). Returns what stops the listening.
 */
export function onReturn(back: () => void): (() => void) | undefined {
  // Not in a browser (the build renders the pages once without one).
  if (typeof window === "undefined") return undefined;
  const listener = () => back();
  window.addEventListener("visibilitychange", listener, false);
  window.addEventListener("focus", listener, false);
  return () => {
    window.removeEventListener("visibilitychange", listener);
    window.removeEventListener("focus", listener);
  };
}

/** The reads that ask for it (`refetchOnWindowFocus: true`) are read again on both. */
export const refetchOnReturn = () => focusManager.setEventListener(onReturn);

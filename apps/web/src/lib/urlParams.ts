// Writes a page's own query parameters (a Finance page's ?tab, ?invoice…) at once, without a navigation: call it from
// an event handler in the browser only.

/**
 * Sets the parameters given a value and removes those given null, undefined or "", starting from the URL as it is
 * now. history.replaceState changes the URL at once and Next keeps useSearchParams in step with it.
 */
export function replaceSearchParams(pathname: string, patch: Record<string, string | null | undefined>): void {
  const p = new URLSearchParams(window.location.search);
  for (const [k, v] of Object.entries(patch)) {
    if (v) p.set(k, v);
    else p.delete(k);
  }
  replaceQuery(pathname, p);
}

/**
 * Writes the whole query of the page's own address. No request goes out, as router.replace would make: with the network
 * off that one fails and the browser loads the address itself, so its error page takes the app's place.
 */
export function replaceQuery(pathname: string, params: URLSearchParams): void {
  const qs = params.toString();
  window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
}

/**
 * Opens the page's own address with this query as a new step in the browser's history (Back returns from it), with no
 * request, as replaceQuery writes it: what the page already holds opens at once, also with the network off.
 */
export function pushQuery(pathname: string, params: URLSearchParams): void {
  const qs = params.toString();
  window.history.pushState(null, "", qs ? `${pathname}?${qs}` : pathname);
}

/** Whether a click on a link is the plain one that opens it here: not one for a new tab or window. */
export const isPlainClick = (e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

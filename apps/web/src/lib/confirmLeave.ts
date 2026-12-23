// What the app asks before leaving a screen with unsaved changes. The screens add themselves to the
// set (useUnsavedGuard), and whatever leaves one without a link - the menu, the main search, the
// bell, a module's tabs - asks here first.

export const LEAVE_TEXT = "You have unsaved changes. Leave without saving them?";

/** The screens with unsaved changes; kept by useUnsavedGuard's guardScreen. */
export const dirtyScreens = new Set<string>();

/** Whether `href` is the page already open, its tab and filters included. */
function isOpenPage(href: string): boolean {
  const { origin, pathname, search } = window.location;
  const to = new URL(href, origin);
  const path = (p: string) => p.replace(/\/$/, "");
  return to.origin === origin && path(to.pathname) === path(pathname) && to.search === search;
}

/**
 * true when there is nothing unsaved, or the user agreed to leave without saving. With `href`, the page
 * to be opened: going to the page already open leaves nothing, so nobody is asked, and the changes stay
 * guarded.
 */
export function confirmLeave(href?: string): boolean {
  if (!dirtyScreens.size) return true;
  if (href !== undefined && isOpenPage(href)) return true;
  if (!window.confirm(LEAVE_TEXT)) return false;
  dirtyScreens.clear();
  return true;
}

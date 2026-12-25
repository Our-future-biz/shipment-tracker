// What the app asks before leaving a screen with unsaved changes. The screens add themselves to the
// set (useUnsavedGuard), and whatever leaves one without a link - the menu, the main search, the
// bell, a module's tabs - asks here first.

export const LEAVE_TEXT = "You have unsaved changes. Leave without saving them?";

/** The screens with unsaved changes; kept by useUnsavedGuard's guardScreen. */
export const dirtyScreens = new Set<string>();

/** The screens whose save is on its way: another page of the app does not stop it, leaving the app may. */
export const savingScreens = new Set<string>();

/** For each field that saves as it is left, and each save on its way (askOnUnload): whether it holds something not stored yet. */
export const typedChecks = new Set<() => boolean>();

/** Whether something typed on this page is not stored yet, in a guarded screen or in a field that saves as it is left. */
export const somethingUnsaved = (): boolean => dirtyScreens.size > 0 || [...typedChecks].some((unsaved) => unsaved());

/** Whether `href` is the page already open, its tab and filters included. */
export function isOpenPage(href: string): boolean {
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

// The app itself is being left, and the user agreed to it: the page is about to be loaded anew.
let leavingApp = false;
// The screens that had unsaved changes then, should the page come back after all.
let dirtyWhenLeft: string[] = [];

/**
 * As confirmLeave, for what loads the whole app again (signing out, working as another company): asked
 * before anything is changed, so "stay" leaves everything as it was. Once agreed, the guards neither let
 * the browser ask a second time nor touch its history, which would stop the page from being loaded.
 */
export function confirmLeaveApp(): boolean {
  const dirty = [...dirtyScreens];
  const stays = !dirty.length && savingScreens.size ? !window.confirm(LEAVE_TEXT) : !confirmLeave();
  if (stays) return false;
  dirtyWhenLeft = dirty;
  leavingApp = true;
  return true;
}

/** The app is left as above, the user having been told of the unsaved changes on the page itself: nothing is asked again. */
export function leaveAppTold(): void {
  dirtyWhenLeft = [...dirtyScreens];
  leavingApp = true;
}

export const isLeavingApp = (): boolean => leavingApp;

/** A screen saved, discarded or no longer shown: not guarded, nor again should the page come back. */
export function unguardScreen(screen: string): void {
  dirtyScreens.delete(screen);
  dirtyWhenLeft = dirtyWhenLeft.filter((s) => s !== screen);
}

/**
 * The page the user agreed to leave was brought back whole by the browser (Back) and stays open: what is
 * typed in it is still there and still unsaved, so it is guarded as before.
 */
export function stayAfterAll(): void {
  if (!leavingApp) return;
  leavingApp = false;
  dirtyWhenLeft.forEach((screen) => dirtyScreens.add(screen));
  dirtyWhenLeft = [];
}

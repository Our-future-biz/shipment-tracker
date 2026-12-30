"use client";

import { useEffect } from "react";
import { confirmLeave, dirtyScreens, isLeavingApp, isOpenPage, LEAVE_TEXT, unguardScreen } from "@/lib/confirmLeave";

// Unsaved edits are not lost by accident: while a screen has them, closing or reloading the page
// asks the browser's "leave site?" question, and following a link or switching the Warehouse tab
// asks first. One shared set, so the Warehouse module tabs (not links) can ask too via confirmLeave().
// The browser's Back button: while dirty, one extra history entry (same address, marked) sits on
// top, so Back first lands on the real entry of this page; the question is asked there, and
// "stay" puts the marker back, "leave" goes back once more. Left by a link or the menu, the page
// opened takes the marker's place, so this page is in the history once (LP30-0204).

export { confirmLeave, LEAVE_TEXT };

// Set when this module itself calls history.back(), so that popstate is not asked about.
let ownBack = false;

type MarkedState = Record<string, unknown> & { __whUnsaved?: string };
const historyState = (): MarkedState => (window.history.state && typeof window.history.state === "object" ? (window.history.state as MarkedState) : {});
const pushMarker = (mark: string) => window.history.pushState({ ...historyState(), __whUnsaved: mark }, "", window.location.href);
const markOf = (screen: string) => `wh-unsaved:${screen}`;

/** Goes Back off the marker entry the history stands on, with nobody asked; `then` runs once that has landed. */
function takeOffMarker(then?: () => void): void {
  const underWay = ownBack;
  ownBack = true;
  // No screen may be listening when that Back arrives, so the flag clears itself: left set, it
  // would swallow the user's next Back and break the question after it.
  const landed = () => {
    window.removeEventListener("popstate", landed);
    // After this event's other listeners have seen the flag.
    setTimeout(() => {
      ownBack = false;
    }, 0);
    then?.();
  };
  window.addEventListener("popstate", landed);
  if (!underWay) window.history.back();
}

/**
 * Runs `write`, which replaces the page's own address (another tab of it, the list instead of a deleted record), once
 * no marker entry is on top: written over the marker, the page's entry below kept the address left, and Back opened it again.
 */
export function pastMarker(write: () => void): void {
  if (!historyState().__whUnsaved || isLeavingApp()) write();
  else takeOffMarker(write);
}

export function useUnsavedGuard(dirty: boolean, screen = "remeasurement") {
  useEffect(() => (dirty ? guardScreen(screen) : undefined), [dirty, screen]);
}

/**
 * The guard of one screen while it has unsaved changes: the marker entry, the questions, and the
 * listeners. Returns what takes it all off again (saved, discarded, or the screen left). Apart from
 * the hook so the history steps are tested with a stand-in browser.
 */
export function guardScreen(screen: string): () => void {
  dirtyScreens.add(screen);
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    // Already asked, in the app's own words (signing out, another company; Back or a link to a page loaded anew).
    if (isLeavingApp() || !dirtyScreens.has(screen)) return;
    e.preventDefault();
    // Older browsers need a return value to show the question.
    e.returnValue = "";
  };
  // Capture phase on the document runs before the app's own link handling, so a "stay" stops
  // the navigation. Links that open a new tab or window are let through.
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.("a[href]");
    if (!a || a.getAttribute("target") === "_blank" || a.hasAttribute("download")) return;
    const href = a.getAttribute("href") ?? "";
    if (href.startsWith("#")) return;
    if (!dirtyScreens.has(screen)) return;
    // The page already open: nothing is left, and the changes stay guarded.
    if (isOpenPage(href)) return;
    if (window.confirm(LEAVE_TEXT)) {
      dirtyScreens.delete(screen);
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  const mark = markOf(screen);
  let leaving = false;
  const onPopState = () => {
    if (ownBack) {
      ownBack = false;
      return;
    }
    if (!dirtyScreens.has(screen) || historyState().__whUnsaved === mark) return;
    if (window.confirm(LEAVE_TEXT)) {
      dirtyScreens.delete(screen);
      leaving = true;
      window.history.back();
      return;
    }
    pushMarker(mark);
  };
  // Its marker of a moment ago is still being taken off (a save refused at once): put back once it is.
  const markAgain = () => {
    window.removeEventListener("popstate", markAgain);
    if (dirtyScreens.has(screen) && historyState().__whUnsaved !== mark) pushMarker(mark);
  };
  if (historyState().__whUnsaved !== mark) pushMarker(mark);
  else if (ownBack) window.addEventListener("popstate", markAgain);
  // The user agreed to leave (by a link here, or the menu's confirmLeave) and the next page is pushed
  // while the marker still stands: it replaces the marker.
  const { history } = window;
  const pushAsBefore = history.pushState;
  const pushOverMarker: History["pushState"] = (data, title, url) => {
    if (!dirtyScreens.has(screen) && historyState().__whUnsaved === mark) history.replaceState(data, title, url);
    else pushAsBefore.call(history, data, title, url);
  };
  history.pushState = pushOverMarker;
  window.addEventListener("beforeunload", onBeforeUnload);
  window.addEventListener("popstate", onPopState);
  document.addEventListener("click", onClick, true);
  return () => {
    unguardScreen(screen);
    window.removeEventListener("beforeunload", onBeforeUnload);
    window.removeEventListener("popstate", onPopState);
    window.removeEventListener("popstate", markAgain);
    document.removeEventListener("click", onClick, true);
    if (history.pushState === pushOverMarker) history.pushState = pushAsBefore;
    // Saved or discarded while still on this page: take the marker entry off again.
    if (!leaving && !isLeavingApp() && historyState().__whUnsaved === mark) takeOffMarker();
  };
}

/** The forms of one drawer that hold something not saved (guardForms). */
export interface TypedForms {
  has(form: string): boolean;
  readonly size: number;
  add(form: string): void;
  delete(form: string): void;
  /**
   * The drawer closes, what is typed in it given up: `close` runs once the guard's marker entry is off the
   * history. Closing writes the address (its ?invoice= goes); written over the marker, the page's own entry
   * would keep the drawer's address, and Back would open the drawer again.
   */
  letGo(close: () => void): void;
}

/**
 * The forms of one drawer that hold something not saved, by the form's name. While any does, the drawer is
 * guarded as one screen: the menu, the bell, the main search, signing out or another company, a link, Back
 * and closing the tab ask first, not only the drawer's own close. One guard for all its forms, so the question
 * comes once, and a form saved or emptied leaves the others guarded.
 */
export function guardForms(screen: string): TypedForms {
  const forms = new Set<string>();
  let unguard: (() => void) | null = null;
  const follow = () => {
    if (forms.size && !unguard) unguard = guardScreen(screen);
    else if (!forms.size && unguard) {
      unguard();
      unguard = null;
    }
  };
  return {
    has: (form) => forms.has(form),
    get size() {
      return forms.size;
    },
    add(form) {
      forms.add(form);
      follow();
    },
    delete(form) {
      forms.delete(form);
      follow();
    },
    letGo(close) {
      // Taken off, the guard goes Back off its marker by itself (guardScreen): the drawer closes when that has landed.
      const marked = !!unguard && !isLeavingApp() && historyState().__whUnsaved === markOf(screen);
      forms.clear();
      follow();
      if (!marked) return close();
      const landed = () => {
        window.removeEventListener("popstate", landed);
        close();
      };
      window.addEventListener("popstate", landed);
    },
  };
}

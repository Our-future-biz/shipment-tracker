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
    // Already asked, in the app's own words (signing out, another company).
    if (isLeavingApp()) return;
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
  const mark = `wh-unsaved:${screen}`;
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
  if (historyState().__whUnsaved !== mark) pushMarker(mark);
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
    document.removeEventListener("click", onClick, true);
    if (history.pushState === pushOverMarker) history.pushState = pushAsBefore;
    // Saved or discarded while still on this page: take the marker entry off again.
    // No screen may be listening when that Back arrives, so the flag clears itself: left set, it
    // would swallow the user's next Back and break the question after it.
    if (!leaving && !isLeavingApp() && historyState().__whUnsaved === mark) {
      ownBack = true;
      const clear = () => {
        window.removeEventListener("popstate", clear);
        // After this event's other listeners have seen the flag.
        setTimeout(() => {
          ownBack = false;
        }, 0);
      };
      window.addEventListener("popstate", clear);
      window.history.back();
    }
  };
}

"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { readStored, writeStored } from "@/lib/browserStorage";

const STORAGE_KEY = "sidebar-collapsed";
/** Narrower than a tablet. */
export const NARROW = "(max-width: 767px)";

/**
 * Whether the menu is folded when a page opens or the window crosses the narrow width: a narrow
 * window (a phone) always starts with it folded - open, it takes most of the width (COL-2622) - and a
 * wide one as it was last left there.
 */
export const startsFolded = (narrow: boolean, foldedWhenWide: boolean): boolean => narrow || foldedWhenWide;

/**
 * Whether a key pressed is the menu's shortcut "[". On a Czech keyboard it is typed with the right Alt, which
 * Windows reports as Ctrl and Alt together, or with Option on a Mac: a "[" that came with Alt is the letter
 * itself. Ctrl or Cmd alone with it is another program's shortcut (Cmd+[ goes back in a browser).
 */
export const isMenuShortcut = (e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">): boolean =>
  e.key === "[" && !e.metaKey && (!e.ctrlKey || e.altKey);

export function useSidebarState() {
  const [collapsed, setCollapsed] = useState(false);

  // How the menu was last left in a wide window: what the window goes back to when it is widened again.
  const foldedWhenWide = useRef(false);

  useEffect(() => {
    foldedWhenWide.current = readStored(STORAGE_KEY) === "true";
    const narrow = window.matchMedia(NARROW);
    const start = () => setCollapsed(startsFolded(narrow.matches, foldedWhenWide.current));
    start();
    // Only when the window crosses the width: a menu opened by hand in a narrow window stays open.
    narrow.addEventListener("change", start);
    return () => narrow.removeEventListener("change", start);
  }, []);

  const toggle = useCallback(() => {
    const next = !collapsed;
    setCollapsed(next);
    // Folded or opened on a phone, it says nothing about how a wide window should start.
    if (window.matchMedia(NARROW).matches) return;
    foldedWhenWide.current = next;
    writeStored(STORAGE_KEY, String(next));
  }, [collapsed]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isMenuShortcut(e)) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        toggle();
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [toggle]);

  return { collapsed, toggle };
}

"use client";

import { useSyncExternalStore } from "react";
import { NARROW } from "@/hooks/useSidebarState";

const subscribe = (onChange: () => void) => {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/**
 * Whether the window is narrower than a tablet (a phone), the width Tailwind's `max-md:` stands for. For what a
 * class cannot change: a table's pinned columns, which side a popover opens to.
 */
export function useNarrowWindow(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
}

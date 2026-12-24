"use client";

import { useEffect, useRef } from "react";

// What lies over a drawer and takes Esc for itself: a menu, a list, a calendar, a dialog, a picture, another popover.
const ON_TOP = [".ant-select-dropdown", ".ant-picker-dropdown", ".ant-dropdown", ".ant-popover", ".ant-modal-wrap", ".ant-image-preview-wrap"].join(",");
const shown = (el: Element) => el.getClientRects().length > 0;

/**
 * Esc closes an open drawer, wherever the focus is, unless something lies over it: then only that closes. antd's own
 * (switch it off with keyboard={false}) listens inside the panel alone, so it misses the key once a saved form took the
 * focus with it, and it closes the panel together with an open calendar.
 */
export function useEscapeCloses(open: boolean, close: () => void) {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open) return;
    // Looked at before anything answers the key: by the time it gets back here, the calendar has closed itself.
    let covered = false;
    const before = (e: KeyboardEvent) => {
      if (e.key === "Escape") covered = [...document.querySelectorAll(ON_TOP)].some(shown);
    };
    const after = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented && !covered) latest.current();
    };
    window.addEventListener("keydown", before, true);
    window.addEventListener("keydown", after);
    return () => {
      window.removeEventListener("keydown", before, true);
      window.removeEventListener("keydown", after);
    };
  }, [open]);
}

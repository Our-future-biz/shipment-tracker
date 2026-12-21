"use client";

import { useCallback, useRef } from "react";

/** How many frames the field is tried for while the dialog is still hidden: about a second. */
const TRIES = 60;

/**
 * The cursor in a dialog's first field as it opens. antd's Modal is hidden for its first frames, so a
 * field's `autoFocus` did nothing, and the cursor came only with the end of the opening animation:
 * what was typed until then was lost (CDB#5, Co-Loading COL-0020, COL-2652). The field is tried on each
 * frame until it takes the cursor; a dialog kept mounted while closed gets it once it is open again.
 * Put `ref` on the field and `afterOpenChange` on the Modal (or AppModal).
 */
export function useFocusOnOpen<T extends { focus: () => void }>() {
  const field = useRef<T | null>(null);
  const frame = useRef(0);
  // Given once per opening: the person may have moved on to another field before the animation ends.
  const given = useRef(false);
  const ref = useCallback((el: T | null) => {
    cancelAnimationFrame(frame.current);
    field.current = el;
    given.current = false;
    if (!el) return;
    let left = TRIES;
    const attempt = () => {
      const before = document.activeElement;
      el.focus();
      // A hidden field takes no focus: then nothing changed, and the next frame tries again.
      if (document.activeElement !== before) given.current = true;
      else if (--left > 0) frame.current = requestAnimationFrame(attempt);
    };
    frame.current = requestAnimationFrame(attempt);
  }, []);
  const afterOpenChange = useCallback((open: boolean) => {
    cancelAnimationFrame(frame.current);
    if (open && !given.current) field.current?.focus();
    given.current = false;
  }, []);
  return { ref, afterOpenChange };
}

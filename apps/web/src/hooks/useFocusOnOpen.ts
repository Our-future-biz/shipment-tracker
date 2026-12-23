"use client";

import { useState } from "react";

/** How many frames the field is tried for while the dialog is still hidden: about a second. */
const TRIES = 60;

/** The two handlers of `useFocusOnOpen`, kept apart from React so that they can be tested. */
export function createFocusOnOpen<T extends { focus: () => void }>() {
  let field: T | null = null;
  let frame = 0;
  // Given once per opening: from then on the cursor is the person's.
  let given = false;

  const ref = (el: T | null) => {
    cancelAnimationFrame(frame);
    field = el;
    if (!el) {
      // antd's fields take their ref away and hand it over again on every render, within one commit.
      // Only a field that stays away is gone, and one that comes later is a new opening.
      queueMicrotask(() => {
        if (!field) given = false;
      });
      return;
    }
    if (given) return;
    let left = TRIES;
    const attempt = () => {
      const before = document.activeElement;
      el.focus();
      // A hidden field takes no focus: then nothing changed, and the next frame tries again.
      if (document.activeElement !== before) given = true;
      else if (--left > 0) frame = requestAnimationFrame(attempt);
    };
    frame = requestAnimationFrame(attempt);
  };

  const afterOpenChange = (open: boolean) => {
    cancelAnimationFrame(frame);
    if (open && !given) field?.focus();
    given = open;
  };

  return { ref, afterOpenChange };
}

/**
 * The cursor in a dialog's first field as it opens. antd's Modal is hidden for its first frames, so a
 * field's `autoFocus` did nothing, and the cursor came only with the end of the opening animation:
 * what was typed until then was lost (CDB#5, Co-Loading COL-0020, COL-2652). The field is tried on each
 * frame until it takes the cursor; a dialog kept mounted while closed gets it once it is open again.
 * It is given once per opening: a render after that leaves the cursor where the person put it (LP30-1711).
 * Put `ref` on the field and `afterOpenChange` on the Modal (or AppModal).
 */
export function useFocusOnOpen<T extends { focus: () => void }>() {
  const [handlers] = useState(() => createFocusOnOpen<T>());
  return handlers;
}

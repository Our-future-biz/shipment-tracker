"use client";

import { useCallback, useRef } from "react";

/**
 * The cursor in a dialog's first field once the dialog is open. antd's Modal takes the focus to its
 * own frame when it opens, after a field's `autoFocus` has run, so typing straight away was lost
 * (CDB#5, Co-Loading COL-0020). Put `ref` on the field and `afterOpenChange` on the Modal (or AppModal).
 */
export function useFocusOnOpen<T extends { focus: () => void }>() {
  const ref = useRef<T>(null);
  const afterOpenChange = useCallback((open: boolean) => {
    if (open) ref.current?.focus();
  }, []);
  return { ref, afterOpenChange };
}

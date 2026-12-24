"use client";

import { useState } from "react";

/** The handlers of `useActionDialog`, kept apart from React so that they can be tested. */
export function createActionDialog<T>(show: (target: T | null) => void, showBusy: (busy: boolean) => void) {
  let target: T | null = null;
  let busy = false;

  const open = (next: T) => {
    if (busy) return;
    target = next;
    show(next);
  };

  const close = () => {
    if (busy) return;
    target = null;
    show(null);
  };

  const run = async (work: (target: T) => Promise<boolean>) => {
    if (busy || target === null) return;
    busy = true;
    showBusy(true);
    try {
      if (await work(target)) {
        target = null;
        show(null);
      }
    } finally {
      busy = false;
      showBusy(false);
    }
  };

  return { open, close, run };
}

/**
 * A dialog that writes something: `target` is what it is open for (null = closed). `run` does the write, one at a
 * time, and closes the dialog when it answers true. While it runs the dialog can't be closed or opened for
 * something else, as the write can't be stopped; once closed it writes nothing more, although antd keeps the old
 * content, with its handlers, on screen until the closing animation ends (a second Enter saved a second time).
 */
export function useActionDialog<T>() {
  const [target, setTarget] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [handlers] = useState(() => createActionDialog<T>((next) => setTarget(() => next), setBusy));
  return { target, busy, ...handlers };
}

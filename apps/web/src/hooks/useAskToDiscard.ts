"use client";

import { useState } from "react";
import { isSecondClick } from "@/lib/swallowSecondClick";

/**
 * What a dialog does when it is asked to close: nothing while it saves ("wait"), so its answer is never lost; with
 * something typed and not saved it asks once ("ask"), and the second try closes it.
 */
export function closeStep(s: { saving: boolean; unsaved: boolean; asked: boolean }): "wait" | "ask" | "close" {
  if (s.saving) return "wait";
  return s.unsaved && !s.asked ? "ask" : "close";
}

/**
 * Closing a dialog that holds typed text, as Co-Loading's Settings and Money settings do: the first Cancel, Esc, cross or
 * click beside it asks (`leaving`: say that it is not saved, and call Cancel "Discard"), the second closes. The second
 * click of a double-click never closes it: the first one opened the dialog, or asked. `stay`: typing on or saving takes
 * the question back.
 */
export function useAskToDiscard({ saving, unsaved, onClose }: { saving: boolean; unsaved: boolean; onClose: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const stay = () => setLeaving(false);
  const close = (e?: unknown) => {
    if (isSecondClick(e)) return;
    const step = closeStep({ saving, unsaved, asked: leaving });
    if (step === "wait") return;
    if (step === "ask") return setLeaving(true);
    stay();
    onClose();
  };
  return { leaving: leaving && unsaved, close, stay };
}

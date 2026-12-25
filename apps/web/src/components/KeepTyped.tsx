"use client";

import { useKeepTyped } from "@/hooks/useAskWhileSaving";
import { useToast } from "@/lib/toast";

interface KeepTypedProps {
  /** Whether what is typed in the field is not saved yet; false once the field was closed (saved, or left by Esc). */
  unsaved: () => boolean;
  /** Saves it as leaving the field would; answers why it can't be saved, which is then said. */
  save: () => string | void;
}

/**
 * useKeepTyped for a field that is drawn only while it is edited, put beside its box: a list has
 * thousands of cells, and only the open one has anything to lose.
 */
export function KeepTyped({ unsaved, save }: KeepTypedProps) {
  const toast = useToast();
  useKeepTyped(unsaved, () => {
    const why = save();
    if (why) toast.error(why);
  });
  return null;
}

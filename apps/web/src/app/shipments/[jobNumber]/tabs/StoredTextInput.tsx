"use client";

import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { useKeepTyped } from "@/hooks/useAskWhileSaving";
import type { TextAfterSave } from "./lineSaves";

interface StoredTextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "defaultValue" | "value" | "onBlur"> {
  /** The line's value as last loaded ("" for none). */
  stored: string;
  /**
   * Called when the box is left after something was typed in it; `base` is the line's value it was typed over. Its
   * answer says what the box does with a save that failed: keep the text and send it when it is left "again", or show
   * the line's "stored" value. Nothing (saved, or the caller writes the box itself) leaves it as it is.
   */
  onLeave: (field: HTMLInputElement, base: string) => void | Promise<TextAfterSave>;
}

/**
 * A text box of a cost line, uncontrolled like the table's others, that follows its line (recheck S22-044): a value
 * loaded again is written into it while nothing typed is waiting - no remount, which would take the focus - and only
 * a box that was typed in is saved on leaving. A box drawn once kept a number another user had since cleared, and
 * saved it back when it was merely tabbed through.
 */
export function StoredTextInput({ stored, onChange, onLeave, ...input }: StoredTextInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [initial] = useState(stored);
  const typed = useRef(false);
  const latest = useRef(stored);
  const base = useRef(stored);
  // Saves of this box still running: left meanwhile with nothing typed anew, it keeps the text they send.
  const saving = useRef(0);
  useLayoutEffect(() => {
    latest.current = stored;
    if (ref.current && !typed.current) ref.current.value = stored;
  }, [stored]);
  const leave = (el: HTMLInputElement) => {
    if (!typed.current) {
      if (!saving.current) el.value = latest.current;
      return;
    }
    typed.current = false;
    const text = el.value;
    const sent = onLeave(el, base.current);
    if (!sent) return;
    saving.current += 1;
    void sent.then((after) => {
      saving.current -= 1;
      // Typed in again, or written over by a reload, while the save ran: that is what the box goes on from.
      if (!after || typed.current || el.value !== text) return;
      if (after === "again") typed.current = true;
      else el.value = latest.current;
    });
  };
  useKeepTyped(
    () => typed.current && !!ref.current && ref.current.value !== base.current,
    () => ref.current && leave(ref.current),
  );
  return (
    <input
      {...input}
      ref={ref}
      defaultValue={initial}
      onChange={(e) => {
        if (!typed.current) base.current = latest.current;
        typed.current = true;
        onChange?.(e);
      }}
      onBlur={(e) => leave(e.currentTarget)}
    />
  );
}

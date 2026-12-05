"use client";

import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";

interface StoredTextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "defaultValue" | "value" | "onBlur"> {
  /** The line's value as last loaded ("" for none). */
  stored: string;
  /** Called when the box is left after something was typed in it. */
  onLeave: (field: HTMLInputElement) => void;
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
  useLayoutEffect(() => {
    latest.current = stored;
    if (ref.current && !typed.current) ref.current.value = stored;
  }, [stored]);
  return (
    <input
      {...input}
      ref={ref}
      defaultValue={initial}
      onChange={(e) => {
        typed.current = true;
        onChange?.(e);
      }}
      onBlur={(e) => {
        if (!typed.current) {
          e.currentTarget.value = latest.current;
          return;
        }
        typed.current = false;
        onLeave(e.currentTarget);
      }}
    />
  );
}

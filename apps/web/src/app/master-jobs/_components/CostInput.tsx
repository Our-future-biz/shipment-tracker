"use client";

import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { useKeepTyped } from "@/hooks/useAskWhileSaving";

interface CostInputProps<Shown> extends Omit<InputHTMLAttributes<HTMLInputElement>, "defaultValue" | "value" | "onBlur" | "onChange"> {
  /** The line's value as last loaded ("" for none). */
  stored: string;
  /** The line as the screen shows it now: handed back as it was when the typing began. */
  shown: Shown;
  /**
   * The text left in the box; the save it starts, or nothing when there is none (the same value, or one refused at once).
   * `again`: it was typed over one still being saved, so the line's own value typed back is a change too.
   */
  onSave: (text: string, shown: Shown, again: boolean) => Promise<unknown> | undefined;
}

/**
 * A text box of a master job's cost line. It follows its line: what a colleague saved is written into it while nothing
 * typed is waiting, and a text that was not saved gives way to the line's value again, so a locked row never shows one
 * that doesn't count (fault 117). Leaving the page by the browser's Back saves what was typed (fault 128).
 */
export function CostInput<Shown>({ stored, shown, onSave, ...input }: CostInputProps<Shown>) {
  const ref = useRef<HTMLInputElement>(null);
  const [initial] = useState(stored);
  const latest = useRef({ stored, shown });
  // What the typing began over; null while nothing typed is waiting.
  const base = useRef<{ stored: string; shown: Shown; again: boolean } | null>(null);
  // Saves of this box still running: the text they send stays in it until they are answered.
  const running = useRef(0);
  useLayoutEffect(() => {
    latest.current = { stored, shown };
  });
  useLayoutEffect(() => {
    if (ref.current && !base.current && !running.current) ref.current.value = stored;
  }, [stored]);
  const leave = (el: HTMLInputElement) => {
    if (!base.current) return;
    const from = base.current;
    base.current = null;
    const text = el.value;
    const back = () => {
      // Typed in again meanwhile: that text stays.
      if (!base.current && el.value === text) el.value = latest.current.stored;
    };
    const saving = onSave(text, from.shown, from.again);
    if (!saving) return back();
    running.current += 1;
    void saving.then(
      () => {
        running.current -= 1;
        // The answer may be on screen already; if not, it is written in as it comes.
        if (latest.current.stored !== from.stored) back();
      },
      () => {
        running.current -= 1;
        back();
      },
    );
  };
  useKeepTyped(
    () => !!base.current && !!ref.current && (base.current.again || ref.current.value !== base.current.stored),
    () => ref.current && leave(ref.current),
  );
  return (
    <input
      {...input}
      ref={ref}
      defaultValue={initial}
      onChange={() => {
        base.current ??= { ...latest.current, again: running.current > 0 };
      }}
      onBlur={(e) => leave(e.currentTarget)}
    />
  );
}

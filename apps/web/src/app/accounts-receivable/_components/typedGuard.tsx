"use client";

import { createContext, useContext, useEffect } from "react";
import type { TypedForms } from "@/hooks/useUnsavedGuard";

// The drawer's forms (a payment, a note, a dispute, a take-back) tell the drawer while something typed in them is not
// saved, so closing it - its ×, a click beside it, Esc - or opening another form asks first instead of losing the text.
// The drawer is guarded app-wide meanwhile (guardForms): the menu, the bell, the main search, signing out, a link and
// Back ask too.

export const LOSE_TEXT = "What you typed is not saved yet. Close the form and lose it?";

const Typed = createContext<TypedForms | null>(null);
export const TypedProvider = Typed.Provider;
export const useTypedForms = () => useContext(Typed);

/** Tells the drawer that the form `id` holds something not saved (`dirty`), until it is saved, emptied or closed. */
export function useTyped(id: string, dirty: boolean): void {
  const typed = useContext(Typed);
  useEffect(() => {
    if (!typed || !dirty) return;
    typed.add(id);
    return () => {
      typed.delete(id);
    };
  }, [typed, id, dirty]);
}

/** Whether the form `id` (every form when none is named) may close: nothing is typed in it, or the user agrees to lose it. */
export function mayLose(typed: Pick<TypedForms, "has" | "size"> | null, id?: string): boolean {
  const holds = !!typed && (id ? typed.has(id) : typed.size > 0);
  return !holds || window.confirm(LOSE_TEXT);
}

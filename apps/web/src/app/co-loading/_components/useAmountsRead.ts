"use client";

import { useState } from "react";
import { amountRead } from "../_lib/figures";

/** One amount field: its key, its name in words, the amount it holds, the currency (or "kg", "cbm", "") and the decimals it keeps (2 when left out). */
export interface AmountField {
  field: string;
  what: string;
  value: number | null;
  currency: string;
  places?: number;
}

/**
 * How the amounts typed in a dialog that read two ways ("12,500", "2.100"), or as no one number, were read (_lib/figures amountRead). It is
 * said once the cursor goes on to another field (`sayAll`), and at the latest by Save or Enter: `hold` then says it and
 * the save waits for a second one, so no such amount is saved before its reading was on screen.
 */
export function useAmountsRead() {
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [said, setSaid] = useState<Record<string, string>>({});
  const [held, setHeld] = useState(false);
  const read = (a: AmountField) => (typed[a.field] === undefined ? null : amountRead(a.what, typed[a.field]!, a.value, a.currency, a.places));
  const sayAll = () => setSaid(typed);
  return {
    /** For the field's onInput: the text as it is typed. */
    typing: (field: string) => (text: string) => {
      setTyped((now) => ({ ...now, [field]: text }));
      setHeld(false);
    },
    sayAll,
    /** What to say under the field; null while it reads one way, or was not said yet. */
    notice: (a: AmountField) => (said[a.field] === typed[a.field] ? read(a) : null),
    /** Save was held: the footer asks to check the amounts. */
    held,
    /** true: a reading was not said yet. It is now, and the save waits. */
    hold: (amounts: AmountField[]): boolean => {
      const waits = amounts.some((a) => said[a.field] !== typed[a.field] && read(a) !== null);
      if (waits) sayAll();
      setHeld(waits);
      return waits;
    },
    reset: () => {
      setTyped({});
      setSaid({});
      setHeld(false);
    },
  };
}

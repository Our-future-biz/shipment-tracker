import { useRef } from "react";
import { typeNumber, wholeRead, type NumberTyping } from "@/lib/cargo";
import { useMessages } from "@/lib/toast";

/**
 * The number fields of a table: `read` gives what a field shows after a key or a paste (lib/cargo typeNumber), `left`
 * says once a field is left that a decimal typed for a whole number was cut. One field is typed into at a time.
 */
export function useNumberTyping() {
  const messageApi = useMessages();
  const typing = useRef<NumberTyping | null>(null);
  const read = (field: string, shown: string, next: string, decimals = true, maxDigits = Infinity): string => {
    typing.current = typeNumber(typing.current, field, shown, next, decimals, maxDigits);
    return typing.current.shown;
  };
  const left = () => {
    const said = wholeRead("Colli", typing.current);
    typing.current = null;
    if (said) void messageApi.warning({ key: "whole-number-read", content: said });
  };
  return { read, left };
}

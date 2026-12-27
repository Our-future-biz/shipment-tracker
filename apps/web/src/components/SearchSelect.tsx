"use client";

import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { Select } from "antd";
import type { RefSelectProps, SelectProps } from "antd";

type Options<V, O extends object> = SelectProps<V, O>;

type SearchSelectProps<V, O extends object> = Options<V, O> & { ref?: Ref<RefSelectProps> };

/**
 * antd's Select for a list searched by typing, nearest match first: what is found is shown from the top. antd's own
 * keeps the list scrolled where the value it holds stood, so the match that Enter picks was out of sight above.
 *
 * The first entry is marked, for Enter and Tab to pick, only while something is typed: with the search cleared again
 * the first of the whole list was marked, and a Tab out of the field saved it unasked - "Ocean freight" on a cost
 * line (SHP-1052).
 */
export function SearchSelect<V, O extends object = NonNullable<SelectProps["options"]>[number]>({ ref, onSearch, onOpenChange, defaultActiveFirstOption = true, ...props }: SearchSelectProps<V, O>) {
  const select = useRef<RefSelectProps | null>(null);
  // A new object for each text typed: antd does not tell when it empties the field as it closes.
  const [typed, setTyped] = useState({ text: "" });

  useEffect(() => {
    if (!typed.text) return;
    // After antd's own scrolling to the value it holds, which waits for a timeout too.
    const timer = setTimeout(() => select.current?.scrollTo(0));
    return () => clearTimeout(timer);
  }, [typed]);

  const setRef = useCallback(
    (el: RefSelectProps | null) => {
      select.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref) ref.current = el;
    },
    [ref],
  );

  return (
    <Select<V, O>
      {...props}
      ref={setRef}
      showSearch
      defaultActiveFirstOption={defaultActiveFirstOption && typed.text.trim() !== ""}
      onOpenChange={(open) => {
        if (!open) setTyped({ text: "" });
        onOpenChange?.(open);
      }}
      onSearch={(text) => {
        setTyped({ text });
        onSearch?.(text);
      }}
    />
  );
}

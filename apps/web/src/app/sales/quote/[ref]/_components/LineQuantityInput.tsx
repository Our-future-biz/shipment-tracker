"use client";

import { useState } from "react";
import { InputNumber } from "antd";
import { moneyInputParser } from "@/lib/money";

/**
 * How many containers or packages a cargo line has, 1 at least. Cleared to type another number, the
 * line counts 1 but the field stays empty: the 1 put into it would take the digits typed next, and
 * 12 became 112. Left empty, it shows the 1.
 */
export function LineQuantityInput({ label, qty, onChange }: { label: string; qty: number; onChange: (qty: number) => void }) {
  const [cleared, setCleared] = useState(false);
  return (
    <InputNumber<number>
      size="small"
      // Width needs "!": antd's own input-number width is unlayered CSS and would win over a plain utility.
      className="!w-full"
      aria-label={label}
      min={1}
      precision={0}
      parser={moneyInputParser}
      value={cleared ? null : qty}
      onChange={(value) => {
        setCleared(value === null);
        onChange(value ?? 1);
      }}
      onBlur={() => setCleared(false)}
    />
  );
}

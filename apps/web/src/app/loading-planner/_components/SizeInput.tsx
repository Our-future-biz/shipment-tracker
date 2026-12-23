"use client";

import { useState } from "react";
import { InputNumber } from "antd";
import { SIZE_PARSER } from "../_lib/cargoNumber";
import { DIM_DECIMALS, shownSize, toMm, type DimUnit } from "../_lib/units";

interface SizeInputProps {
  label: string;
  /** The size as the plan keeps it, in whole millimetres; null while there is none. */
  mm: number | null;
  unit: DimUnit;
  onChange: (mm: number | null) => void;
}

/**
 * A size of a cargo line, typed in the chosen unit and kept in whole millimetres. While it is typed the
 * field keeps the figure as typed: the rounded one put back after each key would take the next digit
 * behind it, and "1,800" became 200 (LP30-0519, LP30-0521, LP30-0524).
 */
export function SizeInput({ label, mm, unit, onChange }: SizeInputProps) {
  const [typed, setTyped] = useState<number | null>(null);
  return (
    <InputNumber<number>
      aria-label={label}
      size="small"
      controls={false}
      min={0}
      precision={DIM_DECIMALS[unit]}
      parser={SIZE_PARSER[unit]}
      value={shownSize(mm, typed, unit)}
      onChange={(value) => {
        setTyped(value);
        onChange(value === null ? null : toMm(value, unit));
      }}
      onBlur={() => setTyped(null)}
      className="!w-[84px]"
    />
  );
}

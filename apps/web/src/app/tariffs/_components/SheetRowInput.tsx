"use client";

import { DecimalInput } from "@/components/DecimalInput";

interface SheetRowInputProps {
  label: string;
  value: number | null;
  onChange: (row: number | null) => void;
  disabled: boolean;
  placeholder?: string;
}

/**
 * A row number of a sheet. Read as every number of the forms, so "5,6" is not row 56. A row no sheet has
 * stays as typed, and the form says why it cannot be (commonLayoutForm rowProblem).
 */
export const SheetRowInput = ({ label, value, onChange, disabled, placeholder }: SheetRowInputProps) => (
  <DecimalInput aria-label={label} min={1} precision={0} keepOutOfRange placeholder={placeholder} value={value} disabled={disabled} onChange={onChange} className="!w-full" />
);

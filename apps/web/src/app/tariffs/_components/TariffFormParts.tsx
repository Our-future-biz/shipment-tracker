"use client";

import { useState, type ReactNode } from "react";
import { DatePicker, Input } from "antd";
import dayjs from "dayjs";
import { HINT, LABEL_TEXT } from "@/styles/ui";
import { DAY_FORMATS } from "../_lib/railTariffs";

// The parts the "How the file was read" forms of every kind of tariff are built of: a labelled
// field, a sub-heading, a date, the terms, and a list typed as text.

interface FieldProps {
  label: string;
  children: ReactNode;
  hint?: string;
}

export const Field = ({ label, children, hint }: FieldProps) => (
  <label className="flex flex-col gap-1 min-w-0">
    <span className={LABEL_TEXT}>{label}</span>
    {children}
    {hint && <span className={HINT}>{hint}</span>}
  </label>
);

export const SubTitle = ({ children }: { children: ReactNode }) => <div className={`${LABEL_TEXT} mt-1`}>{children}</div>;

interface DayFieldProps {
  label: string;
  /** YYYY-MM-DD */
  value: string | null;
  onChange: (value: string | null) => void;
  disabled: boolean;
}

/** A date of the tariff, such as the day it is valid from. */
export const DayField = ({ label, value, onChange, disabled }: DayFieldProps) => (
  <Field label={label}>
    <DatePicker
      aria-label={label}
      value={value ? dayjs(value) : null}
      format={DAY_FORMATS}
      disabled={disabled}
      onChange={(d) => onChange(d ? d.format("YYYY-MM-DD") : null)}
      className="!w-full"
    />
  </Field>
);

interface ConditionsFieldProps {
  value: string[];
  onChange: (value: string[]) => void;
  hint: string;
  disabled: boolean;
}

/** The tariff's terms, one per line. */
export const ConditionsField = ({ value, onChange, hint, disabled }: ConditionsFieldProps) => (
  <Field label="Conditions" hint={hint}>
    <Input.TextArea
      aria-label="Conditions"
      autoSize={{ minRows: 3, maxRows: 10 }}
      value={value.join("\n")}
      disabled={disabled}
      // Lines are kept as typed (an empty one too, so Enter starts a new line); empty ones are dropped when sent.
      onChange={(e) => onChange(e.target.value.split("\n"))}
    />
  </Field>
);

interface TypedListProps<T> {
  value: T;
  format: (value: T) => string;
  parse: (text: string) => T;
  onChange: (value: T) => void;
  label: string;
  placeholder?: string;
  disabled: boolean;
  /** Several lines, e.g. the port codes */
  multiline?: boolean;
  size?: "small" | "middle";
}

// A list typed as text ("CN, HK", "1=CZ, 2=SK", or "HAM = DEHAM" lines): kept as typed while
// typed, and read into the list as it is typed, so the form knows at once that it changed; left,
// it shows what was read.
export function TypedList<T>({ value, format, parse, onChange, label, placeholder, disabled, multiline, size }: TypedListProps<T>) {
  const [text, setText] = useState(() => format(value));
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    // The list read from the text being typed comes back here: the text stays as typed.
    if (format(value) !== format(parse(text))) setText(format(value));
  }
  const common = { "aria-label": label, placeholder, value: text, disabled, onBlur: () => setText(format(parse(text))) };
  const handleType = (typed: string) => {
    setText(typed);
    const read = parse(typed);
    if (format(read) !== format(value)) onChange(read);
  };
  return multiline ? (
    <Input.TextArea {...common} autoSize={{ minRows: 3, maxRows: 12 }} onChange={(e) => handleType(e.target.value)} />
  ) : (
    <Input {...common} size={size} onChange={(e) => handleType(e.target.value)} />
  );
}

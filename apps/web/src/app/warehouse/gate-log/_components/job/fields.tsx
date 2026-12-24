"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Dayjs } from "dayjs";
import { DatePicker, Input, Select, TimePicker } from "antd";
import { DecimalInput } from "@/components/DecimalInput";
import { decimalInputText } from "@/lib/money";
import { parseStamp } from "../../_lib/parseStamp";
import { czechPhoneProblem, limitCzechPhone } from "@/lib/phone";
import { UserPicker } from "@/components/UserPicker";
import { CARD, CARD_BAR, CARD_ICON, CARD_TITLE, HINT, LABEL_TEXT } from "@/styles/ui";

// Building blocks for the gate log job, in the app's one look (styles/ui.ts, as the shipment
// detail page): white cards with the indigo title bar, small bold caps field labels, and inline
// fields that look like text until touched and save on blur.

export function Section({
  title,
  icon,
  extra,
  children,
  className = "",
  bodyClassName = "",
}: {
  title: string;
  icon?: ReactNode;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`${CARD} min-w-0 ${className}`}>
      <div className={`${CARD_BAR} rounded-t-xl`}>
        {icon && <span className={CARD_ICON}>{icon}</span>}
        <h3 className={CARD_TITLE}>{title}</h3>
        {extra && <div className={`ml-auto flex flex-wrap items-center justify-end gap-2 ${HINT}`}>{extra}</div>}
      </div>
      <div className={bodyClassName || "p-4"}>{children}</div>
    </section>
  );
}

export function FieldRow({ label, children, tall, id }: { label: string; children: ReactNode; tall?: boolean; id?: string }) {
  // On a phone the label stands above its value: beside it, a whole MRN did not fit (CU30-2131).
  return (
    <div id={id} className={`flex max-sm:flex-col gap-2.5 max-sm:gap-0.5 py-1 text-[13px] border-b border-slate-100 last:border-b-0 ${tall ? "items-start" : "items-center"} max-sm:items-stretch`}>
      <span className={`sm:w-[140px] shrink-0 ${LABEL_TEXT} ${tall ? "sm:pt-1.5" : ""}`}>{label}</span>
      <div className="flex-1 min-w-0">{children}</div>
    </div>
  );
}

// Keeps a local draft of a server value and re-syncs when the server value changes.
function useDraft<T>(value: T) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return [draft, setDraft] as const;
}

const inlineClass = "!text-[13px] -ml-[7px] hover:!bg-slate-50 focus-within:!bg-white";

export function InlineText({
  value,
  onSave,
  placeholder = "—",
  mono,
  phone,
  check,
  className = "",
}: {
  value: string;
  onSave: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
  /** A phone number: a +420 one takes at most 9 digits and is saved only with exactly 9. */
  phone?: boolean;
  /** Why the text typed is not saved ("" when it is): shown on the field, and the save waits. */
  check?: (draft: string) => string;
  className?: string;
}) {
  const [draft, setDraft] = useDraft(value);
  const problem = phone ? czechPhoneProblem(draft) : check ? check(draft) : "";
  const input = (
    <Input
      size="small"
      variant="borderless"
      value={draft}
      placeholder={placeholder}
      status={problem ? "error" : undefined}
      title={problem || undefined}
      // While it cannot be saved the caller's colours give way to the red (a grey one hid it, WC-0331).
      className={`${inlineClass} font-medium ${mono ? "tabular-nums" : ""} ${problem ? "!text-red-600" : `text-slate-900 ${className}`}`}
      onChange={(e) => setDraft(phone ? limitCzechPhone(e.target.value) : e.target.value)}
      onBlur={() => !problem && draft !== value && onSave(draft.trim())}
      onPressEnter={(e) => e.currentTarget.blur()}
    />
  );
  // A phone has no tooltip: why the text is not saved stands under the field.
  if (!check) return input;
  return (
    <>
      {input}
      {problem && <span className="block text-[11px] text-red-600">{problem}</span>}
    </>
  );
}

// Gate stamp split in two: the day and the clock time of the same timestamp. Both look
// like text until clicked; a value that is not a timestamp is left as it is.
export { parseStamp };

const pickerClass = `${inlineClass} tabular-nums font-medium [&_input]:!text-[13px]`;

/**
 * A picked day or time as it is saved: shown at once, sent once - Enter hands it over twice, on the key and as the
 * field is left - and put back to what is stored when the save is answered without it (refused): the picker keeps
 * a pick of its own otherwise, and an empty field went on showing a refused day.
 */
function usePicked(value: string, format: string, onSave: (v: string) => void | Promise<unknown>) {
  const [draft, setDraft] = useDraft(value);
  const stored = useRef(value);
  const sending = useRef<string | null>(null);
  useEffect(() => {
    stored.current = value;
  }, [value]);
  const shown = parseStamp(draft);
  const pick = (d: Dayjs | null) => {
    const v = d ? d.format(format) : "";
    if (v === (sending.current ?? parseStamp(value)?.format(format) ?? "")) return;
    sending.current = v;
    setDraft(d ? d.format("DD.MM.YYYY HH:mm") : "");
    void Promise.resolve(onSave(v))
      .catch(() => undefined)
      .finally(() => {
        // A later pick is on its way: its own answer settles the field.
        if (sending.current !== v) return;
        sending.current = null;
        setDraft(stored.current);
      });
  };
  return { shown, pick };
}

export function InlineDate({ value, onSave, className = "" }: { value: string; onSave: (v: string) => void | Promise<unknown>; className?: string }) {
  const { shown, pick } = usePicked(value, "YYYY-MM-DD", onSave);
  return (
    <DatePicker
      size="small"
      variant="borderless"
      format="DD.MM.YYYY"
      allowClear
      placeholder="—"
      suffixIcon={null}
      value={shown}
      className={`${pickerClass} w-[120px] ${className}`}
      onChange={pick}
    />
  );
}

export function InlineTime({ value, onSave, className = "" }: { value: string; onSave: (v: string) => void | Promise<unknown>; className?: string }) {
  const { shown, pick } = usePicked(value, "HH:mm", onSave);
  return (
    <TimePicker
      size="small"
      variant="borderless"
      format="HH:mm"
      minuteStep={5}
      allowClear
      placeholder="—"
      suffixIcon={null}
      value={shown}
      className={`${pickerClass} w-[86px] ${className}`}
      onChange={pick}
    />
  );
}

/**
 * The figure an inline number box saves when it is left. The text in the box decides: the box hands over only values within
 * its range, so a "-5" typed left the last valid figure in the draft and was read as no change (group run 9 Dec, WC-0318).
 * A figure below 0 is 0 and an emptied box is 0; text that reads as no figure at all ("abc", "-") keeps the saved figure, so
 * a slip never wipes it. The saved figure, not the draft: the box already handed over "no figure" for "abc", so the draft
 * was empty and "abc" saved 0 (mock-test run 15 Dec, WHC-0543).
 */
export function figureOnLeave(typed: string, saved: number | null): number {
  if (!typed.trim()) return 0;
  const text = decimalInputText(typed, 0);
  const read = text === "" ? NaN : Number(text);
  return Math.max(0, Number.isFinite(read) ? read : (saved ?? 0));
}

export function InlineNumber({
  value,
  onSave,
  step = 1,
  suffix,
}: {
  value: number | null;
  onSave: (v: number) => void;
  step?: number;
  suffix?: string;
}) {
  const [draft, setDraft] = useDraft<number | null>(value);
  return (
    <span className="inline-flex items-center gap-1.5">
      <DecimalInput
        size="small"
        variant="borderless"
        min={0}
        step={step}
        controls={false}
        value={draft}
        className={`${inlineClass} w-[110px] tabular-nums font-medium`}
        onChange={(v) => setDraft(v == null ? null : Number(v))}
        onBlur={(e) => {
          const n = figureOnLeave(e.target.value, value);
          if (n !== value) onSave(n);
          else setDraft(value);
        }}
        onPressEnter={(e) => (e.target as HTMLInputElement).blur()}
      />
      {suffix && <span className="text-slate-400">{suffix}</span>}
    </span>
  );
}

interface InlineSelectProps<T extends string> {
  /** As stored; an older value that is not in `options` stays shown and selectable. */
  value: string;
  options: readonly T[];
  /** "" only when the field can be cleared (`clearable`). */
  onSave: (v: T | "") => void;
  width?: number;
  /** Shown text of a stored value (e.g. "Import" shown as "Outbound"); the stored value is saved. */
  labels?: (v: T) => string;
  /** False for a field that always has a value (the server refuses ""). */
  clearable?: boolean;
}

export function InlineSelect<T extends string>({ value, options, onSave, width = 220, labels, clearable = true }: InlineSelectProps<T>) {
  // Keep a stored value that is not in the list selectable, so it is never silently lost.
  const all: readonly T[] = value && !(options as readonly string[]).includes(value) ? [value as T, ...options] : options;
  return (
    <Select<T>
      size="small"
      variant="borderless"
      value={(value || undefined) as T | undefined}
      placeholder="—"
      allowClear={clearable}
      popupMatchSelectWidth={false}
      style={{ width, maxWidth: "100%" }}
      className={`${inlineClass} [&_.ant-select-selection-item]:!font-medium`}
      options={all.map((o) => ({ value: o, label: labels ? labels(o) : o }))}
      onChange={(v) => onSave(v ?? "")}
    />
  );
}

// A person: one of the company's users, found by name or e-mail, saved by e-mail ("" when cleared).
// An older value that is no user stays shown (marked) until a user is picked.
export function InlineUser({
  value,
  onSave,
  label,
  placeholder = "—",
  width = 260,
}: {
  value: string;
  onSave: (email: string) => void;
  label: string;
  placeholder?: string;
  width?: number;
}) {
  return (
    <UserPicker
      size="small"
      variant="borderless"
      aria-label={label}
      value={value}
      placeholder={placeholder}
      popupMatchSelectWidth={false}
      style={{ width, maxWidth: "100%" }}
      className={`${inlineClass} [&_.ant-select-selection-item]:!font-medium`}
      onChange={(email) => email !== value && onSave(email)}
    />
  );
}

export function InlineTextarea({ value, onSave, placeholder }: { value: string; onSave: (v: string) => void; placeholder?: string }) {
  const [draft, setDraft] = useDraft(value);
  return (
    <Input.TextArea
      variant="borderless"
      autoSize={{ minRows: 2, maxRows: 6 }}
      value={draft}
      placeholder={placeholder}
      className={`${inlineClass} text-slate-700`}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onSave(draft)}
    />
  );
}

// Yes / No toggle; `neg` is the answer highlighted as a warning (red).
export function YesNo({ value, neg, onSave, label }: { value: boolean | null; neg: "yes" | "no"; onSave: (v: boolean) => void; label: string }) {
  const current = value == null ? "" : value ? "yes" : "no";
  return (
    <span className="inline-flex rounded-lg border border-slate-200 overflow-hidden" role="group" aria-label={label}>
      {(["yes", "no"] as const).map((opt) => {
        const on = current === opt;
        const tone = on ? (opt === neg ? "bg-red-50 text-red-600 font-semibold" : "bg-slate-100 text-slate-900 font-semibold") : "bg-white text-slate-400 hover:text-slate-700";
        return (
          <button
            key={opt}
            type="button"
            aria-pressed={on}
            className={`px-3 py-0.5 text-[12px] border-0 cursor-pointer transition-colors ${tone} ${opt === "no" ? "border-l border-slate-200" : ""}`}
            onClick={() => !on && onSave(opt === "yes")}
          >
            {opt === "yes" ? "Yes" : "No"}
          </button>
        );
      })}
    </span>
  );
}

export const fmtSize = (bytes: number) => {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1).replace(/\.0$/, "")} MB`;
  if (bytes >= 1000) return `${Math.round(bytes / 1000)} kB`;
  return `${bytes} B`;
};

// Header buttons are shared (components/buttons); re-exported for the Warehouse imports.
export { btnDefault, btnPrimary, btnDanger, btnInline } from "@/components/buttons";

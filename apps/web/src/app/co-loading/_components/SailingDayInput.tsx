import { Input } from "antd";

interface SailingDayInputProps {
  label: string;
  value: string | null | undefined;
  disabled?: boolean;
  /** `part`: a day is being typed and is not complete yet; the field was not emptied. */
  onChange: (day: string, part: boolean) => void;
  /** Whether the field was left with a part of a day in it (lib halfDayProblem). */
  onHalf: (half: boolean) => void;
  /** The dialog says so already. */
  half: boolean;
}

/**
 * A sailing's cut-off or departure date. The browser gives a day typed in part as "", the same as none: it is
 * told apart as the field is left, so it is never saved as no date (MJ31-3874). Esc in it says so first; the next one
 * is the dialog's, which then asks before it closes.
 */
export function SailingDayInput({ label, value, disabled, onChange, onHalf, half }: SailingDayInputProps) {
  return (
    <Input
      type="date"
      aria-label={label}
      value={value ?? ""}
      disabled={disabled}
      allowClear
      onChange={(e) => {
        onHalf(false);
        // antd gives a copy of the field as the target, which knows nothing of a day typed in part: the field itself does.
        const field = e.nativeEvent.target;
        onChange(e.target.value, field instanceof HTMLInputElement && field.validity.badInput);
      }}
      onBlur={(e) => onHalf(e.target.validity.badInput)}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || half || !e.currentTarget.validity.badInput) return;
        e.stopPropagation();
        onHalf(true);
      }}
    />
  );
}

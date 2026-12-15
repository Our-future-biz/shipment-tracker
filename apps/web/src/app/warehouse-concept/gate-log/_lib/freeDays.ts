import { decimalInputText } from "@/lib/money";

/**
 * The free days a record's "Free days" box saves when it is left, read from the text in the box. The box clamps and rounds
 * only after the blur, so its value at that moment was stale: 400 showed 365 but nothing was sent, and 2.5 was sent as is and
 * refused (mock-test run 15 Dec, WHC-0568). Empty = null (the default); a figure is rounded to a whole day and kept within
 * 0–365; text that is no figure at all keeps the saved value.
 */
export function freeDaysOnLeave(typed: string, saved: number | null): number | null {
  if (!typed.trim()) return null;
  const text = decimalInputText(typed, 0, 365);
  const read = text === "" ? NaN : Number(text);
  if (!Number.isFinite(read)) return saved;
  return Math.min(365, Math.max(0, Math.round(read)));
}

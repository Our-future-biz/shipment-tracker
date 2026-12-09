/**
 * Which PIN control the Pick-up section shows (owner decision D2, 30 Nov 2026, widened 9 Dec 2026): managers and
 * plain users make the pick-up PIN (`manager` here means "may make it"), the first one too — the server refuses the warehouse account.
 * - "generate": no PIN yet, a manager → Generate PIN
 * - "remake": a PIN is set, a manager → New PIN
 * - "askManager": no PIN yet, not a manager → the hint "A manager makes the PIN"
 * - "none": read only, or a PIN is set and the user is not a manager
 */
export type PinControl = "generate" | "remake" | "askManager" | "none";

export function pinControl({ pinSet, readOnly, manager }: { pinSet: boolean; readOnly: boolean; manager: boolean }): PinControl {
  if (readOnly) return "none";
  if (!manager) return pinSet ? "none" : "askManager";
  return pinSet ? "remake" : "generate";
}

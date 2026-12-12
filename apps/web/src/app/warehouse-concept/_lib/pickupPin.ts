/** Who makes the pick-up PIN, the first one and a new one (owner decision D2, 30 Nov 2026, widened 9 Dec 2026): operations, never the warehouse account. */
const PIN_MAKERS = ["superadmin", "admin", "manager", "user"];

/** Whether this role makes the pick-up PIN; the same roles as the server's pickupPin.controller.ts. */
export const mayMakePin = (role: string | undefined): boolean => !!role && PIN_MAKERS.includes(role);

/** Said where the user may not make the PIN. */
export const PIN_BY_OPERATIONS = "Operations make the PIN";

/**
 * Which PIN control the Pick-up section shows:
 * - "generate": no PIN yet, the user may make it → Generate PIN
 * - "remake": a PIN is set, the user may make it → New PIN
 * - "askOperations": no PIN yet, the user may not make it → the hint PIN_BY_OPERATIONS
 * - "none": read only, or a PIN is set and the user may not make it
 */
export type PinControl = "generate" | "remake" | "askOperations" | "none";

export function pinControl({ pinSet, readOnly, mayMake }: { pinSet: boolean; readOnly: boolean; mayMake: boolean }): PinControl {
  if (readOnly) return "none";
  if (!mayMake) return pinSet ? "none" : "askOperations";
  return pinSet ? "remake" : "generate";
}

// Switching a company off with work in flight (Test Council X-Q1, answer c): Trucking Off, or the
// warehouse back to Live, saved at once and asked nothing - open consignments and trips then belong
// to nobody but superadmins, and positions holding stock are closed to the people who work them.
// Off is not refused (a pilot that goes wrong must be stoppable at once), but it now takes a reason,
// kept with the change, and each switch card shows what is open before it is saved. One rule for
// both switches. Pure.

export const SWITCH_OFF_REASON_MIN = 5;

/**
 * Why a switch is not turned off, or null. `wasOn`: the company is set to work there (also from a
 * day still to come); `turnsOff`: this save sets it off. `what`: the change in words ("Trucking is
 * switched off").
 */
export function switchOffRefusal(wasOn: boolean, turnsOff: boolean, note: string | null | undefined, what: string): string | null {
  if (!wasOn || !turnsOff) return null;
  return (note ?? "").trim().length >= SWITCH_OFF_REASON_MIN ? null : `Say why ${what} (at least ${SWITCH_OFF_REASON_MIN} characters) — the reason is kept with the change`;
}

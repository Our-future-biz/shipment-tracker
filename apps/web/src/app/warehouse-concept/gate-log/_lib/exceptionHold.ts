import type { GateMovement } from "@/hooks/useGateLog";

// Whether a new exception puts the cargo on hold. The same rule as the API's openExceptionInTx:
// only while the cargo is still held here - not after the WH release, and not once it has left the
// warehouse (WHC-2410: an exception recorded after departure said "cargo on hold").

export const cargoHeld = (m: Pick<GateMovement, "impRelease" | "leftAt">): boolean => !m.impRelease && !m.leftAt;

/** The toast after an exception is recorded. */
export const exceptionRecordedText = (type: string, held: boolean): string =>
  held ? `${type} recorded — the cargo is on hold until it is resolved` : `${type} recorded`;

/** The record button of the exception form. */
export const recordExceptionLabel = (held: boolean): string => (held ? "Record — cargo on hold" : "Record exception");

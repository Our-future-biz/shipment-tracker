// A Bill of Lading's number as two of them are compared: "CHI/BRV/V01035" and "chibrvv01035" are
// the same B/L. Shared by the pre-alert reading (one shipment per House B/L, extraction) and the
// shipments it makes (each House B/L once, one master job per Master B/L), so both sides agree.

/**
 * What is left out of the number when two are compared, read the same by Postgres (from a column) and here.
 * A letter with an accent stays: left out, "TESTČ1" and "TEST1" would be one B/L (MJ30-3292).
 */
export const BILL_OF_LADING_KEY_PATTERN = "[^A-Z0-9À-ÖØ-öø-ɏ]";
const LEFT_OUT = new RegExp(BILL_OF_LADING_KEY_PATTERN, "g");

/** The B/L number with letters and digits only, upper case; "" when it has none. */
export function billOfLadingKey(ref: string | null | undefined): string {
  return (ref ?? "").toUpperCase().replace(LEFT_OUT, "");
}

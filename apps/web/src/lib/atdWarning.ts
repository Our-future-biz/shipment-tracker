import { addDays, formatDate } from "@/lib/date";

/** How many days before the ETD an ATD is still read as a normal early sailing. */
export const ATD_DAYS_BEFORE_ETD = 3;

/**
 * Why an ATD of `day` looks wrong, or "" when it doesn't: before the cargo's Closing, or more than
 * ATD_DAYS_BEFORE_ETD days before the ETD. A warning only - it is still saved.
 */
export function atdWarning(day: string, shipment: { closingDate?: string | null; estimatedDeparture?: string | null }): string {
  const closing = (shipment.closingDate ?? "").slice(0, 10);
  const etd = (shipment.estimatedDeparture ?? "").slice(0, 10);
  if (closing && day < closing) return `This ATD is before the cargo's Closing (${formatDate(closing)}). Check the date: the ATD is the job's tax date.`;
  if (etd && day < addDays(etd, -ATD_DAYS_BEFORE_ETD)) return `This ATD is more than ${ATD_DAYS_BEFORE_ETD} days before the ETD (${formatDate(etd)}). Check the date: the ATD is the job's tax date.`;
  return "";
}

/**
 * The same warning for an ATD typed in its column (the Shipments grid, the job page) or written by a
 * document reading, not only one recorded in Record an event (mock council S7-4): `value` is the day
 * saved (YYYY-MM-DD, a time after it allowed). "" for any other field, a cleared ATD, or a day that
 * looks right. A warning only - the ATD is saved as typed.
 */
export function atdEditWarning(fieldKey: string, value: string | null | undefined, shipment: { closingDate?: string | null; estimatedDeparture?: string | null } | undefined): string {
  const day = /^\d{4}-\d{2}-\d{2}/.exec((value ?? "").trim())?.[0];
  return fieldKey === "actualDeparture" && day && shipment ? atdWarning(day, shipment) : "";
}

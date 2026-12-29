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

/** The days of a journey that follow one another, the earlier first, and what the screens call them. */
const DAY_ORDER = [
  ["estimatedDeparture", "estimatedArrival"],
  ["actualDeparture", "actualArrival"],
  ["actualArrival", "actualDeliveryDate"],
  ["actualDeparture", "actualDeliveryDate"],
] as const;
type JourneyDay = (typeof DAY_ORDER)[number][number];
const DAY_NAMES: Record<JourneyDay, string> = {
  estimatedDeparture: "ETD Estimated",
  estimatedArrival: "ETA Estimated",
  actualDeparture: "ATD Actual",
  actualArrival: "ATA Actual",
  actualDeliveryDate: "Delivery",
};

type JourneyDays = Partial<Record<JourneyDay, string | null>>;

/** Why `day` in this date looks wrong beside the job's other days - an arrival before the departure - or "". A warning only. */
export function dayOrderWarning(fieldKey: string, day: string, shipment: JourneyDays): string {
  const dayOf = (field: JourneyDay) => (field === fieldKey ? day : (shipment[field] ?? "")).slice(0, 10);
  for (const [earlier, later] of DAY_ORDER) {
    if (fieldKey !== earlier && fieldKey !== later) continue;
    const [from, to] = [dayOf(earlier), dayOf(later)];
    if (from && to && to < from) return `${DAY_NAMES[later]} (${formatDate(to)}) is before ${DAY_NAMES[earlier]} (${formatDate(from)}). Check the dates.`;
  }
  return "";
}

/** What looks wrong about a day just typed in a column, "" for nothing: an odd ATD (atdEditWarning), or days out of order. It is saved all the same. */
export function dayEditWarning(fieldKey: string, value: string | null | undefined, shipment: (JourneyDays & { closingDate?: string | null }) | undefined): string {
  if (!shipment) return "";
  return atdEditWarning(fieldKey, value, shipment) || dayOrderWarning(fieldKey, (value ?? "").trim(), shipment);
}
